import { money, type ReportGroupBy, type ReportRow } from "@technova/shared";
import { prisma } from "../../core/db.js";
import { Prisma } from "../../generated/prisma/client.js";
import {
  allOf, branchScope, bucketLabel, bucketSql, bucketsBetween, chart, col, completedSaleFilters, dateOnly, endExclusive, m, measure, n, percent, productFilters, q,
  returnLineHt, uuidEq, type ScopedQuery,
} from "./reports.common.js";
import type { ReportBody } from "./reports.types.js";

/**
 * Rapports de ventes.
 *
 * La matière est la vente conclue au comptoir (ticket ou facture) : une vente
 * annulée disparaît, un retour approuvé vient en déduction de la vente qu'il
 * corrige — dans la période de cette vente, comme au tableau de bord.
 * `HT` = total de la ligne moins sa taxe ; la marge est le HT moins le coût
 * des lots réellement sortis (FEFO).
 */

const saleDay = Prisma.sql`(s.sold_at AT TIME ZONE 'UTC')::date`;

interface SalesBucketRow {
  bucket: Date;
  sale_count: number;
  subtotal: string;
  discounts: string;
  tax: string;
  total: string;
}

/** Ventes par jour, semaine ou mois : le squelette des deux premiers rapports. */
async function salesSeries(tenantId: string, query: ScopedQuery, groupBy: ReportGroupBy): Promise<ReportBody> {
  const where = allOf(completedSaleFilters(tenantId, query));
  const bucket = bucketSql(saleDay, groupBy);

  const [sales, returns] = await Promise.all([
    prisma.$queryRaw<SalesBucketRow[]>`
      SELECT ${bucket} AS bucket,
             COUNT(*)::int AS sale_count,
             COALESCE(SUM(s.subtotal), 0)::text AS subtotal,
             COALESCE(SUM(s.discount_total), 0)::text AS discounts,
             COALESCE(SUM(s.tax_total), 0)::text AS tax,
             COALESCE(SUM(s.total), 0)::text AS total
      FROM sales s
      WHERE ${where}
      GROUP BY 1
    `,
    prisma.$queryRaw<Array<{ bucket: Date; returned: string }>>`
      SELECT ${bucket} AS bucket, COALESCE(SUM(cr.total_value), 0)::text AS returned
      FROM customer_returns cr
      JOIN sales s ON s.id = cr.sale_id
      WHERE cr.status = 'APPROVED' AND ${where}
      GROUP BY 1
    `,
  ]);

  const byBucket = new Map(sales.map((r) => [r.bucket.toISOString().slice(0, 10), r]));
  const returnsBy = new Map(returns.map((r) => [r.bucket.toISOString().slice(0, 10), m(r.returned)]));
  const rows: ReportRow[] = bucketsBetween(query.from, query.to, groupBy).map((iso) => {
    const row = byBucket.get(iso);
    const subtotal = m(row?.subtotal);
    const discounts = m(row?.discounts);
    const total = m(row?.total);
    const returned = returnsBy.get(iso) ?? money.zero;
    return {
      bucket: iso,
      period: bucketLabel(dateOnly(iso), groupBy),
      saleCount: n(row?.sale_count),
      subtotal,
      discounts,
      taxable: money.subtract(total, m(row?.tax)),
      tax: m(row?.tax),
      total,
      returned,
      net: money.subtract(total, returned),
    };
  });

  return {
    columns: [
      col("period", groupBy === "month" ? "Mois" : groupBy === "week" ? "Semaine" : "Jour", "text", { width: 14 }),
      measure("saleCount", "Nb ventes", "number"),
      measure("subtotal", "Brut"),
      measure("discounts", "Remises"),
      measure("taxable", "Total HT"),
      measure("tax", "Taxe"),
      measure("total", "Total TTC"),
      measure("returned", "Retours"),
      measure("net", "Net"),
    ],
    rows,
    chart: chart("line", "period", "net"),
  };
}

export function salesDaily(tenantId: string, query: ScopedQuery): Promise<ReportBody> {
  return salesSeries(tenantId, query, query.groupBy);
}

export function salesMonthly(tenantId: string, query: ScopedQuery): Promise<ReportBody> {
  return salesSeries(tenantId, query, "month");
}

interface LineAggregate {
  qty: string;
  revenue_ht: string;
  cost: string;
  returned_qty: string;
  returned_ht: string;
  returned_cost: string;
}

/** Les agrégats d'une ligne vendue, retours approuvés déduits (quantité, HT, coût). */
const LINE_AGGREGATES = Prisma.sql`
  COALESCE(SUM(si.quantity), 0)::text AS qty,
  COALESCE(SUM(si.line_total - si.tax_amount), 0)::text AS revenue_ht,
  COALESCE(SUM(ROUND(si.unit_cost * si.quantity, 2)), 0)::text AS cost,
  COALESCE(SUM(ret.qty), 0)::text AS returned_qty,
  COALESCE(SUM(ret.value_ht), 0)::text AS returned_ht,
  COALESCE(SUM(ROUND(ret.qty * si.unit_cost, 2)), 0)::text AS returned_cost`;

/** Les retours approuvés d'une ligne de vente, joints latéralement. */
const LINE_RETURNS = Prisma.sql`
  LEFT JOIN LATERAL (
    SELECT SUM(cri.quantity) AS qty, ROUND(SUM(${returnLineHt}), 2) AS value_ht
    FROM customer_return_items cri
    JOIN customer_returns cr ON cr.id = cri.return_id AND cr.status = 'APPROVED'
    WHERE cri.sale_item_id = si.id
  ) ret ON TRUE`;

function netOf(row: LineAggregate) {
  const quantity = q(Number(row.qty) - Number(row.returned_qty));
  const revenue = money.subtract(m(row.revenue_ht), m(row.returned_ht));
  const cost = money.subtract(m(row.cost), m(row.returned_cost));
  const margin = money.subtract(revenue, cost);
  return { quantity, revenue, cost, margin, marginPercent: percent(margin, revenue) };
}

const marginColumns = [
  measure("quantity", "Quantité nette", "quantity"),
  measure("revenue", "Chiffre d'affaires HT"),
  measure("cost", "Coût des ventes"),
  measure("margin", "Marge"),
  col("marginPercent", "Marge %", "percent"),
];

/** Ventes par produit : quantité, chiffre d'affaires, coût des lots vendus, marge. */
export async function salesByProduct(tenantId: string, query: ScopedQuery): Promise<ReportBody> {
  const where = allOf([...completedSaleFilters(tenantId, query), ...productFilters(query)]);
  const rows = await prisma.$queryRaw<Array<LineAggregate & { code: string; name: string; generic_name: string | null; category_name: string | null }>>`
    SELECT p.code, p.name, p.generic_name, c.name AS category_name, ${LINE_AGGREGATES}
    FROM sale_items si
    JOIN sales s ON s.id = si.sale_id
    JOIN products p ON p.id = si.product_id
    LEFT JOIN product_categories c ON c.id = p.category_id
    ${LINE_RETURNS}
    WHERE ${where}
    GROUP BY p.id, p.code, p.name, p.generic_name, c.name
    ORDER BY SUM(si.line_total - si.tax_amount) DESC
    LIMIT ${query.limit}
  `;

  return {
    columns: [
      col("productCode", "Code produit", "text", { width: 18 }),
      col("productName", "Produit", "text", { width: 34 }),
      col("genericName", "DCI", "text", { width: 22 }),
      col("categoryName", "Catégorie", "text", { width: 20 }),
      ...marginColumns,
    ],
    rows: rows.map((row) => ({ productCode: row.code, productName: row.name, genericName: row.generic_name, categoryName: row.category_name, ...netOf(row) })),
    chart: chart("bar", "productName", "revenue", 12),
  };
}

/** Ventes par client : ce qui a été vendu, réglé, et ce qui reste dû à crédit. */
export async function salesByCustomer(tenantId: string, query: ScopedQuery): Promise<ReportBody> {
  const where = allOf([...completedSaleFilters(tenantId, query), Prisma.sql`s.customer_id IS NOT NULL`]);
  const rows = await prisma.$queryRaw<Array<{ code: string; name: string; customer_type: string; sale_count: number; total: string; returned: string; paid: string; balance: string }>>`
    SELECT cu.code, cu.name, cu.customer_type,
           COUNT(*)::int AS sale_count,
           COALESCE(SUM(s.total), 0)::text AS total,
           COALESCE(SUM(s.returned_amount), 0)::text AS returned,
           COALESCE(SUM(s.amount_paid), 0)::text AS paid,
           COALESCE(SUM(s.balance), 0)::text AS balance
    FROM sales s
    JOIN customers cu ON cu.id = s.customer_id
    WHERE ${where}
    GROUP BY cu.id, cu.code, cu.name, cu.customer_type
    ORDER BY SUM(s.total) DESC
    LIMIT ${query.limit}
  `;

  return {
    columns: [
      col("customerCode", "Code client", "text", { width: 18 }),
      col("customerName", "Client", "text", { width: 34 }),
      col("customerType", "Type", "status", { width: 14 }),
      measure("saleCount", "Nb ventes", "number"),
      measure("total", "Total TTC"),
      measure("returned", "Retours"),
      measure("paid", "Réglé"),
      measure("balance", "Solde dû"),
    ],
    rows: rows.map((row) => ({
      customerCode: row.code,
      customerName: row.name,
      customerType: row.customer_type,
      saleCount: n(row.sale_count),
      total: m(row.total),
      returned: m(row.returned),
      paid: m(row.paid),
      balance: m(row.balance),
    })),
    chart: chart("bar", "customerName", "total", 12),
  };
}

/** Ventes par caissier : nombre de tickets, panier moyen, remises accordées, part à crédit. */
export async function salesByCashier(tenantId: string, query: ScopedQuery): Promise<ReportBody> {
  const where = allOf(completedSaleFilters(tenantId, query));
  const rows = await prisma.$queryRaw<Array<{ full_name: string; sale_count: number; total: string; discounts: string; credit: string; returned: string }>>`
    SELECT u.full_name,
           COUNT(*)::int AS sale_count,
           COALESCE(SUM(s.total), 0)::text AS total,
           COALESCE(SUM(s.discount_total), 0)::text AS discounts,
           COALESCE(SUM(s.balance), 0)::text AS credit,
           COALESCE(SUM(s.returned_amount), 0)::text AS returned
    FROM sales s
    JOIN users u ON u.id = s.sold_by
    WHERE ${where}
    GROUP BY u.id, u.full_name
    ORDER BY SUM(s.total) DESC
    LIMIT ${query.limit}
  `;

  return {
    columns: [
      col("cashierName", "Caissier", "text", { width: 30 }),
      measure("saleCount", "Nb ventes", "number"),
      measure("total", "Total TTC"),
      col("averageBasket", "Panier moyen", "money"),
      measure("discounts", "Remises accordées"),
      measure("returned", "Retours"),
      measure("credit", "Dont à crédit"),
    ],
    rows: rows.map((row) => {
      const total = m(row.total);
      const count = n(row.sale_count);
      return {
        cashierName: row.full_name,
        saleCount: count,
        total,
        averageBasket: count > 0 ? money.divide(total, String(count)) : money.zero,
        discounts: m(row.discounts),
        returned: m(row.returned),
        credit: m(row.credit),
      };
    }),
    chart: chart("bar", "cashierName", "total", 12),
  };
}

/** Ventes par catégorie de produits, avec la marge de chaque famille. */
export async function salesByCategory(tenantId: string, query: ScopedQuery): Promise<ReportBody> {
  const where = allOf([...completedSaleFilters(tenantId, query), ...productFilters(query)]);
  const rows = await prisma.$queryRaw<Array<LineAggregate & { name: string | null; line_count: number }>>`
    SELECT c.name, COUNT(*)::int AS line_count, ${LINE_AGGREGATES}
    FROM sale_items si
    JOIN sales s ON s.id = si.sale_id
    JOIN products p ON p.id = si.product_id
    LEFT JOIN product_categories c ON c.id = p.category_id
    ${LINE_RETURNS}
    WHERE ${where}
    GROUP BY c.id, c.name
    ORDER BY SUM(si.line_total - si.tax_amount) DESC
    LIMIT ${query.limit}
  `;

  return {
    columns: [col("categoryName", "Catégorie", "text", { width: 30 }), measure("lineCount", "Nb lignes", "number"), ...marginColumns],
    rows: rows.map((row) => ({ categoryName: row.name ?? "Sans catégorie", lineCount: n(row.line_count), ...netOf(row) })),
    chart: chart("donut", "categoryName", "revenue", 8),
  };
}

/** Ventes par agence : le chiffre de chaque officine du réseau. */
export async function salesByBranch(tenantId: string, query: ScopedQuery): Promise<ReportBody> {
  const where = allOf(completedSaleFilters(tenantId, query));
  const rows = await prisma.$queryRaw<Array<{ code: string; name: string; sale_count: number; total: string; tax: string; returned: string }>>`
    SELECT b.code, b.name,
           COUNT(*)::int AS sale_count,
           COALESCE(SUM(s.total), 0)::text AS total,
           COALESCE(SUM(s.tax_total), 0)::text AS tax,
           COALESCE(SUM(s.returned_amount), 0)::text AS returned
    FROM sales s
    JOIN branches b ON b.id = s.branch_id
    WHERE ${where}
    GROUP BY b.id, b.code, b.name
    ORDER BY SUM(s.total) DESC
    LIMIT ${query.limit}
  `;

  return {
    columns: [
      col("branchCode", "Code agence", "text", { width: 12 }),
      col("branchName", "Agence", "text", { width: 30 }),
      measure("saleCount", "Nb ventes", "number"),
      measure("total", "Total TTC"),
      measure("tax", "Taxe"),
      measure("returned", "Retours"),
      measure("net", "Net"),
    ],
    rows: rows.map((row) => ({
      branchCode: row.code,
      branchName: row.name,
      saleCount: n(row.sale_count),
      total: m(row.total),
      tax: m(row.tax),
      returned: m(row.returned),
      net: money.subtract(m(row.total), m(row.returned)),
    })),
    chart: chart("donut", "branchName", "net", 8),
  };
}

/** Ventes par mode de paiement : ce que la caisse a reçu en espèces, Mobile Money, carte, assurance… et ce qui est parti à crédit. */
export async function salesByPaymentMethod(tenantId: string, query: ScopedQuery): Promise<ReportBody> {
  const where = allOf(completedSaleFilters(tenantId, query));
  const [payments, credit] = await Promise.all([
    prisma.$queryRaw<Array<{ name: string; kind: string; payment_count: number; amount: string }>>`
      SELECT pm.name, pm.kind, COUNT(*)::int AS payment_count, COALESCE(SUM(sp.amount), 0)::text AS amount
      FROM sale_payments sp
      JOIN sales s ON s.id = sp.sale_id
      JOIN payment_methods pm ON pm.id = sp.payment_method_id
      WHERE ${where}
      GROUP BY pm.id, pm.name, pm.kind
      ORDER BY SUM(sp.amount) DESC
    `,
    prisma.$queryRaw<Array<{ sale_count: number; amount: string }>>`
      SELECT COUNT(*)::int AS sale_count, COALESCE(SUM(unpaid.amount), 0)::text AS amount
      FROM sales s
      CROSS JOIN LATERAL (
        SELECT s.total - s.returned_amount - COALESCE((SELECT SUM(sp.amount) FROM sale_payments sp WHERE sp.sale_id = s.id), 0) AS amount
      ) unpaid
      WHERE ${where} AND unpaid.amount > 0
    `,
  ]);

  const rows: ReportRow[] = payments.map((row) => ({ method: row.name, kind: row.kind, paymentCount: n(row.payment_count), amount: m(row.amount) }));
  const onCredit = credit[0];
  if (onCredit && n(onCredit.sale_count) > 0) rows.push({ method: "Crédit client (non encaissé au comptoir)", kind: "CREDIT", paymentCount: n(onCredit.sale_count), amount: m(onCredit.amount) });

  return {
    columns: [
      col("method", "Mode de paiement", "text", { width: 30 }),
      col("kind", "Nature", "status", { width: 16 }),
      measure("paymentCount", "Nb règlements", "number"),
      measure("amount", "Montant"),
    ],
    rows,
    chart: chart("donut", "method", "amount", 8),
  };
}

/** Retours clients : chaque ligne retournée, son état et sa valeur. */
export async function customerReturns(tenantId: string, query: ScopedQuery): Promise<ReportBody> {
  const where = allOf([
    Prisma.sql`cr.tenant_id = ${tenantId}::uuid`,
    Prisma.sql`cr.created_at >= ${dateOnly(query.from)}`,
    Prisma.sql`cr.created_at < ${endExclusive(query.to)}`,
    ...branchScope(Prisma.sql`cr.branch_id`, query),
    ...uuidEq(Prisma.sql`cr.customer_id`, query.customerId),
    ...uuidEq(Prisma.sql`cri.product_id`, query.productId),
  ]);
  const rows = await prisma.$queryRaw<Array<{ number: string; created_at: Date; status: string; sale_number: string; customer_name: string | null; product_name: string; batch_number: string; quantity: string; line_total: string; condition: string; reason: string | null }>>`
    SELECT cr.number, cr.created_at, cr.status, s.number AS sale_number, cu.name AS customer_name,
           p.name AS product_name, b.batch_number, cri.quantity::text AS quantity, cri.line_total::text AS line_total, cri.condition,
           COALESCE(cri.reason, cr.reason) AS reason
    FROM customer_return_items cri
    JOIN customer_returns cr ON cr.id = cri.return_id
    JOIN sales s ON s.id = cr.sale_id
    JOIN products p ON p.id = cri.product_id
    JOIN inventory_batches b ON b.id = cri.batch_id
    LEFT JOIN customers cu ON cu.id = cr.customer_id
    WHERE ${where}
    ORDER BY cr.created_at DESC, cr.number
    LIMIT ${query.limit}
  `;

  return {
    columns: [
      col("number", "N° retour", "text", { width: 18 }),
      col("date", "Date", "date", { width: 12 }),
      col("status", "Statut", "status", { width: 12 }),
      col("saleNumber", "Vente", "text", { width: 18 }),
      col("customerName", "Client", "text", { width: 24 }),
      col("productName", "Produit", "text", { width: 30 }),
      col("batchNumber", "Lot", "text", { width: 14 }),
      col("condition", "État", "status", { width: 12 }),
      measure("quantity", "Quantité", "quantity"),
      measure("value", "Valeur"),
      col("reason", "Motif", "text", { width: 28 }),
    ],
    rows: rows.map((row) => ({
      number: row.number,
      date: row.created_at.toISOString().slice(0, 10),
      status: row.status,
      saleNumber: row.sale_number,
      customerName: row.customer_name ?? "Client de passage",
      productName: row.product_name,
      batchNumber: row.batch_number,
      condition: row.condition,
      quantity: q(row.quantity),
      value: m(row.line_total),
      reason: row.reason,
    })),
  };
}
