import { Injectable } from "@nestjs/common";
import { money, quantity, type CreatePurchaseOrderInput, type ListPurchaseOrdersQuery, type PurchaseOrderItemInput, type UpdatePurchaseOrderInput, formatMoney } from "@technova/shared";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import { assertBranchAccess, assertWarehouseAccess, warehouseBranchWhere } from "../../core/branches.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient } from "../../core/db.js";
import { BusinessRuleError, NotFoundError } from "../../core/errors.js";
import { nextDocumentNumber } from "../../core/numbering.js";
import { hasPermission } from "../../core/permissions.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { SettingsService } from "../settings/settings.service.js";
import { companyCurrency, dateOnly, m, productSelect, productsOf, q, rate, resolveRate, shapeProduct, supplierOf, toDate, userLabels, warehouseOf } from "./common.js";

/**
 * Bons de commande fournisseur. Les montants vivent dans la devise de la
 * commande (en général celle de la pharmacie) ; le taux appliqué et le total
 * converti sont conservés pour que la valorisation du stock ne bouge jamais.
 */

const orderSelect = {
  id: true, number: true, status: true, orderDate: true, expectedAt: true, supplierReference: true, paymentTermDays: true, currency: true, exchangeRate: true,
  subtotal: true, discountTotal: true, taxTotal: true, total: true, totalBase: true, notes: true, createdById: true, approvedById: true, approvedAt: true, financeApprovedById: true, financeApprovedAt: true, sentAt: true, closedAt: true, cancelledAt: true, cancelReason: true, createdAt: true, updatedAt: true,
  supplier: { select: { id: true, code: true, name: true, currency: true, paymentTermDays: true, address: true, city: true, country: true, phone: true, email: true, contactName: true } },
  warehouse: { select: { id: true, code: true, name: true, address: true, branchId: true } },
  items: { select: { id: true, productId: true, quantity: true, receivedQuantity: true, unitPrice: true, discountPercent: true, taxRatePercent: true, lineTotal: true, notes: true, product: productSelect }, orderBy: { id: "asc" as const } },
  receipts: { select: { id: true, number: true, status: true, receivedAt: true } },
} satisfies Prisma.PurchaseOrderSelect;

type OrderRow = Prisma.PurchaseOrderGetPayload<{ select: typeof orderSelect }>;

/** Les statuts qu'une réception peut encore servir. */
export const RECEIVABLE_ORDER_STATUSES = ["SENT", "PARTIALLY_RECEIVED"] as const;
export const OPEN_ORDER_STATUSES = ["DRAFT", "PENDING_APPROVAL", "APPROVED", "SENT", "PARTIALLY_RECEIVED"] as const;

interface ComputedLine {
  productId: string;
  quantity: string;
  unitPrice: string;
  discountPercent: string;
  taxRatePercent: string;
  gross: string;
  discount: string;
  net: string;
  tax: string;
  lineTotal: string;
  notes: string | null;
}

/** Une ligne : brut, remise, net, taxe, total — tout en devise de commande, arrondi à chaque étape. */
export function computeLine(input: { productId: string; quantity: string; unitPrice: string; discountPercent?: string; taxRatePercent?: string; notes?: string | null }): ComputedLine {
  const qty = quantity.normalize(input.quantity);
  const unitPrice = money.normalize(input.unitPrice);
  const discountPercent = money.normalize(input.discountPercent ?? "0");
  const taxRatePercent = money.normalize(input.taxRatePercent ?? "0");
  const gross = money.multiply(unitPrice, qty);
  const discount = money.percentage(gross, discountPercent);
  const net = money.subtract(gross, discount);
  const tax = money.percentage(net, taxRatePercent);
  return { productId: input.productId, quantity: qty, unitPrice, discountPercent, taxRatePercent, gross, discount, net, tax, lineTotal: money.add(net, tax), notes: input.notes ?? null };
}

export function computeTotals(lines: ComputedLine[], exchangeRate: string) {
  const subtotal = money.sum(lines.map((l) => l.gross));
  const discountTotal = money.sum(lines.map((l) => l.discount));
  const taxTotal = money.sum(lines.map((l) => l.tax));
  const total = money.sum(lines.map((l) => l.lineTotal));
  return { subtotal, discountTotal, taxTotal, total, totalBase: money.convert(total, exchangeRate) };
}

/** Prix unitaire net de remise, converti dans la devise de la société : c'est le coût qui entre en stock. */
export function unitCostBase(item: { unitPrice: Prisma.Decimal | string; discountPercent: Prisma.Decimal | string }, exchangeRate: string): string {
  const unit = m(item.unitPrice);
  const net = money.subtract(unit, money.percentage(unit, m(item.discountPercent)));
  return money.convert(net, exchangeRate);
}

function shape(row: OrderRow, baseCurrency: string, names: Map<string, string>) {
  const exchangeRate = rate(row.exchangeRate);
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    orderDate: dateOnly(row.orderDate),
    expectedAt: dateOnly(row.expectedAt),
    supplierReference: row.supplierReference,
    paymentTermDays: row.paymentTermDays,
    currency: row.currency,
    exchangeRate,
    baseCurrency,
    subtotal: m(row.subtotal),
    discountTotal: m(row.discountTotal),
    taxTotal: m(row.taxTotal),
    total: m(row.total),
    totalBase: m(row.totalBase),
    notes: row.notes,
    createdById: row.createdById,
    createdByName: row.createdById ? (names.get(row.createdById) ?? null) : null,
    approvedById: row.approvedById,
    approvedByName: row.approvedById ? (names.get(row.approvedById) ?? null) : null,
    approvedAt: row.approvedAt?.toISOString() ?? null,
    financeApprovedById: row.financeApprovedById,
    financeApprovedByName: row.financeApprovedById ? (names.get(row.financeApprovedById) ?? null) : null,
    financeApprovedAt: row.financeApprovedAt?.toISOString() ?? null,
    sentAt: row.sentAt?.toISOString() ?? null,
    closedAt: row.closedAt?.toISOString() ?? null,
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
    cancelReason: row.cancelReason,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    supplier: row.supplier,
    warehouse: row.warehouse,
    receipts: row.receipts.map((r) => ({ ...r, receivedAt: r.receivedAt?.toISOString() ?? null })),
    items: row.items.map((i) => {
      const line = computeLine({ productId: i.productId, quantity: q(i.quantity), unitPrice: m(i.unitPrice), discountPercent: m(i.discountPercent), taxRatePercent: m(i.taxRatePercent) });
      return {
        id: i.id,
        productId: i.productId,
        product: shapeProduct(i.product),
        quantity: q(i.quantity),
        receivedQuantity: q(i.receivedQuantity),
        remainingQuantity: quantity.subtract(q(i.quantity), q(i.receivedQuantity)),
        unitPrice: m(i.unitPrice),
        discountPercent: m(i.discountPercent),
        taxRatePercent: m(i.taxRatePercent),
        discount: line.discount,
        tax: line.tax,
        lineTotal: m(i.lineTotal),
        unitCostBase: unitCostBase(i, exchangeRate),
        notes: i.notes,
      };
    }),
  };
}

export type PurchaseOrderView = ReturnType<typeof shape>;

@Injectable()
export class PurchaseOrdersService {
  constructor(
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
  ) {}

  private async load(db: DbClient, tenantId: string, id: string): Promise<OrderRow> {
    const row = await db.purchaseOrder.findFirst({ where: { id, tenantId }, select: orderSelect });
    if (!row) throw new NotFoundError("Bon de commande");
    return row;
  }

  private async shaped(db: DbClient, tenantId: string, row: OrderRow) {
    return shape(row, await companyCurrency(db, tenantId), await userLabels(db, [row.createdById, row.approvedById, row.financeApprovedById]));
  }

  async list(actor: RequestActor, query: ListPurchaseOrdersQuery) {
    const where: Prisma.PurchaseOrderWhereInput = {
      tenantId: actor.tenantId,
      ...warehouseBranchWhere(actor, query.branchId),
      ...(query.status ? { status: query.status } : query.receivable ? { status: { in: [...RECEIVABLE_ORDER_STATUSES] } } : {}),
      ...(query.supplierId ? { supplierId: query.supplierId } : {}),
      ...(query.warehouseId ? { warehouseId: query.warehouseId } : {}),
      ...(query.from || query.to ? { orderDate: { ...(query.from ? { gte: toDate(query.from)! } : {}), ...(query.to ? { lte: toDate(query.to)! } : {}) } } : {}),
      ...(query.q ? { OR: [{ number: { contains: query.q, mode: "insensitive" } }, { supplierReference: { contains: query.q, mode: "insensitive" } }, { supplier: { name: { contains: query.q, mode: "insensitive" } } }] } : {}),
    };
    const [rows, total, base] = await Promise.all([
      prisma.purchaseOrder.findMany({ where, select: orderSelect, orderBy: { createdAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.purchaseOrder.count({ where }),
      companyCurrency(prisma, actor.tenantId),
    ]);
    const names = await userLabels(prisma, rows.flatMap((r) => [r.createdById, r.approvedById, r.financeApprovedById]));
    return { data: rows.map((r) => shape(r, base, names)), total };
  }

  async get(actor: RequestActor, id: string) {
    const row = await this.load(prisma, actor.tenantId, id);
    assertBranchAccess(actor, row.warehouse.branchId);
    return this.shaped(prisma, actor.tenantId, row);
  }

  /** Les données complètes pour l'impression : la commande, la société et ses coordonnées. */
  async document(actor: RequestActor, id: string, auditor: AuditActor) {
    const order = await this.get(actor, id);
    const company = await prisma.tenant.findUnique({ where: { id: actor.tenantId }, select: { name: true, legalName: true, address: true, city: true, country: true, phone: true, email: true, taxNumber: true, registrationNumber: true, logoUrl: true, currency: true } });
    const footer = (await prisma.tenant.findUnique({ where: { id: actor.tenantId }, select: { invoiceFooter: true } }))?.invoiceFooter ?? "";
    await transaction((tx) => recordAudit(tx, auditor, { action: "PRINT", module: "procurement", entityType: "purchase_order", entityId: id, summary: `Bon de commande ${order.number} imprimé` }));
    return { order, company, footer, printedAt: new Date().toISOString(), printedBy: actor.fullName };
  }

  private async linesFrom(tx: DbClient, actor: RequestActor, input: CreatePurchaseOrderInput) {
    const lines = input.items.map((i: PurchaseOrderItemInput) => computeLine(i));
    if (lines.length === 0) throw new BusinessRuleError("Un bon de commande exige au moins une ligne", "BUSINESS_RULE", { messageKey: "errors.noLines" });
    await productsOf(tx, actor.tenantId, lines.map((l) => l.productId));
    return { lines, currency: input.currency, exchangeRate: input.exchangeRate ? rate(input.exchangeRate) : null };
  }

  async create(actor: RequestActor, input: CreatePurchaseOrderInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const supplier = await supplierOf(tx, actor.tenantId, input.supplierId);
      await assertWarehouseAccess(tx, actor, input.warehouseId);
      await warehouseOf(tx, actor.tenantId, input.warehouseId);
      const { lines, ...source } = await this.linesFrom(tx, actor, input);
      const currency = source.currency ?? supplier.currency;
      const exchangeRate = await resolveRate(tx, actor.tenantId, currency, source.exchangeRate, input.orderDate);
      const totals = computeTotals(lines, exchangeRate);
      const number = await nextDocumentNumber(tx, actor.tenantId, "PURCHASE_ORDER");
      const created = await tx.purchaseOrder.create({
        data: {
          tenantId: actor.tenantId, supplierId: supplier.id, warehouseId: input.warehouseId,
          number, status: "DRAFT", orderDate: toDate(input.orderDate) ?? new Date(), expectedAt: toDate(input.expectedAt), supplierReference: input.supplierReference ?? null,
          paymentTermDays: input.paymentTermDays ?? supplier.paymentTermDays, currency, exchangeRate, ...totals, notes: input.notes ?? null, createdById: actor.id,
          items: { create: lines.map((l) => ({ productId: l.productId, quantity: l.quantity, unitPrice: l.unitPrice, discountPercent: l.discountPercent, taxRatePercent: l.taxRatePercent, lineTotal: l.lineTotal, notes: l.notes })) },
        },
        select: orderSelect,
      });
      await recordAudit(tx, auditor, { action: "CREATE", module: "procurement", entityType: "purchase_order", entityId: created.id, summary: `Bon de commande ${number} créé pour ${supplier.name} : ${totals.total} ${currency} (taux ${exchangeRate}, base ${totals.totalBase})`, after: { number, supplierId: supplier.id, currency, exchangeRate, ...totals, lines: lines.length } });
      return this.shaped(tx, actor.tenantId, created);
    });
  }

  async update(actor: RequestActor, id: string, input: UpdatePurchaseOrderInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.tenantId, id);
      if (row.status !== "DRAFT") throw new BusinessRuleError(`Le bon de commande ${row.number} n'est plus un brouillon`, "BUSINESS_RULE", { messageKey: "errors.notDraft" });
      const supplier = input.supplierId ? await supplierOf(tx, actor.tenantId, input.supplierId) : null;
      if (input.warehouseId) {
        await assertWarehouseAccess(tx, actor, input.warehouseId);
        await warehouseOf(tx, actor.tenantId, input.warehouseId);
      }
      const lines = input.items ? input.items.map((i) => computeLine(i)) : row.items.map((i) => computeLine({ productId: i.productId, quantity: q(i.quantity), unitPrice: m(i.unitPrice), discountPercent: m(i.discountPercent), taxRatePercent: m(i.taxRatePercent), notes: i.notes }));
      if (input.items) await productsOf(tx, actor.tenantId, lines.map((l) => l.productId));
      const currency = input.currency ?? row.currency;
      const exchangeRate = input.exchangeRate ? rate(input.exchangeRate) : currency === row.currency ? rate(row.exchangeRate) : await resolveRate(tx, actor.tenantId, currency, null, input.orderDate ?? dateOnly(row.orderDate) ?? undefined);
      const totals = computeTotals(lines, exchangeRate);
      const updated = await tx.purchaseOrder.update({
        where: { id },
        data: {
          ...(supplier ? { supplierId: supplier.id } : {}),
          ...(input.warehouseId ? { warehouseId: input.warehouseId } : {}),
          ...(input.orderDate ? { orderDate: toDate(input.orderDate)! } : {}),
          ...(input.expectedAt !== undefined ? { expectedAt: toDate(input.expectedAt) } : {}),
          ...(input.supplierReference !== undefined ? { supplierReference: input.supplierReference } : {}),
          ...(input.paymentTermDays !== undefined ? { paymentTermDays: input.paymentTermDays } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
          currency, exchangeRate, ...totals,
          ...(input.items ? { items: { deleteMany: {}, create: lines.map((l) => ({ productId: l.productId, quantity: l.quantity, unitPrice: l.unitPrice, discountPercent: l.discountPercent, taxRatePercent: l.taxRatePercent, lineTotal: l.lineTotal, notes: l.notes })) } } : {}),
        },
        select: orderSelect,
      });
      await recordAudit(tx, auditor, { action: "UPDATE", module: "procurement", entityType: "purchase_order", entityId: id, summary: `Bon de commande ${row.number} modifié : total ${totals.total} ${currency}`, before: { total: m(row.total), currency: row.currency, exchangeRate: rate(row.exchangeRate) }, after: { ...totals, currency, exchangeRate } });
      return this.shaped(tx, actor.tenantId, updated);
    });
  }

  /** Soumission : approuvée d'office sous le seuil par un approbateur, sinon en attente de la finance. */
  async submit(actor: RequestActor, id: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.tenantId, id);
      if (row.status !== "DRAFT") throw new BusinessRuleError(`Le bon de commande ${row.number} est ${row.status}`, "BUSINESS_RULE", { messageKey: "errors.invalidStatus", messageParams: { status: row.status } });
      if (row.items.length === 0) throw new BusinessRuleError("Un bon de commande sans ligne ne peut pas être soumis", "BUSINESS_RULE", { messageKey: "errors.noLines" });
      const threshold = await this.settings.getMoney(tx, actor.tenantId, "procurement.orderApprovalThreshold");
      const underThreshold = !money.greaterThan(m(row.totalBase), threshold);
      const autoApprove = underThreshold && hasPermission(actor.security, "purchase_orders.approve");
      const updated = await tx.purchaseOrder.update({ where: { id }, data: autoApprove ? { status: "APPROVED", approvedById: actor.id, approvedAt: new Date() } : { status: "PENDING_APPROVAL" }, select: orderSelect });
      await recordAudit(tx, auditor, {
        action: autoApprove ? "APPROVE" : "STATUS_CHANGE", module: "procurement", entityType: "purchase_order", entityId: id,
        summary: autoApprove ? `Bon de commande ${row.number} soumis et approuvé (total ${m(row.totalBase)} ≤ seuil ${threshold})` : `Bon de commande ${row.number} en attente d'approbation (total ${m(row.totalBase)}, seuil ${threshold})`,
        before: { status: "DRAFT" }, after: { status: autoApprove ? "APPROVED" : "PENDING_APPROVAL", totalBase: m(row.totalBase), threshold },
      });
      if (!autoApprove && (await this.settings.getBoolean(tx, actor.tenantId, "notifications.purchasePendingEnabled"))) {
        const base = await companyCurrency(tx, actor.tenantId);
        await this.notifications.notify(tx, {
          tenantId: actor.tenantId, permission: "purchase_orders.approve", type: "PURCHASE_PENDING", severity: "warning",
          title: `Bon de commande ${row.number} à approuver`, body: `${row.supplier.name} — ${formatMoney(m(row.total), { currency: row.currency })} (${formatMoney(m(row.totalBase), { currency: base })} en devise de la pharmacie)${underThreshold ? "" : " — validation finance requise"}`,
          link: `/achats/commandes?id=${id}`, entityType: "purchase_order", entityId: id, dedupKey: `APPROVAL_PENDING:purchase_order:${id}`,
        });
      }
      return this.shaped(tx, actor.tenantId, updated);
    });
  }

  async approve(actor: RequestActor, id: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.tenantId, id);
      if (row.status !== "PENDING_APPROVAL") throw new BusinessRuleError(`Le bon de commande ${row.number} est ${row.status}`, "BUSINESS_RULE", { messageKey: "errors.invalidStatus", messageParams: { status: row.status } });
      if (row.createdById === actor.id && !actor.security.isTenantAdmin) throw new BusinessRuleError("L'auteur ne peut pas approuver son propre bon de commande", "BUSINESS_RULE", { messageKey: "errors.selfApproval" });
      const threshold = await this.settings.getMoney(tx, actor.tenantId, "procurement.orderApprovalThreshold");
      const aboveThreshold = money.greaterThan(m(row.totalBase), threshold);
      const financeApproval = aboveThreshold && hasPermission(actor.security, "payables.approve");
      if (aboveThreshold && !financeApproval) throw new BusinessRuleError(`Le bon de commande ${row.number} dépasse le seuil ${threshold} : la validation de la finance est requise`, "BUSINESS_RULE", { messageKey: "errors.financeApprovalRequired", messageParams: { threshold } });
      const now = new Date();
      const updated = await tx.purchaseOrder.update({ where: { id }, data: { status: "APPROVED", approvedById: actor.id, approvedAt: now, ...(financeApproval ? { financeApprovedById: actor.id, financeApprovedAt: now } : {}) }, select: orderSelect });
      await recordAudit(tx, auditor, { action: "APPROVE", module: "procurement", entityType: "purchase_order", entityId: id, summary: `Bon de commande ${row.number} approuvé${financeApproval ? " (validation finance)" : ""}`, before: { status: row.status }, after: { status: "APPROVED", approvedById: actor.id, financeApprovedById: financeApproval ? actor.id : null } });
      if (row.createdById && row.createdById !== actor.id) {
        await this.notifications.notify(tx, { tenantId: actor.tenantId, userIds: [row.createdById], type: "PURCHASE_ORDER", title: `Bon de commande ${row.number} approuvé`, link: `/achats/commandes?id=${id}`, entityType: "purchase_order", entityId: id });
      }
      return this.shaped(tx, actor.tenantId, updated);
    });
  }

  async reject(actor: RequestActor, id: string, reason: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.tenantId, id);
      if (row.status !== "PENDING_APPROVAL") throw new BusinessRuleError(`Le bon de commande ${row.number} est ${row.status}`, "BUSINESS_RULE", { messageKey: "errors.invalidStatus", messageParams: { status: row.status } });
      const updated = await tx.purchaseOrder.update({ where: { id }, data: { status: "DRAFT", cancelReason: reason }, select: orderSelect });
      await recordAudit(tx, auditor, { action: "REJECT", module: "procurement", entityType: "purchase_order", entityId: id, summary: `Bon de commande ${row.number} rejeté, renvoyé en brouillon : ${reason}`, before: { status: row.status }, after: { status: "DRAFT", reason } });
      if (row.createdById) {
        await this.notifications.notify(tx, { tenantId: actor.tenantId, userIds: [row.createdById], type: "PURCHASE_ORDER", severity: "warning", title: `Bon de commande ${row.number} rejeté`, body: reason, link: `/achats/commandes?id=${id}`, entityType: "purchase_order", entityId: id });
      }
      return this.shaped(tx, actor.tenantId, updated);
    });
  }

  /** Envoi au fournisseur. */
  async send(actor: RequestActor, id: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.tenantId, id);
      if (row.status !== "APPROVED") throw new BusinessRuleError(`Le bon de commande ${row.number} est ${row.status} : seule une commande approuvée s'envoie`, "BUSINESS_RULE", { messageKey: "errors.orderNotApproved" });
      const updated = await tx.purchaseOrder.update({ where: { id }, data: { status: "SENT", sentAt: new Date() }, select: orderSelect });
      await recordAudit(tx, auditor, { action: "STATUS_CHANGE", module: "procurement", entityType: "purchase_order", entityId: id, summary: `Bon de commande ${row.number} envoyé à ${row.supplier.name}`, before: { status: "APPROVED" }, after: { status: "SENT" } });
      return this.shaped(tx, actor.tenantId, updated);
    });
  }

  async cancel(actor: RequestActor, id: string, reason: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.tenantId, id);
      if (!["DRAFT", "PENDING_APPROVAL", "APPROVED", "SENT"].includes(row.status)) throw new BusinessRuleError(`Le bon de commande ${row.number} est ${row.status}`, "BUSINESS_RULE", { messageKey: "errors.invalidStatus", messageParams: { status: row.status } });
      if (row.items.some((i) => quantity.isPositive(q(i.receivedQuantity))) || row.receipts.some((r) => r.status !== "CANCELLED")) throw new BusinessRuleError(`Le bon de commande ${row.number} a déjà été réceptionné en partie`, "BUSINESS_RULE", { messageKey: "errors.orderPartiallyReceived" });
      const updated = await tx.purchaseOrder.update({ where: { id }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: reason }, select: orderSelect });
      await recordAudit(tx, auditor, { action: "CANCEL", module: "procurement", entityType: "purchase_order", entityId: id, summary: `Bon de commande ${row.number} annulé : ${reason}`, before: { status: row.status }, after: { status: "CANCELLED", reason } });
      return this.shaped(tx, actor.tenantId, updated);
    });
  }

  async close(actor: RequestActor, id: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.tenantId, id);
      if (!["SENT", "PARTIALLY_RECEIVED", "RECEIVED"].includes(row.status)) throw new BusinessRuleError(`Le bon de commande ${row.number} est ${row.status}`, "BUSINESS_RULE", { messageKey: "errors.invalidStatus", messageParams: { status: row.status } });
      const updated = await tx.purchaseOrder.update({ where: { id }, data: { status: "CLOSED", closedAt: new Date() }, select: orderSelect });
      await recordAudit(tx, auditor, { action: "STATUS_CHANGE", module: "procurement", entityType: "purchase_order", entityId: id, summary: `Bon de commande ${row.number} clôturé`, before: { status: row.status }, after: { status: "CLOSED" } });
      return this.shaped(tx, actor.tenantId, updated);
    });
  }

  /** Après une réception : quantités reçues et statut PARTIALLY_RECEIVED / RECEIVED. Appelé dans la transaction de la réception. */
  async applyReceipt(tx: DbClient, tenantId: string, orderId: string, received: Array<{ purchaseOrderItemId: string; quantity: string }>): Promise<{ number: string; status: string }> {
    const row = await this.load(tx, tenantId, orderId);
    // Une même ligne de commande peut être servie par plusieurs lots de la même
    // réception : les quantités s'accumulent ici, sinon la dernière écraserait
    // les précédentes et la commande resterait ouverte sur du stock déjà entré.
    const applied = new Map<string, string>();
    for (const line of received) {
      const item = row.items.find((i) => i.id === line.purchaseOrderItemId);
      if (!item) throw new NotFoundError("Ligne de commande");
      const already = applied.get(item.id) ?? q(item.receivedQuantity);
      const remaining = quantity.subtract(q(item.quantity), already);
      if (quantity.compare(line.quantity, remaining) > 0) throw new BusinessRuleError(`Ligne ${item.product.name} : ${line.quantity} reçu(s) pour ${remaining} restant(s) sur ${row.number}`, "BUSINESS_RULE", { messageKey: "errors.receiptExceedsOrder", messageParams: { product: item.product.name, remaining } });
      const total = quantity.add(already, line.quantity);
      applied.set(item.id, total);
      await tx.purchaseOrderItem.update({ where: { id: item.id }, data: { receivedQuantity: total } });
    }
    const items = await tx.purchaseOrderItem.findMany({ where: { orderId }, select: { quantity: true, receivedQuantity: true } });
    const complete = items.every((i) => quantity.compare(q(i.receivedQuantity), q(i.quantity)) >= 0);
    const status = complete ? "RECEIVED" : "PARTIALLY_RECEIVED";
    await tx.purchaseOrder.update({ where: { id: orderId }, data: { status } });
    return { number: row.number, status };
  }
}
