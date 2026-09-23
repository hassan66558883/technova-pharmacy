import { Injectable } from "@nestjs/common";
import type { ConvertQuotationInput, CreateQuotationInput, ListQuotationsQuery, UpdateQuotationInput } from "@medpharma/shared";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient } from "../../core/db.js";
import { NotFoundError } from "../../core/errors.js";
import { nextDocumentNumber } from "../../core/numbering.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { SettingsService } from "../settings/settings.service.js";
import { SalesOrdersService } from "./orders.service.js";
import { PricingService } from "./pricing.service.js";
import { addDays, assertCustomerCanTrade, companyHeader, customerOf, dateOnly, invalidStatus, isoDate, isoDateTime, m, pct, q, restrictedSalesRep, salesRepScope, sumTotals, today, type DocumentTotals } from "./sales-shared.js";

/**
 * Devis (§19) : brouillon à lignes valorisées par la tarification, envoyé,
 * accepté ou refusé, converti en commande. Un commercial ne voit que les siens.
 */

const quotationSelect = {
  id: true, number: true, status: true, quoteDate: true, validUntil: true, currency: true, subtotal: true, discountTotal: true, taxTotal: true, total: true, notes: true, terms: true,
  convertedOrderId: true, sentAt: true, createdById: true, salesRepId: true, createdAt: true, updatedAt: true,
  customer: { select: { id: true, code: true, name: true, legalName: true, customerType: true, address: true, city: true, phone: true, email: true, taxNumber: true } },
  salesRep: { select: { id: true, fullName: true } },
  items: {
    select: { id: true, productId: true, quantity: true, unitPrice: true, discountPercent: true, taxRatePercent: true, lineTotal: true, notes: true, product: { select: { code: true, name: true, nameAr: true, unit: { select: { symbol: true } } } } },
    orderBy: { id: "asc" },
  },
} satisfies Prisma.SalesQuotationSelect;

type QuotationRow = Prisma.SalesQuotationGetPayload<{ select: typeof quotationSelect }>;

export function shapeQuotation(row: QuotationRow) {
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    quoteDate: isoDate(row.quoteDate)!,
    validUntil: isoDate(row.validUntil),
    currency: row.currency,
    subtotal: m(row.subtotal),
    discountTotal: m(row.discountTotal),
    taxTotal: m(row.taxTotal),
    total: m(row.total),
    notes: row.notes,
    terms: row.terms,
    convertedOrderId: row.convertedOrderId,
    sentAt: isoDateTime(row.sentAt),
    createdById: row.createdById,
    salesRepId: row.salesRepId,
    salesRep: row.salesRep,
    customer: row.customer,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    items: row.items.map((i) => ({
      id: i.id,
      productId: i.productId,
      productCode: i.product.code,
      productName: i.product.name,
      productNameAr: i.product.nameAr,
      unitSymbol: i.product.unit?.symbol ?? null,
      quantity: q(i.quantity),
      unitPrice: m(i.unitPrice),
      discountPercent: pct(i.discountPercent),
      taxRatePercent: pct(i.taxRatePercent),
      lineTotal: m(i.lineTotal),
      notes: i.notes,
    })),
  };
}

@Injectable()
export class QuotationsService {
  constructor(
    private readonly pricing: PricingService,
    private readonly settings: SettingsService,
    private readonly orders: SalesOrdersService,
  ) {}

  private async load(db: DbClient, actor: RequestActor, id: string): Promise<QuotationRow> {
    const row = await db.salesQuotation.findFirst({ where: { id, companyId: actor.companyId, ...salesRepScope(actor) }, select: quotationSelect });
    if (!row) throw new NotFoundError("Devis");
    return row;
  }

  async list(actor: RequestActor, query: ListQuotationsQuery) {
    const where: Prisma.SalesQuotationWhereInput = {
      companyId: actor.companyId,
      ...salesRepScope(actor),
      ...(query.status ? { status: query.status } : {}),
      ...(query.customerId ? { customerId: query.customerId } : {}),
      ...(query.from || query.to ? { quoteDate: { ...(query.from ? { gte: dateOnly(query.from) } : {}), ...(query.to ? { lte: dateOnly(query.to) } : {}) } } : {}),
      ...(query.q ? { OR: [{ number: { contains: query.q, mode: "insensitive" } }, { customer: { name: { contains: query.q, mode: "insensitive" } } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.salesQuotation.findMany({ where, select: quotationSelect, orderBy: { createdAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.salesQuotation.count({ where }),
    ]);
    return { data: rows.map(shapeQuotation), total };
  }

  async get(actor: RequestActor, id: string) {
    return shapeQuotation(await this.load(prisma, actor, id));
  }

  async create(actor: RequestActor, input: CreateQuotationInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const customer = await customerOf(tx, actor, input.customerId);
      assertCustomerCanTrade(customer);
      const lines = await this.pricing.prepareLines(tx, { companyId: actor.companyId, customerId: customer.id, lines: input.items });
      const totals = sumTotals(lines.map((l) => l.amounts));
      const validityDays = await this.settings.getNumber(tx, actor.companyId, "sales.quotationValidityDays");
      const number = await nextDocumentNumber(tx, actor.companyId, "SALES_QUOTATION");
      const created = await tx.salesQuotation.create({
        data: {
          companyId: actor.companyId, customerId: customer.id, salesRepId: restrictedSalesRep(actor) ?? customer.salesRepId ?? null, number, status: "DRAFT",
          quoteDate: today(), validUntil: input.validUntil ? dateOnly(input.validUntil) : addDays(today(), validityDays), currency: customer.currency,
          ...totals, notes: input.notes ?? null, terms: input.terms ?? null, createdById: actor.id,
          items: { create: lines.map((l) => ({ productId: l.productId, quantity: l.quantity, unitPrice: l.unitPrice, discountPercent: l.discountPercent, taxRatePercent: l.taxRatePercent, lineTotal: l.amounts.net, notes: l.notes })) },
        },
        select: quotationSelect,
      });
      await recordAudit(tx, auditor, { action: "CREATE", module: "sales", entityType: "sales_quotation", entityId: created.id, summary: `Devis ${number} créé pour ${customer.name} : ${lines.length} ligne(s), total ${totals.total}`, after: { number, customerId: customer.id, ...totals, lines: lines.length } });
      return shapeQuotation(created);
    });
  }

  async update(actor: RequestActor, id: string, input: UpdateQuotationInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await this.load(tx, actor, id);
      if (before.status !== "DRAFT") throw invalidStatus("Le devis", before.number, before.status, "errors.invalidQuotationStatus");
      const customerId = input.customerId ?? before.customer.id;
      const customer = await customerOf(tx, actor, customerId);
      let totals: Partial<DocumentTotals> = {};
      if (input.items) {
        const lines = await this.pricing.prepareLines(tx, { companyId: actor.companyId, customerId, lines: input.items });
        totals = sumTotals(lines.map((l) => l.amounts));
        await tx.salesQuotationItem.deleteMany({ where: { quotationId: id } });
        await tx.salesQuotationItem.createMany({ data: lines.map((l) => ({ quotationId: id, productId: l.productId, quantity: l.quantity, unitPrice: l.unitPrice, discountPercent: l.discountPercent, taxRatePercent: l.taxRatePercent, lineTotal: l.amounts.net, notes: l.notes })) });
      }
      const after = await tx.salesQuotation.update({
        where: { id },
        data: {
          ...totals,
          ...(input.customerId ? { customerId, currency: customer.currency } : {}),
          ...(input.validUntil !== undefined ? { validUntil: input.validUntil ? dateOnly(input.validUntil) : null } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
          ...(input.terms !== undefined ? { terms: input.terms } : {}),
        },
        select: quotationSelect,
      });
      await recordAudit(tx, auditor, { action: "UPDATE", module: "sales", entityType: "sales_quotation", entityId: id, summary: `Devis ${after.number} modifié : total ${m(after.total)}`, before: { total: m(before.total), lines: before.items.length }, after: { total: m(after.total), lines: after.items.length } });
      return shapeQuotation(after);
    });
  }

  private async transition(actor: RequestActor, id: string, from: string[], to: string, auditor: AuditActor, extra: { data?: Prisma.SalesQuotationUpdateInput; reason?: string } = {}) {
    return transaction(async (tx) => {
      const before = await this.load(tx, actor, id);
      if (!from.includes(before.status)) throw invalidStatus("Le devis", before.number, before.status, "errors.invalidQuotationStatus");
      const after = await tx.salesQuotation.update({ where: { id }, data: { status: to, ...(extra.data ?? {}) }, select: quotationSelect });
      await recordAudit(tx, auditor, {
        action: to === "CANCELLED" ? "CANCEL" : to === "REJECTED" ? "REJECT" : "STATUS_CHANGE", module: "sales", entityType: "sales_quotation", entityId: id,
        summary: `Devis ${before.number} : ${before.status} → ${to}${extra.reason ? ` — ${extra.reason}` : ""}`, before: { status: before.status }, after: { status: to, reason: extra.reason ?? null },
      });
      return shapeQuotation(after);
    });
  }

  send(actor: RequestActor, id: string, auditor: AuditActor) {
    return this.transition(actor, id, ["DRAFT"], "SENT", auditor, { data: { sentAt: new Date() } });
  }

  accept(actor: RequestActor, id: string, auditor: AuditActor) {
    return this.transition(actor, id, ["SENT", "DRAFT"], "ACCEPTED", auditor);
  }

  reject(actor: RequestActor, id: string, reason: string, auditor: AuditActor) {
    return this.transition(actor, id, ["SENT", "DRAFT"], "REJECTED", auditor, { reason });
  }

  cancel(actor: RequestActor, id: string, reason: string, auditor: AuditActor) {
    return this.transition(actor, id, ["DRAFT", "SENT", "ACCEPTED"], "CANCELLED", auditor, { reason });
  }

  /** Convertit en commande brouillon, lignes reprises telles quelles ; le devis passe CONVERTED. */
  async convert(actor: RequestActor, id: string, input: ConvertQuotationInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const quotation = await this.load(tx, actor, id);
      if (!["DRAFT", "SENT", "ACCEPTED"].includes(quotation.status)) throw invalidStatus("Le devis", quotation.number, quotation.status, "errors.invalidQuotationStatus");
      const order = await this.orders.createInTx(tx, actor, {
        customerId: quotation.customer.id,
        warehouseId: input.warehouseId,
        deliveryAddressId: input.deliveryAddressId ?? null,
        paymentMode: input.paymentMode,
        requestedDeliveryAt: input.requestedDeliveryAt ?? null,
        customerReference: input.customerReference ?? null,
        notes: quotation.notes,
        quotationId: quotation.id,
        salesRepId: quotation.salesRepId,
        lines: quotation.items.map((i) => ({ productId: i.productId, quantity: q(i.quantity), unitPrice: m(i.unitPrice), discountPercent: pct(i.discountPercent), taxRatePercent: pct(i.taxRatePercent), promotionCode: null, notes: i.notes })),
      }, auditor);
      await tx.salesQuotation.update({ where: { id }, data: { status: "CONVERTED", convertedOrderId: order.id } });
      await recordAudit(tx, auditor, { action: "STATUS_CHANGE", module: "sales", entityType: "sales_quotation", entityId: id, summary: `Devis ${quotation.number} converti en commande ${order.number}`, before: { status: quotation.status }, after: { status: "CONVERTED", orderId: order.id, orderNumber: order.number } });
      return order;
    });
  }

  async document(actor: RequestActor, id: string, auditor: AuditActor) {
    const quotation = shapeQuotation(await this.load(prisma, actor, id));
    const company = await companyHeader(prisma, actor.companyId);
    const settings = { taxLabel: String(await this.settings.get(prisma, actor.companyId, "sales.taxLabel")), documentFooter: String(await this.settings.get(prisma, actor.companyId, "general.documentFooter")) };
    await transaction((tx) => recordAudit(tx, auditor, { action: "PRINT", module: "sales", entityType: "sales_quotation", entityId: id, summary: `Devis ${quotation.number} imprimé` }));
    return { company, settings, quotation };
  }
}
