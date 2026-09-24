import { money, quantity, type ReportRow } from "@technova/shared";
import { prisma } from "../../core/db.js";
import { Prisma } from "../../generated/prisma/client.js";
import { allOf, chart, col, dateOnly, isoDate, m, measure, n, percent, productFilters, q, uuidEq, warehouseScope, type ScopedQuery } from "./reports.common.js";
import type { ReportBody } from "./reports.types.js";

/**
 * Rapports d'approvisionnement (§33).
 *
 * Les montants sont lus dans la devise de la société (`total_base`) : comparer
 * un fournisseur chinois facturé en CNY à un fournisseur local facturé en XAF
 * n'aurait aucun sens autrement.
 */

function orderFilters(tenantId: string, query: ScopedQuery): Prisma.Sql[] {
  return [
    Prisma.sql`po.tenant_id = ${tenantId}::uuid`,
    Prisma.sql`po.order_date >= ${dateOnly(query.from)}::date`,
    Prisma.sql`po.order_date <= ${dateOnly(query.to)}::date`,
    ...uuidEq(Prisma.sql`po.supplier_id`, query.supplierId),
    ...uuidEq(Prisma.sql`po.warehouse_id`, query.warehouseId),
    ...warehouseScope(Prisma.sql`po.warehouse_id`, query),
  ];
}

/** Commandes fournisseurs de la période, avec leur état d'avancement. */
export async function purchaseOrders(tenantId: string, query: ScopedQuery): Promise<ReportBody> {
  const where = allOf(orderFilters(tenantId, query));
  const rows = await prisma.$queryRaw<
    Array<{ number: string; order_date: Date; expected_at: Date | null; supplier_name: string; warehouse_name: string; status: string; currency: string; total: string; total_base: string; line_count: number; ordered: string; received: string; first_receipt: Date | null }>
  >`
    SELECT po.number, po.order_date, po.expected_at, s.name AS supplier_name, w.name AS warehouse_name, po.status, po.currency,
           po.total::text AS total, po.total_base::text AS total_base,
           COUNT(poi.id)::int AS line_count,
           COALESCE(SUM(poi.quantity), 0)::text AS ordered,
           COALESCE(SUM(poi.received_quantity), 0)::text AS received,
           (SELECT MIN(gr.received_at) FROM goods_receipts gr WHERE gr.purchase_order_id = po.id AND gr.status IN ('RECEIVED', 'IN_QUALITY_CONTROL', 'COMPLETED')) AS first_receipt
    FROM purchase_orders po
    JOIN suppliers s ON s.id = po.supplier_id
    JOIN warehouses w ON w.id = po.warehouse_id
    LEFT JOIN purchase_order_items poi ON poi.order_id = po.id
    WHERE ${where}
    GROUP BY po.id, po.number, po.order_date, po.expected_at, s.name, w.name, po.status, po.currency, po.total, po.total_base
    ORDER BY po.order_date DESC
    LIMIT ${query.limit}
  `;

  return {
    columns: [
      col("number", "N° commande", "text", { width: 22 }),
      col("orderDate", "Date de commande", "date"),
      col("supplierName", "Fournisseur", "text", { width: 28 }),
      col("warehouseName", "Entrepôt", "text", { width: 22 }),
      col("status", "Statut", "status"),
      col("expectedAt", "Attendue le", "date"),
      measure("lineCount", "Nb lignes", "number"),
      measure("ordered", "Quantité commandée", "quantity"),
      measure("received", "Quantité reçue", "quantity"),
      col("currency", "Devise", "text", { width: 10 }),
      measure("totalCurrency", "Total (devise)"),
      measure("totalBase", "Total (société)"),
      col("leadTimeDays", "Délai (jours)", "number"),
    ],
    rows: rows.map((row) => ({
      number: row.number,
      orderDate: isoDate(row.order_date),
      supplierName: row.supplier_name,
      warehouseName: row.warehouse_name,
      status: row.status,
      expectedAt: isoDate(row.expected_at),
      lineCount: n(row.line_count),
      ordered: q(row.ordered),
      received: q(row.received),
      currency: row.currency,
      totalCurrency: m(row.total),
      totalBase: m(row.total_base),
      leadTimeDays: row.first_receipt ? Math.max(0, Math.round((row.first_receipt.getTime() - row.order_date.getTime()) / 86_400_000)) : null,
    })),
  };
}

/** Achats par fournisseur : volume, nombre de commandes et délai moyen de livraison. */
export async function purchasesBySupplier(tenantId: string, query: ScopedQuery): Promise<ReportBody> {
  const where = allOf([...orderFilters(tenantId, query), Prisma.sql`po.status <> 'CANCELLED'`]);
  const rows = await prisma.$queryRaw<Array<{ code: string; name: string; order_count: number; total_base: string; received_orders: number; avg_lead: string | null }>>`
    SELECT s.code, s.name,
           COUNT(*)::int AS order_count,
           COALESCE(SUM(po.total_base), 0)::text AS total_base,
           COUNT(first_receipt.received_at)::int AS received_orders,
           AVG(EXTRACT(EPOCH FROM (first_receipt.received_at - COALESCE(po.sent_at, po.order_date))) / 86400)::text AS avg_lead
    FROM purchase_orders po
    JOIN suppliers s ON s.id = po.supplier_id
    LEFT JOIN LATERAL (
      SELECT MIN(gr.received_at) AS received_at FROM goods_receipts gr
      WHERE gr.purchase_order_id = po.id AND gr.status IN ('RECEIVED', 'IN_QUALITY_CONTROL', 'COMPLETED')
    ) first_receipt ON TRUE
    WHERE ${where}
    GROUP BY s.id, s.code, s.name
    ORDER BY SUM(po.total_base) DESC
    LIMIT ${query.limit}
  `;

  return {
    columns: [
      col("supplierCode", "Code fournisseur", "text", { width: 18 }),
      col("supplierName", "Fournisseur", "text", { width: 32 }),
      measure("orderCount", "Nb commandes", "number"),
      measure("receivedOrders", "Commandes reçues", "number"),
      measure("purchased", "Montant acheté"),
      col("averageOrder", "Commande moyenne", "money"),
      col("averageLeadTimeDays", "Délai moyen (jours)", "number"),
    ],
    rows: rows.map((row) => {
      const total = m(row.total_base);
      const count = n(row.order_count);
      return {
        supplierCode: row.code,
        supplierName: row.name,
        orderCount: count,
        receivedOrders: n(row.received_orders),
        purchased: total,
        averageOrder: count > 0 ? money.divide(total, String(count)) : money.zero,
        averageLeadTimeDays: row.avg_lead === null ? null : Math.round(Number(row.avg_lead) * 10) / 10,
      };
    }),
    chart: chart("bar", "supplierName", "purchased", 12),
  };
}

/** Produits achetés : quantité commandée, coût moyen pondéré et dernier prix payé. */
export async function purchasedProducts(tenantId: string, query: ScopedQuery): Promise<ReportBody> {
  const where = allOf([...orderFilters(tenantId, query), Prisma.sql`po.status <> 'CANCELLED'`, ...productFilters(query), ...uuidEq(Prisma.sql`poi.product_id`, query.productId)]);
  const rows = await prisma.$queryRaw<Array<{ code: string; name: string; category_name: string | null; order_count: number; ordered: string; received: string; amount: string; last_price: string; last_date: Date }>>`
    SELECT p.code, p.name, c.name AS category_name,
           COUNT(DISTINCT po.id)::int AS order_count,
           COALESCE(SUM(poi.quantity), 0)::text AS ordered,
           COALESCE(SUM(poi.received_quantity), 0)::text AS received,
           COALESCE(SUM(poi.line_total), 0)::text AS amount,
           (ARRAY_AGG(poi.unit_price ORDER BY po.order_date DESC, po.id DESC))[1]::text AS last_price,
           MAX(po.order_date) AS last_date
    FROM purchase_order_items poi
    JOIN purchase_orders po ON po.id = poi.order_id
    JOIN products p ON p.id = poi.product_id
    LEFT JOIN product_categories c ON c.id = p.category_id
    WHERE ${where}
    GROUP BY p.id, p.code, p.name, c.name
    ORDER BY SUM(poi.line_total) DESC
    LIMIT ${query.limit}
  `;

  return {
    columns: [
      col("productCode", "Code produit", "text", { width: 18 }),
      col("productName", "Produit", "text", { width: 32 }),
      col("categoryName", "Catégorie", "text", { width: 22 }),
      measure("orderCount", "Nb commandes", "number"),
      measure("ordered", "Quantité commandée", "quantity"),
      measure("received", "Quantité reçue", "quantity"),
      measure("amount", "Montant"),
      col("averageCost", "Coût moyen", "money"),
      col("lastPrice", "Dernier prix", "money"),
      col("lastDate", "Dernier achat", "date"),
    ],
    rows: rows.map((row) => {
      const ordered = q(row.ordered);
      const amount = m(row.amount);
      return {
        productCode: row.code,
        productName: row.name,
        categoryName: row.category_name,
        orderCount: n(row.order_count),
        ordered,
        received: q(row.received),
        amount,
        averageCost: quantity.isPositive(ordered) ? money.divide(amount, ordered) : money.zero,
        lastPrice: m(row.last_price),
        lastDate: isoDate(row.last_date),
      };
    }),
    chart: chart("bar", "productName", "amount", 12),
  };
}

/**
 * Performance fournisseurs (§13, §14) : délai moyen entre l'envoi de la
 * commande et sa première réception, part des lignes refusées au contrôle
 * qualité, part des commandes livrées complètes, et la note tenue à la fiche.
 *
 * La note globale du rapport combine les trois taux — ponctualité, qualité,
 * complétude — et vaut 100 pour un fournisseur parfait.
 */
export async function supplierPerformance(tenantId: string, query: ScopedQuery): Promise<ReportBody> {
  const window = [
    Prisma.sql`po.tenant_id = ${tenantId}::uuid`,
    Prisma.sql`po.status <> 'CANCELLED'`,
    Prisma.sql`po.order_date >= ${dateOnly(query.from)}::date`,
    Prisma.sql`po.order_date <= ${dateOnly(query.to)}::date`,
    ...uuidEq(Prisma.sql`po.supplier_id`, query.supplierId),
  ];

  const [orders, qc] = await Promise.all([
    prisma.$queryRaw<
      Array<{ supplier_id: string; code: string; name: string; rating: string | null; order_count: number; total_base: string; delivered: number; complete: number; lead_days: string | null; on_time: number; with_receipt: number }>
    >`
      SELECT s.id AS supplier_id, s.code, s.name, s.rating::text AS rating,
             COUNT(*)::int AS order_count,
             COALESCE(SUM(po.total_base), 0)::text AS total_base,
             COUNT(*) FILTER (WHERE po.status IN ('RECEIVED', 'CLOSED'))::int AS delivered,
             COUNT(*) FILTER (WHERE po.status IN ('RECEIVED', 'CLOSED') AND NOT EXISTS (
               SELECT 1 FROM purchase_order_items poi WHERE poi.order_id = po.id AND poi.received_quantity < poi.quantity
             ))::int AS complete,
             AVG(EXTRACT(EPOCH FROM (fr.received_at - COALESCE(po.sent_at, po.order_date))) / 86400)::text AS lead_days,
             COUNT(*) FILTER (WHERE fr.received_at IS NOT NULL AND (po.expected_at IS NULL OR fr.received_at <= po.expected_at + INTERVAL '1 day'))::int AS on_time,
             COUNT(fr.received_at)::int AS with_receipt
      FROM purchase_orders po
      JOIN suppliers s ON s.id = po.supplier_id
      LEFT JOIN LATERAL (
        SELECT MIN(gr.received_at) AS received_at FROM goods_receipts gr
        WHERE gr.purchase_order_id = po.id AND gr.status IN ('RECEIVED', 'IN_QUALITY_CONTROL', 'COMPLETED')
      ) fr ON TRUE
      WHERE ${allOf(window)}
      GROUP BY s.id, s.code, s.name, s.rating
    `,
    prisma.$queryRaw<Array<{ supplier_id: string; qc_lines: number; rejected_lines: number; received_qty: string; rejected_qty: string }>>`
      SELECT gr.supplier_id,
             COUNT(*)::int AS qc_lines,
             COUNT(*) FILTER (WHERE gri.qc_result IN ('REJECTED', 'PARTIAL'))::int AS rejected_lines,
             COALESCE(SUM(gri.quantity_received), 0)::text AS received_qty,
             COALESCE(SUM(gri.quantity_rejected), 0)::text AS rejected_qty
      FROM goods_receipt_items gri
      JOIN goods_receipts gr ON gr.id = gri.receipt_id
      WHERE gr.tenant_id = ${tenantId}::uuid
        AND gr.status = 'COMPLETED'
        AND gr.received_at >= ${dateOnly(query.from)}
        AND gr.received_at < ${new Date(dateOnly(query.to).getTime() + 86_400_000)}
        ${query.supplierId ? Prisma.sql`AND gr.supplier_id = ${query.supplierId}::uuid` : Prisma.empty}
      GROUP BY gr.supplier_id
    `,
  ]);

  const qcBySupplier = new Map(qc.map((r) => [r.supplier_id, r]));
  const rows: ReportRow[] = orders.map((row) => {
    const quality = qcBySupplier.get(row.supplier_id);
    const onTimeRate = row.with_receipt > 0 ? percent(row.on_time, row.with_receipt) : null;
    const completeRate = row.delivered > 0 ? percent(row.complete, row.delivered) : null;
    const rejectRate = quality && quality.qc_lines > 0 ? percent(quality.rejected_lines, quality.qc_lines) : null;
    const scores = [onTimeRate, completeRate, rejectRate === null ? null : String(100 - Number(rejectRate))].filter((v): v is string => v !== null);
    return {
      supplierCode: row.code,
      supplierName: row.name,
      orderCount: n(row.order_count),
      purchased: m(row.total_base),
      averageLeadTimeDays: row.lead_days === null ? null : Math.round(Number(row.lead_days) * 10) / 10,
      onTimeRate,
      completeRate,
      rejectRate,
      rejectedQuantity: q(quality?.rejected_qty),
      received: q(quality?.received_qty),
      rating: row.rating === null ? null : n(row.rating),
      score: scores.length === 0 ? null : (scores.reduce((sum, v) => sum + Number(v), 0) / scores.length).toFixed(2),
    };
  });
  rows.sort((a, b) => Number(b.score ?? -1) - Number(a.score ?? -1));

  return {
    columns: [
      col("supplierCode", "Code fournisseur", "text", { width: 18 }),
      col("supplierName", "Fournisseur", "text", { width: 30 }),
      measure("orderCount", "Nb commandes", "number"),
      measure("purchased", "Montant acheté"),
      col("averageLeadTimeDays", "Délai moyen (jours)", "number"),
      col("onTimeRate", "Ponctualité %", "percent"),
      col("completeRate", "Complétude %", "percent"),
      col("rejectRate", "Taux de rejet %", "percent"),
      measure("received", "Quantité reçue", "quantity"),
      measure("rejectedQuantity", "Quantité refusée", "quantity"),
      col("rating", "Note fiche", "number"),
      col("score", "Note calculée", "percent"),
    ],
    rows,
    chart: chart("bar", "supplierName", "score", 12),
  };
}
