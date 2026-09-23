import { Injectable } from "@nestjs/common";
import { money, quantity } from "@medpharma/shared";
import type { AuditActor } from "../../core/audit.js";
import { prisma, transaction } from "../../core/db.js";
import { logger } from "../../core/logger.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { SettingsService } from "../settings/settings.service.js";
import { dayOffset, daysUntil, isoDate } from "./fefo.js";
import { LIVE_BATCH_STATUSES, StockService } from "./stock.service.js";

/**
 * Expiration (§12). Le tableau de bord classe le stock en main par horizon
 * (expiré, ≤30, ≤60, ≤90 jours) ; la passe quotidienne bascule les lots
 * périmés en EXPIRED — sans toucher à la quantité, qui reste en main jusqu'à
 * destruction — puis émet les alertes, une par (type, entité, jour).
 */

export interface ExpiryItem {
  batchId: string;
  batchNumber: string;
  status: string;
  productId: string;
  productCode: string;
  productName: string;
  warehouseId: string;
  warehouseName: string;
  quantity: string;
  unitCost: string;
  value: string;
  expiresAt: string;
  daysLeft: number;
}

export interface ExpiryBucket {
  count: number;
  quantity: string;
  value: string;
  items: ExpiryItem[];
}

interface ExpiryRow {
  batch_id: string;
  batch_number: string;
  status: string;
  expires_at: Date;
  unit_cost: string;
  product_id: string;
  product_code: string;
  product_name: string;
  warehouse_id: string;
  warehouse_name: string;
  on_hand: string;
}

function emptyBucket(): ExpiryBucket {
  return { count: 0, quantity: quantity.zero, value: money.zero, items: [] };
}

function push(bucket: ExpiryBucket, item: ExpiryItem): void {
  bucket.count += 1;
  bucket.quantity = quantity.add(bucket.quantity, item.quantity);
  bucket.value = money.add(bucket.value, item.value);
  bucket.items.push(item);
}

@Injectable()
export class ExpiryService {
  constructor(
    private readonly stock: StockService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Lignes (lot × entrepôt) avec du stock en main, hors lots détruits. */
  private async stockedBatches(companyId: string, warehouseId?: string, maxDays?: number): Promise<ExpiryItem[]> {
    const rows = await prisma.$queryRaw<ExpiryRow[]>`
      SELECT b.id AS batch_id, b.batch_number, b.status, b.expires_at, b.unit_cost::text AS unit_cost,
             p.id AS product_id, p.code AS product_code, p.name AS product_name,
             w.id AS warehouse_id, w.name AS warehouse_name,
             SUM(sl.quantity_on_hand)::text AS on_hand
      FROM stock_levels sl
      JOIN inventory_batches b ON b.id = sl.batch_id
      JOIN products p ON p.id = sl.product_id
      JOIN warehouses w ON w.id = sl.warehouse_id
      WHERE sl.company_id = ${companyId}::uuid
        AND b.status <> 'DESTROYED'
        AND (${warehouseId ?? null}::uuid IS NULL OR sl.warehouse_id = ${warehouseId ?? null}::uuid)
        AND (${maxDays ?? null}::int IS NULL OR b.expires_at <= ${maxDays === undefined ? null : dayOffset(maxDays)}::date)
      GROUP BY b.id, b.batch_number, b.status, b.expires_at, b.unit_cost, p.id, p.code, p.name, w.id, w.name
      HAVING SUM(sl.quantity_on_hand) > 0
      ORDER BY b.expires_at ASC, p.name ASC
    `;
    return rows.map((row) => {
      const qty = quantity.normalize(row.on_hand);
      const unitCost = money.normalize(row.unit_cost);
      return {
        batchId: row.batch_id,
        batchNumber: row.batch_number,
        status: row.status,
        productId: row.product_id,
        productCode: row.product_code,
        productName: row.product_name,
        warehouseId: row.warehouse_id,
        warehouseName: row.warehouse_name,
        quantity: qty,
        unitCost,
        value: money.multiply(unitCost, qty),
        expiresAt: isoDate(row.expires_at),
        daysLeft: daysUntil(row.expires_at),
      };
    });
  }

  async dashboard(companyId: string, warehouseId?: string) {
    const items = await this.stockedBatches(companyId, warehouseId, 90);
    const expired = emptyBucket();
    const within30 = emptyBucket();
    const within60 = emptyBucket();
    const within90 = emptyBucket();
    for (const item of items) {
      if (item.daysLeft < 0 || item.status === "EXPIRED") push(expired, item);
      else if (item.daysLeft <= 30) push(within30, item);
      else if (item.daysLeft <= 60) push(within60, item);
      else push(within90, item);
    }
    return { generatedAt: new Date().toISOString(), expired, within30, within60, within90 };
  }

  /**
   * La passe d'expiration : lots périmés → EXPIRED (audité), puis alertes
   * EXPIRED / EXPIRING / LOW_STOCK / OUT_OF_STOCK dédoublonnées par jour.
   */
  async runPass(companyId: string, auditor: AuditActor) {
    const today = dayOffset(0);
    const day = isoDate(today);
    const result = { expiredMarked: 0, notifications: { expired: 0, expiring: 0, lowStock: 0, outOfStock: 0 } };

    const overdue = await prisma.inventoryBatch.findMany({ where: { companyId, status: { in: [...LIVE_BATCH_STATUSES] }, expiresAt: { lt: today } }, select: { id: true } });
    for (const batch of overdue) {
      try {
        await transaction((tx) => this.stock.setBatchStatus(tx, { companyId, userId: auditor.id }, batch.id, "EXPIRED", { reason: `Date d'expiration dépassée le ${day}` }, auditor));
        result.expiredMarked += 1;
      } catch (error) {
        logger.error({ err: error, batchId: batch.id }, "passage en EXPIRED échoué");
      }
    }

    if (await this.settings.getBoolean(prisma, companyId, "notifications.expiryEnabled")) {
      const warningDays = await this.settings.getNumber(prisma, companyId, "stock.expiryWarningDays");
      const items = await this.stockedBatches(companyId, undefined, warningDays);
      const seen = new Set<string>();
      for (const item of items) {
        if (seen.has(item.batchId)) continue;
        seen.add(item.batchId);
        const expired = item.daysLeft < 0 || item.status === "EXPIRED";
        const created = await this.notifications.notify(prisma, {
          companyId,
          permission: "stock.view",
          type: expired ? "EXPIRED" : "EXPIRING",
          severity: expired ? "critical" : "warning",
          title: expired ? `Lot expiré : ${item.productName} (${item.batchNumber})` : `Lot ${item.batchNumber} de ${item.productName} expire dans ${item.daysLeft} jour(s)`,
          body: `${item.quantity} en main dans ${item.warehouseName}, expiration le ${item.expiresAt}`,
          link: "/stocks/expiration",
          entityType: "batch",
          entityId: item.batchId,
          dedupKey: `${expired ? "EXPIRED" : "EXPIRING"}:${item.batchId}:${day}`,
        });
        if (created > 0) {
          if (expired) result.notifications.expired += 1;
          else result.notifications.expiring += 1;
        }
      }
    }

    if (await this.settings.getBoolean(prisma, companyId, "notifications.lowStockEnabled")) {
      const rows = await prisma.$queryRaw<Array<{ product_id: string; code: string; name: string; on_hand: string; min_stock: string; reorder_point: string }>>`
        SELECT p.id AS product_id, p.code, p.name, COALESCE(SUM(sl.quantity_on_hand), 0)::text AS on_hand, p.min_stock::text AS min_stock, p.reorder_point::text AS reorder_point
        FROM products p
        LEFT JOIN stock_levels sl ON sl.product_id = p.id
        WHERE p.company_id = ${companyId}::uuid AND p.deleted_at IS NULL AND p.status = 'ACTIVE' AND (p.min_stock > 0 OR p.reorder_point > 0)
        GROUP BY p.id, p.code, p.name, p.min_stock, p.reorder_point
      `;
      for (const row of rows) {
        const onHand = quantity.normalize(row.on_hand);
        const minStock = quantity.normalize(row.min_stock);
        const threshold = quantity.compare(row.reorder_point, row.min_stock) >= 0 ? quantity.normalize(row.reorder_point) : minStock;
        const out = !quantity.isPositive(onHand) && quantity.isPositive(minStock);
        const low = !out && quantity.isPositive(threshold) && quantity.compare(onHand, threshold) <= 0;
        if (!out && !low) continue;
        const created = await this.notifications.notify(prisma, {
          companyId,
          permission: "stock.view",
          type: out ? "OUT_OF_STOCK" : "LOW_STOCK",
          severity: out ? "critical" : "warning",
          title: out ? `Rupture de stock : ${row.name}` : `Stock faible : ${row.name}`,
          body: `${row.code} — en main ${onHand}, seuil ${threshold}`,
          link: `/stocks?q=${encodeURIComponent(row.code)}`,
          entityType: "product",
          entityId: row.product_id,
          dedupKey: `${out ? "OUT_OF_STOCK" : "LOW_STOCK"}:${row.product_id}:${day}`,
        });
        if (created > 0) {
          if (out) result.notifications.outOfStock += 1;
          else result.notifications.lowStock += 1;
        }
      }
    }

    return result;
  }
}
