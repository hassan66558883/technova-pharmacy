import { money, quantity } from "@technova/shared";
import { prisma } from "../../core/db.js";
import { Prisma } from "../../generated/prisma/client.js";

/**
 * Les chiffres des ventes, lus sans injection : le tableau de bord et les
 * rapports les importent sans dépendre du module des ventes.
 *
 * Le chiffre d'affaires est net des retours ; la marge brute est le chiffre
 * hors taxe moins le coût des lots vendus (FEFO), retours déduits des deux côtés.
 */

export interface PeriodSales {
  count: number;
  revenue: string;
  margin: string;
}

export interface SalesOverview {
  today: PeriodSales;
  week: PeriodSales;
  month: PeriodSales;
  year: PeriodSales;
  /** Σ des soldes des ventes à crédit ouvertes. */
  customerCredit: string;
  /** Les 30 derniers jours, pour l'histogramme des ventes. */
  daily: Array<{ date: string; revenue: string; count: number }>;
  /** Les produits les plus vendus sur 30 jours (quantités nettes des retours). */
  topProducts: Array<{ productId: string; name: string; quantity: string; revenue: string }>;
  /** Clients actifs (fiche active) et ceux servis sur 90 jours. */
  customers: { active: number; servedLast90Days: number };
}

function startOfDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

/** Filtre SQL d'agence sur une table qui porte branch_id (alias donné). */
export function branchSql(alias: string, branchIds: string[] | null): Prisma.Sql {
  return branchIds === null ? Prisma.empty : Prisma.sql`AND ${Prisma.raw(alias)}.branch_id = ANY(${branchIds}::uuid[])`;
}

export async function periodSales(tenantId: string, from: Date, to: Date | null, branchIds: string[] | null): Promise<PeriodSales> {
  const upper = to ? Prisma.sql`AND s.sold_at < ${to}` : Prisma.empty;
  const [sales, returns] = await Promise.all([
    prisma.$queryRaw<Array<{ count: number; revenue: string; revenue_ht: string; cost: string }>>`
      SELECT COUNT(*)::int AS count,
             COALESCE(SUM(s.total - s.returned_amount), 0)::text AS revenue,
             COALESCE(SUM(s.total - s.tax_total), 0)::text AS revenue_ht,
             COALESCE(SUM(s.cost_total), 0)::text AS cost
      FROM sales s
      WHERE s.tenant_id = ${tenantId}::uuid AND s.status = 'COMPLETED' AND s.sold_at >= ${from} ${upper} ${branchSql("s", branchIds)}
    `,
    // Les retours approuvés des ventes de la période : hors taxe et au coût d'origine.
    prisma.$queryRaw<Array<{ value_ht: string; cost: string }>>`
      SELECT COALESCE(SUM(cri.line_total * CASE WHEN si.line_total > 0 THEN (si.line_total - si.tax_amount) / si.line_total ELSE 1 END), 0)::text AS value_ht,
             COALESCE(SUM(cri.quantity * si.unit_cost), 0)::text AS cost
      FROM customer_return_items cri
      JOIN customer_returns cr ON cr.id = cri.return_id AND cr.status = 'APPROVED'
      JOIN sale_items si ON si.id = cri.sale_item_id
      JOIN sales s ON s.id = cr.sale_id
      WHERE s.tenant_id = ${tenantId}::uuid AND s.status = 'COMPLETED' AND s.sold_at >= ${from} ${upper} ${branchSql("s", branchIds)}
    `,
  ]);
  const row = sales[0]!;
  const ret = returns[0]!;
  const netHt = money.subtract(money.normalize(row.revenue_ht), money.normalize(ret.value_ht));
  const netCost = money.subtract(money.normalize(row.cost), money.normalize(ret.cost));
  return { count: row.count, revenue: money.normalize(row.revenue), margin: money.subtract(netHt, netCost) };
}

export async function salesOverview(tenantId: string, branchIds: string[] | null): Promise<SalesOverview> {
  const now = new Date();
  const today = startOfDay(now);
  const weekStart = new Date(today.getTime() - ((today.getUTCDay() + 6) % 7) * 86_400_000);
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const yearStart = new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
  const since30 = new Date(today.getTime() - 29 * 86_400_000);
  const since90 = new Date(today.getTime() - 89 * 86_400_000);

  const [day, week, month, year, credit, daily, top, activeCustomers, served] = await Promise.all([
    periodSales(tenantId, today, null, branchIds),
    periodSales(tenantId, weekStart, null, branchIds),
    periodSales(tenantId, monthStart, null, branchIds),
    periodSales(tenantId, yearStart, null, branchIds),
    prisma.$queryRaw<Array<{ credit: string }>>`
      SELECT COALESCE(SUM(s.balance), 0)::text AS credit FROM sales s
      WHERE s.tenant_id = ${tenantId}::uuid AND s.status = 'COMPLETED' AND s.balance > 0 ${branchSql("s", branchIds)}
    `,
    prisma.$queryRaw<Array<{ day: Date; revenue: string; count: number }>>`
      SELECT date_trunc('day', s.sold_at) AS day, SUM(s.total - s.returned_amount)::text AS revenue, COUNT(*)::int AS count
      FROM sales s
      WHERE s.tenant_id = ${tenantId}::uuid AND s.status = 'COMPLETED' AND s.sold_at >= ${since30} ${branchSql("s", branchIds)}
      GROUP BY 1 ORDER BY 1
    `,
    prisma.$queryRaw<Array<{ product_id: string; name: string; quantity: string; revenue: string }>>`
      SELECT p.id AS product_id, p.name,
             SUM(si.quantity - si.returned_quantity)::text AS quantity,
             SUM(si.line_total)::text AS revenue
      FROM sale_items si
      JOIN sales s ON s.id = si.sale_id
      JOIN products p ON p.id = si.product_id
      WHERE s.tenant_id = ${tenantId}::uuid AND s.status = 'COMPLETED' AND s.sold_at >= ${since30} ${branchSql("s", branchIds)}
      GROUP BY p.id, p.name
      HAVING SUM(si.quantity - si.returned_quantity) > 0
      ORDER BY SUM(si.quantity - si.returned_quantity) DESC, p.name
      LIMIT 5
    `,
    prisma.customer.count({ where: { tenantId, status: "ACTIVE", deletedAt: null } }),
    prisma.$queryRaw<Array<{ count: number }>>`
      SELECT COUNT(DISTINCT s.customer_id)::int AS count FROM sales s
      WHERE s.tenant_id = ${tenantId}::uuid AND s.status = 'COMPLETED' AND s.customer_id IS NOT NULL AND s.sold_at >= ${since90} ${branchSql("s", branchIds)}
    `,
  ]);

  const byDay = new Map(daily.map((d) => [d.day.toISOString().slice(0, 10), d]));
  const series: SalesOverview["daily"] = [];
  for (let i = 0; i < 30; i += 1) {
    const date = new Date(since30.getTime() + i * 86_400_000).toISOString().slice(0, 10);
    const found = byDay.get(date);
    series.push({ date, revenue: money.normalize(found?.revenue ?? "0"), count: found?.count ?? 0 });
  }
  return {
    today: day,
    week,
    month,
    year,
    customerCredit: money.normalize(credit[0]?.credit ?? "0"),
    daily: series,
    topProducts: top.map((t) => ({ productId: t.product_id, name: t.name, quantity: quantity.normalize(t.quantity), revenue: money.normalize(t.revenue) })),
    customers: { active: activeCustomers, servedLast90Days: served[0]?.count ?? 0 },
  };
}

/** Les dernières ventes, pour le bloc « opérations ». */
export async function recentSales(tenantId: string, branchIds: string[] | null, take = 8) {
  const rows = await prisma.sale.findMany({
    where: { tenantId, ...(branchIds === null ? {} : { branchId: { in: branchIds } }) },
    orderBy: { soldAt: "desc" },
    take,
    select: { id: true, number: true, soldAt: true, total: true, status: true, paymentStatus: true, walkInName: true, customer: { select: { name: true } }, branch: { select: { name: true } } },
  });
  return rows.map((r) => ({
    id: r.id,
    number: r.number,
    soldAt: r.soldAt.toISOString(),
    total: money.normalize(String(r.total)),
    status: r.status,
    paymentStatus: r.paymentStatus,
    customerName: r.customer?.name ?? r.walkInName ?? null,
    branchName: r.branch.name,
  }));
}
