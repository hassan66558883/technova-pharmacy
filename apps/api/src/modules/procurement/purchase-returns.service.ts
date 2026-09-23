import { Injectable } from "@nestjs/common";
import { money, quantity, type ClosePurchaseReturnInput, type CreatePurchaseReturnInput, type ListPurchaseReturnsQuery } from "@medpharma/shared";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient } from "../../core/db.js";
import { BusinessRuleError, NotFoundError } from "../../core/errors.js";
import { nextDocumentNumber } from "../../core/numbering.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { StockService } from "../stock/stock.service.js";
import { dateOnly, m, productSelect, productsOf, q, shapeProduct, supplierOf, userLabels, warehouseOf } from "./common.js";

/**
 * Retours fournisseurs (§22) : demande motivée, approbation, expédition (le
 * stock sort en SUPPLIER_RETURN), clôture avec la référence de l'avoir.
 */

const returnSelect = {
  id: true, number: true, status: true, reason: true, notes: true, totalValue: true, creditNoteRef: true, requestedById: true, approvedById: true, approvedAt: true, shippedAt: true, rejectedReason: true, createdAt: true, updatedAt: true,
  supplier: { select: { id: true, code: true, name: true } },
  warehouse: { select: { id: true, code: true, name: true } },
  goodsReceipt: { select: { id: true, number: true } },
  items: { select: { id: true, productId: true, batchId: true, quantity: true, unitCost: true, reason: true, product: productSelect, batch: { select: { id: true, batchNumber: true, expiresAt: true, status: true } } }, orderBy: { id: "asc" as const } },
} satisfies Prisma.PurchaseReturnSelect;

type ReturnRow = Prisma.PurchaseReturnGetPayload<{ select: typeof returnSelect }>;

function shape(row: ReturnRow, names: Map<string, string>) {
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    reason: row.reason,
    notes: row.notes,
    totalValue: m(row.totalValue),
    creditNoteRef: row.creditNoteRef,
    requestedById: row.requestedById,
    requestedByName: row.requestedById ? (names.get(row.requestedById) ?? null) : null,
    approvedById: row.approvedById,
    approvedByName: row.approvedById ? (names.get(row.approvedById) ?? null) : null,
    approvedAt: row.approvedAt?.toISOString() ?? null,
    shippedAt: row.shippedAt?.toISOString() ?? null,
    rejectedReason: row.rejectedReason,
    createdAt: row.createdAt.toISOString(),
    supplier: row.supplier,
    warehouse: row.warehouse,
    goodsReceipt: row.goodsReceipt,
    items: row.items.map((i) => ({
      id: i.id,
      productId: i.productId,
      product: shapeProduct(i.product),
      batchId: i.batchId,
      batchNumber: i.batch?.batchNumber ?? null,
      batchExpiresAt: i.batch ? dateOnly(i.batch.expiresAt) : null,
      batchStatus: i.batch?.status ?? null,
      quantity: q(i.quantity),
      unitCost: m(i.unitCost),
      value: money.multiply(m(i.unitCost), q(i.quantity)),
      reason: i.reason,
    })),
  };
}

@Injectable()
export class PurchaseReturnsService {
  constructor(private readonly stock: StockService) {}

  private async load(db: DbClient, companyId: string, id: string): Promise<ReturnRow> {
    const row = await db.purchaseReturn.findFirst({ where: { id, companyId }, select: returnSelect });
    if (!row) throw new NotFoundError("Retour fournisseur");
    return row;
  }

  private async shaped(db: DbClient, row: ReturnRow) {
    return shape(row, await userLabels(db, [row.requestedById, row.approvedById]));
  }

  async list(actor: RequestActor, query: ListPurchaseReturnsQuery) {
    const where: Prisma.PurchaseReturnWhereInput = {
      companyId: actor.companyId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.supplierId ? { supplierId: query.supplierId } : {}),
      ...(query.warehouseId ? { warehouseId: query.warehouseId } : {}),
      ...(query.q ? { OR: [{ number: { contains: query.q, mode: "insensitive" } }, { reason: { contains: query.q, mode: "insensitive" } }, { supplier: { name: { contains: query.q, mode: "insensitive" } } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.purchaseReturn.findMany({ where, select: returnSelect, orderBy: { createdAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.purchaseReturn.count({ where }),
    ]);
    const names = await userLabels(prisma, rows.flatMap((r) => [r.requestedById, r.approvedById]));
    return { data: rows.map((r) => shape(r, names)), total };
  }

  async get(actor: RequestActor, id: string) {
    return this.shaped(prisma, await this.load(prisma, actor.companyId, id));
  }

  async create(actor: RequestActor, input: CreatePurchaseReturnInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const supplier = await supplierOf(tx, actor.companyId, input.supplierId);
      const warehouse = await warehouseOf(tx, actor.companyId, input.warehouseId);
      const products = await productsOf(tx, actor.companyId, input.items.map((i) => i.productId));
      if (input.goodsReceiptId) {
        const receipt = await tx.goodsReceipt.findFirst({ where: { id: input.goodsReceiptId, companyId: actor.companyId }, select: { id: true } });
        if (!receipt) throw new NotFoundError("Réception");
      }
      const items: Array<{ productId: string; batchId: string | null; quantity: string; unitCost: string; reason: string | null }> = [];
      for (const line of input.items) {
        let unitCost = m(products.get(line.productId)!.purchasePrice);
        if (line.batchId) {
          const batch = await tx.inventoryBatch.findFirst({ where: { id: line.batchId, companyId: actor.companyId }, select: { productId: true, unitCost: true, batchNumber: true, status: true } });
          if (!batch) throw new NotFoundError("Lot");
          if (batch.productId !== line.productId) throw new BusinessRuleError("Ce lot n'appartient pas à ce produit", "BUSINESS_RULE", { messageKey: "errors.batchProductMismatch" });
          if (batch.status === "DESTROYED") throw new BusinessRuleError(`Le lot ${batch.batchNumber} est détruit`, "BLOCKED_STOCK", { messageKey: "errors.batchDestroyed" });
          unitCost = m(batch.unitCost);
        }
        items.push({ productId: line.productId, batchId: line.batchId ?? null, quantity: quantity.normalize(line.quantity), unitCost, reason: line.reason ?? null });
      }
      const totalValue = money.sum(items.map((i) => money.multiply(i.unitCost, i.quantity)));
      const number = await nextDocumentNumber(tx, actor.companyId, "PURCHASE_RETURN");
      const created = await tx.purchaseReturn.create({
        data: { companyId: actor.companyId, supplierId: supplier.id, warehouseId: warehouse.id, goodsReceiptId: input.goodsReceiptId ?? null, number, status: "REQUESTED", reason: input.reason, notes: input.notes ?? null, totalValue, requestedById: actor.id, items: { create: items } },
        select: returnSelect,
      });
      await recordAudit(tx, auditor, { action: "CREATE", module: "procurement", entityType: "purchase_return", entityId: created.id, summary: `Retour fournisseur ${number} demandé (${supplier.name}, ${warehouse.name}) : ${items.length} ligne(s), valeur ${totalValue} — ${input.reason}`, after: { number, reason: input.reason, totalValue, items } });
      return this.shaped(tx, created);
    });
  }

  async approve(actor: RequestActor, id: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.companyId, id);
      if (row.status !== "REQUESTED") throw new BusinessRuleError(`Le retour ${row.number} est ${row.status}`, "BUSINESS_RULE", { messageKey: "errors.invalidStatus", messageParams: { status: row.status } });
      if (row.requestedById === actor.id && !actor.security.isSuperAdmin) throw new BusinessRuleError("Le demandeur ne peut pas approuver son propre retour", "BUSINESS_RULE", { messageKey: "errors.selfApproval" });
      const updated = await tx.purchaseReturn.update({ where: { id }, data: { status: "APPROVED", approvedById: actor.id, approvedAt: new Date() }, select: returnSelect });
      await recordAudit(tx, auditor, { action: "APPROVE", module: "procurement", entityType: "purchase_return", entityId: id, summary: `Retour fournisseur ${row.number} approuvé`, before: { status: "REQUESTED" }, after: { status: "APPROVED", approvedById: actor.id } });
      return this.shaped(tx, updated);
    });
  }

  async reject(actor: RequestActor, id: string, reason: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.companyId, id);
      if (row.status !== "REQUESTED") throw new BusinessRuleError(`Le retour ${row.number} est ${row.status}`, "BUSINESS_RULE", { messageKey: "errors.invalidStatus", messageParams: { status: row.status } });
      const updated = await tx.purchaseReturn.update({ where: { id }, data: { status: "REJECTED", rejectedReason: reason, approvedById: actor.id }, select: returnSelect });
      await recordAudit(tx, auditor, { action: "REJECT", module: "procurement", entityType: "purchase_return", entityId: id, summary: `Retour fournisseur ${row.number} rejeté : ${reason}`, before: { status: "REQUESTED" }, after: { status: "REJECTED", reason } });
      return this.shaped(tx, updated);
    });
  }

  /** Expédition au fournisseur : le stock sort, ligne par ligne, en SUPPLIER_RETURN. */
  async ship(actor: RequestActor, id: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.companyId, id);
      if (row.status !== "APPROVED") throw new BusinessRuleError(`Le retour ${row.number} est ${row.status} : seul un retour approuvé s'expédie`, "BUSINESS_RULE", { messageKey: "errors.returnNotApproved" });
      const moved: Array<{ productId: string; batchId: string | null; locationId: string | null; quantity: string; balanceAfter: string }> = [];
      for (const item of row.items) {
        // Le stock d'un lot peut être réparti sur plusieurs emplacements : on sort d'abord des lignes les mieux garnies.
        const levels = await tx.stockLevel.findMany({ where: { companyId: actor.companyId, warehouseId: row.warehouse.id, productId: item.productId, batchId: item.batchId, quantityOnHand: { gt: 0 } }, select: { locationId: true, quantityOnHand: true, quantityReserved: true }, orderBy: { quantityOnHand: "desc" } });
        let remaining = q(item.quantity);
        const slots: Array<{ locationId: string | null; quantity: string }> = [];
        for (const level of levels) {
          if (!quantity.isPositive(remaining)) break;
          const available = quantity.subtract(q(level.quantityOnHand), q(level.quantityReserved));
          if (!quantity.isPositive(available)) continue;
          const take = quantity.min(available, remaining);
          slots.push({ locationId: level.locationId, quantity: take });
          remaining = quantity.subtract(remaining, take);
        }
        if (quantity.isPositive(remaining)) slots.push({ locationId: slots.length ? slots[0]!.locationId : null, quantity: remaining });
        for (const slot of slots) {
          const result = await this.stock.applyMovement(tx, {
            companyId: actor.companyId, userId: actor.id, warehouseId: row.warehouse.id, productId: item.productId, batchId: item.batchId, locationId: slot.locationId,
            transactionType: "SUPPLIER_RETURN", quantity: quantity.subtract(quantity.zero, slot.quantity), unitCost: m(item.unitCost), referenceType: "PURCHASE_RETURN", referenceId: row.id, referenceNumber: row.number, reason: item.reason ?? row.reason,
          });
          moved.push({ productId: item.productId, batchId: item.batchId, locationId: slot.locationId, quantity: result.quantity, balanceAfter: result.balanceAfter });
        }
      }
      const updated = await tx.purchaseReturn.update({ where: { id }, data: { status: "RECEIVED", shippedAt: new Date() }, select: returnSelect });
      await recordAudit(tx, auditor, { action: "STOCK_MOVE", module: "procurement", entityType: "purchase_return", entityId: id, summary: `Retour fournisseur ${row.number} expédié à ${row.supplier.name} : ${moved.length} mouvement(s) de sortie, valeur ${m(row.totalValue)}`, before: { status: "APPROVED" }, after: { status: "RECEIVED", movements: moved } });
      return this.shaped(tx, updated);
    });
  }

  async close(actor: RequestActor, id: string, input: ClosePurchaseReturnInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.companyId, id);
      if (row.status !== "RECEIVED") throw new BusinessRuleError(`Le retour ${row.number} est ${row.status} : seul un retour expédié se clôture`, "BUSINESS_RULE", { messageKey: "errors.returnNotShipped" });
      const updated = await tx.purchaseReturn.update({ where: { id }, data: { status: "CLOSED", creditNoteRef: input.creditNoteRef, ...(input.notes !== undefined ? { notes: input.notes } : {}) }, select: returnSelect });
      await recordAudit(tx, auditor, { action: "STATUS_CHANGE", module: "procurement", entityType: "purchase_return", entityId: id, summary: `Retour fournisseur ${row.number} clôturé, avoir ${input.creditNoteRef}`, before: { status: "RECEIVED" }, after: { status: "CLOSED", creditNoteRef: input.creditNoteRef } });
      return this.shaped(tx, updated);
    });
  }

  async cancel(actor: RequestActor, id: string, reason: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.companyId, id);
      if (!["REQUESTED", "APPROVED"].includes(row.status)) throw new BusinessRuleError(`Le retour ${row.number} est ${row.status}`, "BUSINESS_RULE", { messageKey: "errors.invalidStatus", messageParams: { status: row.status } });
      const updated = await tx.purchaseReturn.update({ where: { id }, data: { status: "CANCELLED", rejectedReason: reason }, select: returnSelect });
      await recordAudit(tx, auditor, { action: "CANCEL", module: "procurement", entityType: "purchase_return", entityId: id, summary: `Retour fournisseur ${row.number} annulé : ${reason}`, before: { status: row.status }, after: { status: "CANCELLED", reason } });
      return this.shaped(tx, updated);
    });
  }
}
