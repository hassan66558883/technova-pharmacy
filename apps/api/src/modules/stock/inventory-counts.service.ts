import { Injectable } from "@nestjs/common";
import { money, quantity, type CreateInventoryCountInput, type InventoryCountEntriesInput, type ListInventoryCountsQuery } from "@medpharma/shared";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient } from "../../core/db.js";
import { BusinessRuleError, NotFoundError } from "../../core/errors.js";
import { nextDocumentNumber } from "../../core/numbering.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { AdjustmentsService, type PreparedAdjustmentItem } from "./adjustments.service.js";
import { isoDate } from "./fefo.js";

/**
 * Inventaire physique : les lignes attendues sont figées depuis `stock_levels`,
 * le comptage se saisit ligne par ligne, la clôture demande l'approbation, et
 * l'approbation génère un ajustement approuvé pour chaque écart.
 */

const countSelect = {
  id: true, number: true, status: true, notes: true, startedById: true, startedAt: true, completedAt: true, approvedById: true, approvedAt: true, adjustmentId: true, createdAt: true,
  warehouse: { select: { id: true, code: true, name: true } },
  items: {
    select: {
      id: true, productId: true, batchId: true, locationId: true, expectedQuantity: true, countedQuantity: true, countedById: true, countedAt: true, notes: true,
      product: { select: { code: true, name: true, unit: { select: { symbol: true } } } },
      batch: { select: { batchNumber: true, expiresAt: true, unitCost: true } },
      location: { select: { code: true } },
    },
    orderBy: [{ product: { name: "asc" as const } }, { batch: { expiresAt: "asc" as const } }],
  },
} satisfies Prisma.InventoryCountSelect;

type CountRow = Prisma.InventoryCountGetPayload<{ select: typeof countSelect }>;

const q = (value: Prisma.Decimal | string): string => quantity.normalize(String(value));

function shape(row: CountRow) {
  const items = row.items.map((i) => {
    const counted = i.countedQuantity === null ? null : q(i.countedQuantity);
    return {
      id: i.id,
      productId: i.productId,
      productCode: i.product.code,
      productName: i.product.name,
      unitSymbol: i.product.unit?.symbol ?? null,
      batchId: i.batchId,
      batchNumber: i.batch?.batchNumber ?? null,
      batchExpiresAt: i.batch ? isoDate(i.batch.expiresAt) : null,
      locationId: i.locationId,
      locationCode: i.location?.code ?? null,
      expectedQuantity: q(i.expectedQuantity),
      countedQuantity: counted,
      difference: counted === null ? null : quantity.subtract(counted, q(i.expectedQuantity)),
      countedAt: i.countedAt?.toISOString() ?? null,
      notes: i.notes,
    };
  });
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    notes: row.notes,
    warehouse: row.warehouse,
    startedById: row.startedById,
    startedAt: row.startedAt?.toISOString() ?? null,
    completedAt: row.completedAt?.toISOString() ?? null,
    approvedById: row.approvedById,
    approvedAt: row.approvedAt?.toISOString() ?? null,
    adjustmentId: row.adjustmentId,
    createdAt: row.createdAt.toISOString(),
    itemCount: items.length,
    countedCount: items.filter((i) => i.countedQuantity !== null).length,
    discrepancyCount: items.filter((i) => i.difference !== null && !quantity.isZero(i.difference)).length,
    items,
  };
}

@Injectable()
export class InventoryCountsService {
  constructor(private readonly adjustments: AdjustmentsService) {}

  private async load(db: DbClient, companyId: string, id: string): Promise<CountRow> {
    const row = await db.inventoryCount.findFirst({ where: { id, companyId }, select: countSelect });
    if (!row) throw new NotFoundError("Inventaire");
    return row;
  }

  private expectStatus(row: CountRow, allowed: string[]): void {
    if (!allowed.includes(row.status)) throw new BusinessRuleError(`L'inventaire ${row.number} est ${row.status}`, "BUSINESS_RULE", { messageKey: "errors.invalidCountStatus", messageParams: { status: row.status } });
  }

  async list(actor: RequestActor, query: ListInventoryCountsQuery) {
    const where: Prisma.InventoryCountWhereInput = {
      companyId: actor.companyId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.warehouseId ? { warehouseId: query.warehouseId } : {}),
      ...(query.q ? { number: { contains: query.q, mode: "insensitive" } } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.inventoryCount.findMany({ where, select: countSelect, orderBy: { createdAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.inventoryCount.count({ where }),
    ]);
    return { data: rows.map((r) => ({ ...shape(r), items: undefined })), total };
  }

  async get(actor: RequestActor, id: string) {
    return shape(await this.load(prisma, actor.companyId, id));
  }

  async create(actor: RequestActor, input: CreateInventoryCountInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const warehouse = await tx.warehouse.findFirst({ where: { id: input.warehouseId, companyId: actor.companyId, deletedAt: null }, select: { id: true, name: true } });
      if (!warehouse) throw new NotFoundError("Entrepôt");
      const levels = await tx.stockLevel.findMany({
        where: { companyId: actor.companyId, warehouseId: input.warehouseId, ...(input.productIds?.length ? { productId: { in: input.productIds } } : {}), product: { deletedAt: null }, OR: [{ batchId: null }, { batch: { status: { not: "DESTROYED" } } }] },
        select: { productId: true, batchId: true, locationId: true, quantityOnHand: true },
      });
      if (levels.length === 0) throw new BusinessRuleError(`Aucune ligne de stock à inventorier dans ${warehouse.name}`, "BUSINESS_RULE", { messageKey: "errors.nothingToCount" });
      const number = await nextDocumentNumber(tx, actor.companyId, "INVENTORY_COUNT");
      const created = await tx.inventoryCount.create({
        data: {
          companyId: actor.companyId, warehouseId: input.warehouseId, number, status: "IN_PROGRESS", notes: input.notes ?? null, startedById: actor.id, startedAt: new Date(),
          items: { create: levels.map((l) => ({ productId: l.productId, batchId: l.batchId, locationId: l.locationId, expectedQuantity: q(l.quantityOnHand) })) },
        },
        select: countSelect,
      });
      await recordAudit(tx, auditor, { action: "CREATE", module: "stock", entityType: "inventory_count", entityId: created.id, summary: `Inventaire ${number} ouvert dans ${warehouse.name} : ${levels.length} ligne(s)`, after: { number, warehouseId: input.warehouseId, lines: levels.length } });
      return shape(created);
    });
  }

  async enterCounts(actor: RequestActor, id: string, input: InventoryCountEntriesInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.companyId, id);
      this.expectStatus(row, ["IN_PROGRESS"]);
      const known = new Set(row.items.map((i) => i.id));
      const now = new Date();
      for (const entry of input.entries) {
        if (!known.has(entry.itemId)) throw new NotFoundError("Ligne d'inventaire");
        await tx.inventoryCountItem.update({ where: { id: entry.itemId }, data: { countedQuantity: quantity.normalize(entry.countedQuantity), countedById: actor.id, countedAt: now, notes: entry.notes ?? undefined } });
      }
      await recordAudit(tx, auditor, {
        action: "UPDATE", module: "stock", entityType: "inventory_count", entityId: id,
        summary: `Inventaire ${row.number} : ${input.entries.length} comptage(s) saisi(s)`,
        after: { entries: input.entries.map((e) => ({ itemId: e.itemId, countedQuantity: quantity.normalize(e.countedQuantity) })) },
      });
      return shape(await this.load(tx, actor.companyId, id));
    });
  }

  async close(actor: RequestActor, id: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.companyId, id);
      this.expectStatus(row, ["IN_PROGRESS"]);
      const missing = row.items.filter((i) => i.countedQuantity === null).length;
      if (missing > 0) throw new BusinessRuleError(`${missing} ligne(s) ne sont pas encore comptées`, "BUSINESS_RULE", { messageKey: "errors.countIncomplete", messageParams: { missing } });
      const updated = await tx.inventoryCount.update({ where: { id }, data: { status: "PENDING_APPROVAL", completedAt: new Date() }, select: countSelect });
      await recordAudit(tx, auditor, { action: "STATUS_CHANGE", module: "stock", entityType: "inventory_count", entityId: id, summary: `Inventaire ${row.number} clôturé, en attente d'approbation`, before: { status: row.status }, after: { status: "PENDING_APPROVAL" } });
      return shape(updated);
    });
  }

  /** L'approbation applique les écarts : un ajustement approuvé, un mouvement INVENTORY_COUNT par ligne en écart. */
  async approve(actor: RequestActor, id: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.companyId, id);
      this.expectStatus(row, ["PENDING_APPROVAL"]);
      const items: PreparedAdjustmentItem[] = [];
      let totalValue = money.zero;
      for (const item of row.items) {
        if (item.countedQuantity === null) continue;
        const counted = q(item.countedQuantity);
        // Le stock a pu bouger depuis l'ouverture : l'écart se calcule sur le stock actuel pour que le résultat soit la quantité comptée.
        const level = await tx.stockLevel.findFirst({ where: { companyId: actor.companyId, warehouseId: row.warehouse.id, productId: item.productId, batchId: item.batchId, locationId: item.locationId }, select: { quantityOnHand: true } });
        const before = level ? q(level.quantityOnHand) : quantity.zero;
        const difference = quantity.subtract(counted, before);
        if (quantity.isZero(difference)) continue;
        const product = await tx.product.findUnique({ where: { id: item.productId }, select: { purchasePrice: true } });
        const unitCost = money.normalize(String(item.batch?.unitCost ?? product?.purchasePrice ?? "0"));
        totalValue = money.add(totalValue, money.multiply(unitCost, difference.replace("-", "")));
        items.push({ productId: item.productId, batchId: item.batchId, locationId: item.locationId, quantityBefore: before, quantityAfter: counted, difference, unitCost });
      }
      let adjustmentId: string | null = null;
      if (items.length > 0) {
        const adjustment = await this.adjustments.createApprovedInTx(
          tx,
          { companyId: actor.companyId, userId: actor.id },
          { warehouseId: row.warehouse.id, reasonCode: "COUNT_DIFFERENCE", reason: `Inventaire ${row.number}`, notes: row.notes, items, totalValue, transactionType: "INVENTORY_COUNT" },
          auditor,
        );
        adjustmentId = adjustment.id;
      }
      const updated = await tx.inventoryCount.update({ where: { id }, data: { status: "APPROVED", approvedById: actor.id, approvedAt: new Date(), adjustmentId }, select: countSelect });
      await recordAudit(tx, auditor, {
        action: "APPROVE", module: "stock", entityType: "inventory_count", entityId: id,
        summary: `Inventaire ${row.number} approuvé : ${items.length} écart(s)${adjustmentId ? `, ajustement lié` : ""}`,
        before: { status: row.status }, after: { status: "APPROVED", adjustmentId, discrepancies: items.length, totalValue },
      });
      return shape(updated);
    });
  }

  async cancel(actor: RequestActor, id: string, reason: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.companyId, id);
      this.expectStatus(row, ["DRAFT", "IN_PROGRESS", "PENDING_APPROVAL"]);
      const updated = await tx.inventoryCount.update({ where: { id }, data: { status: "CANCELLED", notes: [row.notes, `Annulé : ${reason}`].filter(Boolean).join("\n") }, select: countSelect });
      await recordAudit(tx, auditor, { action: "CANCEL", module: "stock", entityType: "inventory_count", entityId: id, summary: `Inventaire ${row.number} annulé : ${reason}`, before: { status: row.status }, after: { status: "CANCELLED", reason } });
      return shape(updated);
    });
  }
}
