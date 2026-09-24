import { money, quantity, type ReportRow } from "@technova/shared";
import { prisma } from "../../core/db.js";
import { Prisma } from "../../generated/prisma/client.js";
import { allOf, chart, col, dateOnly, daysSince, endExclusive, isoDate, m, measure, n, percent, productFilters, q, uuidEq, warehouseScope, type ScopedQuery } from "./reports.common.js";
import type { ReportBody } from "./reports.types.js";

/**
 * Rapports de stock (§33).
 *
 * La valeur d'une ligne de stock est sa quantité multipliée par le coût du lot
 * qui la porte ; sans lot, par le prix d'achat du produit. C'est la même
 * formule que les niveaux de stock et le tableau de bord — un rapport qui
 * valoriserait autrement ferait mentir les trois écrans l'un après l'autre.
 */

const VALUE = Prisma.sql`sl.quantity_on_hand * COALESCE(b.unit_cost, p.purchase_price)`;
/** Les sorties qui comptent pour la rotation : ce qui quitte vraiment l'entrepôt. */
const OUTBOUND_TYPES = Prisma.sql`('SALE', 'TRANSFER_OUT', 'SUPPLIER_RETURN')`;

/** L'entrepôt demandé et les agences permises, appliqués à un mouvement `t` dans une sous-requête. */
function movementScope(query: ScopedQuery): Prisma.Sql {
  const parts = [...uuidEq(Prisma.sql`t.warehouse_id`, query.warehouseId), ...warehouseScope(Prisma.sql`t.warehouse_id`, query)];
  return parts.length === 0 ? Prisma.empty : Prisma.sql` AND ${Prisma.join(parts, " AND ")}`;
}

function levelFilters(tenantId: string, query: ScopedQuery): Prisma.Sql[] {
  return [Prisma.sql`sl.tenant_id = ${tenantId}::uuid`, ...productFilters(query), ...uuidEq(Prisma.sql`sl.warehouse_id`, query.warehouseId), ...warehouseScope(Prisma.sql`sl.warehouse_id`, query)];
}

/** État du stock : produit × entrepôt, en main, réservé, disponible, seuils, valeur. */
export async function stockStatus(tenantId: string, query: ScopedQuery): Promise<ReportBody> {
  const where = allOf(levelFilters(tenantId, query));
  const rows = await prisma.$queryRaw<
    Array<{
      code: string; name: string; category_name: string | null; unit_symbol: string | null; warehouse_code: string; warehouse_name: string;
      on_hand: string; reserved: string; value: string; min_stock: string; reorder_point: string; max_stock: string; batch_count: number;
    }>
  >`
    SELECT p.code, p.name, c.name AS category_name, u.symbol AS unit_symbol, w.code AS warehouse_code, w.name AS warehouse_name,
           COALESCE(SUM(sl.quantity_on_hand), 0)::text AS on_hand,
           COALESCE(SUM(sl.quantity_reserved), 0)::text AS reserved,
           COALESCE(SUM(${VALUE}), 0)::text AS value,
           p.min_stock::text AS min_stock, p.reorder_point::text AS reorder_point, p.max_stock::text AS max_stock,
           COUNT(DISTINCT sl.batch_id)::int AS batch_count
    FROM stock_levels sl
    JOIN products p ON p.id = sl.product_id
    JOIN warehouses w ON w.id = sl.warehouse_id
    LEFT JOIN inventory_batches b ON b.id = sl.batch_id
    LEFT JOIN units u ON u.id = p.unit_id
    LEFT JOIN product_categories c ON c.id = p.category_id
    WHERE ${where}
    GROUP BY p.id, p.code, p.name, p.min_stock, p.reorder_point, p.max_stock, c.name, u.symbol, w.id, w.code, w.name
    ORDER BY p.name ASC, w.name ASC
    LIMIT ${query.limit}
  `;

  return {
    columns: [
      col("productCode", "Code produit", "text", { width: 18 }),
      col("productName", "Produit", "text", { width: 32 }),
      col("categoryName", "Catégorie", "text", { width: 20 }),
      col("warehouseName", "Entrepôt", "text", { width: 22 }),
      col("unitSymbol", "Unité", "text", { width: 10 }),
      measure("onHand", "En main", "quantity"),
      measure("reserved", "Réservé", "quantity"),
      measure("available", "Disponible", "quantity"),
      col("minStock", "Stock minimal", "quantity"),
      col("reorderPoint", "Seuil de réappro.", "quantity"),
      measure("batchCount", "Nb lots", "number"),
      measure("value", "Valeur"),
      col("level", "Niveau", "status"),
    ],
    rows: rows.map((row) => {
      const onHand = q(row.on_hand);
      const reserved = q(row.reserved);
      const minStock = q(row.min_stock);
      const threshold = quantity.compare(row.reorder_point, row.min_stock) >= 0 ? q(row.reorder_point) : minStock;
      const out = !quantity.isPositive(onHand) && quantity.isPositive(minStock);
      const low = quantity.isPositive(onHand) && quantity.isPositive(threshold) && quantity.compare(onHand, threshold) <= 0;
      return {
        productCode: row.code,
        productName: row.name,
        categoryName: row.category_name,
        warehouseName: `${row.warehouse_code} — ${row.warehouse_name}`,
        unitSymbol: row.unit_symbol,
        onHand,
        reserved,
        available: quantity.subtract(onHand, reserved),
        minStock,
        reorderPoint: q(row.reorder_point),
        batchCount: n(row.batch_count),
        value: m(row.value),
        level: out ? "OUT" : low ? "LOW" : "OK",
      };
    }),
  };
}

/** Valorisation : la valeur immobilisée, croisée entrepôt × catégorie. */
export async function stockValuation(tenantId: string, query: ScopedQuery): Promise<ReportBody> {
  const where = allOf(levelFilters(tenantId, query));
  const rows = await prisma.$queryRaw<Array<{ warehouse_name: string; category_name: string | null; product_count: number; qty: string; value: string }>>`
    SELECT w.name AS warehouse_name, c.name AS category_name,
           COUNT(DISTINCT p.id)::int AS product_count,
           COALESCE(SUM(sl.quantity_on_hand), 0)::text AS qty,
           COALESCE(SUM(${VALUE}), 0)::text AS value
    FROM stock_levels sl
    JOIN products p ON p.id = sl.product_id
    JOIN warehouses w ON w.id = sl.warehouse_id
    LEFT JOIN inventory_batches b ON b.id = sl.batch_id
    LEFT JOIN product_categories c ON c.id = p.category_id
    WHERE ${where}
    GROUP BY w.id, w.name, c.id, c.name
    HAVING SUM(sl.quantity_on_hand) <> 0
    ORDER BY SUM(${VALUE}) DESC
    LIMIT ${query.limit}
  `;

  return {
    columns: [
      col("warehouseName", "Entrepôt", "text", { width: 26 }),
      col("categoryName", "Catégorie", "text", { width: 26 }),
      measure("productCount", "Nb produits", "number"),
      measure("quantity", "Quantité", "quantity"),
      measure("value", "Valeur"),
    ],
    rows: rows.map((row) => ({
      warehouseName: row.warehouse_name,
      categoryName: row.category_name ?? "Sans catégorie",
      productCount: n(row.product_count),
      quantity: q(row.qty),
      value: m(row.value),
    })),
    chart: chart("donut", "categoryName", "value", 8),
  };
}

/** Le journal des mouvements, filtré : la même matière que `/stocks/mouvements`. */
export async function stockMovements(tenantId: string, query: ScopedQuery): Promise<ReportBody> {
  const rows = await prisma.inventoryTransaction.findMany({
    where: {
      tenantId,
      createdAt: { gte: dateOnly(query.from), lt: endExclusive(query.to) },
      ...(query.warehouseId ? { warehouseId: query.warehouseId } : {}),
      ...(query.branchIds !== null ? { warehouse: { branchId: { in: query.branchIds } } } : {}),
      ...(query.productId ? { productId: query.productId } : {}),
      ...(query.categoryId ? { product: { categoryId: query.categoryId } } : {}),
    },
    select: {
      createdAt: true, transactionType: true, quantity: true, balanceAfter: true, unitCost: true, totalCost: true, referenceType: true, referenceNumber: true, reason: true,
      product: { select: { code: true, name: true } },
      warehouse: { select: { name: true } },
      batch: { select: { batchNumber: true, expiresAt: true } },
      user: { select: { fullName: true } },
    },
    orderBy: { createdAt: "desc" },
    take: query.limit,
  });

  return {
    columns: [
      col("createdAt", "Date", "date", { width: 20 }),
      col("transactionType", "Type", "status", { width: 22 }),
      col("productCode", "Code produit", "text", { width: 18 }),
      col("productName", "Produit", "text", { width: 30 }),
      col("warehouseName", "Entrepôt", "text", { width: 22 }),
      col("batchNumber", "Lot", "text", { width: 16 }),
      col("expiresAt", "Expiration", "date"),
      measure("quantity", "Quantité", "quantity"),
      col("balanceAfter", "Solde après", "quantity"),
      col("unitCost", "Coût unitaire", "money"),
      measure("totalCost", "Valeur du mouvement"),
      col("reference", "Référence", "text", { width: 22 }),
      col("userName", "Utilisateur", "text", { width: 22 }),
    ],
    rows: rows.map((row) => ({
      createdAt: row.createdAt.toISOString(),
      transactionType: row.transactionType,
      productCode: row.product.code,
      productName: row.product.name,
      warehouseName: row.warehouse.name,
      batchNumber: row.batch?.batchNumber ?? null,
      expiresAt: isoDate(row.batch?.expiresAt ?? null),
      quantity: q(row.quantity),
      balanceAfter: row.balanceAfter === null ? null : q(row.balanceAfter),
      unitCost: m(row.unitCost),
      totalCost: m(row.totalCost),
      reference: row.referenceNumber ?? row.referenceType ?? row.reason,
      userName: row.user?.fullName ?? null,
    })),
  };
}

/** Les lots vivants : statut, expiration, quantité restante, valeur. */
export async function stockBatches(tenantId: string, query: ScopedQuery): Promise<ReportBody> {
  const where = allOf([
    Prisma.sql`b.tenant_id = ${tenantId}::uuid`,
    ...productFilters(query),
    ...uuidEq(Prisma.sql`b.supplier_id`, query.supplierId),
    ...uuidEq(Prisma.sql`sl.warehouse_id`, query.warehouseId),
    ...warehouseScope(Prisma.sql`sl.warehouse_id`, query),
  ]);
  const rows = await prisma.$queryRaw<
    Array<{ batch_number: string; code: string; name: string; warehouse_name: string | null; status: string; expires_at: Date; received_at: Date; unit_cost: string; qty: string; supplier_name: string | null }>
  >`
    SELECT b.batch_number, p.code, p.name, w.name AS warehouse_name, b.status, b.expires_at, b.received_at,
           b.unit_cost::text AS unit_cost, COALESCE(SUM(sl.quantity_on_hand), 0)::text AS qty, s.name AS supplier_name
    FROM inventory_batches b
    JOIN products p ON p.id = b.product_id
    LEFT JOIN stock_levels sl ON sl.batch_id = b.id
    LEFT JOIN warehouses w ON w.id = sl.warehouse_id
    LEFT JOIN suppliers s ON s.id = b.supplier_id
    WHERE ${where}
    GROUP BY b.id, b.batch_number, p.code, p.name, w.id, w.name, b.status, b.expires_at, b.received_at, b.unit_cost, s.name
    HAVING COALESCE(SUM(sl.quantity_on_hand), 0) > 0 OR b.status IN ('QUARANTINE', 'QUALITY_CONTROL', 'BLOCKED')
    ORDER BY b.expires_at ASC
    LIMIT ${query.limit}
  `;

  return {
    columns: [
      col("batchNumber", "Lot", "text", { width: 18 }),
      col("productCode", "Code produit", "text", { width: 18 }),
      col("productName", "Produit", "text", { width: 30 }),
      col("warehouseName", "Entrepôt", "text", { width: 22 }),
      col("supplierName", "Fournisseur", "text", { width: 24 }),
      col("status", "Statut", "status"),
      col("expiresAt", "Expiration", "date"),
      col("daysLeft", "Jours restants", "number"),
      measure("quantity", "Quantité", "quantity"),
      col("unitCost", "Coût unitaire", "money"),
      measure("value", "Valeur"),
    ],
    rows: rows.map((row) => {
      const qty = q(row.qty);
      return {
        batchNumber: row.batch_number,
        productCode: row.code,
        productName: row.name,
        warehouseName: row.warehouse_name,
        supplierName: row.supplier_name,
        status: row.status,
        expiresAt: isoDate(row.expires_at),
        daysLeft: -daysSince(row.expires_at),
        quantity: qty,
        unitCost: m(row.unit_cost),
        value: money.multiply(m(row.unit_cost), qty),
      };
    }),
  };
}

/** Les quatre horizons, en codes : le client les traduit, l'export les écrit en toutes lettres. */
const EXPIRY_BUCKETS = [
  { key: "EXPIRED", max: -1 },
  { key: "D30", max: 30 },
  { key: "D60", max: 60 },
  { key: "D90", max: 90 },
] as const;

/** Expiration : les lots déjà périmés et les trois horizons de 30, 60 et 90 jours. */
export async function stockExpiry(tenantId: string, query: ScopedQuery): Promise<ReportBody> {
  const where = allOf([
    Prisma.sql`b.tenant_id = ${tenantId}::uuid`,
    Prisma.sql`b.status <> 'DESTROYED'`,
    Prisma.sql`b.expires_at <= (CURRENT_DATE + INTERVAL '90 days')`,
    ...productFilters(query),
    ...uuidEq(Prisma.sql`sl.warehouse_id`, query.warehouseId),
    ...warehouseScope(Prisma.sql`sl.warehouse_id`, query),
  ]);
  const rows = await prisma.$queryRaw<Array<{ batch_number: string; code: string; name: string; warehouse_name: string | null; status: string; expires_at: Date; unit_cost: string; qty: string }>>`
    SELECT b.batch_number, p.code, p.name, w.name AS warehouse_name, b.status, b.expires_at, b.unit_cost::text AS unit_cost,
           COALESCE(SUM(sl.quantity_on_hand), 0)::text AS qty
    FROM inventory_batches b
    JOIN products p ON p.id = b.product_id
    JOIN stock_levels sl ON sl.batch_id = b.id
    LEFT JOIN warehouses w ON w.id = sl.warehouse_id
    WHERE ${where}
    GROUP BY b.id, b.batch_number, p.code, p.name, w.id, w.name, b.status, b.expires_at, b.unit_cost
    HAVING SUM(sl.quantity_on_hand) > 0
    ORDER BY b.expires_at ASC
    LIMIT ${query.limit}
  `;

  const shaped: ReportRow[] = rows.map((row) => {
    const daysLeft = -daysSince(row.expires_at);
    const bucket = daysLeft < 0 || row.status === "EXPIRED" ? EXPIRY_BUCKETS[0] : (EXPIRY_BUCKETS.find((b) => daysLeft <= b.max) ?? EXPIRY_BUCKETS[3]);
    const qty = q(row.qty);
    return {
      bucket: bucket.key,
      batchNumber: row.batch_number,
      productCode: row.code,
      productName: row.name,
      warehouseName: row.warehouse_name,
      status: row.status,
      expiresAt: isoDate(row.expires_at),
      daysLeft,
      quantity: qty,
      value: money.multiply(m(row.unit_cost), qty),
    };
  });

  return {
    columns: [
      col("bucket", "Horizon", "status", { width: 18 }),
      col("batchNumber", "Lot", "text", { width: 18 }),
      col("productCode", "Code produit", "text", { width: 18 }),
      col("productName", "Produit", "text", { width: 30 }),
      col("warehouseName", "Entrepôt", "text", { width: 22 }),
      col("status", "Statut", "status"),
      col("expiresAt", "Expiration", "date"),
      col("daysLeft", "Jours restants", "number"),
      measure("quantity", "Quantité", "quantity"),
      measure("value", "Valeur"),
    ],
    rows: shaped,
    chart: chart("bar", "bucket", "value"),
  };
}

/** Stock faible et ruptures : ce qu'il faut commander avant de manquer. */
export async function stockLow(tenantId: string, query: ScopedQuery): Promise<ReportBody> {
  const where = allOf([
    Prisma.sql`p.tenant_id = ${tenantId}::uuid`,
    Prisma.sql`p.status = 'ACTIVE'`,
    ...productFilters(query),
    ...(query.warehouseId ? [Prisma.sql`(sl.warehouse_id = ${query.warehouseId}::uuid OR sl.id IS NULL)`] : []),
    ...(query.branchIds !== null ? [Prisma.sql`(sl.id IS NULL OR ${allOf(warehouseScope(Prisma.sql`sl.warehouse_id`, query))})`] : []),
  ]);
  const rows = await prisma.$queryRaw<Array<{ code: string; name: string; category_name: string | null; unit_symbol: string | null; on_hand: string; reserved: string; min_stock: string; reorder_point: string; max_stock: string; value: string }>>`
    SELECT p.code, p.name, c.name AS category_name, u.symbol AS unit_symbol,
           COALESCE(SUM(sl.quantity_on_hand), 0)::text AS on_hand,
           COALESCE(SUM(sl.quantity_reserved), 0)::text AS reserved,
           p.min_stock::text AS min_stock, p.reorder_point::text AS reorder_point, p.max_stock::text AS max_stock,
           COALESCE(SUM(${VALUE}), 0)::text AS value
    FROM products p
    LEFT JOIN stock_levels sl ON sl.product_id = p.id
    LEFT JOIN inventory_batches b ON b.id = sl.batch_id
    LEFT JOIN units u ON u.id = p.unit_id
    LEFT JOIN product_categories c ON c.id = p.category_id
    WHERE ${where}
    GROUP BY p.id, p.code, p.name, p.min_stock, p.reorder_point, p.max_stock, c.name, u.symbol
    HAVING GREATEST(p.reorder_point, p.min_stock) > 0
       AND COALESCE(SUM(sl.quantity_on_hand), 0) <= GREATEST(p.reorder_point, p.min_stock)
    ORDER BY COALESCE(SUM(sl.quantity_on_hand), 0) ASC, p.name ASC
    LIMIT ${query.limit}
  `;

  return {
    columns: [
      col("productCode", "Code produit", "text", { width: 18 }),
      col("productName", "Produit", "text", { width: 32 }),
      col("categoryName", "Catégorie", "text", { width: 22 }),
      col("unitSymbol", "Unité", "text", { width: 10 }),
      measure("onHand", "En main", "quantity"),
      measure("reserved", "Réservé", "quantity"),
      col("minStock", "Stock minimal", "quantity"),
      col("reorderPoint", "Seuil de réappro.", "quantity"),
      measure("toOrder", "À commander", "quantity"),
      measure("value", "Valeur"),
      col("level", "Niveau", "status"),
    ],
    rows: rows.map((row) => {
      const onHand = q(row.on_hand);
      const minStock = q(row.min_stock);
      const threshold = quantity.compare(row.reorder_point, row.min_stock) >= 0 ? q(row.reorder_point) : minStock;
      const target = quantity.compare(row.max_stock, threshold) > 0 ? q(row.max_stock) : threshold;
      const missing = quantity.subtract(target, onHand);
      return {
        productCode: row.code,
        productName: row.name,
        categoryName: row.category_name,
        unitSymbol: row.unit_symbol,
        onHand,
        reserved: q(row.reserved),
        minStock,
        reorderPoint: q(row.reorder_point),
        toOrder: quantity.isPositive(missing) ? missing : quantity.zero,
        value: m(row.value),
        level: quantity.isPositive(onHand) ? "LOW" : "OUT",
      };
    }),
    chart: chart("bar", "productName", "toOrder", 12),
  };
}

/** Rotation lente : du stock en main, mais aucune sortie depuis `stock.slowMovingDays`. */
export function stockSlowMoving(tenantId: string, query: ScopedQuery, slowMovingDays: number): Promise<ReportBody> {
  return idleStock(tenantId, query, slowMovingDays, "outbound");
}

/** Dormant : aucun mouvement du tout — ni entrée ni sortie — depuis `days` jours. */
export function stockDormant(tenantId: string, query: ScopedQuery): Promise<ReportBody> {
  return idleStock(tenantId, query, query.days, "any");
}

async function idleStock(tenantId: string, query: ScopedQuery, days: number, kind: "outbound" | "any"): Promise<ReportBody> {
  const cutoff = new Date(Date.now() - days * 86_400_000);
  const recent =
    kind === "outbound"
      ? Prisma.sql`SELECT 1 FROM inventory_transactions t WHERE t.product_id = p.id AND t.quantity < 0 AND t.transaction_type IN ${OUTBOUND_TYPES} AND t.created_at >= ${cutoff}${movementScope(query)}`
      : Prisma.sql`SELECT 1 FROM inventory_transactions t WHERE t.product_id = p.id AND t.created_at >= ${cutoff}${movementScope(query)}`;
  const where = allOf([...levelFilters(tenantId, query), Prisma.sql`NOT EXISTS (${recent})`]);

  const rows = await prisma.$queryRaw<Array<{ code: string; name: string; category_name: string | null; warehouse_name: string; on_hand: string; value: string; last_movement: Date | null }>>`
    SELECT p.code, p.name, c.name AS category_name, w.name AS warehouse_name,
           COALESCE(SUM(sl.quantity_on_hand), 0)::text AS on_hand,
           COALESCE(SUM(${VALUE}), 0)::text AS value,
           (SELECT MAX(t.created_at) FROM inventory_transactions t WHERE t.product_id = p.id AND t.warehouse_id = w.id) AS last_movement
    FROM stock_levels sl
    JOIN products p ON p.id = sl.product_id
    JOIN warehouses w ON w.id = sl.warehouse_id
    LEFT JOIN inventory_batches b ON b.id = sl.batch_id
    LEFT JOIN product_categories c ON c.id = p.category_id
    WHERE ${where}
    GROUP BY p.id, p.code, p.name, c.name, w.id, w.name
    HAVING SUM(sl.quantity_on_hand) > 0
    ORDER BY SUM(${VALUE}) DESC
    LIMIT ${query.limit}
  `;

  return {
    columns: [
      col("productCode", "Code produit", "text", { width: 18 }),
      col("productName", "Produit", "text", { width: 32 }),
      col("categoryName", "Catégorie", "text", { width: 22 }),
      col("warehouseName", "Entrepôt", "text", { width: 22 }),
      measure("onHand", "En main", "quantity"),
      measure("value", "Valeur"),
      col("lastMovementAt", "Dernier mouvement", "date", { width: 20 }),
      col("idleDays", "Jours sans mouvement", "number"),
    ],
    rows: rows.map((row) => ({
      productCode: row.code,
      productName: row.name,
      categoryName: row.category_name,
      warehouseName: row.warehouse_name,
      onHand: q(row.on_hand),
      value: m(row.value),
      lastMovementAt: row.last_movement ? row.last_movement.toISOString() : null,
      idleDays: row.last_movement ? daysSince(row.last_movement) : null,
    })),
  };
}

/**
 * Taux de rotation : sorties de la période rapportées au stock moyen.
 *
 * Le stock moyen est la demi-somme du stock d'ouverture et du stock de
 * clôture ; l'ouverture se déduit du stock actuel en retirant le solde net des
 * mouvements de la période. Sans stock moyen positif, le taux n'a pas de sens
 * et reste vide plutôt que d'afficher l'infini.
 */
export async function stockTurnover(tenantId: string, query: ScopedQuery): Promise<ReportBody> {
  const periodFilter = Prisma.sql`t.created_at >= ${dateOnly(query.from)} AND t.created_at < ${endExclusive(query.to)}`;
  const warehouse = movementScope(query);
  const where = allOf(levelFilters(tenantId, query));

  const rows = await prisma.$queryRaw<Array<{ code: string; name: string; category_name: string | null; on_hand: string; value: string; outflow: string; net_change: string }>>`
    SELECT p.code, p.name, c.name AS category_name,
           COALESCE(SUM(sl.quantity_on_hand), 0)::text AS on_hand,
           COALESCE(SUM(${VALUE}), 0)::text AS value,
           COALESCE((SELECT -SUM(t.quantity) FROM inventory_transactions t
                     WHERE t.product_id = p.id AND t.quantity < 0 AND t.transaction_type IN ${OUTBOUND_TYPES} AND ${periodFilter}${warehouse}), 0)::text AS outflow,
           COALESCE((SELECT SUM(t.quantity) FROM inventory_transactions t
                     WHERE t.product_id = p.id AND ${periodFilter}${warehouse}), 0)::text AS net_change
    FROM stock_levels sl
    JOIN products p ON p.id = sl.product_id
    LEFT JOIN inventory_batches b ON b.id = sl.batch_id
    LEFT JOIN product_categories c ON c.id = p.category_id
    WHERE ${where}
    GROUP BY p.id, p.code, p.name, c.name
    ORDER BY p.name ASC
    LIMIT ${query.limit}
  `;

  return {
    columns: [
      col("productCode", "Code produit", "text", { width: 18 }),
      col("productName", "Produit", "text", { width: 32 }),
      col("categoryName", "Catégorie", "text", { width: 22 }),
      measure("opening", "Stock d'ouverture", "quantity"),
      measure("closing", "Stock de clôture", "quantity"),
      col("average", "Stock moyen", "quantity"),
      measure("outflow", "Sorties", "quantity"),
      col("turnover", "Taux de rotation", "percent"),
      measure("value", "Valeur"),
    ],
    rows: rows.map((row) => {
      const closing = q(row.on_hand);
      const opening = quantity.subtract(closing, q(row.net_change));
      const average = quantity.normalize(Number(quantity.add(opening, closing)) / 2);
      const outflow = q(row.outflow);
      return {
        productCode: row.code,
        productName: row.name,
        categoryName: row.category_name,
        opening,
        closing,
        average,
        outflow,
        turnover: quantity.isPositive(average) ? percent(outflow, average) : null,
        value: m(row.value),
      };
    }),
    chart: chart("bar", "productName", "outflow", 12),
  };
}
