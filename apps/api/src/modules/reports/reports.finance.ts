import { money, type ReportQuery, type ReportRow } from "@medpharma/shared";
import { prisma } from "../../core/db.js";
import { Prisma } from "../../generated/prisma/client.js";
import { allOf, bucketLabel, bucketSql, bucketsBetween, chart, col, dateOnly, endExclusive, issuedCreditNoteFilters, issuedInvoiceFilters, m, measure, n, percent, productFilters, uuidEq } from "./reports.common.js";
import type { ReportBody } from "./reports.types.js";

/**
 * Rapports financiers (§33).
 *
 * Les créances et les dettes sont classées par ancienneté à partir de
 * l'échéance : une facture échue depuis 45 jours tombe dans la tranche
 * « 31 à 60 jours ». Ce qui n'est pas encore échu reste dans la première
 * tranche — c'est de l'argent attendu, pas de l'argent en retard.
 */

const UNPAID = Prisma.sql`('ISSUED', 'PARTIALLY_PAID', 'OVERDUE')`;

/**
 * Les quatre tranches d'ancienneté, en jours écoulés depuis l'échéance. Ce qui
 * n'est pas encore échu donne un nombre négatif et tombe dans la première
 * tranche ; une facture échue depuis 45 jours dans la deuxième.
 */
function aging(alias: string): Prisma.Sql {
  const a = Prisma.raw(alias);
  return Prisma.sql`
    CASE WHEN (CURRENT_DATE - ${a}.due_date) <= 30 THEN 'a0_30'
         WHEN (CURRENT_DATE - ${a}.due_date) <= 60 THEN 'a31_60'
         WHEN (CURRENT_DATE - ${a}.due_date) <= 90 THEN 'a61_90'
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

/** Créances clients : ce que les clients doivent, par ancienneté. */
export async function receivables(companyId: string, query: ReportQuery): Promise<ReportBody> {
  const where = allOf([
    Prisma.sql`i.company_id = ${companyId}::uuid`,
    Prisma.sql`i.status IN ${UNPAID}`,
    Prisma.sql`i.balance > 0`,
    ...uuidEq(Prisma.sql`i.customer_id`, query.customerId),
    ...uuidEq(Prisma.sql`i.sales_rep_id`, query.salesRepId),
  ]);
  const rows = await prisma.$queryRaw<AgingRow[]>`
    SELECT cu.id AS party_id, cu.code, cu.name,
           ${aging("i")} AS bucket,
           COALESCE(SUM(i.balance), 0)::text AS amount,
           COUNT(*)::int AS invoice_count,
           COALESCE(SUM(CASE WHEN i.due_date < CURRENT_DATE THEN i.balance ELSE 0 END), 0)::text AS overdue
    FROM invoices i
    JOIN customers cu ON cu.id = i.customer_id
    WHERE ${where}
    GROUP BY cu.id, cu.code, cu.name, 4
  `;

  return {
    columns: [
      col("customerCode", "Code client", "text", { width: 18 }),
      col("customerName", "Client", "text", { width: 32 }),
      measure("invoiceCount", "Nb factures", "number"),
      ...agingColumns,
      measure("overdue", "Dont échu"),
      measure("totalDue", "Total dû"),
    ],
    rows: foldAging(rows, "customerCode", "customerName"),
    chart: chart("bar", "customerName", "totalDue", 12),
  };
}

/** Dettes fournisseurs : symétrique des créances, sur les factures fournisseurs. */
export async function payables(companyId: string, query: ReportQuery): Promise<ReportBody> {
  const where = allOf([
    Prisma.sql`si.company_id = ${companyId}::uuid`,
    Prisma.sql`si.status IN ${UNPAID}`,
    Prisma.sql`si.balance > 0`,
    ...uuidEq(Prisma.sql`si.supplier_id`, query.supplierId),
  ]);
  const rows = await prisma.$queryRaw<AgingRow[]>`
    SELECT s.id AS party_id, s.code, s.name,
           ${aging("si")} AS bucket,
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

/** Encaissements : les paiements entrants, par période, mode de règlement et commercial. */
export async function collections(companyId: string, query: ReportQuery): Promise<ReportBody> {
  const bucket = bucketSql(Prisma.sql`(pay.paid_at AT TIME ZONE 'UTC')::date`, query.groupBy);
  const where = allOf([
    Prisma.sql`pay.company_id = ${companyId}::uuid`,
    Prisma.sql`pay.direction = 'IN'`,
    Prisma.sql`pay.status = 'CONFIRMED'`,
    Prisma.sql`pay.paid_at >= ${dateOnly(query.from)}`,
    Prisma.sql`pay.paid_at < ${endExclusive(query.to)}`,
    ...uuidEq(Prisma.sql`pay.customer_id`, query.customerId),
    ...uuidEq(Prisma.sql`cu.sales_rep_id`, query.salesRepId),
  ]);
  const rows = await prisma.$queryRaw<Array<{ bucket: Date; method: string; rep_name: string | null; payment_count: number; amount: string; unallocated: string }>>`
    SELECT ${bucket} AS bucket, pm.name AS method, u.full_name AS rep_name,
           COUNT(*)::int AS payment_count,
           COALESCE(SUM(pay.amount_base), 0)::text AS amount,
           COALESCE(SUM(pay.unallocated_amount), 0)::text AS unallocated
    FROM payments pay
    JOIN payment_methods pm ON pm.id = pay.payment_method_id
    LEFT JOIN customers cu ON cu.id = pay.customer_id
    LEFT JOIN users u ON u.id = cu.sales_rep_id
    WHERE ${where}
    GROUP BY 1, pm.name, u.full_name
    ORDER BY 1 ASC
    LIMIT ${query.limit}
  `;

  return {
    columns: [
      col("period", "Période", "text", { width: 14 }),
      col("method", "Mode de règlement", "text", { width: 24 }),
      col("repName", "Commercial", "text", { width: 26 }),
      measure("paymentCount", "Nb encaissements", "number"),
      measure("amount", "Montant"),
      measure("unallocated", "Non imputé"),
    ],
    rows: rows.map((row) => ({
      period: bucketLabel(row.bucket, query.groupBy),
      method: row.method,
      repName: row.rep_name,
      paymentCount: n(row.payment_count),
      amount: m(row.amount),
      unallocated: m(row.unallocated),
    })),
    chart: chart("line", "period", "amount"),
  };
}

/** Dépenses : par catégorie et par mois, sur ce qui est approuvé ou payé. */
export async function expenses(companyId: string, query: ReportQuery): Promise<ReportBody> {
  const bucket = bucketSql(Prisma.sql`e.expense_date`, "month");
  const where = allOf([
    Prisma.sql`e.company_id = ${companyId}::uuid`,
    Prisma.sql`e.status IN ('APPROVED', 'PAID')`,
    Prisma.sql`e.expense_date >= ${dateOnly(query.from)}::date`,
    Prisma.sql`e.expense_date <= ${dateOnly(query.to)}::date`,
    ...uuidEq(Prisma.sql`e.supplier_id`, query.supplierId),
  ]);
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
 * chiffre d'affaires net − coût des ventes − dépenses = résultat.
 * Le chiffre d'affaires est hors taxe : la taxe collectée n'est pas un produit.
 */
export async function profitAndLoss(companyId: string, query: ReportQuery): Promise<ReportBody> {
  const invoiceWhere = allOf(issuedInvoiceFilters(companyId, query));
  const creditWhere = allOf(issuedCreditNoteFilters(companyId, query));
  const expenseWhere = allOf([
    Prisma.sql`e.company_id = ${companyId}::uuid`,
    Prisma.sql`e.status IN ('APPROVED', 'PAID')`,
    Prisma.sql`e.expense_date >= ${dateOnly(query.from)}::date`,
    Prisma.sql`e.expense_date <= ${dateOnly(query.to)}::date`,
  ]);

  const [sales, credits, spend] = await Promise.all([
    prisma.$queryRaw<Array<{ bucket: Date; revenue: string; cost: string }>>`
      SELECT date_trunc('month', i.issue_date)::date AS bucket,
             COALESCE(SUM(i.subtotal - i.discount_total), 0)::text AS revenue,
             COALESCE(SUM(i.cost_of_goods), 0)::text AS cost
      FROM invoices i WHERE ${invoiceWhere} GROUP BY 1
    `,
    prisma.$queryRaw<Array<{ bucket: Date; credits: string }>>`
      SELECT date_trunc('month', cn.issue_date)::date AS bucket, COALESCE(SUM(cn.total), 0)::text AS credits
      FROM credit_notes cn WHERE ${creditWhere} GROUP BY 1
    `,
    prisma.$queryRaw<Array<{ bucket: Date; expenses: string }>>`
      SELECT date_trunc('month', e.expense_date)::date AS bucket, COALESCE(SUM(e.amount_base), 0)::text AS expenses
      FROM expenses e WHERE ${expenseWhere} GROUP BY 1
    `,
  ]);

  const key = (date: Date) => date.toISOString().slice(0, 10);
  const salesBy = new Map(sales.map((r) => [key(r.bucket), r]));
  const creditsBy = new Map(credits.map((r) => [key(r.bucket), m(r.credits)]));
  const spendBy = new Map(spend.map((r) => [key(r.bucket), m(r.expenses)]));

  const rows: ReportRow[] = bucketsBetween(query.from, query.to, "month").map((iso) => {
    const gross = m(salesBy.get(iso)?.revenue);
    const creditNotes = creditsBy.get(iso) ?? money.zero;
    const revenue = money.subtract(gross, creditNotes);
    const cost = m(salesBy.get(iso)?.cost);
    const grossMargin = money.subtract(revenue, cost);
    const charges = spendBy.get(iso) ?? money.zero;
    return {
      period: bucketLabel(dateOnly(iso), "month"),
      revenue: gross,
      credits: creditNotes,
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
      measure("revenue", "Chiffre d'affaires"),
      measure("credits", "Avoirs"),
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
export async function treasury(companyId: string, query: ReportQuery): Promise<ReportBody> {
  const window = [Prisma.sql`tm.company_id = ${companyId}::uuid`, Prisma.sql`tm.movement_date >= ${dateOnly(query.from)}`, Prisma.sql`tm.movement_date < ${endExclusive(query.to)}`];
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
      SELECT COALESCE((SELECT SUM(opening_balance) FROM cash_accounts WHERE company_id = ${companyId}::uuid), 0)::text AS cash,
             COALESCE((SELECT SUM(opening_balance) FROM bank_accounts WHERE company_id = ${companyId}::uuid), 0)::text AS bank
    `,
    prisma.$queryRaw<Array<{ net: string }>>`
      SELECT COALESCE(SUM(CASE WHEN tm.direction = 'IN' THEN tm.amount ELSE -tm.amount END), 0)::text AS net
      FROM treasury_movements tm
      WHERE tm.company_id = ${companyId}::uuid AND tm.movement_date < ${dateOnly(query.from)}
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

/** Marge brute par catégorie : ce que chaque famille de produits rapporte réellement. */
export async function margin(companyId: string, query: ReportQuery): Promise<ReportBody> {
  const where = allOf([...issuedInvoiceFilters(companyId, query), ...productFilters(query)]);
  const rows = await prisma.$queryRaw<Array<{ category_name: string | null; product_count: number; revenue: string; cost: string }>>`
    SELECT c.name AS category_name,
           COUNT(DISTINCT p.id)::int AS product_count,
           COALESCE(SUM(ii.line_total), 0)::text AS revenue,
           COALESCE(SUM(ROUND(ii.unit_cost * ii.quantity, 2)), 0)::text AS cost
    FROM invoice_items ii
    JOIN invoices i ON i.id = ii.invoice_id
    JOIN products p ON p.id = ii.product_id
    LEFT JOIN product_categories c ON c.id = p.category_id
    WHERE ${where}
    GROUP BY c.id, c.name
    ORDER BY SUM(ii.line_total) - SUM(ROUND(ii.unit_cost * ii.quantity, 2)) DESC
    LIMIT ${query.limit}
  `;

  return {
    columns: [
      col("categoryName", "Catégorie", "text", { width: 30 }),
      measure("productCount", "Nb produits", "number"),
      measure("revenue", "Chiffre d'affaires"),
      measure("cost", "Coût des ventes"),
      measure("grossMargin", "Marge brute"),
      col("marginPercent", "Marge %", "percent"),
    ],
    rows: rows.map((row) => {
      const revenue = m(row.revenue);
      const cost = m(row.cost);
      const grossMargin = money.subtract(revenue, cost);
      return { categoryName: row.category_name ?? "Sans catégorie", productCount: n(row.product_count), revenue, cost, grossMargin, marginPercent: percent(grossMargin, revenue) };
    }),
    chart: chart("bar", "categoryName", "grossMargin", 10),
  };
}
