import { Injectable } from "@nestjs/common";
import { money, quantity, type CreateSalesReturnInput, type ListSalesReturnsQuery, type ReceiveSalesReturnInput, type SalesReturnQcInput } from "@medpharma/shared";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient, type TxClient } from "../../core/db.js";
import { BusinessRuleError, ForbiddenError, NotFoundError } from "../../core/errors.js";
import { nextDocumentNumber } from "../../core/numbering.js";
import { hasPermission } from "../../core/permissions.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { daysUntil } from "../stock/fefo.js";
import { StockService } from "../stock/stock.service.js";
import { CreditNotesService, shapeCreditNote } from "./credit-notes.service.js";
import { customerOf, dateOnly, invalidStatus, isoDate, isoDateTime, m, pct, productOf, q, warehouseOf } from "./sales-shared.js";

/**
 * Retours clients (§22). Une marchandise qui revient n'est jamais remise
 * automatiquement en stock vendable : à la réception, chaque ligne devient un
 * NOUVEAU lot de retour en QUARANTAINE, quel que soit le paramètre des
 * réceptions, puis le contrôle qualité libère ou bloque ligne par ligne. Un
 * état DAMAGED ou EXPIRED force le blocage.
 */

const returnSelect = {
  id: true, number: true, status: true, reason: true, notes: true, totalValue: true, requestedById: true, approvedById: true, approvedAt: true, rejectedReason: true, receivedById: true, receivedAt: true, qcById: true, qcAt: true, qcNotes: true, invoiceId: true, salesOrderId: true, deliveryId: true, createdAt: true, updatedAt: true,
  customer: { select: { id: true, code: true, name: true, salesRepId: true } },
  warehouse: { select: { id: true, code: true, name: true } },
  invoice: { select: { id: true, number: true } },
  salesOrder: { select: { id: true, number: true } },
  delivery: { select: { id: true, number: true } },
  creditNotes: { select: { id: true, number: true, status: true, total: true } },
  items: {
    select: {
      id: true, productId: true, batchId: true, returnBatchId: true, quantity: true, unitPrice: true, condition: true, qcResult: true, notes: true,
      product: { select: { code: true, name: true, unit: { select: { symbol: true } } } },
      batch: { select: { batchNumber: true, expiresAt: true } },
      returnBatch: { select: { batchNumber: true, expiresAt: true, status: true } },
    },
    orderBy: { id: "asc" },
  },
} satisfies Prisma.SalesReturnSelect;

type ReturnRow = Prisma.SalesReturnGetPayload<{ select: typeof returnSelect }>;

export function shapeReturn(row: ReturnRow) {
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    reason: row.reason,
    notes: row.notes,
    totalValue: m(row.totalValue),
    requestedById: row.requestedById,
    approvedById: row.approvedById,
    approvedAt: isoDateTime(row.approvedAt),
    rejectedReason: row.rejectedReason,
    receivedById: row.receivedById,
    receivedAt: isoDateTime(row.receivedAt),
    qcById: row.qcById,
    qcAt: isoDateTime(row.qcAt),
    qcNotes: row.qcNotes,
    customer: row.customer,
    warehouse: row.warehouse,
    invoice: row.invoice,
    salesOrder: row.salesOrder,
    delivery: row.delivery,
    creditNotes: row.creditNotes.map((c) => ({ ...c, total: m(c.total) })),
    createdAt: row.createdAt.toISOString(),
    items: row.items.map((i) => ({
      id: i.id,
      productId: i.productId,
      productCode: i.product.code,
      productName: i.product.name,
      unitSymbol: i.product.unit?.symbol ?? null,
      batchId: i.batchId,
      batchNumber: i.batch?.batchNumber ?? null,
      batchExpiresAt: isoDate(i.batch?.expiresAt),
      returnBatchId: i.returnBatchId,
      returnBatchNumber: i.returnBatch?.batchNumber ?? null,
      returnBatchStatus: i.returnBatch?.status ?? null,
      quantity: q(i.quantity),
      unitPrice: m(i.unitPrice),
      lineValue: money.multiply(m(i.unitPrice), q(i.quantity)),
      condition: i.condition,
      qcResult: i.qcResult,
      notes: i.notes,
    })),
  };
}

@Injectable()
export class SalesReturnsService {
  constructor(
    private readonly stock: StockService,
    private readonly creditNotes: CreditNotesService,
  ) {}

  private async load(db: DbClient, actor: RequestActor, id: string): Promise<ReturnRow> {
    const row = await db.salesReturn.findFirst({ where: { id, companyId: actor.companyId }, select: returnSelect });
    if (!row) throw new NotFoundError("Retour client");
    return row;
  }

  async list(actor: RequestActor, query: ListSalesReturnsQuery) {
    const where: Prisma.SalesReturnWhereInput = {
      companyId: actor.companyId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.customerId ? { customerId: query.customerId } : {}),
      ...(query.warehouseId ? { warehouseId: query.warehouseId } : {}),
      ...(query.from || query.to ? { createdAt: { ...(query.from ? { gte: dateOnly(query.from) } : {}), ...(query.to ? { lt: dateOnly(query.to) } : {}) } } : {}),
      ...(query.q ? { OR: [{ number: { contains: query.q, mode: "insensitive" } }, { reason: { contains: query.q, mode: "insensitive" } }, { customer: { name: { contains: query.q, mode: "insensitive" } } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.salesReturn.findMany({ where, select: returnSelect, orderBy: { createdAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.salesReturn.count({ where }),
    ]);
    return { data: rows.map(shapeReturn), total };
  }

  async get(actor: RequestActor, id: string) {
    return shapeReturn(await this.load(prisma, actor, id));
  }

  async create(actor: RequestActor, input: CreateSalesReturnInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const customer = await customerOf(tx, actor, input.customerId);
      const warehouse = await warehouseOf(tx, actor.companyId, input.warehouseId);
      const invoice = input.invoiceId ? await tx.invoice.findFirst({ where: { id: input.invoiceId, companyId: actor.companyId, customerId: customer.id }, select: { id: true, items: { select: { productId: true, unitPrice: true, discountPercent: true } } } }) : null;
      if (input.invoiceId && !invoice) throw new NotFoundError("Facture");
      if (input.salesOrderId && !(await tx.salesOrder.findFirst({ where: { id: input.salesOrderId, companyId: actor.companyId, customerId: customer.id }, select: { id: true } }))) throw new NotFoundError("Commande");
      if (input.deliveryId && !(await tx.delivery.findFirst({ where: { id: input.deliveryId, companyId: actor.companyId, customerId: customer.id }, select: { id: true } }))) throw new NotFoundError("Livraison");

      const items: Array<{ productId: string; batchId: string | null; quantity: string; unitPrice: string; condition: string; notes: string | null }> = [];
      for (const line of input.items) {
        const product = await productOf(tx, actor.companyId, line.productId);
        if (line.batchId) {
          const batch = await tx.inventoryBatch.findFirst({ where: { id: line.batchId, companyId: actor.companyId }, select: { productId: true, batchNumber: true } });
          if (!batch) throw new NotFoundError("Lot");
          if (batch.productId !== product.id) throw new BusinessRuleError(`Le lot ${batch.batchNumber} n'appartient pas à ce produit`, "BUSINESS_RULE", { messageKey: "errors.batchProductMismatch" });
        }
        // Prix : celui de la facture d'origine (net de remise), sinon le prix de vente du produit.
        const invoiced = invoice?.items.find((i) => i.productId === product.id);
        const unitPrice = line.unitPrice !== undefined ? money.normalize(line.unitPrice) : invoiced ? money.subtract(m(invoiced.unitPrice), money.percentage(m(invoiced.unitPrice), pct(invoiced.discountPercent))) : m(product.salePrice);
        items.push({ productId: product.id, batchId: line.batchId ?? null, quantity: quantity.normalize(line.quantity), unitPrice, condition: line.condition, notes: line.notes ?? null });
      }
      const totalValue = money.sum(items.map((i) => money.multiply(i.unitPrice, i.quantity)));
      const number = await nextDocumentNumber(tx, actor.companyId, "SALES_RETURN");
      const created = await tx.salesReturn.create({
        data: {
          companyId: actor.companyId, customerId: customer.id, warehouseId: warehouse.id, invoiceId: invoice?.id ?? null, salesOrderId: input.salesOrderId ?? null, deliveryId: input.deliveryId ?? null,
          number, status: "REQUESTED", reason: input.reason, notes: input.notes ?? null, totalValue, requestedById: actor.id,
          items: { create: items },
        },
        select: returnSelect,
      });
      await recordAudit(tx, auditor, { action: "CREATE", module: "sales", entityType: "sales_return", entityId: created.id, summary: `Retour ${number} demandé pour ${customer.name} : ${items.length} ligne(s), valeur ${totalValue} — ${input.reason}`, after: { number, customerId: customer.id, warehouseId: warehouse.id, totalValue, reason: input.reason, items } });
      return shapeReturn(created);
    });
  }

  async approve(actor: RequestActor, id: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor, id);
      if (row.status !== "REQUESTED") throw invalidStatus("Le retour", row.number, row.status, "errors.invalidReturnStatus");
      const after = await tx.salesReturn.update({ where: { id }, data: { status: "APPROVED", approvedById: actor.id, approvedAt: new Date() }, select: returnSelect });
      await recordAudit(tx, auditor, { action: "APPROVE", module: "sales", entityType: "sales_return", entityId: id, summary: `Retour ${row.number} approuvé`, before: { status: row.status }, after: { status: "APPROVED" } });
      return shapeReturn(after);
    });
  }

  async reject(actor: RequestActor, id: string, reason: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor, id);
      if (row.status !== "REQUESTED") throw invalidStatus("Le retour", row.number, row.status, "errors.invalidReturnStatus");
      const after = await tx.salesReturn.update({ where: { id }, data: { status: "REJECTED", approvedById: actor.id, approvedAt: new Date(), rejectedReason: reason }, select: returnSelect });
      await recordAudit(tx, auditor, { action: "REJECT", module: "sales", entityType: "sales_return", entityId: id, summary: `Retour ${row.number} rejeté — ${reason}`, before: { status: row.status }, after: { status: "REJECTED", reason } });
      return shapeReturn(after);
    });
  }

  async cancel(actor: RequestActor, id: string, reason: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor, id);
      if (!["REQUESTED", "APPROVED"].includes(row.status)) throw invalidStatus("Le retour", row.number, row.status, "errors.invalidReturnStatus");
      const after = await tx.salesReturn.update({ where: { id }, data: { status: "CANCELLED", rejectedReason: reason }, select: returnSelect });
      await recordAudit(tx, auditor, { action: "CANCEL", module: "sales", entityType: "sales_return", entityId: id, summary: `Retour ${row.number} annulé — ${reason}`, before: { status: row.status }, after: { status: "CANCELLED", reason } });
      return shapeReturn(after);
    });
  }

  /** `<lot d'origine>-RET-<n>` : n est le prochain rang libre pour ce produit. */
  private async nextReturnBatchNumber(tx: TxClient, companyId: string, productId: string, origin: string | null): Promise<string> {
    const base = `${origin ?? "RETOUR"}-RET-`;
    const existing = await tx.inventoryBatch.count({ where: { companyId, productId, batchNumber: { startsWith: base } } });
    return `${base}${existing + 1}`;
  }

  /**
   * Réception (§22) : un lot de retour par ligne, en QUARANTAINE d'office,
   * et un mouvement CUSTOMER_RETURN positif dans l'entrepôt du retour.
   */
  async receive(actor: RequestActor, id: string, input: ReceiveSalesReturnInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor, id);
      if (row.status !== "APPROVED") throw invalidStatus("Le retour", row.number, row.status, "errors.invalidReturnStatus");
      const overrides = new Map(input.items.map((i) => [i.itemId, i]));
      const created: Array<{ product: string; batch: string; quantity: string; status: string }> = [];
      for (const item of row.items) {
        const override = overrides.get(item.id);
        const qty = override?.quantity ? quantity.normalize(override.quantity) : q(item.quantity);
        if (quantity.compare(qty, q(item.quantity)) > 0) throw new BusinessRuleError(`Quantité reçue supérieure à la quantité retournée pour ${item.product.name}`, "BUSINESS_RULE", { messageKey: "errors.receivedExceedsReturned" });
        const origin = item.batchId ? await tx.inventoryBatch.findFirst({ where: { id: item.batchId }, select: { batchNumber: true, expiresAt: true, manufacturedAt: true, unitCost: true, supplierId: true, manufacturerId: true } }) : null;
        const expiresAt = override?.expiresAt ?? (origin ? isoDate(origin.expiresAt)! : null);
        if (!expiresAt) throw new BusinessRuleError(`La ligne ${item.product.name} n'a pas de lot d'origine : indiquez la date d'expiration`, "BUSINESS_RULE", { messageKey: "errors.returnExpiryRequired", messageParams: { product: item.product.name } });
        const product = await productOf(tx, actor.companyId, item.productId);
        const batchNumber = override?.returnBatchNumber?.trim() || (await this.nextReturnBatchNumber(tx, actor.companyId, item.productId, origin?.batchNumber ?? null));
        const unitCost = origin ? m(origin.unitCost) : m(product.purchasePrice);
        const batchInput = {
          companyId: actor.companyId, userId: actor.id, productId: item.productId, batchNumber, expiresAt, manufacturedAt: origin ? isoDate(origin.manufacturedAt) : null,
          supplierId: origin?.supplierId ?? null, manufacturerId: origin?.manufacturerId ?? null, unitCost, receivedQuantity: qty,
          sourceType: "SALES_RETURN", sourceId: row.id, status: "QUARANTINE" as const, qualityNotes: `Retour client ${row.number} — état ${item.condition}${item.notes ? ` : ${item.notes}` : ""}`,
        };
        let batchId: string;
        if (daysUntil(dateOnly(expiresAt)) > 0) {
          batchId = (await this.stock.createBatch(tx, batchInput, auditor)).id;
        } else {
          // Marchandise déjà périmée : le service refuse une expiration passée, mais le retour doit être tracé. Lot créé en quarantaine, hors de toute vente.
          const duplicate = await tx.inventoryBatch.findFirst({ where: { companyId: actor.companyId, productId: item.productId, batchNumber }, select: { id: true } });
          if (duplicate) throw new BusinessRuleError(`Le lot ${batchNumber} existe déjà`, "DUPLICATE", { messageKey: "errors.batchExists", messageParams: { batch: batchNumber } });
          const expired = await tx.inventoryBatch.create({
            data: {
              companyId: actor.companyId, productId: item.productId, supplierId: batchInput.supplierId, manufacturerId: batchInput.manufacturerId, batchNumber, manufacturedAt: batchInput.manufacturedAt ? dateOnly(batchInput.manufacturedAt) : null,
              expiresAt: dateOnly(expiresAt), receivedAt: new Date(), receivedQuantity: qty, unitCost, status: "QUARANTINE", qualityNotes: batchInput.qualityNotes, sourceType: "SALES_RETURN", sourceId: row.id, createdById: actor.id,
            },
            select: { id: true },
          });
          batchId = expired.id;
          await recordAudit(tx, auditor, { action: "CREATE", module: "stock", entityType: "batch", entityId: batchId, summary: `Lot de retour ${batchNumber} créé en quarantaine pour ${product.code} ${product.name} (déjà expiré le ${expiresAt})`, after: { batchNumber, productId: item.productId, expiresAt, status: "QUARANTINE" } });
        }
        await this.stock.applyMovement(tx, {
          companyId: actor.companyId, userId: actor.id, warehouseId: row.warehouse.id, productId: item.productId, batchId,
          transactionType: "CUSTOMER_RETURN", quantity: qty, unitCost, referenceType: "SALES_RETURN", referenceId: row.id, referenceNumber: row.number, reason: row.reason,
        });
        await tx.salesReturnItem.update({ where: { id: item.id }, data: { returnBatchId: batchId, quantity: qty } });
        created.push({ product: product.code, batch: batchNumber, quantity: qty, status: "QUARANTINE" });
      }
      const after = await tx.salesReturn.update({
        where: { id },
        data: { status: "QUARANTINE", receivedById: actor.id, receivedAt: new Date(), notes: input.notes ? [row.notes, input.notes].filter(Boolean).join("\n") : row.notes, totalValue: money.sum(row.items.map((i) => money.multiply(m(i.unitPrice), overrides.get(i.id)?.quantity ?? q(i.quantity)))) },
        select: returnSelect,
      });
      await recordAudit(tx, auditor, { action: "STOCK_MOVE", module: "sales", entityType: "sales_return", entityId: id, summary: `Retour ${row.number} réceptionné : ${created.length} lot(s) de retour en quarantaine`, before: { status: row.status }, after: { status: "QUARANTINE", batches: created } });
      return shapeReturn(after);
    });
  }

  /** Contrôle qualité ligne par ligne ; DAMAGED et EXPIRED sont bloqués quoi qu'on demande. */
  async qualityControl(actor: RequestActor, id: string, input: SalesReturnQcInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor, id);
      if (!["QUARANTINE", "QUALITY_CONTROL"].includes(row.status)) throw invalidStatus("Le retour", row.number, row.status, "errors.invalidReturnStatus");
      const decisions: Array<{ product: string; batch: string | null; requested: string; result: string; reason: string | null }> = [];
      for (const decision of input.items) {
        const item = row.items.find((i) => i.id === decision.itemId);
        if (!item) throw new NotFoundError("Ligne de retour");
        if (!item.returnBatchId) throw new BusinessRuleError(`La ligne ${item.product.name} n'a pas été réceptionnée`, "BUSINESS_RULE", { messageKey: "errors.returnLineNotReceived" });
        if (item.qcResult !== "PENDING") continue;
        const forced = item.condition !== "GOOD";
        const result = forced ? "BLOCKED" : decision.result;
        const permission = result === "RELEASED" ? "sales_returns.release" : "sales_returns.block";
        if (!hasPermission(actor.security, permission)) throw new ForbiddenError(`Le contrôle qualité d'un retour exige ${permission}`);
        const reason = decision.reason?.trim() || (forced ? `Retour ${row.number} : état ${item.condition}` : `Retour ${row.number} : contrôle qualité`);
        const stockActor = { companyId: actor.companyId, userId: actor.id };
        const batch = await tx.inventoryBatch.findUnique({ where: { id: item.returnBatchId }, select: { status: true } });
        if (batch?.status === "QUARANTINE") await this.stock.setBatchStatus(tx, stockActor, item.returnBatchId, "QUALITY_CONTROL", { notes: input.notes ?? null }, auditor);
        await this.stock.setBatchStatus(tx, stockActor, item.returnBatchId, result, { reason, notes: input.notes ?? null }, auditor);
        await tx.salesReturnItem.update({ where: { id: item.id }, data: { qcResult: result, notes: result === "BLOCKED" && !forced ? [item.notes, reason].filter(Boolean).join(" — ") : item.notes } });
        decisions.push({ product: item.product.code, batch: item.returnBatch?.batchNumber ?? null, requested: decision.result, result, reason });
      }
      const items = await tx.salesReturnItem.findMany({ where: { returnId: id }, select: { qcResult: true } });
      const pending = items.some((i) => i.qcResult === "PENDING");
      const status = pending ? "QUALITY_CONTROL" : items.some((i) => i.qcResult === "RELEASED") ? "RELEASED" : "BLOCKED";
      const after = await tx.salesReturn.update({ where: { id }, data: { status, qcById: actor.id, qcAt: new Date(), qcNotes: input.notes ?? row.qcNotes }, select: returnSelect });
      await recordAudit(tx, auditor, { action: "STATUS_CHANGE", module: "sales", entityType: "sales_return", entityId: id, summary: `Retour ${row.number} : contrôle qualité, ${decisions.filter((d) => d.result === "RELEASED").length} libérée(s), ${decisions.filter((d) => d.result === "BLOCKED").length} bloquée(s) → ${status}`, before: { status: row.status }, after: { status, decisions } });
      return shapeReturn(after);
    });
  }

  async close(actor: RequestActor, id: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor, id);
      if (!["RELEASED", "BLOCKED"].includes(row.status)) throw invalidStatus("Le retour", row.number, row.status, "errors.invalidReturnStatus");
      const after = await tx.salesReturn.update({ where: { id }, data: { status: "CLOSED" }, select: returnSelect });
      await recordAudit(tx, auditor, { action: "STATUS_CHANGE", module: "sales", entityType: "sales_return", entityId: id, summary: `Retour ${row.number} clôturé`, before: { status: row.status }, after: { status: "CLOSED" } });
      return shapeReturn(after);
    });
  }

  /** Un avoir ISSUED pour la valeur des lignes réceptionnées, lié au retour et à sa facture d'origine. */
  async generateCreditNote(actor: RequestActor, id: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor, id);
      if (!["QUARANTINE", "QUALITY_CONTROL", "RELEASED", "BLOCKED", "CLOSED"].includes(row.status)) throw invalidStatus("Le retour", row.number, row.status, "errors.invalidReturnStatus");
      if (row.creditNotes.some((c) => c.status !== "CANCELLED")) throw new BusinessRuleError(`Le retour ${row.number} a déjà un avoir`, "BUSINESS_RULE", { messageKey: "errors.returnAlreadyCredited" });
      const received = row.items.filter((i) => i.returnBatchId);
      if (received.length === 0) throw new BusinessRuleError("Aucune ligne réceptionnée à créditer", "BUSINESS_RULE", { messageKey: "errors.returnNothingToCredit" });
      const note = await this.creditNotes.createInTx(tx, actor, {
        customerId: row.customer.id, invoiceId: row.invoiceId, salesReturnId: row.id, reason: `Retour ${row.number} — ${row.reason}`, notes: null, issue: true,
        lines: received.map((i) => ({ productId: i.productId, description: `${i.product.name}${i.returnBatch ? ` (lot ${i.returnBatch.batchNumber})` : ""}`, quantity: q(i.quantity), unitPrice: m(i.unitPrice) })),
      }, auditor);
      return shapeCreditNote(note);
    });
  }
}
