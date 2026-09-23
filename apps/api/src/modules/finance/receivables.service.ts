import { Injectable } from "@nestjs/common";
import { money, type AgingQuery, type ListReceivablesQuery, type OverdueInvoicesQuery, type StatementQuery } from "@medpharma/shared";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction } from "../../core/db.js";
import { NotFoundError } from "../../core/errors.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { SettingsService } from "../settings/settings.service.js";
import { agingBucketOf, companyHeader, dateOnly, daysLate, emptyAging, isoDate, m, OPEN_INVOICE_STATUSES, todayUtc, type AgingBucket } from "./common.js";

/**
 * Créances clients (§23, §34).
 *
 * Rien n'est stocké ici : l'encours d'un client est la somme des soldes de ses
 * factures ouvertes, recalculée à chaque lecture. L'état de compte reconstruit
 * le mouvement du compte sur une période — solde initial, factures, avoirs,
 * paiements, solde final — et son solde final se vérifie par addition.
 */

@Injectable()
export class ReceivablesService {
  constructor(private readonly settings: SettingsService) {}

  /** L'encours par client : total dû, échu, non échu, dernier paiement. */
  async byCustomer(actor: RequestActor, query: ListReceivablesQuery) {
    const today = todayUtc();
    const rows = await prisma.invoice.findMany({
      where: {
        companyId: actor.companyId,
        status: { in: [...OPEN_INVOICE_STATUSES] },
        ...(query.customerId ? { customerId: query.customerId } : {}),
        ...(query.q ? { customer: { name: { contains: query.q, mode: "insensitive" } } } : {}),
      },
      select: { id: true, customerId: true, balance: true, dueDate: true, status: true, customer: { select: { id: true, code: true, name: true, phone: true, email: true, creditLimit: true, paymentTermDays: true, salesRepId: true } } },
      take: 20_000,
    });

    const byCustomer = new Map<string, { customer: (typeof rows)[number]["customer"]; total: string; overdue: string; notDue: string; invoices: number; oldestDueDate: string | null; maxDaysLate: number }>();
    for (const row of rows) {
      const entry = byCustomer.get(row.customerId) ?? { customer: row.customer, total: money.zero, overdue: money.zero, notDue: money.zero, invoices: 0, oldestDueDate: null, maxDaysLate: 0 };
      const balance = m(row.balance);
      const late = daysLate(row.dueDate, today);
      entry.total = money.add(entry.total, balance);
      if (late > 0) entry.overdue = money.add(entry.overdue, balance);
      else entry.notDue = money.add(entry.notDue, balance);
      entry.invoices += 1;
      entry.maxDaysLate = Math.max(entry.maxDaysLate, late);
      const due = isoDate(row.dueDate)!;
      if (!entry.oldestDueDate || due < entry.oldestDueDate) entry.oldestDueDate = due;
      byCustomer.set(row.customerId, entry);
    }

    const customerIds = [...byCustomer.keys()];
    const lastPayments = customerIds.length
      ? await prisma.payment.groupBy({ by: ["customerId"], where: { companyId: actor.companyId, direction: "IN", status: "CONFIRMED", customerId: { in: customerIds } }, _max: { paidAt: true }, _sum: { amount: true } })
      : [];
    const lastByCustomer = new Map(lastPayments.map((p) => [p.customerId ?? "", p]));

    let data = customerIds.map((id) => {
      const entry = byCustomer.get(id)!;
      const last = lastByCustomer.get(id);
      return {
        customerId: id,
        customer: { ...entry.customer, creditLimit: m(entry.customer.creditLimit) },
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

    const total = data.length;
    const page = data.slice((query.page - 1) * query.pageSize, query.page * query.pageSize);
    return {
      data: page,
      total,
      totalDue: money.sum(data.map((row) => row.total)),
      totalOverdue: money.sum(data.map((row) => row.overdue)),
      totalNotDue: money.sum(data.map((row) => row.notDue)),
    };
  }

  /** Balance âgée (§34) : 0–30, 31–60, 61–90, +90 jours de retard, par client. */
  async aging(actor: RequestActor, query: AgingQuery) {
    const asOf = query.asOf ? dateOnly(query.asOf) : todayUtc();
    const rows = await prisma.invoice.findMany({
      where: { companyId: actor.companyId, status: { in: [...OPEN_INVOICE_STATUSES] }, ...(query.customerId ? { customerId: query.customerId } : {}) },
      select: { customerId: true, balance: true, dueDate: true, customer: { select: { id: true, code: true, name: true } } },
      take: 20_000,
    });
    const byCustomer = new Map<string, { customer: { id: string; code: string; name: string }; buckets: Record<AgingBucket, string>; total: string }>();
    for (const row of rows) {
      const entry = byCustomer.get(row.customerId) ?? { customer: row.customer, buckets: emptyAging(), total: money.zero };
      const bucket = agingBucketOf(daysLate(row.dueDate, asOf));
      entry.buckets[bucket] = money.add(entry.buckets[bucket], m(row.balance));
      entry.total = money.add(entry.total, m(row.balance));
      byCustomer.set(row.customerId, entry);
    }
    const data = [...byCustomer.values()].sort((a, b) => Number(b.total) - Number(a.total));
    const totals = emptyAging();
    for (const row of data) for (const bucket of Object.keys(totals) as AgingBucket[]) totals[bucket] = money.add(totals[bucket], row.buckets[bucket]);
    return { asOf: isoDate(asOf)!, data, totals, total: money.sum(data.map((r) => r.total)) };
  }

  /** Les factures échues, avec leurs jours de retard. */
  async overdue(actor: RequestActor, query: OverdueInvoicesQuery) {
    const today = todayUtc();
    const where: Prisma.InvoiceWhereInput = {
      companyId: actor.companyId,
      status: { in: [...OPEN_INVOICE_STATUSES] },
      dueDate: { lt: new Date(today.getTime() - query.minDaysLate * 86_400_000) },
      ...(query.customerId ? { customerId: query.customerId } : {}),
      ...(query.q ? { OR: [{ number: { contains: query.q, mode: "insensitive" } }, { customer: { name: { contains: query.q, mode: "insensitive" } } }] } : {}),
    };
    const [rows, total, sum] = await Promise.all([
      prisma.invoice.findMany({
        where,
        select: { id: true, number: true, issueDate: true, dueDate: true, currency: true, total: true, amountPaid: true, creditApplied: true, balance: true, status: true, customer: { select: { id: true, code: true, name: true, phone: true, salesRepId: true } } },
        orderBy: { dueDate: "asc" },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      prisma.invoice.count({ where }),
      prisma.invoice.aggregate({ where, _sum: { balance: true } }),
    ]);
    return {
      data: rows.map((row) => ({
        id: row.id, number: row.number, issueDate: isoDate(row.issueDate)!, dueDate: isoDate(row.dueDate)!, currency: row.currency,
        total: m(row.total), amountPaid: m(row.amountPaid), creditApplied: m(row.creditApplied), balance: m(row.balance), status: row.status,
        daysLate: daysLate(row.dueDate, today), customer: row.customer,
      })),
      total,
      totalOverdue: m(sum._sum.balance),
    };
  }

  /**
   * État de compte d'un client (§34) : solde initial, puis chaque facture,
   * avoir et paiement de la période, solde final. Le solde final se vérifie :
   * initial + factures − avoirs − paiements.
   */
  async statement(actor: RequestActor, customerId: string, query: StatementQuery, auditor: AuditActor) {
    const customer = await prisma.customer.findFirst({
      where: { id: customerId, companyId: actor.companyId, deletedAt: null },
      select: { id: true, code: true, name: true, legalName: true, address: true, city: true, country: true, phone: true, email: true, taxNumber: true, currency: true, creditLimit: true, paymentTermDays: true },
    });
    if (!customer) throw new NotFoundError("Client");
    const from = query.from ? dateOnly(query.from) : null;
    const to = query.to ? dateOnly(query.to) : todayUtc();
    const toExclusive = new Date(to.getTime() + 86_400_000);

    const issued = { companyId: actor.companyId, customerId, status: { not: "CANCELLED" }, issuedAt: { not: null } } as const;
    const [openingInvoices, openingCredits, openingPayments] = from
      ? await Promise.all([
          prisma.invoice.aggregate({ where: { ...issued, issueDate: { lt: from } }, _sum: { total: true } }),
          prisma.creditNote.aggregate({ where: { companyId: actor.companyId, customerId, status: { in: ["ISSUED", "APPLIED"] }, issueDate: { lt: from } }, _sum: { total: true } }),
          prisma.payment.aggregate({ where: { companyId: actor.companyId, customerId, direction: "IN", status: "CONFIRMED", paidAt: { lt: from } }, _sum: { amount: true } }),
        ])
      : [null, null, null];
    const openingBalance = from
      ? money.subtract(money.subtract(m(openingInvoices!._sum.total), m(openingCredits!._sum.total)), m(openingPayments!._sum.amount))
      : money.zero;

    const period = (field: "issueDate" | "paidAt") =>
      field === "issueDate"
        ? { ...(from ? { gte: from } : {}), lte: to }
        : { ...(from ? { gte: from } : {}), lt: toExclusive };

    const [invoices, creditNotes, payments] = await Promise.all([
      prisma.invoice.findMany({ where: { ...issued, issueDate: period("issueDate") }, select: { id: true, number: true, issueDate: true, dueDate: true, total: true, balance: true, status: true }, orderBy: { issueDate: "asc" }, take: 5000 }),
      prisma.creditNote.findMany({ where: { companyId: actor.companyId, customerId, status: { in: ["ISSUED", "APPLIED"] }, issueDate: period("issueDate") }, select: { id: true, number: true, issueDate: true, total: true, reason: true }, orderBy: { issueDate: "asc" }, take: 5000 }),
      prisma.payment.findMany({ where: { companyId: actor.companyId, customerId, direction: "IN", status: "CONFIRMED", paidAt: period("paidAt") }, select: { id: true, number: true, receiptNumber: true, paidAt: true, amount: true, reference: true, paymentMethod: { select: { name: true, nameAr: true } } }, orderBy: { paidAt: "asc" }, take: 5000 }),
    ]);

    const lines = [
      ...invoices.map((row) => ({ date: isoDate(row.issueDate)!, kind: "INVOICE" as const, id: row.id, number: row.number, label: row.number, debit: m(row.total), credit: money.zero, dueDate: isoDate(row.dueDate), status: row.status })),
      ...creditNotes.map((row) => ({ date: isoDate(row.issueDate)!, kind: "CREDIT_NOTE" as const, id: row.id, number: row.number, label: row.reason, debit: money.zero, credit: m(row.total), dueDate: null, status: null })),
      ...payments.map((row) => ({ date: isoDate(row.paidAt)!, kind: "PAYMENT" as const, id: row.id, number: row.receiptNumber ?? row.number, label: row.paymentMethod.name, debit: money.zero, credit: m(row.amount), dueDate: null, status: null })),
    ].sort((a, b) => (a.date === b.date ? a.kind.localeCompare(b.kind) : a.date.localeCompare(b.date)));

    let running = openingBalance;
    const entries = lines.map((line) => {
      running = money.add(running, money.subtract(line.debit, line.credit));
      return { ...line, balance: running };
    });

    // Les avances non imputées expliquent l'écart entre le solde du compte et
    // la somme des soldes de factures : le client a payé plus que ce qu'on lui
    // a imputé.
    const advances = await prisma.payment.aggregate({ where: { companyId: actor.companyId, customerId, direction: "IN", status: "CONFIRMED" }, _sum: { unallocatedAmount: true } });
    const totalInvoiced = money.sum(invoices.map((row) => m(row.total)));
    const totalCredited = money.sum(creditNotes.map((row) => m(row.total)));
    const totalPaid = money.sum(payments.map((row) => m(row.amount)));
    const closingBalance = money.subtract(money.subtract(money.add(openingBalance, totalInvoiced), totalCredited), totalPaid);
    const company = await companyHeader(prisma, actor.companyId);
    const settings = {
      documentFooter: String(await this.settings.get(prisma, actor.companyId, "general.documentFooter")),
      dateFormat: String(await this.settings.get(prisma, actor.companyId, "general.dateFormat")),
    };
    await transaction((tx) => recordAudit(tx, auditor, { action: "PRINT", module: "finance", entityType: "customer", entityId: customerId, summary: `État de compte de ${customer.name} du ${query.from ?? "origine"} au ${isoDate(to)}` }));

    return {
      company,
      settings,
      customer: { ...customer, creditLimit: m(customer.creditLimit) },
      from: query.from ?? null,
      to: isoDate(to)!,
      openingBalance,
      entries,
      totalInvoiced,
      totalCredited,
      totalPaid,
      closingBalance,
      unallocatedAdvances: m(advances._sum.unallocatedAmount),
      /** Le solde final des factures encore ouvertes : il doit égaler `closingBalance` quand la période couvre tout. */
      openBalance: m((await prisma.invoice.aggregate({ where: { companyId: actor.companyId, customerId, status: { in: [...OPEN_INVOICE_STATUSES] } }, _sum: { balance: true } }))._sum.balance),
    };
  }
}
