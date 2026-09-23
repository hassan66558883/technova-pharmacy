import { Injectable } from "@nestjs/common";
import { money, quantity, type CreateSupplierQuotationInput, type ListSupplierQuotationsQuery, type RecordQuotationOfferInput } from "@medpharma/shared";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient } from "../../core/db.js";
import { BusinessRuleError, NotFoundError } from "../../core/errors.js";
import { nextDocumentNumber } from "../../core/numbering.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { companyCurrency, dateOnly, m, productSelect, productsOf, q, rate, resolveRate, shapeProduct, supplierOf, toDate, userLabels } from "./common.js";

/**
 * Demandes de prix et devis fournisseurs (§14). Une demande de prix part vers
 * un fournisseur ; son offre revient dans sa devise, convertie au taux du jour
 * pour que la comparaison se fasse dans la devise de la société.
 */

const quotationSelect = {
  id: true, number: true, status: true, currency: true, exchangeRate: true, sentAt: true, receivedAt: true, validUntil: true, totalAmount: true, leadTimeDays: true, documentUrl: true, notes: true, createdById: true, createdAt: true, updatedAt: true,
  supplier: { select: { id: true, code: true, name: true, currency: true } },
  purchaseRequest: { select: { id: true, number: true, status: true } },
  items: { select: { id: true, productId: true, quantity: true, unitPrice: true, lineTotal: true, notes: true, product: productSelect }, orderBy: { id: "asc" as const } },
  orders: { select: { id: true, number: true, status: true } },
} satisfies Prisma.SupplierQuotationSelect;

type QuotationRow = Prisma.SupplierQuotationGetPayload<{ select: typeof quotationSelect }>;

function shape(row: QuotationRow, baseCurrency: string, names: Map<string, string>) {
  const exchangeRate = rate(row.exchangeRate);
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    currency: row.currency,
    exchangeRate,
    baseCurrency,
    sentAt: row.sentAt?.toISOString() ?? null,
    receivedAt: row.receivedAt?.toISOString() ?? null,
    validUntil: dateOnly(row.validUntil),
    totalAmount: m(row.totalAmount),
    totalBase: money.convert(m(row.totalAmount), exchangeRate),
    leadTimeDays: row.leadTimeDays,
    documentUrl: row.documentUrl,
    notes: row.notes,
    createdById: row.createdById,
    createdByName: row.createdById ? (names.get(row.createdById) ?? null) : null,
    createdAt: row.createdAt.toISOString(),
    supplier: row.supplier,
    purchaseRequest: row.purchaseRequest,
    orders: row.orders,
    items: row.items.map((i) => ({
      id: i.id,
      productId: i.productId,
      product: shapeProduct(i.product),
      quantity: q(i.quantity),
      unitPrice: m(i.unitPrice),
      unitPriceBase: money.convert(m(i.unitPrice), exchangeRate),
      lineTotal: m(i.lineTotal),
      lineTotalBase: money.convert(m(i.lineTotal), exchangeRate),
      notes: i.notes,
    })),
  };
}

@Injectable()
export class QuotationsService {
  private async load(db: DbClient, companyId: string, id: string): Promise<QuotationRow> {
    const row = await db.supplierQuotation.findFirst({ where: { id, companyId }, select: quotationSelect });
    if (!row) throw new NotFoundError("Demande de prix");
    return row;
  }

  private async shaped(db: DbClient, companyId: string, row: QuotationRow) {
    return shape(row, await companyCurrency(db, companyId), await userLabels(db, [row.createdById]));
  }

  async list(actor: RequestActor, query: ListSupplierQuotationsQuery) {
    const where: Prisma.SupplierQuotationWhereInput = {
      companyId: actor.companyId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.supplierId ? { supplierId: query.supplierId } : {}),
      ...(query.purchaseRequestId ? { purchaseRequestId: query.purchaseRequestId } : {}),
      ...(query.q ? { OR: [{ number: { contains: query.q, mode: "insensitive" } }, { supplier: { name: { contains: query.q, mode: "insensitive" } } }, { purchaseRequest: { number: { contains: query.q, mode: "insensitive" } } }] } : {}),
    };
    const [rows, total, base] = await Promise.all([
      prisma.supplierQuotation.findMany({ where, select: quotationSelect, orderBy: { createdAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.supplierQuotation.count({ where }),
      companyCurrency(prisma, actor.companyId),
    ]);
    const names = await userLabels(prisma, rows.map((r) => r.createdById));
    return { data: rows.map((r) => shape(r, base, names)), total };
  }

  async get(actor: RequestActor, id: string) {
    return this.shaped(prisma, actor.companyId, await this.load(prisma, actor.companyId, id));
  }

  async create(actor: RequestActor, input: CreateSupplierQuotationInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const supplier = await supplierOf(tx, actor.companyId, input.supplierId);
      let items: Array<{ productId: string; quantity: string; unitPrice: string; lineTotal: string; notes: string | null }> = [];
      let request: { id: string; number: string; status: string } | null = null;
      if (input.purchaseRequestId) {
        const found = await tx.purchaseRequest.findFirst({ where: { id: input.purchaseRequestId, companyId: actor.companyId }, select: { id: true, number: true, status: true, items: { select: { productId: true, quantity: true, estimatedUnitPrice: true, notes: true } } } });
        if (!found) throw new NotFoundError("Demande d'achat");
        if (!["APPROVED", "QUOTED"].includes(found.status)) throw new BusinessRuleError(`La demande ${found.number} n'est pas approuvée`, "BUSINESS_RULE", { messageKey: "errors.requestNotApproved" });
        request = found;
        items = found.items.map((i) => ({ productId: i.productId, quantity: q(i.quantity), unitPrice: money.zero, lineTotal: money.zero, notes: i.notes }));
      }
      if (input.items && input.items.length > 0) {
        await productsOf(tx, actor.companyId, input.items.map((i) => i.productId));
        items = input.items.map((i) => {
          const unitPrice = money.normalize(i.unitPrice);
          return { productId: i.productId, quantity: quantity.normalize(i.quantity), unitPrice, lineTotal: money.multiply(unitPrice, i.quantity), notes: i.notes ?? null };
        });
      }
      if (items.length === 0) throw new BusinessRuleError("Une demande de prix exige au moins une ligne", "BUSINESS_RULE", { messageKey: "errors.noLines" });
      const currency = input.currency ?? supplier.currency;
      const exchangeRate = await resolveRate(tx, actor.companyId, currency);
      const number = await nextDocumentNumber(tx, actor.companyId, "SUPPLIER_QUOTATION");
      const created = await tx.supplierQuotation.create({
        data: {
          companyId: actor.companyId, supplierId: supplier.id, purchaseRequestId: request?.id ?? null, number, status: "DRAFT", currency, exchangeRate, validUntil: toDate(input.validUntil), notes: input.notes ?? null,
          totalAmount: money.sum(items.map((i) => i.lineTotal)), createdById: actor.id, items: { create: items },
        },
        select: quotationSelect,
      });
      if (request && request.status === "APPROVED") await tx.purchaseRequest.update({ where: { id: request.id }, data: { status: "QUOTED" } });
      await recordAudit(tx, auditor, { action: "CREATE", module: "procurement", entityType: "supplier_quotation", entityId: created.id, summary: `Demande de prix ${number} créée pour ${supplier.name}${request ? ` (demande ${request.number})` : ""}`, after: { number, supplierId: supplier.id, purchaseRequestId: request?.id ?? null, currency, items } });
      return this.shaped(tx, actor.companyId, created);
    });
  }

  async send(actor: RequestActor, id: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.companyId, id);
      if (row.status !== "DRAFT") throw new BusinessRuleError(`La demande de prix ${row.number} est ${row.status}`, "BUSINESS_RULE", { messageKey: "errors.invalidStatus", messageParams: { status: row.status } });
      const updated = await tx.supplierQuotation.update({ where: { id }, data: { status: "SENT", sentAt: new Date() }, select: quotationSelect });
      await recordAudit(tx, auditor, { action: "STATUS_CHANGE", module: "procurement", entityType: "supplier_quotation", entityId: id, summary: `Demande de prix ${row.number} envoyée à ${row.supplier.name}`, before: { status: "DRAFT" }, after: { status: "SENT" } });
      return this.shaped(tx, actor.companyId, updated);
    });
  }

  /** L'offre du fournisseur : prix par ligne dans sa devise, taux du jour figé, délai, validité. */
  async recordOffer(actor: RequestActor, id: string, input: RecordQuotationOfferInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.companyId, id);
      if (!["DRAFT", "SENT", "RECEIVED"].includes(row.status)) throw new BusinessRuleError(`La demande de prix ${row.number} est ${row.status}`, "BUSINESS_RULE", { messageKey: "errors.invalidStatus", messageParams: { status: row.status } });
      const byId = new Map(row.items.map((i) => [i.id, i]));
      for (const line of input.items) if (!byId.has(line.itemId)) throw new NotFoundError("Ligne de devis");
      const exchangeRate = await resolveRate(tx, actor.companyId, input.currency, input.exchangeRate);
      let total = money.zero;
      for (const line of input.items) {
        const current = byId.get(line.itemId)!;
        const qty = line.quantity ? quantity.normalize(line.quantity) : q(current.quantity);
        const unitPrice = money.normalize(line.unitPrice);
        const lineTotal = money.multiply(unitPrice, qty);
        total = money.add(total, lineTotal);
        await tx.supplierQuotationItem.update({ where: { id: line.itemId }, data: { quantity: qty, unitPrice, lineTotal } });
      }
      for (const item of row.items) if (!input.items.some((l) => l.itemId === item.id)) total = money.add(total, m(item.lineTotal));
      const updated = await tx.supplierQuotation.update({
        where: { id },
        data: { status: "RECEIVED", receivedAt: new Date(), currency: input.currency, exchangeRate, totalAmount: total, leadTimeDays: input.leadTimeDays ?? null, validUntil: toDate(input.validUntil) ?? row.validUntil, ...(input.notes !== undefined ? { notes: input.notes } : {}) },
        select: quotationSelect,
      });
      await recordAudit(tx, auditor, { action: "UPDATE", module: "procurement", entityType: "supplier_quotation", entityId: id, summary: `Offre enregistrée sur ${row.number} : ${total} ${input.currency} (taux ${exchangeRate})`, before: { status: row.status, totalAmount: m(row.totalAmount) }, after: { status: "RECEIVED", currency: input.currency, exchangeRate, totalAmount: total, items: input.items } });
      return this.shaped(tx, actor.companyId, updated);
    });
  }

  async attachDocument(actor: RequestActor, id: string, fileUrl: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.companyId, id);
      const updated = await tx.supplierQuotation.update({ where: { id }, data: { documentUrl: fileUrl }, select: quotationSelect });
      await recordAudit(tx, auditor, { action: "UPDATE", module: "procurement", entityType: "supplier_quotation", entityId: id, summary: `Document joint à la demande de prix ${row.number}`, before: { documentUrl: row.documentUrl }, after: { documentUrl: fileUrl } });
      return this.shaped(tx, actor.companyId, updated);
    });
  }

  /** Tableau comparatif par produit : chaque offre reçue, convertie en devise société, la moins chère marquée. */
  async comparison(actor: RequestActor, purchaseRequestId: string) {
    const request = await prisma.purchaseRequest.findFirst({ where: { id: purchaseRequestId, companyId: actor.companyId }, select: { id: true, number: true, status: true, items: { select: { productId: true, quantity: true, estimatedUnitPrice: true, product: productSelect } } } });
    if (!request) throw new NotFoundError("Demande d'achat");
    const base = await companyCurrency(prisma, actor.companyId);
    const quotations = await prisma.supplierQuotation.findMany({ where: { companyId: actor.companyId, purchaseRequestId, status: { in: ["RECEIVED", "SELECTED", "REJECTED"] } }, select: quotationSelect, orderBy: { createdAt: "asc" } });
    const columns = quotations.map((quo) => ({ id: quo.id, number: quo.number, status: quo.status, supplier: quo.supplier, currency: quo.currency, exchangeRate: rate(quo.exchangeRate), leadTimeDays: quo.leadTimeDays, validUntil: dateOnly(quo.validUntil), totalBase: money.convert(m(quo.totalAmount), rate(quo.exchangeRate)) }));
    const products = new Map<string, { productId: string; product: ReturnType<typeof shapeProduct>; quantity: string }>();
    for (const item of request.items) products.set(item.productId, { productId: item.productId, product: shapeProduct(item.product), quantity: q(item.quantity) });
    for (const quo of quotations) for (const item of quo.items) if (!products.has(item.productId)) products.set(item.productId, { productId: item.productId, product: shapeProduct(item.product), quantity: q(item.quantity) });

    const rows = [...products.values()].map((line) => {
      const offers = quotations.map((quo) => {
        const item = quo.items.find((i) => i.productId === line.productId);
        if (!item) return { quotationId: quo.id, unitPrice: null, unitPriceBase: null, lineTotalBase: null, cheapest: false };
        const r = rate(quo.exchangeRate);
        return { quotationId: quo.id, unitPrice: m(item.unitPrice), unitPriceBase: money.convert(m(item.unitPrice), r), lineTotalBase: money.convert(m(item.lineTotal), r), cheapest: false };
      });
      const priced = offers.filter((o) => o.unitPriceBase !== null && money.isPositive(o.unitPriceBase));
      if (priced.length > 0) {
        const min = priced.reduce((best, o) => (money.lessThan(o.unitPriceBase!, best.unitPriceBase!) ? o : best), priced[0]!);
        for (const o of offers) o.cheapest = o.unitPriceBase !== null && money.equals(o.unitPriceBase, min.unitPriceBase!);
      }
      return { ...line, offers };
    });
    const cheapestTotal = columns.filter((c) => money.isPositive(c.totalBase)).reduce<(typeof columns)[number] | null>((best, c) => (best === null || money.lessThan(c.totalBase, best.totalBase) ? c : best), null);
    return { purchaseRequest: { id: request.id, number: request.number, status: request.status }, baseCurrency: base, quotations: columns.map((c) => ({ ...c, cheapestTotal: cheapestTotal?.id === c.id })), rows, receivedCount: quotations.filter((qq) => qq.status !== "REJECTED").length };
  }

  /** Retient une offre ; les autres devis de la même demande sont rejetés. */
  async select(actor: RequestActor, id: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.companyId, id);
      if (row.status !== "RECEIVED") throw new BusinessRuleError(`La demande de prix ${row.number} est ${row.status} : seule une offre reçue peut être retenue`, "BUSINESS_RULE", { messageKey: "errors.quotationNotReceived" });
      const updated = await tx.supplierQuotation.update({ where: { id }, data: { status: "SELECTED" }, select: quotationSelect });
      let rejected = 0;
      if (row.purchaseRequest) {
        const others = await tx.supplierQuotation.updateMany({ where: { companyId: actor.companyId, purchaseRequestId: row.purchaseRequest.id, id: { not: id }, status: { in: ["DRAFT", "SENT", "RECEIVED"] } }, data: { status: "REJECTED" } });
        rejected = others.count;
      }
      await recordAudit(tx, auditor, { action: "APPROVE", module: "procurement", entityType: "supplier_quotation", entityId: id, summary: `Offre ${row.number} de ${row.supplier.name} retenue${rejected ? ` ; ${rejected} autre(s) devis rejeté(s)` : ""}`, before: { status: "RECEIVED" }, after: { status: "SELECTED", rejectedOthers: rejected } });
      return this.shaped(tx, actor.companyId, updated);
    });
  }

  async cancel(actor: RequestActor, id: string, reason: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.companyId, id);
      if (["CANCELLED", "SELECTED"].includes(row.status) && row.orders.some((o) => o.status !== "CANCELLED")) throw new BusinessRuleError("Une commande est issue de ce devis", "BUSINESS_RULE", { messageKey: "errors.quotationHasOrders" });
      if (row.status === "CANCELLED") throw new BusinessRuleError(`La demande de prix ${row.number} est déjà annulée`, "BUSINESS_RULE", { messageKey: "errors.invalidStatus", messageParams: { status: row.status } });
      const updated = await tx.supplierQuotation.update({ where: { id }, data: { status: "CANCELLED", notes: [row.notes, `Annulation : ${reason}`].filter(Boolean).join("\n") }, select: quotationSelect });
      await recordAudit(tx, auditor, { action: "CANCEL", module: "procurement", entityType: "supplier_quotation", entityId: id, summary: `Demande de prix ${row.number} annulée : ${reason}`, before: { status: row.status }, after: { status: "CANCELLED", reason } });
      return this.shaped(tx, actor.companyId, updated);
    });
  }
}
