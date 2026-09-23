import { Injectable } from "@nestjs/common";
import {
  money,
  type AgingQuery,
  type CreateSupplierInvoiceInput,
  type DueScheduleQuery,
  type ListPayablesQuery,
  type ListSupplierInvoicesQuery,
  type UpdateSupplierInvoiceInput,
} from "@medpharma/shared";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient } from "../../core/db.js";
import { BusinessRuleError, NotFoundError } from "../../core/errors.js";
import { nextDocumentNumber } from "../../core/numbering.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { AccountingService } from "../accounting/accounting.service.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { SettingsService } from "../settings/settings.service.js";
import { agingBucketOf, dateOnly, daysLate, emptyAging, invalidStatus, isoDate, m, OPEN_INVOICE_STATUSES, rate, resolveRate, todayUtc, type AgingBucket } from "./common.js";

/**
 * Dettes fournisseurs (§23).
 *
 * La plupart des factures fournisseurs naissent à la clôture d'un contrôle
 * qualité ; celles qui n'ont pas de réception (loyer facturé par un
 * fournisseur, prestation) se saisissent ici. Une facture émise ne se modifie
 * plus : elle s'annule.
 */

const supplierInvoiceSelect = {
  id: true, number: true, supplierInvoiceNumber: true, status: true, issueDate: true, dueDate: true,
  currency: true, exchangeRate: true, subtotal: true, taxTotal: true, total: true, totalBase: true, amountPaid: true, balance: true,
  notes: true, journalEntryId: true, cancelledAt: true, cancelReason: true, createdById: true, createdAt: true, updatedAt: true,
  supplier: { select: { id: true, code: true, name: true, currency: true, paymentTermDays: true } },
  purchaseOrder: { select: { id: true, number: true } },
  goodsReceipt: { select: { id: true, number: true } },
  allocations: { select: { id: true, amount: true, createdAt: true, payment: { select: { id: true, number: true, paidAt: true, status: true } } }, orderBy: { createdAt: "asc" } },
} satisfies Prisma.SupplierInvoiceSelect;

type SupplierInvoiceRow = Prisma.SupplierInvoiceGetPayload<{ select: typeof supplierInvoiceSelect }>;

export function shapeSupplierInvoice(row: SupplierInvoiceRow) {
  return {
    id: row.id,
    number: row.number,
    supplierInvoiceNumber: row.supplierInvoiceNumber,
    status: row.status,
    issueDate: isoDate(row.issueDate)!,
    dueDate: isoDate(row.dueDate)!,
    daysLate: OPEN_INVOICE_STATUSES.includes(row.status as (typeof OPEN_INVOICE_STATUSES)[number]) ? daysLate(row.dueDate) : 0,
    currency: row.currency,
    exchangeRate: rate(row.exchangeRate),
    subtotal: m(row.subtotal),
    taxTotal: m(row.taxTotal),
    total: m(row.total),
    totalBase: m(row.totalBase),
    amountPaid: m(row.amountPaid),
    balance: m(row.balance),
    notes: row.notes,
    journalEntryId: row.journalEntryId,
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
    cancelReason: row.cancelReason,
    supplier: row.supplier,
    purchaseOrder: row.purchaseOrder,
    goodsReceipt: row.goodsReceipt,
    createdById: row.createdById,
    createdAt: row.createdAt.toISOString(),
    payments: row.allocations
      .filter((a) => a.payment.status !== "CANCELLED")
      .map((a) => ({ id: a.id, amount: m(a.amount), paymentId: a.payment.id, paymentNumber: a.payment.number, paidAt: a.payment.paidAt.toISOString(), status: a.payment.status })),
  };
}

export type SupplierInvoiceView = ReturnType<typeof shapeSupplierInvoice>;

@Injectable()
export class PayablesService {
  constructor(
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
    private readonly accounting: AccountingService,
  ) {}

  private async load(db: DbClient, companyId: string, id: string): Promise<SupplierInvoiceRow> {
    const row = await db.supplierInvoice.findFirst({ where: { id, companyId }, select: supplierInvoiceSelect });
    if (!row) throw new NotFoundError("Facture fournisseur");
    return row;
  }

  // ---------------------------------------------------------------------------
  // Encours
  // ---------------------------------------------------------------------------

  /** L'encours par fournisseur : total dû, échu, non échu, dernier règlement. */
  async bySupplier(actor: RequestActor, query: ListPayablesQuery) {
    const today = todayUtc();
    const rows = await prisma.supplierInvoice.findMany({
      where: {
        companyId: actor.companyId,
        status: { in: [...OPEN_INVOICE_STATUSES] },
        ...(query.supplierId ? { supplierId: query.supplierId } : {}),
        ...(query.q ? { supplier: { name: { contains: query.q, mode: "insensitive" } } } : {}),
      },
      select: { supplierId: true, balance: true, dueDate: true, supplier: { select: { id: true, code: true, name: true, phone: true, email: true, paymentTermDays: true } } },
      take: 20_000,
    });
    const bySupplier = new Map<string, { supplier: (typeof rows)[number]["supplier"]; total: string; overdue: string; notDue: string; invoices: number; oldestDueDate: string | null; maxDaysLate: number }>();
    for (const row of rows) {
      const entry = bySupplier.get(row.supplierId) ?? { supplier: row.supplier, total: money.zero, overdue: money.zero, notDue: money.zero, invoices: 0, oldestDueDate: null, maxDaysLate: 0 };
      const balance = m(row.balance);
      const late = daysLate(row.dueDate, today);
      entry.total = money.add(entry.total, balance);
      if (late > 0) entry.overdue = money.add(entry.overdue, balance);
      else entry.notDue = money.add(entry.notDue, balance);
      entry.invoices += 1;
      entry.maxDaysLate = Math.max(entry.maxDaysLate, late);
      const due = isoDate(row.dueDate)!;
      if (!entry.oldestDueDate || due < entry.oldestDueDate) entry.oldestDueDate = due;
      bySupplier.set(row.supplierId, entry);
    }
    const supplierIds = [...bySupplier.keys()];
    const lastPayments = supplierIds.length
      ? await prisma.payment.groupBy({ by: ["supplierId"], where: { companyId: actor.companyId, direction: "OUT", status: "CONFIRMED", supplierId: { in: supplierIds } }, _max: { paidAt: true }, _sum: { amount: true } })
      : [];
    const lastBySupplier = new Map(lastPayments.map((p) => [p.supplierId ?? "", p]));

    let data = supplierIds.map((id) => {
      const entry = bySupplier.get(id)!;
      const last = lastBySupplier.get(id);
      return {
        supplierId: id,
        supplier: entry.supplier,
        total: entry.total,
        overdue: entry.overdue,
        notDue: entry.notDue,
        invoices: entry.invoices,
        oldestDueDate: entry.oldestDueDate,
        maxDaysLate: entry.maxDaysLate,
        lastPaymentAt: last?._max.paidAt?.toISOString() ?? null,
        paidToDate: m(last?._sum.amount),
      };
    });
    if (query.overdueOnly) data = data.filter((row) => money.isPositive(row.overdue));
    data.sort((a, b) => Number(b.total) - Number(a.total));
    return {
      data: data.slice((query.page - 1) * query.pageSize, query.page * query.pageSize),
      total: data.length,
      totalDue: money.sum(data.map((row) => row.total)),
      totalOverdue: money.sum(data.map((row) => row.overdue)),
      totalNotDue: money.sum(data.map((row) => row.notDue)),
    };
  }

  async aging(actor: RequestActor, query: AgingQuery) {
    const asOf = query.asOf ? dateOnly(query.asOf) : todayUtc();
    const rows = await prisma.supplierInvoice.findMany({
      where: { companyId: actor.companyId, status: { in: [...OPEN_INVOICE_STATUSES] }, ...(query.supplierId ? { supplierId: query.supplierId } : {}) },
      select: { supplierId: true, balance: true, dueDate: true, supplier: { select: { id: true, code: true, name: true } } },
      take: 20_000,
    });
    const bySupplier = new Map<string, { supplier: { id: string; code: string; name: string }; buckets: Record<AgingBucket, string>; total: string }>();
    for (const row of rows) {
      const entry = bySupplier.get(row.supplierId) ?? { supplier: row.supplier, buckets: emptyAging(), total: money.zero };
      const bucket = agingBucketOf(daysLate(row.dueDate, asOf));
      entry.buckets[bucket] = money.add(entry.buckets[bucket], m(row.balance));
      entry.total = money.add(entry.total, m(row.balance));
      bySupplier.set(row.supplierId, entry);
    }
    const data = [...bySupplier.values()].sort((a, b) => Number(b.total) - Number(a.total));
    const totals = emptyAging();
    for (const row of data) for (const bucket of Object.keys(totals) as AgingBucket[]) totals[bucket] = money.add(totals[bucket], row.buckets[bucket]);
    return { asOf: isoDate(asOf)!, data, totals, total: money.sum(data.map((r) => r.total)) };
  }

  /** L'échéancier : ce qu'il faut décaisser dans les `days` prochains jours, et ce qui est déjà en retard. */
  async dueSchedule(actor: RequestActor, query: DueScheduleQuery) {
    const today = todayUtc();
    const horizon = new Date(today.getTime() + query.days * 86_400_000);
    const rows = await prisma.supplierInvoice.findMany({
      where: {
        companyId: actor.companyId,
        status: { in: [...OPEN_INVOICE_STATUSES] },
        dueDate: { lte: horizon },
        ...(query.supplierId ? { supplierId: query.supplierId } : {}),
      },
      select: { id: true, number: true, supplierInvoiceNumber: true, dueDate: true, currency: true, total: true, balance: true, status: true, supplier: { select: { id: true, code: true, name: true } } },
      orderBy: { dueDate: "asc" },
      take: 2000,
    });
    const data = rows.map((row) => ({
      id: row.id, number: row.number, supplierInvoiceNumber: row.supplierInvoiceNumber, dueDate: isoDate(row.dueDate)!,
      currency: row.currency, total: m(row.total), balance: m(row.balance), status: row.status,
      daysLate: daysLate(row.dueDate, today),
      daysToDue: Math.round((Date.UTC(row.dueDate.getUTCFullYear(), row.dueDate.getUTCMonth(), row.dueDate.getUTCDate()) - today.getTime()) / 86_400_000),
      supplier: row.supplier,
    }));
    return {
      days: query.days,
      horizon: isoDate(horizon)!,
      data,
      total: money.sum(data.map((row) => row.balance)),
      overdue: money.sum(data.filter((row) => row.daysLate > 0).map((row) => row.balance)),
    };
  }

  // ---------------------------------------------------------------------------
  // Factures fournisseurs
  // ---------------------------------------------------------------------------

  async listInvoices(actor: RequestActor, query: ListSupplierInvoicesQuery) {
    const where: Prisma.SupplierInvoiceWhereInput = {
      companyId: actor.companyId,
      ...(query.supplierId ? { supplierId: query.supplierId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.unpaidOnly ? { status: { in: [...OPEN_INVOICE_STATUSES] } } : {}),
      ...(query.from || query.to ? { issueDate: { ...(query.from ? { gte: dateOnly(query.from) } : {}), ...(query.to ? { lte: dateOnly(query.to) } : {}) } } : {}),
      ...(query.q
        ? { OR: [{ number: { contains: query.q, mode: "insensitive" } }, { supplierInvoiceNumber: { contains: query.q, mode: "insensitive" } }, { supplier: { name: { contains: query.q, mode: "insensitive" } } }] }
        : {}),
    };
    const [rows, total, unpaid] = await Promise.all([
      prisma.supplierInvoice.findMany({ where, select: supplierInvoiceSelect, orderBy: { createdAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.supplierInvoice.count({ where }),
      prisma.supplierInvoice.aggregate({ where: { ...where, status: { in: [...OPEN_INVOICE_STATUSES] } }, _sum: { balance: true } }),
    ]);
    return { data: rows.map(shapeSupplierInvoice), total, unpaidBalance: m(unpaid._sum.balance) };
  }

  async getInvoice(actor: RequestActor, id: string) {
    return shapeSupplierInvoice(await this.load(prisma, actor.companyId, id));
  }

  /** Saisie manuelle : une facture fournisseur sans réception, en brouillon. */
  async createInvoice(actor: RequestActor, input: CreateSupplierInvoiceInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const supplier = await tx.supplier.findFirst({ where: { id: input.supplierId, companyId: actor.companyId, deletedAt: null }, select: { id: true, code: true, name: true, status: true } });
      if (!supplier) throw new NotFoundError("Fournisseur");
      if (supplier.status === "BLOCKED") throw new BusinessRuleError(`Le fournisseur ${supplier.name} est bloqué`, "BUSINESS_RULE", { messageKey: "errors.supplierBlocked", messageParams: { supplier: supplier.name } });
      if (input.purchaseOrderId) {
        const order = await tx.purchaseOrder.findFirst({ where: { id: input.purchaseOrderId, companyId: actor.companyId }, select: { id: true } });
        if (!order) throw new NotFoundError("Bon de commande");
      }
      const exchangeRate = await resolveRate(tx, actor.companyId, input.currency, input.exchangeRate, input.issueDate);
      const total = money.add(input.subtotal, input.taxTotal);
      const number = await nextDocumentNumber(tx, actor.companyId, "SUPPLIER_INVOICE");
      const created = await tx.supplierInvoice.create({
        data: {
          companyId: actor.companyId, supplierId: supplier.id, purchaseOrderId: input.purchaseOrderId ?? null,
          number, supplierInvoiceNumber: input.supplierInvoiceNumber ?? null, status: "DRAFT",
          issueDate: dateOnly(input.issueDate), dueDate: dateOnly(input.dueDate),
          currency: input.currency, exchangeRate,
          subtotal: money.normalize(input.subtotal), taxTotal: money.normalize(input.taxTotal), total, totalBase: money.convert(total, exchangeRate),
          amountPaid: money.zero, balance: total, notes: input.notes ?? null, createdById: actor.id,
        },
        select: supplierInvoiceSelect,
      });
      await recordAudit(tx, auditor, { action: "CREATE", module: "finance", entityType: "supplier_invoice", entityId: created.id, summary: `Facture fournisseur ${number} saisie pour ${supplier.name} : ${total} ${input.currency}, échéance ${input.dueDate}`, after: shapeSupplierInvoice(created) });
      return shapeSupplierInvoice(created);
    });
  }

  async updateInvoice(actor: RequestActor, id: string, input: UpdateSupplierInvoiceInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await this.load(tx, actor.companyId, id);
      if (before.status !== "DRAFT") throw invalidStatus("La facture fournisseur", before.number, before.status, "errors.invalidSupplierInvoiceStatus");
      const subtotal = input.subtotal !== undefined ? money.normalize(input.subtotal) : m(before.subtotal);
      const taxTotal = input.taxTotal !== undefined ? money.normalize(input.taxTotal) : m(before.taxTotal);
      const total = money.add(subtotal, taxTotal);
      const exchangeRate = input.exchangeRate ? rate(input.exchangeRate) : rate(before.exchangeRate);
      const issueDate = input.issueDate ? dateOnly(input.issueDate) : before.issueDate;
      const dueDate = input.dueDate ? dateOnly(input.dueDate) : before.dueDate;
      if (dueDate < issueDate) throw new BusinessRuleError("L'échéance doit suivre la date d'émission", "BUSINESS_RULE", { messageKey: "errors.dueBeforeIssue" });
      const after = await tx.supplierInvoice.update({
        where: { id },
        data: {
          ...(input.supplierInvoiceNumber !== undefined ? { supplierInvoiceNumber: input.supplierInvoiceNumber } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
          issueDate, dueDate, exchangeRate, subtotal, taxTotal, total, totalBase: money.convert(total, exchangeRate), balance: money.subtract(total, m(before.amountPaid)),
        },
        select: supplierInvoiceSelect,
      });
      await recordAudit(tx, auditor, { action: "UPDATE", module: "finance", entityType: "supplier_invoice", entityId: id, summary: `Facture fournisseur ${after.number} modifiée : total ${m(after.total)}`, before: { total: m(before.total), dueDate: isoDate(before.dueDate) }, after: { total: m(after.total), dueDate: isoDate(after.dueDate) } });
      return shapeSupplierInvoice(after);
    });
  }

  /** Émission : la dette devient exigible et l'écriture 601/445/401 part. */
  async issueInvoice(actor: RequestActor, id: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const invoice = await this.load(tx, actor.companyId, id);
      if (invoice.status !== "DRAFT") throw invalidStatus("La facture fournisseur", invoice.number, invoice.status, "errors.invalidSupplierInvoiceStatus");
      if (!money.isPositive(m(invoice.total))) throw new BusinessRuleError("Une facture fournisseur doit porter un montant positif", "BUSINESS_RULE", { messageKey: "errors.supplierInvoiceEmpty" });
      const issued = await tx.supplierInvoice.update({ where: { id }, data: { status: "ISSUED", balance: money.subtract(m(invoice.total), m(invoice.amountPaid)) }, select: supplierInvoiceSelect });
      const entry = await this.accounting.postDocument(tx, {
        kind: "SUPPLIER_INVOICE", companyId: actor.companyId, userId: actor.id,
        invoice: { id: issued.id, number: issued.number, issueDate: issued.issueDate, subtotal: m(issued.subtotal), taxTotal: m(issued.taxTotal), total: m(issued.total), totalBase: m(issued.totalBase), exchangeRate: rate(issued.exchangeRate), supplierId: issued.supplier.id, supplierName: issued.supplier.name },
      });
      if (entry) await tx.supplierInvoice.update({ where: { id }, data: { journalEntryId: entry.id } });
      await recordAudit(tx, auditor, {
        action: "STATUS_CHANGE", module: "finance", entityType: "supplier_invoice", entityId: id,
        summary: `Facture fournisseur ${invoice.number} émise : ${m(invoice.total)} ${invoice.currency}, échéance ${isoDate(invoice.dueDate)}`,
        before: { status: "DRAFT" }, after: { status: "ISSUED", total: m(invoice.total), journalEntry: entry?.number ?? null },
      });
      return shapeSupplierInvoice(await this.load(tx, actor.companyId, id));
    });
  }

  async cancelInvoice(actor: RequestActor, id: string, reason: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const invoice = await this.load(tx, actor.companyId, id);
      if (invoice.status === "CANCELLED") throw invalidStatus("La facture fournisseur", invoice.number, invoice.status, "errors.invalidSupplierInvoiceStatus");
      if (money.isPositive(m(invoice.amountPaid))) throw new BusinessRuleError(`La facture ${invoice.number} porte un règlement`, "BUSINESS_RULE", { messageKey: "errors.supplierInvoicePaid" });
      const reversals = invoice.status === "DRAFT" ? [] : await this.accounting.reverseDocument(tx, { companyId: actor.companyId, referenceType: "SUPPLIER_INVOICE", referenceId: id, reason: `Annulation de la facture ${invoice.number}`, userId: actor.id });
      // Les montants restent : une facture annulée garde sa trace. Seul le
      // statut la sort des encours — toutes les requêtes filtrent dessus.
      const cancelled = await tx.supplierInvoice.update({ where: { id }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: reason }, select: supplierInvoiceSelect });
      await recordAudit(tx, auditor, {
        action: "CANCEL", module: "finance", entityType: "supplier_invoice", entityId: id,
        summary: `Facture fournisseur ${invoice.number} annulée — ${reason}${reversals.length ? ` (extourne ${reversals.join(", ")})` : ""}`,
        before: { status: invoice.status, total: m(invoice.total) }, after: { status: "CANCELLED", reason, reversals },
      });
      return shapeSupplierInvoice(cancelled);
    });
  }

  /**
   * Passe des échéances fournisseurs (§23) : les factures dont l'échéance
   * (+ tolérance) est dépassée passent OVERDUE, et la finance est prévenue.
   */
  async markOverdue(companyId: string, auditor: AuditActor): Promise<{ marked: number; notified: number }> {
    return transaction(async (tx) => {
      const grace = await this.settings.getNumber(tx, companyId, "finance.overdueGraceDays");
      const cutoff = new Date(todayUtc().getTime() - grace * 86_400_000);
      const due = await tx.supplierInvoice.findMany({
        where: { companyId, status: { in: ["ISSUED", "PARTIALLY_PAID"] }, dueDate: { lt: cutoff } },
        select: { id: true, number: true, balance: true, dueDate: true, currency: true, supplier: { select: { name: true } } },
      });
      if (due.length === 0) return { marked: 0, notified: 0 };
      await tx.supplierInvoice.updateMany({ where: { id: { in: due.map((d) => d.id) } }, data: { status: "OVERDUE" } });
      let notified = 0;
      for (const invoice of due) {
        notified += await this.notifications.notify(tx, {
          companyId, permission: "payables.view", type: "UNPAID_INVOICE", severity: "warning",
          title: `Facture fournisseur ${invoice.number} échue`,
          body: `${invoice.supplier.name} — solde ${m(invoice.balance)} ${invoice.currency}, échéance ${isoDate(invoice.dueDate)}`,
          link: `/finance/dettes?id=${invoice.id}`, entityType: "supplier_invoice", entityId: invoice.id, dedupKey: `UNPAID_INVOICE:supplier_invoice:${invoice.id}`,
        });
      }
      await recordAudit(tx, auditor, { action: "STATUS_CHANGE", module: "finance", entityType: "supplier_invoice", summary: `Passe des échéances fournisseurs : ${due.length} facture(s) passée(s) en OVERDUE (tolérance ${grace} j)`, after: { marked: due.map((d) => d.number), grace } });
      return { marked: due.length, notified };
    });
  }
}
