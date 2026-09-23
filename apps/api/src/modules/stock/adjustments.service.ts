import { Injectable } from "@nestjs/common";
import { money, quantity, type CreateAdjustmentInput, type ListAdjustmentsQuery, type StockAdjustmentReasonCode } from "@medpharma/shared";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient, type TxClient } from "../../core/db.js";
import { BusinessRuleError, NotFoundError } from "../../core/errors.js";
import { nextDocumentNumber } from "../../core/numbering.js";
import type { Prisma } from "../../generated/prisma/client.js";
// Fonction sans injection : l'ajustement écrit son écriture sans dépendre du module comptabilité (§25).
import { postStockAdjustmentEntry } from "../accounting/postings.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { SettingsService } from "../settings/settings.service.js";
import { isoDate } from "./fefo.js";
import { StockService } from "./stock.service.js";

/**
 * Ajustements de stock (§36) : un motif obligatoire, une valeur, et au-delà du
 * seuil `stock.adjustmentApprovalThreshold` une approbation par quelqu'un
 * d'autre. Les mouvements ADJUSTMENT ne partent qu'à l'approbation.
 */

const adjustmentSelect = {
  id: true, number: true, status: true, reasonCode: true, reason: true, notes: true, totalValue: true, requestedById: true, approvedById: true, approvedAt: true, rejectedReason: true, createdAt: true, updatedAt: true,
  warehouse: { select: { id: true, code: true, name: true } },
  items: {
    select: {
      id: true, productId: true, batchId: true, locationId: true, quantityBefore: true, quantityAfter: true, difference: true, unitCost: true,
      product: { select: { code: true, name: true, unit: { select: { symbol: true } } } },
      batch: { select: { batchNumber: true, expiresAt: true } },
      location: { select: { code: true } },
    },
  },
} satisfies Prisma.StockAdjustmentSelect;

type AdjustmentRow = Prisma.StockAdjustmentGetPayload<{ select: typeof adjustmentSelect }>;

const q = (value: Prisma.Decimal | string): string => quantity.normalize(String(value));
const m = (value: Prisma.Decimal | string): string => money.normalize(String(value));

function shape(row: AdjustmentRow) {
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    reasonCode: row.reasonCode,
    reason: row.reason,
    notes: row.notes,
    totalValue: m(row.totalValue),
    warehouse: row.warehouse,
    requestedById: row.requestedById,
    approvedById: row.approvedById,
    approvedAt: row.approvedAt?.toISOString() ?? null,
    rejectedReason: row.rejectedReason,
    createdAt: row.createdAt.toISOString(),
    items: row.items.map((i) => ({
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
      quantityBefore: q(i.quantityBefore),
      quantityAfter: q(i.quantityAfter),
      difference: q(i.difference),
      unitCost: m(i.unitCost),
      value: money.multiply(m(i.unitCost), q(i.difference).replace("-", "")),
    })),
  };
}

export interface PreparedAdjustmentItem {
  productId: string;
  batchId: string | null;
  locationId: string | null;
  quantityBefore: string;
  quantityAfter: string;
  difference: string;
  unitCost: string;
}

@Injectable()
export class AdjustmentsService {
  constructor(
    private readonly stock: StockService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
  ) {}

  private async load(db: DbClient, companyId: string, id: string): Promise<AdjustmentRow> {
    const row = await db.stockAdjustment.findFirst({ where: { id, companyId }, select: adjustmentSelect });
    if (!row) throw new NotFoundError("Ajustement");
    return row;
  }

  async list(actor: RequestActor, query: ListAdjustmentsQuery) {
    const where: Prisma.StockAdjustmentWhereInput = {
      companyId: actor.companyId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.warehouseId ? { warehouseId: query.warehouseId } : {}),
      ...(query.reasonCode ? { reasonCode: query.reasonCode } : {}),
      ...(query.q ? { OR: [{ number: { contains: query.q, mode: "insensitive" } }, { reason: { contains: query.q, mode: "insensitive" } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.stockAdjustment.findMany({ where, select: adjustmentSelect, orderBy: { createdAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.stockAdjustment.count({ where }),
    ]);
    return { data: rows.map(shape), total };
  }

  async get(actor: RequestActor, id: string) {
    return shape(await this.load(prisma, actor.companyId, id));
  }

  /** Lit le stock de chaque ligne au moment de la demande et calcule la différence et la valeur. */
  private async prepare(tx: DbClient, companyId: string, warehouseId: string, items: CreateAdjustmentInput["items"]): Promise<{ items: PreparedAdjustmentItem[]; totalValue: string }> {
    const prepared: PreparedAdjustmentItem[] = [];
    let totalValue = money.zero;
    for (const item of items) {
      const product = await tx.product.findFirst({ where: { id: item.productId, companyId, deletedAt: null }, select: { id: true, purchasePrice: true } });
      if (!product) throw new NotFoundError("Produit");
      let unitCost = m(product.purchasePrice);
      if (item.batchId) {
        const batch = await tx.inventoryBatch.findFirst({ where: { id: item.batchId, companyId }, select: { productId: true, unitCost: true, status: true, batchNumber: true } });
        if (!batch) throw new NotFoundError("Lot");
        if (batch.productId !== item.productId) throw new BusinessRuleError("Ce lot n'appartient pas à ce produit", "BUSINESS_RULE", { messageKey: "errors.batchProductMismatch" });
        if (batch.status === "DESTROYED") throw new BusinessRuleError(`Le lot ${batch.batchNumber} est détruit`, "BLOCKED_STOCK", { messageKey: "errors.batchDestroyed" });
        unitCost = m(batch.unitCost);
      }
      if (item.locationId) {
        const location = await tx.warehouseLocation.findFirst({ where: { id: item.locationId, warehouseId }, select: { id: true } });
        if (!location) throw new BusinessRuleError("Cet emplacement n'appartient pas à cet entrepôt", "BUSINESS_RULE", { messageKey: "errors.locationMismatch" });
      }
      const level = await tx.stockLevel.findFirst({ where: { companyId, warehouseId, productId: item.productId, batchId: item.batchId ?? null, locationId: item.locationId ?? null }, select: { quantityOnHand: true } });
      const quantityBefore = level ? q(level.quantityOnHand) : quantity.zero;
      const quantityAfter = quantity.normalize(item.quantityAfter);
      const difference = quantity.subtract(quantityAfter, quantityBefore);
      totalValue = money.add(totalValue, money.multiply(unitCost, difference.replace("-", "")));
      prepared.push({ productId: item.productId, batchId: item.batchId ?? null, locationId: item.locationId ?? null, quantityBefore, quantityAfter, difference, unitCost });
    }
    if (prepared.every((p) => quantity.isZero(p.difference))) throw new BusinessRuleError("Aucune ligne ne présente d'écart", "BUSINESS_RULE", { messageKey: "errors.nothingToAdjust" });
    return { items: prepared, totalValue };
  }

  private async applyItems(tx: TxClient, actor: { companyId: string; userId: string | null }, row: AdjustmentRow, transactionType: "ADJUSTMENT" | "INVENTORY_COUNT"): Promise<number> {
    let applied = 0;
    for (const item of row.items) {
      const difference = q(item.difference);
      if (quantity.isZero(difference)) continue;
      await this.stock.applyMovement(tx, {
        companyId: actor.companyId, userId: actor.userId, warehouseId: row.warehouse.id, productId: item.productId, batchId: item.batchId, locationId: item.locationId,
        transactionType, quantity: difference, unitCost: m(item.unitCost), referenceType: "ADJUSTMENT", referenceId: row.id, referenceNumber: row.number, reason: `${row.reasonCode} — ${row.reason}`,
      });
      applied += 1;
    }
    return applied;
  }

  /**
   * L'écriture d'un ajustement approuvé (§25) : un écart net positif entre en
   * stock (31 / 603), un écart négatif en sort (603 / 31). L'écart net est la
   * somme signée des lignes, pas la valeur absolue affichée sur la fiche.
   */
  private async postAccounting(tx: TxClient, companyId: string, userId: string | null, row: AdjustmentRow): Promise<string | null> {
    let net = money.zero;
    for (const item of row.items) net = money.add(net, money.multiply(m(item.unitCost), q(item.difference)));
    if (money.isZero(net)) return null;
    const entry = await postStockAdjustmentEntry(tx, {
      companyId,
      userId,
      adjustment: { id: row.id, number: row.number, date: new Date(), value: money.abs(net), increase: money.isPositive(net), reason: `${row.reasonCode} — ${row.reason}` },
    });
    return entry?.number ?? null;
  }

  /**
   * Crée un ajustement déjà approuvé et applique ses mouvements. Utilisé par
   * l'inventaire (écarts constatés) et par la création sous le seuil.
   */
  async createApprovedInTx(
    tx: TxClient,
    actor: { companyId: string; userId: string | null },
    input: { warehouseId: string; reasonCode: StockAdjustmentReasonCode; reason: string; notes?: string | null; items: PreparedAdjustmentItem[]; totalValue: string; transactionType: "ADJUSTMENT" | "INVENTORY_COUNT" },
    auditor: AuditActor,
  ): Promise<AdjustmentRow> {
    const number = await nextDocumentNumber(tx, actor.companyId, "ADJUSTMENT");
    const now = new Date();
    const created = await tx.stockAdjustment.create({
      data: {
        companyId: actor.companyId, warehouseId: input.warehouseId, number, status: "APPROVED", reasonCode: input.reasonCode, reason: input.reason, notes: input.notes ?? null, totalValue: input.totalValue,
        requestedById: actor.userId, approvedById: actor.userId, approvedAt: now,
        items: { create: input.items.map((i) => ({ productId: i.productId, batchId: i.batchId, locationId: i.locationId, quantityBefore: i.quantityBefore, quantityAfter: i.quantityAfter, difference: i.difference, unitCost: i.unitCost })) },
      },
      select: adjustmentSelect,
    });
    const applied = await this.applyItems(tx, actor, created, input.transactionType);
    const entry = await this.postAccounting(tx, actor.companyId, actor.userId, created);
    await recordAudit(tx, auditor, {
      action: "STOCK_ADJUST", module: "stock", entityType: "stock_adjustment", entityId: created.id,
      summary: `Ajustement ${number} approuvé et appliqué (${input.reasonCode}) : ${applied} mouvement(s), valeur ${input.totalValue}${entry ? `, écriture ${entry}` : ""}`,
      after: { number, status: "APPROVED", reasonCode: input.reasonCode, reason: input.reason, totalValue: input.totalValue, items: input.items, journalEntry: entry },
    });
    return created;
  }

  async create(actor: RequestActor, input: CreateAdjustmentInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const warehouse = await tx.warehouse.findFirst({ where: { id: input.warehouseId, companyId: actor.companyId, deletedAt: null }, select: { id: true, name: true } });
      if (!warehouse) throw new NotFoundError("Entrepôt");
      const { items, totalValue } = await this.prepare(tx, actor.companyId, input.warehouseId, input.items);
      const threshold = await this.settings.getMoney(tx, actor.companyId, "stock.adjustmentApprovalThreshold");
      const needsApproval = money.greaterThan(totalValue, threshold);

      if (!needsApproval) {
        const created = await this.createApprovedInTx(tx, { companyId: actor.companyId, userId: actor.id }, { warehouseId: input.warehouseId, reasonCode: input.reasonCode, reason: input.reason, notes: input.notes, items, totalValue, transactionType: "ADJUSTMENT" }, auditor);
        return shape(created);
      }

      const number = await nextDocumentNumber(tx, actor.companyId, "ADJUSTMENT");
      const created = await tx.stockAdjustment.create({
        data: {
          companyId: actor.companyId, warehouseId: input.warehouseId, number, status: "PENDING_APPROVAL", reasonCode: input.reasonCode, reason: input.reason, notes: input.notes ?? null, totalValue, requestedById: actor.id,
          items: { create: items.map((i) => ({ productId: i.productId, batchId: i.batchId, locationId: i.locationId, quantityBefore: i.quantityBefore, quantityAfter: i.quantityAfter, difference: i.difference, unitCost: i.unitCost })) },
        },
        select: adjustmentSelect,
      });
      await recordAudit(tx, auditor, {
        action: "CREATE", module: "stock", entityType: "stock_adjustment", entityId: created.id,
        summary: `Ajustement ${number} en attente d'approbation (${input.reasonCode}) : valeur ${totalValue} > seuil ${threshold}`,
        after: { number, status: "PENDING_APPROVAL", reasonCode: input.reasonCode, reason: input.reason, totalValue, threshold, items },
      });
      await this.notifications.notify(tx, {
        companyId: actor.companyId,
        permission: "stock.approve",
        type: "APPROVAL_PENDING",
        severity: "warning",
        title: `Ajustement ${number} à approuver`,
        body: `${warehouse.name} — ${input.reasonCode} : ${input.reason} (valeur ${totalValue})`,
        link: `/stocks/ajustements?id=${created.id}`,
        entityType: "stock_adjustment",
        entityId: created.id,
        dedupKey: `APPROVAL_PENDING:stock_adjustment:${created.id}`,
      });
      return shape(created);
    });
  }

  async approve(actor: RequestActor, id: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.companyId, id);
      if (row.status !== "PENDING_APPROVAL") throw new BusinessRuleError(`L'ajustement ${row.number} est ${row.status}`, "BUSINESS_RULE", { messageKey: "errors.invalidAdjustmentStatus", messageParams: { status: row.status } });
      if (row.requestedById === actor.id && !actor.security.isSuperAdmin) throw new BusinessRuleError("Le demandeur ne peut pas approuver son propre ajustement", "BUSINESS_RULE", { messageKey: "errors.selfApproval" });
      const updated = await tx.stockAdjustment.update({ where: { id }, data: { status: "APPROVED", approvedById: actor.id, approvedAt: new Date() }, select: adjustmentSelect });
      const applied = await this.applyItems(tx, { companyId: actor.companyId, userId: actor.id }, updated, "ADJUSTMENT");
      const entry = await this.postAccounting(tx, actor.companyId, actor.id, updated);
      await recordAudit(tx, auditor, {
        action: "APPROVE", module: "stock", entityType: "stock_adjustment", entityId: id,
        summary: `Ajustement ${row.number} approuvé : ${applied} mouvement(s), valeur ${m(row.totalValue)}${entry ? `, écriture ${entry}` : ""}`,
        before: { status: row.status }, after: { status: "APPROVED", approvedById: actor.id, journalEntry: entry },
      });
      return shape(updated);
    });
  }

  async reject(actor: RequestActor, id: string, reason: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.companyId, id);
      if (row.status !== "PENDING_APPROVAL") throw new BusinessRuleError(`L'ajustement ${row.number} est ${row.status}`, "BUSINESS_RULE", { messageKey: "errors.invalidAdjustmentStatus", messageParams: { status: row.status } });
      const updated = await tx.stockAdjustment.update({ where: { id }, data: { status: "REJECTED", rejectedReason: reason, approvedById: actor.id }, select: adjustmentSelect });
      await recordAudit(tx, auditor, { action: "REJECT", module: "stock", entityType: "stock_adjustment", entityId: id, summary: `Ajustement ${row.number} rejeté : ${reason}`, before: { status: row.status }, after: { status: "REJECTED", reason } });
      return shape(updated);
    });
  }
}
