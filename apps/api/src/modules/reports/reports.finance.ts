import { money, type ReportRow } from "@technova/shared";
import { prisma } from "../../core/db.js";
import { Prisma } from "../../generated/prisma/client.js";
import {
  allOf, branchScope, bucketLabel, bucketSql, bucketsBetween, chart, col, completedSaleFilters, dateOnly, endExclusive, m, measure, n, percent, productFilters, returnLineHt,
  uuidEq, type ScopedQuery,
} from "./reports.common.js";
import type { ReportBody } from "./reports.types.js";

/**
 * Rapports financiers.
 *
 * Les créances (ventes à crédit) et les dettes (factures fournisseurs) sont
 * classées par ancienneté à partir de l'échéance : un document échu depuis
 * 45 jours tombe dans la tranche « 31 à 60 jours ». Ce qui n'est pas encore
 * échu reste dans la première tranche — c'est de l'argent attendu, pas de
 * l'argent en retard.
 */

const UNPAID = Prisma.sql`('ISSUED', 'PARTIALLY_PAID', 'OVERDUE')`;

/** Les quatre tranches d'ancienneté, en jours écoulés depuis l'échéance donnée. */
function aging(due: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`
    CASE WHEN (CURRENT_DATE - ${due}) <= 30 THEN 'a0_30'
         WHEN (CURRENT_DATE - ${due}) <= 60 THEN 'a31_60'
         WHEN (CURRENT_DATE - ${due}) <= 90 THEN 'a61_90'
         ELSE 'a90_plus' END`;
}

const agingColumns = [
  measure("a0_30", "0 à 30 jours"),
  measure("a31_60", "31 à 60 jours"),
  measure("a61_90", "61 à 90 jours"),
  measure("a90_plus", "Plus de 90 jours"),
];

interface AgingRow {
  party_id: string;
  code: string;
  name: string;
  bucket: string;
  amount: string;
  invoice_count: number;
  overdue: string;
}

/** Regroupe les lignes « tiers × tranche » en une ligne par tiers ; le tiers est un client ou un fournisseur. */
function foldAging(rows: AgingRow[], codeKey: string, nameKey: string): ReportRow[] {
  const byParty = new Map<string, ReportRow>();
  for (const row of rows) {
    const existing = byParty.get(row.party_id) ?? {
      [codeKey]: row.code, [nameKey]: row.name, invoiceCount: 0, a0_30: money.zero, a31_60: money.zero, a61_90: money.zero, a90_plus: money.zero, overdue: money.zero, totalDue: money.zero,
    };
    existing.invoiceCount = n(existing.invoiceCount) + n(row.invoice_count);
    existing[row.bucket] = money.add(m(existing[row.bucket]), m(row.amount));
    existing.overdue = money.add(m(existing.overdue), m(row.overdue));
    existing.totalDue = money.add(m(existing.totalDue), m(row.amount));
    byParty.set(row.party_id, existing);
  }
  return [...byParty.values()].sort((a, b) => money.compare(m(b.totalDue), m(a.totalDue)));
}

/** Créances clients : les ventes à crédit non soldées, par ancienneté ; sans échéance, la date de vente fait foi. */
export async function receivables(tenantId: string, query: ScopedQuery): Promise<ReportBody> {
  const due = Prisma.sql`COALESCE(s.due_date, (s.sold_at AT TIME ZONE 'UTC')::date)`;
  const where = allOf([
    Prisma.sql`s.tenant_id = ${tenantId}::uuid`,
    Prisma.sql`s.status = 'COMPLETED'`,
    Prisma.sql`s.balance > 0`,
    ...branchScope(Prisma.sql`s.branch_id`, query),
    ...uuidEq(Prisma.sql`s.customer_id`, query.customerId),
  ]);
  const rows = await prisma.$queryRaw<AgingRow[]>`
    SELECT cu.id AS party_id, cu.code, cu.name,
           ${aging(due)} AS bucket,
           COALESCE(SUM(s.balance), 0)::text AS amount,
           COUNT(*)::int AS invoice_count,
           COALESCE(SUM(CASE WHEN ${due} < CURRENT_DATE THEN s.balance ELSE 0 END), 0)::text AS overdue
    FROM sales s
    JOIN customers cu ON cu.id = s.customer_id
    WHERE ${where}
    GROUP BY cu.id, cu.code, cu.name, 4
  `;

  return {
    columns: [
      col("customerCode", "Code client", "text", { width: 18 }),
      col("customerName", "Client", "text", { width: 32 }),
      measure("invoiceCount", "Nb ventes à crédit", "number"),
      ...agingColumns,
      measure("overdue", "Dont échu"),
      measure("totalDue", "Total dû"),
    ],
    rows: foldAging(rows, "customerCode", "customerName"),
    chart: chart("bar", "customerName", "totalDue", 12),
  };
}

/** Dettes fournisseurs : symétrique des créances, sur les factures fournisseurs. */
export async function payables(tenantId: string, query: ScopedQuery): Promise<ReportBody> {
  const where = allOf([
    Prisma.sql`si.tenant_id = ${tenantId}::uuid`,
    Prisma.sql`si.status IN ${UNPAID}`,
    Prisma.sql`si.balance > 0`,
    ...uuidEq(Prisma.sql`si.supplier_id`, query.supplierId),
  ]);
  const rows = await prisma.$queryRaw<AgingRow[]>`
    SELECT s.id AS party_id, s.code, s.name,
           ${aging(Prisma.sql`si.due_date`)} AS bucket,
           COALESCE(SUM(si.balance), 0)::text AS amount,
           COUNT(*)::int AS invoice_count,
           COALESCE(SUM(CASE WHEN si.due_date < CURRENT_DATE THEN si.balance ELSE 0 END), 0)::text AS overdue
    FROM supplier_invoices si
    JOIN suppliers s ON s.id = si.supplier_id
    WHERE ${where}
    GROUP BY s.id, s.code, s.name, 4
  `;

  return {
    columns: [
      col("supplierCode", "Code fournisseur", "text", { width: 18 }),
      col("supplierName", "Fournisseur", "text", { width: 32 }),
      measure("invoiceCount", "Nb factures", "number"),
      ...agingColumns,
      measure("overdue", "Dont échu"),
      measure("totalDue", "Total dû"),
    ],
    rows: foldAging(rows, "supplierCode", "supplierName"),
    chart: chart("bar", "supplierName", "totalDue", 12),
  };
}

/** Encaissements : les règlements de créances et les avances, par période et mode de règlement (les ventes au comptant sont dans « ventes par mode de paiement »). */
export async function collections(tenantId: string, query: ScopedQuery): Promise<ReportBody> {
  const bucket = bucketSql(Prisma.sql`(pay.paid_at AT TIME ZONE 'UTC')::date`, query.groupBy);
  const where = allOf([
    Prisma.sql`pay.tenant_id = ${tenantId}::uuid`,
    Prisma.sql`pay.direction = 'IN'`,
    Prisma.sql`pay.status = 'CONFIRMED'`,
    Prisma.sql`pay.paid_at >= ${dateOnly(query.from)}`,
    Prisma.sql`pay.paid_at < ${endExclusive(query.to)}`,
    ...uuidEq(Prisma.sql`pay.customer_id`, query.customerId),
  ]);
  const rows = await prisma.$queryRaw<Array<{ bucket: Date; method: string; payment_count: number; amount: string; unallocated: string }>>`
    SELECT ${bucket} AS bucket, pm.name AS method,
           COUNT(*)::int AS payment_count,
           COALESCE(SUM(pay.amount_base), 0)::text AS amount,
           COALESCE(SUM(pay.unallocated_amount), 0)::text AS unallocated
    FROM payments pay
    JOIN payment_methods pm ON pm.id = pay.payment_method_id
    WHERE ${where}
    GROUP BY 1, pm.name
    ORDER BY 1 ASC
    LIMIT ${query.limit}
  `;

  return {
    columns: [
      col("period", "Période", "text", { width: 14 }),
      col("method", "Mode de règlement", "text", { width: 24 }),
      measure("paymentCount", "Nb encaissements", "number"),
      measure("amount", "Montant"),
      measure("unallocated", "Non imputé"),
    ],
    rows: rows.map((row) => ({
      period: bucketLabel(row.bucket, query.groupBy),
      method: row.method,
      paymentCount: n(row.payment_count),
      amount: m(row.amount),
      unallocated: m(row.unallocated),
    })),
    chart: chart("line", "period", "amount"),
  };
}

function expenseFilters(tenantId: string, query: ScopedQuery): Prisma.Sql[] {
  return [
    Prisma.sql`e.tenant_id = ${tenantId}::uuid`,
    Prisma.sql`e.status IN ('APPROVED', 'PAID')`,
    Prisma.sql`e.expense_date >= ${dateOnly(query.from)}::date`,
    Prisma.sql`e.expense_date <= ${dateOnly(query.to)}::date`,
    ...branchScope(Prisma.sql`e.branch_id`, query),
  ];
}

/** Dépenses : par catégorie et par mois, sur ce qui est approuvé ou payé. */
export async function expenses(tenantId: string, query: ScopedQuery): Promise<ReportBody> {
  const bucket = bucketSql(Prisma.sql`e.expense_date`, "month");
  const where = allOf([...expenseFilters(tenantId, query), ...uuidEq(Prisma.sql`e.supplier_id`, query.supplierId)]);
  const rows = await prisma.$queryRaw<Array<{ bucket: Date; category_name: string | null; expense_count: number; amount: string; paid: string }>>`
    SELECT ${bucket} AS bucket, ec.name AS category_name,
           COUNT(*)::int AS expense_count,
           COALESCE(SUM(e.amount_base), 0)::text AS amount,
           COALESCE(SUM(CASE WHEN e.status = 'PAID' THEN e.amount_base ELSE 0 END), 0)::text AS paid
    FROM expenses e
    LEFT JOIN expense_categories ec ON ec.id = e.category_id
    WHERE ${where}
    GROUP BY 1, ec.id, ec.name
    ORDER BY 1 ASC, SUM(e.amount_base) DESC
    LIMIT ${query.limit}
  `;

  return {
    columns: [
      col("period", "Mois", "text", { width: 14 }),
      col("categoryName", "Catégorie", "text", { width: 28 }),
      measure("expenseCount", "Nb dépenses", "number"),
      measure("amount", "Montant"),
      measure("paid", "Réglé"),
    ],
    rows: rows.map((row) => ({
      period: bucketLabel(row.bucket, "month"),
      categoryName: row.category_name ?? "Sans catégorie",
      expenseCount: n(row.expense_count),
      amount: m(row.amount),
      paid: m(row.paid),
    })),
    chart: chart("bar", "categoryName", "amount", 10),
  };
}

/**
 * Compte de résultat simplifié, mois par mois :
 * chiffre d'affaires HT − retours − coût des lots vendus − dépenses = résultat.
 * La taxe collectée n'est pas un produit.
 */
export async function profitAndLoss(tenantId: string, query: ScopedQuery): Promise<ReportBody> {
  const saleWhere = allOf(completedSaleFilters(tenantId, query));
  const month = Prisma.sql`date_trunc('month', (s.sold_at AT TIME ZONE 'UTC'))::date`;
  const expenseWhere = allOf(expenseFilters(tenantId, query));

  const [sales, returns, spend] = await Promise.all([
    prisma.$queryRaw<Array<{ bucket: Date; revenue: string; cost: string }>>`
      SELECT ${month} AS bucket,
             COALESCE(SUM(s.total - s.tax_total), 0)::text AS revenue,
             COALESCE(SUM(s.cost_total), 0)::text AS cost
      FROM sales s WHERE ${saleWhere} GROUP BY 1
    `,
    prisma.$queryRaw<Array<{ bucket: Date; returned: string; cost: string }>>`
      SELECT ${month} AS bucket,
             COALESCE(ROUND(SUM(${returnLineHt}), 2), 0)::text AS returned,
             COALESCE(SUM(ROUND(cri.quantity * si.unit_cost, 2)), 0)::text AS cost
      FROM customer_return_items cri
      JOIN customer_returns cr ON cr.id = cri.return_id AND cr.status = 'APPROVED'
      JOIN sale_items si ON si.id = cri.sale_item_id
      JOIN sales s ON s.id = cr.sale_id
      WHERE ${saleWhere} GROUP BY 1
    `,
    prisma.$queryRaw<Array<{ bucket: Date; expenses: string }>>`
      SELECT date_trunc('month', e.expense_date)::date AS bucket, COALESCE(SUM(e.amount_base), 0)::text AS expenses
      FROM expenses e WHERE ${expenseWhere} GROUP BY 1
    `,
  ]);

  const key = (date: Date) => date.toISOString().slice(0, 10);
  const salesBy = new Map(sales.map((r) => [key(r.bucket), r]));
  const returnsBy = new Map(returns.map((r) => [key(r.bucket), r]));
  const spendBy = new Map(spend.map((r) => [key(r.bucket), m(r.expenses)]));

  const rows: ReportRow[] = bucketsBetween(query.from, query.to, "month").map((iso) => {
    const gross = m(salesBy.get(iso)?.revenue);
    const returned = m(returnsBy.get(iso)?.returned);
    const revenue = money.subtract(gross, returned);
    const cost = money.subtract(m(salesBy.get(iso)?.cost), m(returnsBy.get(iso)?.cost));
    const grossMargin = money.subtract(revenue, cost);
    const charges = spendBy.get(iso) ?? money.zero;
    return {
      period: bucketLabel(dateOnly(iso), "month"),
      revenue: gross,
      returned,
      netRevenue: revenue,
      cost,
      grossMargin,
      marginPercent: percent(grossMargin, revenue),
      expenses: charges,
      result: money.subtract(grossMargin, charges),
    };
  });

  return {
    columns: [
      col("period", "Mois", "text", { width: 14 }),
      measure("revenue", "Chiffre d'affaires HT"),
      measure("returned", "Retours"),
      measure("netRevenue", "Chiffre d'affaires net"),
      measure("cost", "Coût des ventes"),
      measure("grossMargin", "Marge brute"),
      col("marginPercent", "Marge %", "percent"),
      measure("expenses", "Dépenses"),
      measure("result", "Résultat"),
    ],
    rows,
    chart: chart("line", "period", "result"),
  };
}

/** Trésorerie : les mouvements de caisse et de banque, jour par jour, et le solde qui en découle. */
export async function treasury(tenantId: string, query: ScopedQuery): Promise<ReportBody> {
  const window = [Prisma.sql`tm.tenant_id = ${tenantId}::uuid`, Prisma.sql`tm.movement_date >= ${dateOnly(query.from)}`, Prisma.sql`tm.movement_date < ${endExclusive(query.to)}`];
  const [movements, opening, before] = await Promise.all([
    prisma.$queryRaw<Array<{ bucket: Date; cash_in: string; cash_out: string; bank_in: string; bank_out: string; movement_count: number }>>`
      SELECT (tm.movement_date AT TIME ZONE 'UTC')::date AS bucket,
             COALESCE(SUM(CASE WHEN tm.direction = 'IN' AND tm.cash_account_id IS NOT NULL THEN tm.amount ELSE 0 END), 0)::text AS cash_in,
             COALESCE(SUM(CASE WHEN tm.direction = 'OUT' AND tm.cash_account_id IS NOT NULL THEN tm.amount ELSE 0 END), 0)::text AS cash_out,
             COALESCE(SUM(CASE WHEN tm.direction = 'IN' AND tm.bank_account_id IS NOT NULL THEN tm.amount ELSE 0 END), 0)::text AS bank_in,
             COALESCE(SUM(CASE WHEN tm.direction = 'OUT' AND tm.bank_account_id IS NOT NULL THEN tm.amount ELSE 0 END), 0)::text AS bank_out,
             COUNT(*)::int AS movement_count
      FROM treasury_movements tm
      WHERE ${allOf(window)}
      GROUP BY 1 ORDER BY 1 ASC
    `,
    prisma.$queryRaw<Array<{ cash: string; bank: string }>>`
      SELECT COALESCE((SELECT SUM(opening_balance) FROM cash_accounts WHERE tenant_id = ${tenantId}::uuid), 0)::text AS cash,
             COALESCE((SELECT SUM(opening_balance) FROM bank_accounts WHERE tenant_id = ${tenantId}::uuid), 0)::text AS bank
    `,
    prisma.$queryRaw<Array<{ net: string }>>`
      SELECT COALESCE(SUM(CASE WHEN tm.direction = 'IN' THEN tm.amount ELSE -tm.amount END), 0)::text AS net
      FROM treasury_movements tm
      WHERE tm.tenant_id = ${tenantId}::uuid AND tm.movement_date < ${dateOnly(query.from)}
    `,
  ]);

  const openingBalance = money.add(m(opening[0]?.cash), m(opening[0]?.bank), m(before[0]?.net));
  let balance = openingBalance;
  const rows: ReportRow[] = movements.map((row) => {
    const inflow = money.add(m(row.cash_in), m(row.bank_in));
    const outflow = money.add(m(row.cash_out), m(row.bank_out));
    const net = money.subtract(inflow, outflow);
    balance = money.add(balance, net);
    return {
      period: bucketLabel(row.bucket, "day"),
      movementCount: n(row.movement_count),
      cashIn: m(row.cash_in),
      cashOut: m(row.cash_out),
      bankIn: m(row.bank_in),
      bankOut: m(row.bank_out),
      net,
      runningBalance: balance,
    };
  });

  return {
    columns: [
      col("period", "Jour", "text", { width: 14 }),
      measure("movementCount", "Nb mouvements", "number"),
      measure("cashIn", "Caisse — entrées"),
      measure("cashOut", "Caisse — sorties"),
      measure("bankIn", "Banque — entrées"),
      measure("bankOut", "Banque — sorties"),
      measure("net", "Net"),
      col("runningBalance", "Solde cumulé", "money"),
    ],
    rows,
    chart: chart("line", "period", "runningBalance"),
  };
}

/** Marge brute par catégorie : ce que chaque famille de produits rapporte réellement, retours déduits. */
export async function margin(tenantId: string, query: ScopedQuery): Promise<ReportBody> {
  const where = allOf([...completedSaleFilters(tenantId, query), ...productFilters(query)]);
  const rows = await prisma.$queryRaw<Array<{ category_name: string | null; product_count: number; revenue: string; cost: string; returned: string; returned_cost: string }>>`
    SELECT c.name AS category_name,
           COUNT(DISTINCT p.id)::int AS product_count,
           COALESCE(SUM(si.line_total - si.tax_amount), 0)::text AS revenue,
           COALESCE(SUM(ROUND(si.unit_cost * si.quantity, 2)), 0)::text AS cost,
           COALESCE(SUM(ret.value_ht), 0)::text AS returned,
           COALESCE(SUM(ROUND(ret.qty * si.unit_cost, 2)), 0)::text AS returned_cost
    FROM sale_items si
    JOIN sales s ON s.id = si.sale_id
    JOIN products p ON p.id = si.product_id
    LEFT JOIN product_categories c ON c.id = p.category_id
    LEFT JOIN LATERAL (
      SELECT SUM(cri.quantity) AS qty, ROUND(SUM(${returnLineHt}), 2) AS value_ht
      FROM customer_return_items cri
      JOIN customer_returns cr ON cr.id = cri.return_id AND cr.status = 'APPROVED'
      WHERE cri.sale_item_id = si.id
    ) ret ON TRUE
    WHERE ${where}
    GROUP BY c.id, c.name
    LIMIT ${query.limit}
  `;

  const shaped = rows.map((row) => {
    const revenue = money.subtract(m(row.revenue), m(row.returned));
    const cost = money.subtract(m(row.cost), m(row.returned_cost));
    const grossMargin = money.subtract(revenue, cost);
    return { categoryName: row.category_name ?? "Sans catégorie", productCount: n(row.product_count), revenue, cost, grossMargin, marginPercent: percent(grossMargin, revenue) };
  });
  shaped.sort((a, b) => money.compare(b.grossMargin, a.grossMargin));

  return {
    columns: [
      col("categoryName", "Catégorie", "text", { width: 30 }),
      measure("productCount", "Nb produits", "number"),
      measure("revenue", "Chiffre d'affaires HT"),
      measure("cost", "Coût des ventes"),
      measure("grossMargin", "Marge brute"),
      col("marginPercent", "Marge %", "percent"),
    ],
    rows: shaped,
    chart: chart("bar", "categoryName", "grossMargin", 10),
  };
}
