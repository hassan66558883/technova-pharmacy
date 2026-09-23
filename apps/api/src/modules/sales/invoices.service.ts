import { Injectable } from "@nestjs/common";
import { money, quantity, type CreateInvoiceInput, type InvoiceFromOrderInput, type InvoiceLineInput, type ListInvoicesQuery, type UpdateInvoiceInput } from "@medpharma/shared";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient, type TxClient } from "../../core/db.js";
import { BusinessRuleError, NotFoundError } from "../../core/errors.js";
import { nextDocumentNumber } from "../../core/numbering.js";
import type { Prisma } from "../../generated/prisma/client.js";
// Fonctions sans injection : la facture écrit son écriture sans dépendre du module comptabilité (§25).
import { postInvoiceEntry, reverseEntriesOf } from "../accounting/postings.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { SettingsService } from "../settings/settings.service.js";
import { dayOffset } from "../stock/fefo.js";
import { StockService } from "../stock/stock.service.js";
import { SalesOrdersService } from "./orders.service.js";
import { UNPAID_INVOICE_STATUSES } from "./sales-overview.js";
import { addDays, assertCustomerCanTrade, companyHeader, customerOf, dateOnly, draftNumber, invalidStatus, isoDate, isoDateTime, lineAmounts, m, pct, productOf, q, salesRepScope, sumTotals, today, type DocumentTotals, type LineAmounts } from "./sales-shared.js";

/**
 * Factures clients (§19, §23). Un brouillon se modifie ; une facture émise
 * porte son numéro FAC, sa signature, son échéance et ne change plus (le
 * déclencheur SQL le garantit) — seuls les montants de règlement bougent.
 * L'annulation ne supprime rien.
 */

const invoiceSelect = {
  id: true, number: true, status: true, issueDate: true, dueDate: true, paymentMode: true, currency: true, subtotal: true, discountTotal: true, taxTotal: true, total: true,
  amountPaid: true, creditApplied: true, balance: true, costOfGoods: true, notes: true, issuedById: true, issuedAt: true, cancelledAt: true, cancelReason: true, salesOrderId: true, deliveryId: true, salesRepId: true, createdById: true, createdAt: true, updatedAt: true,
  customer: { select: { id: true, code: true, name: true, legalName: true, customerType: true, address: true, city: true, country: true, phone: true, email: true, taxNumber: true, paymentTermDays: true, status: true } },
  salesOrder: { select: { id: true, number: true, customerReference: true } },
  delivery: { select: { id: true, number: true } },
  items: {
    select: { id: true, productId: true, batchId: true, description: true, quantity: true, unitPrice: true, discountPercent: true, taxRatePercent: true, lineTotal: true, unitCost: true, product: { select: { code: true, name: true, nameAr: true, unit: { select: { symbol: true } } } }, batch: { select: { batchNumber: true, expiresAt: true } } },
    orderBy: { id: "asc" },
  },
  creditNotes: { select: { id: true, number: true, status: true, total: true, amountApplied: true }, orderBy: { createdAt: "asc" } },
  allocations: { select: { id: true, amount: true, createdAt: true, payment: { select: { id: true, number: true, paidAt: true } } }, orderBy: { createdAt: "asc" } },
} satisfies Prisma.InvoiceSelect;

type InvoiceRow = Prisma.InvoiceGetPayload<{ select: typeof invoiceSelect }>;

function daysOverdue(row: { dueDate: Date; status: string }): number {
  if (!UNPAID_INVOICE_STATUSES.includes(row.status as (typeof UNPAID_INVOICE_STATUSES)[number])) return 0;
  const diff = Math.round((dayOffset(0).getTime() - Date.UTC(row.dueDate.getUTCFullYear(), row.dueDate.getUTCMonth(), row.dueDate.getUTCDate())) / 86_400_000);
  return diff > 0 ? diff : 0;
}

export function shapeInvoice(row: InvoiceRow) {
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    issueDate: isoDate(row.issueDate)!,
    dueDate: isoDate(row.dueDate)!,
    daysOverdue: daysOverdue(row),
    paymentMode: row.paymentMode,
    currency: row.currency,
    subtotal: m(row.subtotal),
    discountTotal: m(row.discountTotal),
    taxTotal: m(row.taxTotal),
    total: m(row.total),
    amountPaid: m(row.amountPaid),
    creditApplied: m(row.creditApplied),
    balance: m(row.balance),
    costOfGoods: m(row.costOfGoods),
    notes: row.notes,
    issuedById: row.issuedById,
    issuedAt: isoDateTime(row.issuedAt),
    cancelledAt: isoDateTime(row.cancelledAt),
    cancelReason: row.cancelReason,
    salesOrderId: row.salesOrderId,
    salesOrder: row.salesOrder,
    deliveryId: row.deliveryId,
    delivery: row.delivery,
    salesRepId: row.salesRepId,
    createdById: row.createdById,
    customer: row.customer,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    items: row.items.map((i) => ({
      id: i.id,
      productId: i.productId,
      productCode: i.product?.code ?? null,
      productName: i.product?.name ?? null,
      productNameAr: i.product?.nameAr ?? null,
      unitSymbol: i.product?.unit?.symbol ?? null,
      batchId: i.batchId,
      batchNumber: i.batch?.batchNumber ?? null,
      batchExpiresAt: isoDate(i.batch?.expiresAt),
      description: i.description,
      quantity: q(i.quantity),
      unitPrice: m(i.unitPrice),
      discountPercent: pct(i.discountPercent),
      taxRatePercent: pct(i.taxRatePercent),
      lineTotal: m(i.lineTotal),
      unitCost: m(i.unitCost),
    })),
    creditNotes: row.creditNotes.map((c) => ({ ...c, total: m(c.total), amountApplied: m(c.amountApplied) })),
    payments: row.allocations.map((a) => ({ id: a.id, amount: m(a.amount), paymentId: a.payment.id, paymentNumber: a.payment.number, paidAt: a.payment.paidAt.toISOString() })),
  };
}

export type InvoiceView = ReturnType<typeof shapeInvoice>;

interface PreparedInvoiceLine {
  productId: string | null;
  batchId: string | null;
  description: string;
  quantity: string;
  unitPrice: string;
  discountPercent: string;
  taxRatePercent: string;
  unitCost: string;
  amounts: LineAmounts;
}

@Injectable()
export class InvoicesService {
  constructor(
    private readonly stock: StockService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
    private readonly orders: SalesOrdersService,
  ) {}

  private async load(db: DbClient, actor: RequestActor, id: string): Promise<InvoiceRow> {
    const row = await db.invoice.findFirst({ where: { id, companyId: actor.companyId, ...salesRepScope(actor) }, select: invoiceSelect });
    if (!row) throw new NotFoundError("Facture");
    return row;
  }

  private overdueWhere(): Prisma.InvoiceWhereInput {
    return { OR: [{ status: "OVERDUE" }, { status: { in: ["ISSUED", "PARTIALLY_PAID"] }, dueDate: { lt: today() } }] };
  }

  async list(actor: RequestActor, query: ListInvoicesQuery) {
    const where: Prisma.InvoiceWhereInput = {
      companyId: actor.companyId,
      ...salesRepScope(actor),
      ...(query.status ? { status: query.status } : {}),
      ...(query.unpaidOnly ? { status: { in: [...UNPAID_INVOICE_STATUSES] } } : {}),
      ...(query.customerId ? { customerId: query.customerId } : {}),
      ...(query.salesOrderId ? { salesOrderId: query.salesOrderId } : {}),
      ...(query.paymentMode ? { paymentMode: query.paymentMode } : {}),
      ...(query.from || query.to ? { issueDate: { ...(query.from ? { gte: dateOnly(query.from) } : {}), ...(query.to ? { lte: dateOnly(query.to) } : {}) } } : {}),
      ...(query.q ? { OR: [{ number: { contains: query.q, mode: "insensitive" } }, { customer: { name: { contains: query.q, mode: "insensitive" } } }] } : {}),
      ...(query.overdueOnly ? { AND: [this.overdueWhere()] } : {}),
    };
    const [rows, total, unpaidSum] = await Promise.all([
      prisma.invoice.findMany({ where, select: invoiceSelect, orderBy: { createdAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.invoice.count({ where }),
      prisma.invoice.aggregate({ where: { ...where, status: { in: [...UNPAID_INVOICE_STATUSES] } }, _sum: { balance: true } }),
    ]);
    return { data: rows.map(shapeInvoice), total, unpaidBalance: m(unpaidSum._sum.balance) };
  }

  async get(actor: RequestActor, id: string) {
    return shapeInvoice(await this.load(prisma, actor, id));
  }

  // ---------------------------------------------------------------------------
  // Préparation des lignes
  // ---------------------------------------------------------------------------

  private async defaultTaxRate(db: DbClient, companyId: string): Promise<string> {
    return (await this.settings.getBoolean(db, companyId, "sales.taxEnabled")) ? pct(await this.settings.getMoney(db, companyId, "sales.defaultTaxRate")) : "0.00";
  }

  private async prepareLines(db: DbClient, companyId: string, lines: InvoiceLineInput[]): Promise<PreparedInvoiceLine[]> {
    const defaultTax = await this.defaultTaxRate(db, companyId);
    const prepared: PreparedInvoiceLine[] = [];
    for (const line of lines) {
      let description = line.description ?? "";
      let unitCost = money.zero;
      let taxRatePercent = line.taxRatePercent !== undefined ? pct(line.taxRatePercent) : defaultTax;
      if (line.productId) {
        const product = await productOf(db, companyId, line.productId);
        description ||= product.name;
        unitCost = m(product.purchasePrice);
        if (line.taxRatePercent === undefined && product.taxRate) taxRatePercent = pct(product.taxRate.ratePercent);
      }
      if (line.batchId) {
        const batch = await db.inventoryBatch.findFirst({ where: { id: line.batchId, companyId }, select: { productId: true, unitCost: true, batchNumber: true } });
        if (!batch) throw new NotFoundError("Lot");
        if (line.productId && batch.productId !== line.productId) throw new BusinessRuleError(`Le lot ${batch.batchNumber} n'appartient pas à ce produit`, "BUSINESS_RULE", { messageKey: "errors.batchProductMismatch" });
        unitCost = m(batch.unitCost);
      }
      if (!description) throw new BusinessRuleError("Une ligne sans produit doit porter une description", "BUSINESS_RULE", { messageKey: "errors.invoiceLineDescription" });
      const qty = quantity.normalize(line.quantity);
      const unitPrice = money.normalize(line.unitPrice);
      const discountPercent = pct(line.discountPercent);
      prepared.push({ productId: line.productId ?? null, batchId: line.batchId ?? null, description, quantity: qty, unitPrice, discountPercent, taxRatePercent, unitCost, amounts: lineAmounts({ quantity: qty, unitPrice, discountPercent, taxRatePercent }) });
    }
    return prepared;
  }

  private itemsCreate(lines: PreparedInvoiceLine[]) {
    return lines.map((l) => ({ productId: l.productId, batchId: l.batchId, description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, discountPercent: l.discountPercent, taxRatePercent: l.taxRatePercent, lineTotal: l.amounts.net, unitCost: l.unitCost }));
  }

  private async createDraft(tx: TxClient, actor: RequestActor, input: { customerId: string; paymentMode: "CASH" | "CREDIT"; notes: string | null; salesOrderId: string | null; deliveryId: string | null; salesRepId: string | null; lines: PreparedInvoiceLine[] }, auditor: AuditActor, origin: string): Promise<InvoiceRow> {
    const customer = await customerOf(tx, actor, input.customerId);
    assertCustomerCanTrade(customer);
    if (input.lines.length === 0) throw new BusinessRuleError("Rien à facturer", "BUSINESS_RULE", { messageKey: "errors.nothingToInvoice" });
    const totals = sumTotals(input.lines.map((l) => l.amounts));
    const now = today();
    const created = await tx.invoice.create({
      data: {
        companyId: actor.companyId, customerId: customer.id, salesOrderId: input.salesOrderId, deliveryId: input.deliveryId, salesRepId: input.salesRepId ?? customer.salesRepId ?? null,
        number: draftNumber("FAC"), status: "DRAFT", issueDate: now, dueDate: now, paymentMode: input.paymentMode, currency: customer.currency,
        ...totals, balance: totals.total, costOfGoods: money.sum(input.lines.map((l) => money.multiply(l.unitCost, l.quantity))), notes: input.notes, createdById: actor.id,
        items: { create: this.itemsCreate(input.lines) },
      },
      select: invoiceSelect,
    });
    await recordAudit(tx, auditor, { action: "CREATE", module: "sales", entityType: "invoice", entityId: created.id, summary: `Facture brouillon créée pour ${customer.name} ${origin} : ${input.lines.length} ligne(s), total ${totals.total}`, after: { customerId: customer.id, salesOrderId: input.salesOrderId, deliveryId: input.deliveryId, paymentMode: input.paymentMode, ...totals, lines: input.lines.length } });
    return created;
  }

  async create(actor: RequestActor, input: CreateInvoiceInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const lines = await this.prepareLines(tx, actor.companyId, input.items);
      return shapeInvoice(await this.createDraft(tx, actor, { customerId: input.customerId, paymentMode: input.paymentMode, notes: input.notes ?? null, salesOrderId: null, deliveryId: null, salesRepId: null, lines }, auditor, "(saisie manuelle)"));
    });
  }

  /**
   * Depuis une commande : quantités livrées non encore facturées ; sans aucune
   * livraison (vente comptant servie au comptoir), toute la commande, lot par
   * lot selon les allocations FEFO.
   */
  async createFromOrder(actor: RequestActor, orderId: string, input: InvoiceFromOrderInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const order = await tx.salesOrder.findFirst({
        where: { id: orderId, companyId: actor.companyId, ...salesRepScope(actor) },
        select: {
          id: true, number: true, status: true, paymentMode: true, customerId: true, salesRepId: true, notes: true,
          deliveries: { select: { id: true, status: true } },
          items: { select: { id: true, productId: true, quantity: true, deliveredQuantity: true, invoicedQuantity: true, unitPrice: true, discountPercent: true, taxRatePercent: true, product: { select: { name: true, purchasePrice: true } }, allocations: { select: { batchId: true, quantity: true, deliveredQuantity: true, unitCost: true, status: true }, orderBy: { createdAt: "asc" } } }, orderBy: { id: "asc" } },
        },
      });
      if (!order) throw new NotFoundError("Commande");
      if (!["CONFIRMED", "RESERVED", "PICKING", "PARTIALLY_DELIVERED", "DELIVERED"].includes(order.status)) throw invalidStatus("La commande", order.number, order.status, "errors.invalidOrderStatus");
      const hasDelivery = order.deliveries.some((d) => !["CANCELLED", "FAILED"].includes(d.status));
      const lines: PreparedInvoiceLine[] = [];
      for (const item of order.items) {
        const base = hasDelivery ? q(item.deliveredQuantity) : q(item.quantity);
        let toInvoice = quantity.subtract(base, q(item.invoicedQuantity));
        if (!quantity.isPositive(toInvoice)) continue;
        const common = { productId: item.productId, description: item.product.name, unitPrice: m(item.unitPrice), discountPercent: pct(item.discountPercent), taxRatePercent: pct(item.taxRatePercent) };
        // Lot par lot selon les allocations vivantes ; le reste sans lot.
        for (const allocation of item.allocations) {
          if (!quantity.isPositive(toInvoice)) break;
          if (allocation.status === "RELEASED") continue;
          const available = hasDelivery ? q(allocation.deliveredQuantity) : q(allocation.quantity);
          const take = quantity.min(available, toInvoice);
          if (!quantity.isPositive(take)) continue;
          lines.push({ ...common, batchId: allocation.batchId, quantity: take, unitCost: m(allocation.unitCost), amounts: lineAmounts({ quantity: take, ...common }) });
          toInvoice = quantity.subtract(toInvoice, take);
        }
        if (quantity.isPositive(toInvoice)) lines.push({ ...common, batchId: null, quantity: toInvoice, unitCost: m(item.product.purchasePrice), amounts: lineAmounts({ quantity: toInvoice, ...common }) });
      }
      const created = await this.createDraft(tx, actor, { customerId: order.customerId, paymentMode: input.paymentMode ?? (order.paymentMode as "CASH" | "CREDIT"), notes: input.notes ?? order.notes, salesOrderId: order.id, deliveryId: null, salesRepId: order.salesRepId, lines }, auditor, `depuis la commande ${order.number}`);
      return shapeInvoice(created);
    });
  }

  /** Depuis une livraison : les quantités livrées, avec leur lot et leur coût. */
  async createFromDelivery(actor: RequestActor, deliveryId: string, input: InvoiceFromOrderInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const delivery = await tx.delivery.findFirst({
        where: { id: deliveryId, companyId: actor.companyId },
        select: {
          id: true, number: true, status: true, customerId: true, salesOrderId: true,
          salesOrder: { select: { number: true, paymentMode: true, salesRepId: true, notes: true } },
          invoices: { select: { id: true, status: true } },
          items: { select: { productId: true, batchId: true, deliveredQuantity: true, unitCost: true, product: { select: { name: true } }, salesOrderItem: { select: { unitPrice: true, discountPercent: true, taxRatePercent: true } } } },
        },
      });
      if (!delivery) throw new NotFoundError("Livraison");
      if (!["DELIVERED", "PARTIALLY_DELIVERED"].includes(delivery.status)) throw invalidStatus("La livraison", delivery.number, delivery.status, "errors.invalidDeliveryStatus");
      if (delivery.invoices.some((i) => i.status !== "CANCELLED")) throw new BusinessRuleError(`La livraison ${delivery.number} est déjà facturée`, "BUSINESS_RULE", { messageKey: "errors.deliveryAlreadyInvoiced" });
      const lines: PreparedInvoiceLine[] = [];
      for (const item of delivery.items) {
        const qty = q(item.deliveredQuantity);
        if (!quantity.isPositive(qty)) continue;
        const common = { productId: item.productId, description: item.product.name, unitPrice: m(item.salesOrderItem.unitPrice), discountPercent: pct(item.salesOrderItem.discountPercent), taxRatePercent: pct(item.salesOrderItem.taxRatePercent) };
        lines.push({ ...common, batchId: item.batchId, quantity: qty, unitCost: m(item.unitCost), amounts: lineAmounts({ quantity: qty, ...common }) });
      }
      const created = await this.createDraft(tx, actor, { customerId: delivery.customerId, paymentMode: input.paymentMode ?? (delivery.salesOrder.paymentMode as "CASH" | "CREDIT"), notes: input.notes ?? delivery.salesOrder.notes, salesOrderId: delivery.salesOrderId, deliveryId: delivery.id, salesRepId: delivery.salesOrder.salesRepId, lines }, auditor, `depuis la livraison ${delivery.number}`);
      return shapeInvoice(created);
    });
  }

  async update(actor: RequestActor, id: string, input: UpdateInvoiceInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await this.load(tx, actor, id);
      if (before.status !== "DRAFT") throw invalidStatus("La facture", before.number, before.status, "errors.invalidInvoiceStatus");
      let totals: Partial<DocumentTotals & { balance: string; costOfGoods: string }> = {};
      if (input.items) {
        const lines = await this.prepareLines(tx, actor.companyId, input.items);
        const sums = sumTotals(lines.map((l) => l.amounts));
        totals = { ...sums, balance: sums.total, costOfGoods: money.sum(lines.map((l) => money.multiply(l.unitCost, l.quantity))) };
        await tx.invoiceItem.deleteMany({ where: { invoiceId: id } });
        await tx.invoiceItem.createMany({ data: this.itemsCreate(lines).map((l) => ({ ...l, invoiceId: id })) });
      }
      const after = await tx.invoice.update({ where: { id }, data: { ...totals, ...(input.paymentMode ? { paymentMode: input.paymentMode } : {}), ...(input.notes !== undefined ? { notes: input.notes } : {}) }, select: invoiceSelect });
      await recordAudit(tx, auditor, { action: "UPDATE", module: "sales", entityType: "invoice", entityId: id, summary: `Facture brouillon ${after.number} modifiée : total ${m(after.total)}`, before: { total: m(before.total), lines: before.items.length }, after: { total: m(after.total), lines: after.items.length } });
      return shapeInvoice(after);
    });
  }

  // ---------------------------------------------------------------------------
  // Émission
  // ---------------------------------------------------------------------------

  /** Vente comptant sans livraison : la facture sort le stock réservé, allocation par allocation. */
  private async deductStock(tx: TxClient, actor: RequestActor, invoice: InvoiceRow, number: string): Promise<number> {
    if (!invoice.salesOrderId) throw new BusinessRuleError("La sortie de stock à la facturation exige une commande", "BUSINESS_RULE", { messageKey: "errors.deductStockRequiresOrder" });
    const order = await tx.salesOrder.findUnique({
      where: { id: invoice.salesOrderId },
      select: { id: true, number: true, warehouseId: true, deliveries: { select: { status: true } }, items: { select: { id: true, productId: true, quantity: true, reservedQuantity: true, deliveredQuantity: true, allocations: { select: { id: true, batchId: true, locationId: true, quantity: true, deliveredQuantity: true, status: true } } }, orderBy: { id: "asc" } } },
    });
    if (!order) throw new NotFoundError("Commande");
    if (order.deliveries.some((d) => !["CANCELLED", "FAILED"].includes(d.status))) throw new BusinessRuleError(`La commande ${order.number} a une livraison : c'est elle qui sort le stock`, "BUSINESS_RULE", { messageKey: "errors.deductStockWithDelivery" });
    // Progression par ligne et par allocation, tenue en mémoire pendant la boucle.
    const items = order.items.map((item) => ({ ...item, delivered: q(item.deliveredQuantity), reserved: q(item.reservedQuantity), allocations: item.allocations.map((a) => ({ ...a, delivered: q(a.deliveredQuantity) })) }));
    let movements = 0;
    for (const line of invoice.items) {
      if (!line.productId) continue;
      const qty = q(line.quantity);
      await this.stock.applyMovement(tx, {
        companyId: actor.companyId, userId: actor.id, warehouseId: order.warehouseId, productId: line.productId, batchId: line.batchId,
        transactionType: "SALE", quantity: quantity.subtract(quantity.zero, qty), unitCost: m(line.unitCost), referenceType: "INVOICE", referenceId: invoice.id, referenceNumber: number, consumeReservation: true,
      });
      movements += 1;
      // La ligne de commande et son allocation avancent d'autant.
      let left = qty;
      for (const item of items) {
        if (item.productId !== line.productId || !quantity.isPositive(left)) continue;
        const room = quantity.subtract(q(item.quantity), item.delivered);
        const take = quantity.min(left, quantity.isPositive(room) ? room : quantity.zero);
        if (!quantity.isPositive(take)) continue;
        item.delivered = quantity.add(item.delivered, take);
        item.reserved = quantity.compare(item.reserved, take) > 0 ? quantity.subtract(item.reserved, take) : quantity.zero;
        left = quantity.subtract(left, take);
        if (line.batchId) {
          const allocation = item.allocations.find((a) => a.batchId === line.batchId && a.status === "RESERVED");
          if (allocation) {
            allocation.delivered = quantity.min(q(allocation.quantity), quantity.add(allocation.delivered, take));
            await tx.salesOrderAllocation.update({ where: { id: allocation.id }, data: { deliveredQuantity: allocation.delivered, status: quantity.compare(allocation.delivered, q(allocation.quantity)) >= 0 ? "DELIVERED" : "RESERVED" } });
          }
        }
      }
    }
    for (const item of items) {
      if (item.delivered !== q(item.deliveredQuantity) || item.reserved !== q(item.reservedQuantity)) {
        await tx.salesOrderItem.update({ where: { id: item.id }, data: { deliveredQuantity: item.delivered, reservedQuantity: item.reserved } });
      }
    }
    await this.orders.markDelivered(tx, order.id);
    return movements;
  }

  async issue(actor: RequestActor, id: string, options: { deductStock: boolean; issueDate?: string }, auditor: AuditActor) {
    return transaction(async (tx) => {
      const invoice = await this.load(tx, actor, id);
      if (invoice.status !== "DRAFT") throw invalidStatus("La facture", invoice.number, invoice.status, "errors.invalidInvoiceStatus");
      assertCustomerCanTrade(invoice.customer);
      if (invoice.items.length === 0) throw new BusinessRuleError("Rien à facturer", "BUSINESS_RULE", { messageKey: "errors.nothingToInvoice" });
      // Date fournie (reprise d'antériorité, saisie différée) ou jour courant ; jamais dans le futur.
      const issueDate = options.issueDate ? dateOnly(options.issueDate) : today();
      if (issueDate.getTime() > today().getTime()) {
        throw new BusinessRuleError(`La date d'émission ${options.issueDate} est dans le futur`, "BUSINESS_RULE", { messageKey: "errors.invoiceIssueDateInFuture", messageParams: { date: isoDate(issueDate)! } });
      }
      const number = await nextDocumentNumber(tx, actor.companyId, "INVOICE");
      const dueDate = invoice.paymentMode === "CREDIT" ? addDays(issueDate, invoice.customer.paymentTermDays) : issueDate;
      const costOfGoods = money.sum(invoice.items.map((i) => money.multiply(m(i.unitCost), q(i.quantity))));
      const movements = options.deductStock ? await this.deductStock(tx, actor, invoice, number) : 0;
      let orderStatus: string | null = null;
      if (invoice.salesOrderId) {
        orderStatus = await this.orders.markInvoiced(tx, invoice.salesOrderId, invoice.items.filter((i) => i.productId).map((i) => ({ productId: i.productId!, quantity: q(i.quantity) })));
      }
      const now = new Date();
      const issued = await tx.invoice.update({
        where: { id },
        data: { number, status: "ISSUED", issueDate, dueDate, issuedById: actor.id, issuedAt: now, balance: m(invoice.total), amountPaid: money.zero, creditApplied: money.zero, costOfGoods },
        select: invoiceSelect,
      });
      // L'écriture 411 / 701 + 445, et le coût des ventes 603 / 31 (§25).
      const entry = await postInvoiceEntry(tx, {
        companyId: actor.companyId,
        userId: actor.id,
        invoice: { id, number, issueDate, subtotal: m(issued.subtotal), discountTotal: m(issued.discountTotal), taxTotal: m(issued.taxTotal), total: m(issued.total), costOfGoods, customerId: invoice.customer.id, customerName: invoice.customer.name },
      });
      if (entry) await tx.invoice.update({ where: { id }, data: { journalEntryId: entry.id } });
      await recordAudit(tx, auditor, {
        action: "STATUS_CHANGE", module: "sales", entityType: "invoice", entityId: id,
        summary: `Facture ${number} émise pour ${invoice.customer.name} : total ${m(invoice.total)}, échéance ${isoDate(dueDate)}${movements ? `, ${movements} sortie(s) de stock` : ""}${orderStatus ? `, commande ${orderStatus}` : ""}${entry ? `, écriture ${entry.number}` : ""}`,
        before: { status: "DRAFT", number: invoice.number }, after: { status: "ISSUED", number, total: m(invoice.total), issueDate: isoDate(issueDate), dueDate: isoDate(dueDate), costOfGoods, deductStock: options.deductStock, movements, orderStatus, journalEntry: entry?.number ?? null },
      });
      return shapeInvoice(issued);
    });
  }

  async cancel(actor: RequestActor, id: string, reason: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const invoice = await this.load(tx, actor, id);
      if (invoice.status === "CANCELLED") throw invalidStatus("La facture", invoice.number, invoice.status, "errors.invalidInvoiceStatus");
      if (invoice.allocations.length > 0 || money.isPositive(m(invoice.amountPaid))) throw new BusinessRuleError(`La facture ${invoice.number} porte un paiement`, "BUSINESS_RULE", { messageKey: "errors.invoicePaid" });
      if (money.isPositive(m(invoice.creditApplied))) throw new BusinessRuleError(`La facture ${invoice.number} porte un avoir imputé`, "BUSINESS_RULE", { messageKey: "errors.invoiceCredited" });
      let orderStatus: string | null = null;
      if (invoice.salesOrderId && invoice.status !== "DRAFT") {
        orderStatus = await this.orders.markInvoiced(tx, invoice.salesOrderId, invoice.items.filter((i) => i.productId).map((i) => ({ productId: i.productId!, quantity: q(i.quantity) })), -1);
      }
      // Une écriture comptabilisée ne se corrige pas : elle s'extourne (§25).
      const reversals = invoice.status === "DRAFT" ? [] : await reverseEntriesOf(tx, { companyId: actor.companyId, referenceType: "INVOICE", referenceId: id, reason: `Annulation de la facture ${invoice.number}`, userId: actor.id });
      const cancelled = await tx.invoice.update({ where: { id }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: reason }, select: invoiceSelect });
      await recordAudit(tx, auditor, { action: "CANCEL", module: "sales", entityType: "invoice", entityId: id, summary: `Facture ${invoice.number} annulée — ${reason}${reversals.length ? ` (extourne ${reversals.join(", ")})` : ""}`, before: { status: invoice.status }, after: { status: "CANCELLED", reason, orderStatus, reversals } });
      return shapeInvoice(cancelled);
    });
  }

  // ---------------------------------------------------------------------------
  // Échéances (§23)
  // ---------------------------------------------------------------------------

  /** Passe les factures dont l'échéance (+ tolérance) est dépassée en OVERDUE et alerte les créances. */
  async markOverdue(companyId: string, auditor: AuditActor): Promise<{ marked: number; notified: number }> {
    return transaction(async (tx) => {
      const grace = await this.settings.getNumber(tx, companyId, "finance.overdueGraceDays");
      const cutoff = dayOffset(-grace);
      const due = await tx.invoice.findMany({ where: { companyId, status: { in: ["ISSUED", "PARTIALLY_PAID"] }, dueDate: { lt: cutoff } }, select: { id: true, number: true, balance: true, dueDate: true, customer: { select: { name: true } } } });
      if (due.length === 0) return { marked: 0, notified: 0 };
      await tx.invoice.updateMany({ where: { id: { in: due.map((d) => d.id) } }, data: { status: "OVERDUE" } });
      let notified = 0;
      if (await this.settings.getBoolean(tx, companyId, "notifications.unpaidInvoiceEnabled")) {
        for (const invoice of due) {
          notified += await this.notifications.notify(tx, {
            companyId, permission: "receivables.view", type: "UNPAID_INVOICE", severity: "warning",
            title: `Facture ${invoice.number} échue`, body: `${invoice.customer.name} — solde ${m(invoice.balance)}, échéance ${isoDate(invoice.dueDate)}`,
            link: `/ventes/factures?id=${invoice.id}`, entityType: "invoice", entityId: invoice.id, dedupKey: `UNPAID_INVOICE:invoice:${invoice.id}`,
          });
        }
      }
      await recordAudit(tx, auditor, { action: "STATUS_CHANGE", module: "sales", entityType: "invoice", summary: `Passe des échéances : ${due.length} facture(s) passée(s) en OVERDUE (tolérance ${grace} j)`, after: { marked: due.map((d) => d.number), grace } });
      return { marked: due.length, notified };
    });
  }

  async document(actor: RequestActor, id: string, auditor: AuditActor) {
    const invoice = shapeInvoice(await this.load(prisma, actor, id));
    const company = await companyHeader(prisma, actor.companyId);
    const settings = {
      taxLabel: String(await this.settings.get(prisma, actor.companyId, "sales.taxLabel")),
      documentFooter: String(await this.settings.get(prisma, actor.companyId, "general.documentFooter")),
      dateFormat: String(await this.settings.get(prisma, actor.companyId, "general.dateFormat")),
    };
    await transaction((tx) => recordAudit(tx, auditor, { action: "PRINT", module: "sales", entityType: "invoice", entityId: id, summary: `Facture ${invoice.number} imprimée` }));
    return { company, settings, invoice };
  }
}
