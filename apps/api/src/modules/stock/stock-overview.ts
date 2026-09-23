import { money, quantity } from "@medpharma/shared";
import { prisma } from "../../core/db.js";
import { dayOffset, daysUntil } from "./fefo.js";

/**
 * Les chiffres du bloc « stock » du tableau de bord (§8), calculés sur les
 * vraies lignes de stock. Fonction sans injection : le tableau de bord
 * l'importe sans dépendre du module.
 */

export interface StockOverview {
  totalValue: string;
  productCount: number;
  lowStock: number;
  outOfStock: number;
  expired: number;
  expiring30: number;
  expiring60: number;
  expiring90: number;
  slowMoving: number;
}

export async function stockOverview(companyId: string, slowMovingDays: number): Promise<StockOverview> {
  const [products, batches, slow] = await Promise.all([
    prisma.$queryRaw<Array<{ on_hand: string; value: string; min_stock: string; reorder_point: string }>>`
      SELECT COALESCE(SUM(sl.quantity_on_hand), 0)::text AS on_hand,
             COALESCE(SUM(sl.quantity_on_hand * COALESCE(b.unit_cost, p.purchase_price)), 0)::text AS value,
             p.min_stock::text AS min_stock, p.reorder_point::text AS reorder_point
      FROM products p
      LEFT JOIN stock_levels sl ON sl.product_id = p.id
      LEFT JOIN inventory_batches b ON b.id = sl.batch_id
      WHERE p.company_id = ${companyId}::uuid AND p.deleted_at IS NULL AND p.status = 'ACTIVE'
      GROUP BY p.id, p.min_stock, p.reorder_point
    `,
    prisma.$queryRaw<Array<{ expires_at: Date; status: string }>>`
      SELECT b.expires_at, b.status
      FROM inventory_batches b
      JOIN stock_levels sl ON sl.batch_id = b.id
      WHERE b.company_id = ${companyId}::uuid AND b.status <> 'DESTROYED' AND b.expires_at <= ${dayOffset(90)}::date
      GROUP BY b.id, b.expires_at, b.status
      HAVING SUM(sl.quantity_on_hand) > 0
    `,
    prisma.$queryRaw<Array<{ total: number }>>`
      SELECT COUNT(*)::int AS total FROM (
        SELECT sl.product_id
        FROM stock_levels sl
        JOIN products p ON p.id = sl.product_id
        WHERE sl.company_id = ${companyId}::uuid AND p.deleted_at IS NULL
        GROUP BY sl.product_id
        HAVING SUM(sl.quantity_on_hand) > 0
           AND NOT EXISTS (
             SELECT 1 FROM inventory_transactions t
             WHERE t.product_id = sl.product_id AND t.quantity < 0 AND t.transaction_type IN ('SALE', 'TRANSFER_OUT', 'SUPPLIER_RETURN')
               AND t.created_at >= ${dayOffset(-slowMovingDays)}
           )
      ) slow
    `,
  ]);

  let totalValue = money.zero;
  let productCount = 0;
  let lowStock = 0;
  let outOfStock = 0;
  for (const row of products) {
    const onHand = quantity.normalize(row.on_hand);
    const minStock = quantity.normalize(row.min_stock);
    const threshold = quantity.compare(row.reorder_point, row.min_stock) >= 0 ? quantity.normalize(row.reorder_point) : minStock;
    totalValue = money.add(totalValue, row.value);
    if (quantity.isPositive(onHand)) productCount += 1;
    if (!quantity.isPositive(onHand) && quantity.isPositive(minStock)) outOfStock += 1;
    else if (quantity.isPositive(onHand) && quantity.isPositive(threshold) && quantity.compare(onHand, threshold) <= 0) lowStock += 1;
  }

  let expired = 0;
  let expiring30 = 0;
  let expiring60 = 0;
  let expiring90 = 0;
  for (const batch of batches) {
    const days = daysUntil(batch.expires_at);
    if (days < 0 || batch.status === "EXPIRED") expired += 1;
    else {
      if (days <= 30) expiring30 += 1;
      if (days <= 60) expiring60 += 1;
      if (days <= 90) expiring90 += 1;
    }
  }

  return { totalValue, productCount, lowStock, outOfStock, expired, expiring30, expiring60, expiring90, slowMoving: slow[0]?.total ?? 0 };
}

/** Transferts non clos : brouillons, approuvés et en transit. */
export function activeTransfers(companyId: string): Promise<number> {
  return prisma.stockTransfer.count({ where: { companyId, status: { in: ["DRAFT", "PENDING_APPROVAL", "APPROVED", "IN_TRANSIT"] } } });
}
