import { money, type ReportGroupBy, type ReportQuery, type ReportRow } from "@medpharma/shared";
import { prisma } from "../../core/db.js";
import { Prisma } from "../../generated/prisma/client.js";
import { allOf, bucketLabel, bucketSql, bucketsBetween, chart, col, dateOnly, issuedCreditNoteFilters, issuedInvoiceFilters, m, measure, n, percent, productFilters, q, uuidEq } from "./reports.common.js";
import type { ReportBody } from "./reports.types.js";

/**
 * Rapports de ventes (§33).
 *
 * La matière est la facture émise : c'est elle qui constate le chiffre
 * d'affaires, pas la commande. Une facture annulée disparaît du rapport, un
 * avoir vient en déduction. `HT` est la base taxable — le sous-total moins les
 * remises — et `TTC` le total facturé.
 */

interface SalesBucketRow {
  bucket: Date;
  invoice_count: number;
  subtotal: string;
  discounts: string;
  tax: string;
  total: string;
}

/** Ventes par jour, semaine ou mois : le squelette des deux premiers rapports. */
async function salesSeries(companyId: string, query: ReportQuery, groupBy: ReportGroupBy): Promise<ReportBody> {
  const invoiceWhere = allOf(issuedInvoiceFilters(companyId, query));
  const creditWhere = allOf(issuedCreditNoteFilters(companyId, query));
  const bucket = bucketSql(Prisma.sql`i.issue_date`, groupBy);
  const creditBucket = bucketSql(Prisma.sql`cn.issue_date`, groupBy);

  const [invoices, credits] = await Promise.all([
    prisma.$queryRaw<SalesBucketRow[]>`
      SELECT ${bucket} AS bucket,
             COUNT(*)::int AS invoice_count,
             COALESCE(SUM(i.subtotal), 0)::text AS subtotal,
             COALESCE(SUM(i.discount_total), 0)::text AS discounts,
             COALESCE(SUM(i.tax_total), 0)::text AS tax,
             COALESCE(SUM(i.total), 0)::text AS total
      FROM invoices i
      WHERE ${invoiceWhere}
      GROUP BY 1
    `,
    prisma.$queryRaw<Array<{ bucket: Date; credits: string }>>`
      SELECT ${creditBucket} AS bucket, COALESCE(SUM(cn.total), 0)::text AS credits
      FROM credit_notes cn
      WHERE ${creditWhere}
      GROUP BY 1
    `,
  ]);

  const byBucket = new Map(invoices.map((r) => [r.bucket.toISOString().slice(0, 10), r]));
  const creditByBucket = new Map(credits.map((r) => [r.bucket.toISOString().slice(0, 10), m(r.credits)]));
  const rows: ReportRow[] = bucketsBetween(query.from, query.to, groupBy).map((iso) => {
    const row = byBucket.get(iso);
    const subtotal = m(row?.subtotal);
    const discounts = m(row?.discounts);
    const taxable = money.subtract(subtotal, discounts);
    const total = m(row?.total);
    const credits = creditByBucket.get(iso) ?? money.zero;
    return {
      bucket: iso,
      period: bucketLabel(dateOnly(iso), groupBy),
      invoiceCount: n(row?.invoice_count),
      subtotal,
      discounts,
      taxable,
      tax: m(row?.tax),
      total,
      credits,
      net: money.subtract(total, credits),
    };
  });

  return {
    columns: [
      col("period", groupBy === "month" ? "Mois" : groupBy === "week" ? "Semaine" : "Jour", "text", { width: 14 }),
      measure("invoiceCount", "Nb factures", "number"),
      measure("subtotal", "Brut HT"),
      measure("discounts", "Remises"),
      measure("taxable", "Total HT"),
      measure("tax", "Taxe"),
      measure("total", "Total TTC"),
      measure("credits", "Avoirs"),
      measure("net", "Net"),
    ],
    rows,
    chart: chart("line", "period", "net"),
  };
}

export function salesDaily(companyId: string, query: ReportQuery): Promise<ReportBody> {
  return salesSeries(companyId, query, query.groupBy);
}

export function salesMonthly(companyId: string, query: ReportQuery): Promise<ReportBody> {
  return salesSeries(companyId, query, "month");
}

/** Ventes par produit : quantité, chiffre d'affaires, coût des marchandises, marge. */
export async function salesByProduct(companyId: string, query: ReportQuery): Promise<ReportBody> {
  const where = allOf([...issuedInvoiceFilters(companyId, query), ...productFilters(query), ...uuidEq(Prisma.sql`ii.product_id`, query.productId)]);
  const rows = await prisma.$queryRaw<Array<{ code: string; name: string; category_name: string | null; unit_symbol: string | null; qty: string; revenue: string; cost: string }>>`
    SELECT p.code, p.name, c.name AS category_name, u.symbol AS unit_symbol,
           COALESCE(SUM(ii.quantity), 0)::text AS qty,
           COALESCE(SUM(ii.line_total), 0)::text AS revenue,
           COALESCE(SUM(ROUND(ii.unit_cost * ii.quantity, 2)), 0)::text AS cost
    FROM invoice_items ii
    JOIN invoices i ON i.id = ii.invoice_id
    JOIN products p ON p.id = ii.product_id
    LEFT JOIN product_categories c ON c.id = p.category_id
    LEFT JOIN units u ON u.id = p.unit_id
    WHERE ${where}
    GROUP BY p.id, p.code, p.name, c.name, u.symbol
    ORDER BY SUM(ii.line_total) DESC
    LIMIT ${query.limit}
  `;

  return {
    columns: [
      col("productCode", "Code produit", "text", { width: 18 }),
      col("productName", "Produit", "text", { width: 34 }),
      col("categoryName", "Catégorie", "text", { width: 20 }),
      col("unitSymbol", "Unité", "text", { width: 10 }),
      measure("quantity", "Quantité", "quantity"),
      measure("revenue", "Chiffre d'affaires"),
      measure("cost", "Coût des ventes"),
      measure("margin", "Marge"),
      col("marginPercent", "Marge %", "percent"),
    ],
    rows: rows.map((row) => {
      const revenue = m(row.revenue);
      const cost = m(row.cost);
      const margin = money.subtract(revenue, cost);
      return { productCode: row.code, productName: row.name, categoryName: row.category_name, unitSymbol: row.unit_symbol, quantity: q(row.qty), revenue, cost, margin, marginPercent: percent(margin, revenue) };
    }),
    chart: chart("bar", "productName", "revenue", 12),
  };
}

/** Ventes par client : ce qui a été facturé, encaissé et ce qui reste dû. */
export async function salesByCustomer(companyId: string, query: ReportQuery): Promise<ReportBody> {
  const where = allOf(issuedInvoiceFilters(companyId, query));
  const rows = await prisma.$queryRaw<Array<{ code: string; name: string; city: string | null; invoice_count: number; subtotal: string; discounts: string; tax: string; total: string; paid: string; balance: string }>>`
    SELECT cu.code, cu.name, cu.city,
           COUNT(*)::int AS invoice_count,
           COALESCE(SUM(i.subtotal), 0)::text AS subtotal,
           COALESCE(SUM(i.discount_total), 0)::text AS discounts,
           COALESCE(SUM(i.tax_total), 0)::text AS tax,
           COALESCE(SUM(i.total), 0)::text AS total,
           COALESCE(SUM(i.amount_paid + i.credit_applied), 0)::text AS paid,
           COALESCE(SUM(i.balance), 0)::text AS balance
    FROM invoices i
    JOIN customers cu ON cu.id = i.customer_id
    WHERE ${where}
    GROUP BY cu.id, cu.code, cu.name, cu.city
    ORDER BY SUM(i.total) DESC
    LIMIT ${query.limit}
  `;

  return {
    columns: [
      col("customerCode", "Code client", "text", { width: 18 }),
      col("customerName", "Client", "text", { width: 34 }),
      col("city", "Ville", "text", { width: 18 }),
      measure("invoiceCount", "Nb factures", "number"),
      measure("subtotal", "Brut HT"),
      measure("discounts", "Remises"),
      measure("tax", "Taxe"),
      measure("total", "Total TTC"),
      measure("paid", "Réglé"),
      measure("balance", "Solde dû"),
    ],
    rows: rows.map((row) => ({
      customerCode: row.code,
      customerName: row.name,
      city: row.city,
      invoiceCount: n(row.invoice_count),
      subtotal: m(row.subtotal),
      discounts: m(row.discounts),
      tax: m(row.tax),
      total: m(row.total),
      paid: m(row.paid),
      balance: m(row.balance),
    })),
    chart: chart("bar", "customerName", "total", 12),
  };
}

/**
 * Ventes par commercial : le chiffre facturé, les commandes prises, l'encaissé
 * et, si un objectif couvre la période, le taux de réalisation.
 */
export async function salesByRep(companyId: string, query: ReportQuery): Promise<ReportBody> {
  const invoiceWhere = allOf([...issuedInvoiceFilters(companyId, query), Prisma.sql`i.sales_rep_id IS NOT NULL`]);
  const orderWhere = allOf([
    Prisma.sql`so.company_id = ${companyId}::uuid`,
    Prisma.sql`so.status <> 'CANCELLED'`,
    Prisma.sql`so.order_date >= ${dateOnly(query.from)}::date`,
    Prisma.sql`so.order_date <= ${dateOnly(query.to)}::date`,
    Prisma.sql`so.sales_rep_id IS NOT NULL`,
    ...uuidEq(Prisma.sql`so.sales_rep_id`, query.salesRepId),
  ]);

  const [invoices, orders, targets] = await Promise.all([
    prisma.$queryRaw<Array<{ rep_id: string; full_name: string; invoice_count: number; revenue: string; collected: string; balance: string }>>`
      SELECT u.id AS rep_id, u.full_name,
             COUNT(*)::int AS invoice_count,
             COALESCE(SUM(i.total), 0)::text AS revenue,
             COALESCE(SUM(i.amount_paid + i.credit_applied), 0)::text AS collected,
             COALESCE(SUM(i.balance), 0)::text AS balance
      FROM invoices i
      JOIN users u ON u.id = i.sales_rep_id
      WHERE ${invoiceWhere}
      GROUP BY u.id, u.full_name
    `,
    prisma.$queryRaw<Array<{ rep_id: string; order_count: number }>>`
      SELECT so.sales_rep_id AS rep_id, COUNT(*)::int AS order_count
      FROM sales_orders so
      WHERE ${orderWhere}
      GROUP BY so.sales_rep_id
    `,
    prisma.$queryRaw<Array<{ rep_id: string; target: string }>>`
      SELECT st.sales_rep_id AS rep_id, COALESCE(SUM(st.target_amount), 0)::text AS target
      FROM sales_targets st
      WHERE st.company_id = ${companyId}::uuid
        AND st.period_start <= ${dateOnly(query.to)}::date
        AND st.period_end >= ${dateOnly(query.from)}::date
      GROUP BY st.sales_rep_id
    `,
  ]);

  const orderCount = new Map(orders.map((r) => [r.rep_id, n(r.order_count)]));
  const targetOf = new Map(targets.map((r) => [r.rep_id, m(r.target)]));
  const rows: ReportRow[] = invoices.map((row) => {
    const revenue = m(row.revenue);
    const target = targetOf.get(row.rep_id) ?? null;
    return {
      repName: row.full_name,
      invoiceCount: n(row.invoice_count),
      orderCount: orderCount.get(row.rep_id) ?? 0,
      revenue,
      collected: m(row.collected),
      balance: m(row.balance),
      target,
      achievementPercent: target && !money.isZero(target) ? percent(revenue, target) : null,
    };
  });
  rows.sort((a, b) => money.compare(m(b.revenue), m(a.revenue)));

  return {
    columns: [
      col("repName", "Commercial", "text", { width: 30 }),
      measure("orderCount", "Nb commandes", "number"),
      measure("invoiceCount", "Nb factures", "number"),
      measure("revenue", "Chiffre d'affaires"),
      measure("collected", "Encaissé"),
      measure("balance", "Solde dû"),
      measure("target", "Objectif"),
      col("achievementPercent", "Réalisation %", "percent"),
    ],
    rows,
    chart: chart("bar", "repName", "revenue", 12),
  };
}

/** Ventes par catégorie de produits, avec la marge de chaque famille. */
export async function salesByCategory(companyId: string, query: ReportQuery): Promise<ReportBody> {
  const where = allOf([...issuedInvoiceFilters(companyId, query), ...productFilters(query)]);
  const rows = await prisma.$queryRaw<Array<{ name: string | null; qty: string; revenue: string; cost: string; line_count: number }>>`
    SELECT c.name, COALESCE(SUM(ii.quantity), 0)::text AS qty,
           COALESCE(SUM(ii.line_total), 0)::text AS revenue,
           COALESCE(SUM(ROUND(ii.unit_cost * ii.quantity, 2)), 0)::text AS cost,
           COUNT(*)::int AS line_count
    FROM invoice_items ii
    JOIN invoices i ON i.id = ii.invoice_id
    JOIN products p ON p.id = ii.product_id
    LEFT JOIN product_categories c ON c.id = p.category_id
    WHERE ${where}
    GROUP BY c.id, c.name
    ORDER BY SUM(ii.line_total) DESC
    LIMIT ${query.limit}
  `;

  return {
    columns: [
      col("categoryName", "Catégorie", "text", { width: 30 }),
      measure("lineCount", "Nb lignes", "number"),
      measure("quantity", "Quantité", "quantity"),
      measure("revenue", "Chiffre d'affaires"),
      measure("cost", "Coût des ventes"),
      measure("margin", "Marge"),
      col("marginPercent", "Marge %", "percent"),
    ],
    rows: rows.map((row) => {
      const revenue = m(row.revenue);
      const cost = m(row.cost);
      const margin = money.subtract(revenue, cost);
      return { categoryName: row.name ?? "Sans catégorie", lineCount: n(row.line_count), quantity: q(row.qty), revenue, cost, margin, marginPercent: percent(margin, revenue) };
    }),
    chart: chart("donut", "categoryName", "revenue", 8),
  };
}

/** Ventes par entrepôt : l'entrepôt vient de la commande d'origine de la facture. */
export async function salesByWarehouse(companyId: string, query: ReportQuery): Promise<ReportBody> {
  const where = allOf(issuedInvoiceFilters(companyId, query));
  const rows = await prisma.$queryRaw<Array<{ code: string | null; name: string | null; invoice_count: number; subtotal: string; discounts: string; tax: string; total: string }>>`
    SELECT w.code, w.name,
           COUNT(*)::int AS invoice_count,
           COALESCE(SUM(i.subtotal), 0)::text AS subtotal,
           COALESCE(SUM(i.discount_total), 0)::text AS discounts,
           COALESCE(SUM(i.tax_total), 0)::text AS tax,
           COALESCE(SUM(i.total), 0)::text AS total
    FROM invoices i
    LEFT JOIN sales_orders so ON so.id = i.sales_order_id
    LEFT JOIN warehouses w ON w.id = so.warehouse_id
    WHERE ${where}
    GROUP BY w.id, w.code, w.name
    ORDER BY SUM(i.total) DESC
    LIMIT ${query.limit}
  `;

  return {
    columns: [
      col("warehouseCode", "Code entrepôt", "text", { width: 14 }),
      col("warehouseName", "Entrepôt", "text", { width: 30 }),
      measure("invoiceCount", "Nb factures", "number"),
      measure("subtotal", "Brut HT"),
      measure("discounts", "Remises"),
      measure("tax", "Taxe"),
      measure("total", "Total TTC"),
    ],
    rows: rows.map((row) => ({
      warehouseCode: row.code,
      warehouseName: row.name ?? "Sans entrepôt",
      invoiceCount: n(row.invoice_count),
      subtotal: m(row.subtotal),
      discounts: m(row.discounts),
      tax: m(row.tax),
      total: m(row.total),
    })),
    chart: chart("donut", "warehouseName", "total", 8),
  };
}
