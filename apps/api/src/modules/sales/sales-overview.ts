import { money } from "@medpharma/shared";
import { prisma, type DbClient } from "../../core/db.js";
import { dayOffset } from "../stock/fefo.js";
import { m } from "./sales-shared.js";

/**
 * Chiffres des ventes lus sans injection : le tableau de bord (§8) et la
 * fiche client (§18) les importent sans dépendre du module ventes.
 */

/** Factures qui pèsent encore sur le client. */
export const UNPAID_INVOICE_STATUSES = ["ISSUED", "PARTIALLY_PAID", "OVERDUE"] as const;
/** Commandes à crédit confirmées, pas encore facturées : elles engagent déjà le crédit. */
const OPEN_CREDIT_STATUSES = ["CONFIRMED", "RESERVED", "PICKING", "PARTIALLY_DELIVERED", "DELIVERED"] as const;

export interface CustomerExposure {
  /** Σ solde des factures ISSUED / PARTIALLY_PAID / OVERDUE. */
  unpaid: string;
  /** Part de `unpaid` portée par les factures OVERDUE. */
  overdue: string;
  /** Σ total des commandes CREDIT confirmées non facturées. */
  openCreditOrders: string;
}

export async function customerExposure(db: DbClient, customerId: string, options: { excludeOrderId?: string } = {}): Promise<CustomerExposure> {
  const [unpaid, overdue, orders] = await Promise.all([
    db.invoice.aggregate({ where: { customerId, status: { in: [...UNPAID_INVOICE_STATUSES] } }, _sum: { balance: true } }),
    db.invoice.aggregate({ where: { customerId, status: "OVERDUE" }, _sum: { balance: true } }),
    db.salesOrder.aggregate({ where: { customerId, paymentMode: "CREDIT", status: { in: [...OPEN_CREDIT_STATUSES] }, ...(options.excludeOrderId ? { NOT: { id: options.excludeOrderId } } : {}) }, _sum: { total: true } }),
  ]);
  return { unpaid: m(unpaid._sum.balance), overdue: m(overdue._sum.balance), openCreditOrders: m(orders._sum.total) };
}

export interface SalesOverview {
  today: string;
  week: string;
  month: string;
  year: string;
  orderCount: number;
  averageOrder: string;
  revenue: string;
  discounts: string;
  returns: string;
  net: string;
  trend: Array<{ label: string; value: string }>;
  /** Mêmes fenêtres décalées d'une période : la veille, le mois précédent à date, l'année précédente à date. */
  previous: { today: string; month: string; year: string };
  /** Commandes clients par statut, pour l'anneau du tableau de bord. */
  ordersByStatus: Array<{ status: string; count: number }>;
}

function labelOf(date: Date): string {
  return `${String(date.getUTCDate()).padStart(2, "0")}/${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Le bloc « ventes » : factures émises non annulées, par période ; avoirs émis en retours ; tendance 30 jours. */
export async function salesOverview(companyId: string): Promise<SalesOverview> {
  const now = new Date();
  const today = dayOffset(0, now);
  const weekStart = dayOffset(-((now.getUTCDay() + 6) % 7), now);
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const yearStart = new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
  const trendStart = dayOffset(-29, now);
  const issued = { companyId, status: { not: "CANCELLED" }, issuedAt: { not: null } } as const;
  // Fenêtres de comparaison : même profondeur, une période plus tôt.
  const yesterday = dayOffset(-1, now);
  const prevMonthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const prevMonthCursor = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, now.getUTCDate() + 1));
  const prevYearStart = new Date(Date.UTC(now.getUTCFullYear() - 1, 0, 1));
  const prevYearCursor = new Date(Date.UTC(now.getUTCFullYear() - 1, now.getUTCMonth(), now.getUTCDate() + 1));

  const sumSince = (from: Date) => prisma.invoice.aggregate({ where: { ...issued, issueDate: { gte: from } }, _sum: { total: true, discountTotal: true }, _count: { _all: true } });
  const sumBetween = (from: Date, before: Date) => prisma.invoice.aggregate({ where: { ...issued, issueDate: { gte: from, lt: before } }, _sum: { total: true } });
  const [day, week, month, year, returns, trendRows, prevDay, prevMonth, prevYear, statusRows] = await Promise.all([
    sumSince(today),
    sumSince(weekStart),
    sumSince(monthStart),
    sumSince(yearStart),
    prisma.creditNote.aggregate({ where: { companyId, status: { in: ["ISSUED", "APPLIED"] }, issueDate: { gte: yearStart } }, _sum: { total: true } }),
    prisma.$queryRaw<Array<{ day: Date; total: string }>>`
      SELECT issue_date AS day, COALESCE(SUM(total), 0)::text AS total
      FROM invoices
      WHERE company_id = ${companyId}::uuid AND status <> 'CANCELLED' AND issued_at IS NOT NULL AND issue_date >= ${trendStart}::date
      GROUP BY issue_date
    `,
    sumBetween(yesterday, today),
    sumBetween(prevMonthStart, prevMonthCursor),
    sumBetween(prevYearStart, prevYearCursor),
    prisma.salesOrder.groupBy({ by: ["status"], where: { companyId }, _count: { _all: true } }),
  ]);

  const byDay = new Map(trendRows.map((r) => [r.day.toISOString().slice(0, 10), m(r.total)]));
  const trend: SalesOverview["trend"] = [];
  for (let i = 0; i < 30; i += 1) {
    const day = dayOffset(i, trendStart);
    trend.push({ label: labelOf(day), value: byDay.get(day.toISOString().slice(0, 10)) ?? money.zero });
  }

  const yearTotal = m(year._sum.total);
  const returnsTotal = m(returns._sum.total);
  const orderCount = month._count._all;
  return {
    today: m(day._sum.total),
    week: m(week._sum.total),
    month: m(month._sum.total),
    year: yearTotal,
    orderCount,
    averageOrder: orderCount > 0 ? money.divide(m(month._sum.total), String(orderCount)) : money.zero,
    revenue: yearTotal,
    discounts: m(year._sum.discountTotal),
    returns: returnsTotal,
    net: money.subtract(yearTotal, returnsTotal),
    trend,
    previous: { today: m(prevDay._sum.total), month: m(prevMonth._sum.total), year: m(prevYear._sum.total) },
    ordersByStatus: statusRows.map((row) => ({ status: row.status, count: row._count._all })).sort((a, b) => b.count - a.count),
  };
}

export interface ReceivablesOverview {
  receivables: string;
  overdueReceivables: string;
  unpaidInvoices: number;
}

export async function receivablesOverview(companyId: string): Promise<ReceivablesOverview> {
  const [unpaid, overdue] = await Promise.all([
    prisma.invoice.aggregate({ where: { companyId, status: { in: [...UNPAID_INVOICE_STATUSES] } }, _sum: { balance: true }, _count: { _all: true } }),
    prisma.invoice.aggregate({ where: { companyId, status: "OVERDUE" }, _sum: { balance: true } }),
  ]);
  return { receivables: m(unpaid._sum.balance), overdueReceivables: m(overdue._sum.balance), unpaidInvoices: unpaid._count._all };
}

export function pendingSalesOrders(companyId: string): Promise<number> {
  return prisma.salesOrder.count({ where: { companyId, status: { in: ["DRAFT", "PENDING_CREDIT", "CONFIRMED", "RESERVED", "PICKING"] } } });
}

export function pendingSalesReturns(companyId: string): Promise<number> {
  return prisma.salesReturn.count({ where: { companyId, status: { in: ["REQUESTED", "APPROVED", "QUARANTINE", "QUALITY_CONTROL"] } } });
}
