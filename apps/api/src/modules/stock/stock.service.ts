import { randomUUID } from "node:crypto";
import { Injectable } from "@nestjs/common";
import ExcelJS from "exceljs";
import {
  money,
  quantity,
  type BatchStatus,
  type ExportStockMovementsQuery,
  type ListBatchesQuery,
  type ListStockLevelsQuery,
  type ListStockMovementsQuery,
  type OpeningStockInput,
  type StockTransactionType,
} from "@technova/shared";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import { branchWhere, warehouseBranchWhere } from "../../core/branches.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient, type TxClient } from "../../core/db.js";
import { exportTablePdf } from "../../core/pdf/export-pdf.js";
import { BusinessRuleError, ForbiddenError, NotFoundError, ValidationError } from "../../core/errors.js";
import { hasPermission, type UserSecurity } from "../../core/permissions.js";
import { Prisma } from "../../generated/prisma/client.js";
import { SettingsService } from "../settings/settings.service.js";
import { allocateFefoLines, availableOf, dayOffset, daysUntil, isoDate, type FefoCandidate, type FefoResult } from "./fefo.js";

/**
 * Le service de stock — la seule porte d'entrée vers `stock_levels`.
 *
 * Chaque changement de quantité est un mouvement : la ligne de stock est
 * verrouillée, le nouveau solde calculé, le journal `inventory_transactions`
 * écrit avec ce solde. Personne d'autre n'écrit une quantité, et le
 * déclencheur SQL refuse le négatif si une écriture contournait ce service.
 */

const INBOUND: ReadonlySet<string> = new Set(["PURCHASE_RECEIPT", "SALE_CANCELLATION", "CUSTOMER_RETURN", "TRANSFER_IN", "OPENING_STOCK"]);
const OUTBOUND: ReadonlySet<string> = new Set(["SALE", "SUPPLIER_RETURN", "TRANSFER_OUT", "DAMAGE", "EXPIRY", "RECALL", "DESTRUCTION"]);
const SIGNED: ReadonlySet<string> = new Set(["ADJUSTMENT", "INVENTORY_COUNT"]);

/** Statuts non finaux d'un lot : ceux que la passe d'expiration peut faire basculer. */
export const LIVE_BATCH_STATUSES: readonly BatchStatus[] = ["RECEIVED", "QUARANTINE", "QUALITY_CONTROL", "RELEASED", "BLOCKED"];

/** La machine à états d'un lot. */
export const BATCH_TRANSITIONS: Record<BatchStatus, readonly BatchStatus[]> = {
  RECEIVED: ["QUARANTINE", "QUALITY_CONTROL", "EXPIRED"],
  QUARANTINE: ["QUALITY_CONTROL", "EXPIRED"],
  QUALITY_CONTROL: ["RELEASED", "BLOCKED", "EXPIRED"],
  RELEASED: ["BLOCKED", "RECALLED", "EXPIRED"],
  BLOCKED: ["RELEASED", "DESTROYED", "EXPIRED"],
  RECALLED: ["DESTROYED"],
  EXPIRED: ["DESTROYED"],
  DESTROYED: [],
};

const REASON_REQUIRED: ReadonlySet<BatchStatus> = new Set(["BLOCKED", "RECALLED", "DESTROYED"]);

export interface MovementInput {
  tenantId: string;
  userId: string | null;
  warehouseId: string;
  productId: string;
  batchId?: string | null;
  /** Ligne de stock visée (emplacement) ; null = sans emplacement. */
  locationId?: string | null;
  sourceLocationId?: string | null;
  destinationLocationId?: string | null;
  transactionType: StockTransactionType;
  /** Signée : positive quand le stock de l'entrepôt augmente. */
  quantity: string;
  unitCost?: string | null;
  referenceType?: string | null;
  referenceId?: string | null;
  referenceNumber?: string | null;
  reason?: string | null;
  notes?: string | null;
  /** Une sortie qui consomme une réservation prise auparavant (vente réservée). */
  consumeReservation?: boolean;
}

export interface MovementResult {
  transactionId: string;
  levelId: string;
  quantity: string;
  balanceAfter: string;
  unitCost: string;
  totalCost: string;
}

export interface ReservationInput {
  tenantId: string;
  userId: string | null;
  warehouseId: string;
  productId: string;
  batchId?: string | null;
  locationId?: string | null;
  quantity: string;
  referenceType?: string | null;
  referenceId?: string | null;
  referenceNumber?: string | null;
  reason?: string | null;
}

export interface CreateBatchInput {
  tenantId: string;
  userId: string | null;
  productId: string;
  batchNumber: string;
  expiresAt: string;
  manufacturedAt?: string | null;
  supplierId?: string | null;
  manufacturerId?: string | null;
  unitCost: string;
  receivedQuantity: string;
  sourceType?: string | null;
  sourceId?: string | null;
  /** Forcer un statut initial (stock d'ouverture : RELEASED) ; sinon selon `stock.receiptsToQuarantine`. */
  status?: "RELEASED" | "QUARANTINE" | "RECEIVED";
  qualityNotes?: string | null;
}

export interface StockActor {
  tenantId: string;
  userId: string | null;
  /** Absent pour un acteur système (planificateur). */
  security?: UserSecurity;
}

interface LockedLevel {
  id: string;
  quantityOnHand: string;
  quantityReserved: string;
}

/** Inséré tel quel : l'inférence ON CONFLICT exige la même constante que l'index d'unicité. */
const NIL_UUID_SQL = Prisma.raw("'00000000-0000-0000-0000-000000000000'::uuid");

function dec(value: Prisma.Decimal | string | number | null | undefined, scale: "q" | "m" = "q"): string {
  const raw = value === null || value === undefined ? "0" : String(value);
  return scale === "q" ? quantity.normalize(raw) : money.normalize(raw);
}

function qmax(a: string, b: string): string {
  return quantity.compare(a, b) >= 0 ? quantity.normalize(a) : quantity.normalize(b);
}

function qabs(value: string): string {
  return quantity.normalize(value.replace("-", ""));
}

function dateOnly(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

const movementSelect = {
    id: true, transactionType: true, quantity: true, balanceAfter: true, unitCost: true, totalCost: true, referenceType: true, referenceId: true, referenceNumber: true, reason: true, notes: true, createdAt: true,
    product: { select: { id: true, code: true, name: true, unit: { select: { symbol: true } } } },
    warehouse: { select: { id: true, code: true, name: true } },
    batch: { select: { id: true, batchNumber: true, expiresAt: true } },
    user: { select: { id: true, fullName: true } },
    sourceLocation: { select: { id: true, code: true } },
    destinationLocation: { select: { id: true, code: true } },
} satisfies Prisma.InventoryTransactionSelect;

type MovementRow = Prisma.InventoryTransactionGetPayload<{ select: typeof movementSelect }>;

const batchSelect = {
    id: true, batchNumber: true, manufacturedAt: true, expiresAt: true, receivedAt: true, receivedQuantity: true, unitCost: true, status: true, statusReason: true, releasedAt: true, releasedById: true,
    qualityNotes: true, sourceType: true, sourceId: true, createdAt: true, updatedAt: true,
    product: { select: { id: true, code: true, name: true, unit: { select: { symbol: true } } } },
    supplier: { select: { id: true, name: true } },
    manufacturer: { select: { id: true, name: true } },
    stockLevels: { select: { warehouseId: true, locationId: true, quantityOnHand: true, quantityReserved: true, warehouse: { select: { name: true, code: true } }, location: { select: { code: true } } } },
} satisfies Prisma.InventoryBatchSelect;

type BatchRow = Prisma.InventoryBatchGetPayload<{ select: typeof batchSelect }>;

@Injectable()
export class StockService {
  constructor(private readonly settings: SettingsService) {}

  // ---------------------------------------------------------------------------
  // Cœur : verrou, mouvement, réservation
  // ---------------------------------------------------------------------------

  /** Crée la ligne de stock si elle manque, puis la verrouille jusqu'à la fin de la transaction. */
  private async lockLevel(tx: DbClient, slot: { tenantId: string; warehouseId: string; productId: string; batchId: string | null; locationId: string | null }): Promise<LockedLevel> {
    await tx.$executeRaw`
      INSERT INTO stock_levels (id, tenant_id, warehouse_id, location_id, product_id, batch_id, quantity_on_hand, quantity_reserved, updated_at)
      VALUES (${randomUUID()}::uuid, ${slot.tenantId}::uuid, ${slot.warehouseId}::uuid, ${slot.locationId}::uuid, ${slot.productId}::uuid, ${slot.batchId}::uuid, 0, 0, now())
      ON CONFLICT (warehouse_id, product_id, COALESCE(batch_id, ${NIL_UUID_SQL}), COALESCE(location_id, ${NIL_UUID_SQL})) DO NOTHING
    `;
    const rows = await tx.$queryRaw<Array<{ id: string; quantity_on_hand: string; quantity_reserved: string }>>`
      SELECT id, quantity_on_hand::text, quantity_reserved::text
      FROM stock_levels
      WHERE warehouse_id = ${slot.warehouseId}::uuid AND product_id = ${slot.productId}::uuid
        AND batch_id IS NOT DISTINCT FROM ${slot.batchId}::uuid AND location_id IS NOT DISTINCT FROM ${slot.locationId}::uuid
      FOR UPDATE
    `;
    const row = rows[0];
    if (!row) throw new Error("Ligne de stock introuvable après insertion");
    return { id: row.id, quantityOnHand: quantity.normalize(row.quantity_on_hand), quantityReserved: quantity.normalize(row.quantity_reserved) };
  }

  private async negativeAllowed(tx: DbClient, tenantId: string, warehouse: { allowNegativeStock: boolean }): Promise<boolean> {
    if (!warehouse.allowNegativeStock) return false;
    return this.settings.getBoolean(tx, tenantId, "stock.allowNegative");
  }

  private async warehouseOf(tx: DbClient, tenantId: string, warehouseId: string) {
    const warehouse = await tx.warehouse.findFirst({ where: { id: warehouseId, tenantId, deletedAt: null }, select: { id: true, name: true, allowNegativeStock: true, status: true } });
    if (!warehouse) throw new NotFoundError("Entrepôt");
    return warehouse;
  }

  private async productOf(tx: DbClient, tenantId: string, productId: string) {
    const product = await tx.product.findFirst({ where: { id: productId, tenantId, deletedAt: null }, select: { id: true, code: true, name: true, purchasePrice: true, requiresBatch: true } });
    if (!product) throw new NotFoundError("Produit");
    return product;
  }

  private async batchOf(tx: DbClient, tenantId: string, batchId: string, productId?: string) {
    const batch = await tx.inventoryBatch.findFirst({ where: { id: batchId, tenantId }, select: { id: true, productId: true, batchNumber: true, status: true, expiresAt: true, unitCost: true } });
    if (!batch) throw new NotFoundError("Lot");
    if (productId && batch.productId !== productId) throw new BusinessRuleError("Ce lot n'appartient pas à ce produit", "BUSINESS_RULE", { messageKey: "errors.batchProductMismatch" });
    return batch;
  }

  private async locationOf(tx: DbClient, warehouseId: string, locationId: string) {
    const location = await tx.warehouseLocation.findFirst({ where: { id: locationId, warehouseId }, select: { id: true, code: true } });
    if (!location) throw new BusinessRuleError("Cet emplacement n'appartient pas à cet entrepôt", "BUSINESS_RULE", { messageKey: "errors.locationMismatch" });
    return location;
  }

  /**
   * Applique un mouvement de stock. Toute quantité qui change passe ici.
   */
  async applyMovement(tx: TxClient, input: MovementInput): Promise<MovementResult> {
    const qty = quantity.normalize(input.quantity);
    const type = input.transactionType;
    if (quantity.isZero(qty)) throw new ValidationError("La quantité d'un mouvement ne peut pas être nulle", [{ path: "body.quantity", message: "Quantité nulle" }]);
    if (type === "RESERVATION" || type === "RESERVATION_RELEASE") throw new Error("Les réservations passent par reserve()/releaseReservation()");
    const positive = quantity.isPositive(qty);
    if (INBOUND.has(type) && !positive) throw new ValidationError(`Un mouvement ${type} est une entrée : quantité positive attendue`);
    if (OUTBOUND.has(type) && positive) throw new ValidationError(`Un mouvement ${type} est une sortie : quantité négative attendue`);
    if (!INBOUND.has(type) && !OUTBOUND.has(type) && !SIGNED.has(type)) throw new ValidationError(`Type de mouvement inconnu : ${type}`);

    const warehouse = await this.warehouseOf(tx, input.tenantId, input.warehouseId);
    const product = await this.productOf(tx, input.tenantId, input.productId);
    const batchId = input.batchId ?? null;
    const locationId = input.locationId ?? null;
    if (locationId) await this.locationOf(tx, input.warehouseId, locationId);

    let unitCost = input.unitCost !== undefined && input.unitCost !== null ? money.normalize(input.unitCost) : null;
    if (batchId) {
      const batch = await this.batchOf(tx, input.tenantId, batchId, input.productId);
      if (batch.status === "DESTROYED") throw new BusinessRuleError(`Le lot ${batch.batchNumber} est détruit`, "BLOCKED_STOCK", { messageKey: "errors.batchDestroyed" });
      if (type === "SALE") {
        // Un produit expiré ne se vend jamais : ni par son statut, ni par sa date,
        // même si la passe quotidienne ne l'a pas encore marqué EXPIRED.
        if (batch.status === "EXPIRED" || daysUntil(batch.expiresAt) < 0) {
          throw new BusinessRuleError(`Le lot ${batch.batchNumber} est expiré`, "EXPIRED_STOCK", { messageKey: "errors.batchExpired", messageParams: { batch: batch.batchNumber } });
        }
        if (batch.status !== "RELEASED") {
          throw new BusinessRuleError(`Le lot ${batch.batchNumber} n'est pas libéré`, "BLOCKED_STOCK", { messageKey: "errors.batchNotReleased", messageParams: { batch: batch.batchNumber } });
        }
      }
      unitCost ??= dec(batch.unitCost, "m");
    }
    unitCost ??= dec(product.purchasePrice, "m");

    const level = await this.lockLevel(tx, { tenantId: input.tenantId, warehouseId: input.warehouseId, productId: input.productId, batchId, locationId });
    const balanceAfter = quantity.add(level.quantityOnHand, qty);
    let reservedAfter = level.quantityReserved;

    if (!positive) {
      const consumed = input.consumeReservation ? quantity.min(level.quantityReserved, qabs(qty)) : quantity.zero;
      reservedAfter = quantity.subtract(level.quantityReserved, consumed);
      const available = quantity.subtract(level.quantityOnHand, reservedAfter);
      const needed = qabs(qty);
      if (quantity.compare(needed, available) > 0 && !(await this.negativeAllowed(tx, input.tenantId, warehouse))) {
        throw new BusinessRuleError(
          `Stock insuffisant pour ${product.name} dans ${warehouse.name} : disponible ${available}, demandé ${needed}`,
          "INSUFFICIENT_STOCK",
          { messageKey: "errors.insufficientStock", messageParams: { product: product.name, available, requested: needed } },
        );
      }
    }
    if (quantity.compare(reservedAfter, qmax(balanceAfter, quantity.zero)) > 0) reservedAfter = qmax(balanceAfter, quantity.zero);

    await tx.stockLevel.update({ where: { id: level.id }, data: { quantityOnHand: balanceAfter, quantityReserved: reservedAfter } });

    const totalCost = money.multiply(unitCost, qabs(qty));
    const created = await tx.inventoryTransaction.create({
      data: {
        tenantId: input.tenantId,
        userId: input.userId,
        productId: input.productId,
        batchId,
        warehouseId: input.warehouseId,
        sourceLocationId: input.sourceLocationId ?? (positive ? null : locationId),
        destinationLocationId: input.destinationLocationId ?? (positive ? locationId : null),
        transactionType: type,
        quantity: qty,
        balanceAfter,
        unitCost,
        totalCost,
        referenceType: input.referenceType ?? null,
        referenceId: input.referenceId ?? null,
        referenceNumber: input.referenceNumber ?? null,
        reason: input.reason ?? null,
        notes: input.notes ?? null,
      },
      select: { id: true },
    });
    return { transactionId: created.id, levelId: level.id, quantity: qty, balanceAfter, unitCost, totalCost };
  }

  /** Réserve une quantité disponible pour une commande (phase 5) ; le stock en main ne bouge pas. */
  async reserve(tx: TxClient, input: ReservationInput): Promise<MovementResult> {
    const qty = quantity.normalize(input.quantity);
    if (!quantity.isPositive(qty)) throw new ValidationError("La quantité à réserver doit être positive");
    const warehouse = await this.warehouseOf(tx, input.tenantId, input.warehouseId);
    const product = await this.productOf(tx, input.tenantId, input.productId);
    if (input.batchId) {
      const batch = await this.batchOf(tx, input.tenantId, input.batchId, input.productId);
      if (batch.status !== "RELEASED") throw new BusinessRuleError(`Le lot ${batch.batchNumber} n'est pas libéré`, "BLOCKED_STOCK", { messageKey: "errors.batchNotReleased" });
    }
    const level = await this.lockLevel(tx, { tenantId: input.tenantId, warehouseId: input.warehouseId, productId: input.productId, batchId: input.batchId ?? null, locationId: input.locationId ?? null });
    const available = availableOf(level);
    if (quantity.compare(qty, available) > 0) {
      throw new BusinessRuleError(`Stock insuffisant pour ${product.name} dans ${warehouse.name} : disponible ${available}, demandé ${qty}`, "INSUFFICIENT_STOCK", {
        messageKey: "errors.insufficientStock",
        messageParams: { product: product.name, available, requested: qty },
      });
    }
    const reservedAfter = quantity.add(level.quantityReserved, qty);
    await tx.stockLevel.update({ where: { id: level.id }, data: { quantityReserved: reservedAfter } });
    const created = await tx.inventoryTransaction.create({
      data: {
        tenantId: input.tenantId, userId: input.userId, productId: input.productId, batchId: input.batchId ?? null, warehouseId: input.warehouseId,
        sourceLocationId: input.locationId ?? null, transactionType: "RESERVATION", quantity: quantity.subtract(quantity.zero, qty), balanceAfter: level.quantityOnHand,
        unitCost: "0.00", totalCost: "0.00", referenceType: input.referenceType ?? null, referenceId: input.referenceId ?? null, referenceNumber: input.referenceNumber ?? null,
        reason: input.reason ?? null,
      },
      select: { id: true },
    });
    return { transactionId: created.id, levelId: level.id, quantity: qty, balanceAfter: level.quantityOnHand, unitCost: "0.00", totalCost: "0.00" };
  }

  /** Libère une réservation (commande annulée ou livrée par un autre lot). */
  async releaseReservation(tx: TxClient, input: ReservationInput): Promise<MovementResult> {
    const qty = quantity.normalize(input.quantity);
    if (!quantity.isPositive(qty)) throw new ValidationError("La quantité à libérer doit être positive");
    await this.warehouseOf(tx, input.tenantId, input.warehouseId);
    await this.productOf(tx, input.tenantId, input.productId);
    const level = await this.lockLevel(tx, { tenantId: input.tenantId, warehouseId: input.warehouseId, productId: input.productId, batchId: input.batchId ?? null, locationId: input.locationId ?? null });
    const released = quantity.min(qty, level.quantityReserved);
    if (!quantity.isPositive(released)) throw new BusinessRuleError("Aucune réservation à libérer sur cette ligne", "BUSINESS_RULE", { messageKey: "errors.nothingReserved" });
    await tx.stockLevel.update({ where: { id: level.id }, data: { quantityReserved: quantity.subtract(level.quantityReserved, released) } });
    const created = await tx.inventoryTransaction.create({
      data: {
        tenantId: input.tenantId, userId: input.userId, productId: input.productId, batchId: input.batchId ?? null, warehouseId: input.warehouseId,
        destinationLocationId: input.locationId ?? null, transactionType: "RESERVATION_RELEASE", quantity: released, balanceAfter: level.quantityOnHand,
        unitCost: "0.00", totalCost: "0.00", referenceType: input.referenceType ?? null, referenceId: input.referenceId ?? null, referenceNumber: input.referenceNumber ?? null,
        reason: input.reason ?? null,
      },
      select: { id: true },
    });
    return { transactionId: created.id, levelId: level.id, quantity: released, balanceAfter: level.quantityOnHand, unitCost: "0.00", totalCost: "0.00" };
  }

  // ---------------------------------------------------------------------------
  // FEFO
  // ---------------------------------------------------------------------------

  /**
   * Propose les lots à servir pour une quantité : libérés, non expirés au-delà
   * de la durée de vie minimale, les plus proches de l'expiration d'abord.
   * Les lignes sans lot (produit non loté) passent en dernier.
   */
  async allocateFefo(db: DbClient, input: { tenantId: string; warehouseId: string; productId: string; quantity: string; minShelfLifeDays?: number }): Promise<FefoResult> {
    const minDays = input.minShelfLifeDays ?? (await this.settings.getNumber(db, input.tenantId, "stock.minSellableShelfLifeDays"));
    const cutoff = dayOffset(minDays);
    const lines = await db.stockLevel.findMany({
      where: {
        tenantId: input.tenantId,
        warehouseId: input.warehouseId,
        productId: input.productId,
        quantityOnHand: { gt: 0 },
        OR: [{ batchId: null }, { batch: { status: "RELEASED", expiresAt: { gte: cutoff } } }],
      },
      select: { batchId: true, locationId: true, quantityOnHand: true, quantityReserved: true, batch: { select: { batchNumber: true, expiresAt: true, receivedAt: true, unitCost: true } } },
    });
    const product = lines.some((l) => l.batchId === null) ? await db.product.findFirst({ where: { id: input.productId, tenantId: input.tenantId }, select: { purchasePrice: true } }) : null;
    const candidates: FefoCandidate[] = lines.map((line) => ({
      batchId: line.batchId,
      batchNumber: line.batch?.batchNumber ?? null,
      expiresAt: line.batch ? isoDate(line.batch.expiresAt) : null,
      receivedAt: line.batch ? line.batch.receivedAt.toISOString() : null,
      quantityOnHand: dec(line.quantityOnHand),
      quantityReserved: dec(line.quantityReserved),
      unitCost: line.batch ? dec(line.batch.unitCost, "m") : dec(product?.purchasePrice, "m"),
      locationId: line.locationId,
    }));
    return allocateFefoLines(candidates, input.quantity);
  }

  // ---------------------------------------------------------------------------
  // Résumé produit (contrat de la fiche produit)
  // ---------------------------------------------------------------------------

  async productSummary(tenantId: string, productId: string) {
    const product = await prisma.product.findFirst({ where: { id: productId, tenantId }, select: { id: true } });
    if (!product) throw new NotFoundError("Produit");
    const [levels, batches] = await Promise.all([
      prisma.stockLevel.findMany({ where: { tenantId, productId }, select: { warehouseId: true, batchId: true, quantityOnHand: true, quantityReserved: true, warehouse: { select: { name: true } } } }),
      prisma.inventoryBatch.findMany({
        where: { tenantId, productId },
        orderBy: [{ expiresAt: "asc" }],
        select: { id: true, batchNumber: true, expiresAt: true, status: true, unitCost: true, supplier: { select: { name: true } } },
      }),
    ]);
    const byWarehouse = new Map<string, { warehouseId: string; warehouseName: string; quantityOnHand: string; quantityReserved: string }>();
    const byBatch = new Map<string, string>();
    let totalOnHand = quantity.zero;
    let totalReserved = quantity.zero;
    for (const line of levels) {
      const onHand = dec(line.quantityOnHand);
      const reserved = dec(line.quantityReserved);
      totalOnHand = quantity.add(totalOnHand, onHand);
      totalReserved = quantity.add(totalReserved, reserved);
      const w = byWarehouse.get(line.warehouseId) ?? { warehouseId: line.warehouseId, warehouseName: line.warehouse.name, quantityOnHand: quantity.zero, quantityReserved: quantity.zero };
      w.quantityOnHand = quantity.add(w.quantityOnHand, onHand);
      w.quantityReserved = quantity.add(w.quantityReserved, reserved);
      byWarehouse.set(line.warehouseId, w);
      if (line.batchId) byBatch.set(line.batchId, quantity.add(byBatch.get(line.batchId) ?? quantity.zero, onHand));
    }
    return {
      totalOnHand,
      totalReserved,
      byWarehouse: [...byWarehouse.values()].sort((a, b) => a.warehouseName.localeCompare(b.warehouseName)),
      batches: batches.map((b) => ({
        id: b.id,
        batchNumber: b.batchNumber,
        expiresAt: isoDate(b.expiresAt),
        status: b.status,
        quantityOnHand: byBatch.get(b.id) ?? quantity.zero,
        unitCost: dec(b.unitCost, "m"),
        supplierName: b.supplier?.name ?? null,
      })),
    };
  }

  // ---------------------------------------------------------------------------
  // Lots
  // ---------------------------------------------------------------------------

  async createBatch(tx: TxClient, input: CreateBatchInput, auditor: AuditActor) {
    const product = await this.productOf(tx, input.tenantId, input.productId);
    const batchNumber = input.batchNumber.trim();
    const existing = await tx.inventoryBatch.findFirst({ where: { tenantId: input.tenantId, productId: input.productId, batchNumber }, select: { id: true } });
    if (existing) throw new BusinessRuleError(`Le lot ${batchNumber} existe déjà pour ${product.name}`, "DUPLICATE", { messageKey: "errors.batchExists", messageParams: { batch: batchNumber } });
    const expiresAt = dateOnly(input.expiresAt);
    if (daysUntil(expiresAt) <= 0) throw new BusinessRuleError(`La date d'expiration du lot ${batchNumber} est déjà passée`, "EXPIRED_STOCK", { messageKey: "errors.batchExpiryPast" });
    if (input.supplierId) {
      const supplier = await tx.supplier.findFirst({ where: { id: input.supplierId, tenantId: input.tenantId }, select: { id: true } });
      if (!supplier) throw new NotFoundError("Fournisseur");
    }
    const status: BatchStatus = input.status ?? ((await this.settings.getBoolean(tx, input.tenantId, "stock.receiptsToQuarantine")) ? "QUARANTINE" : "RELEASED");
    const now = new Date();
    const batch = await tx.inventoryBatch.create({
      data: {
        tenantId: input.tenantId,
        productId: input.productId,
        supplierId: input.supplierId ?? null,
        manufacturerId: input.manufacturerId ?? null,
        batchNumber,
        manufacturedAt: input.manufacturedAt ? dateOnly(input.manufacturedAt) : null,
        expiresAt,
        receivedAt: now,
        receivedQuantity: quantity.normalize(input.receivedQuantity),
        unitCost: money.normalize(input.unitCost),
        status,
        releasedAt: status === "RELEASED" ? now : null,
        releasedById: status === "RELEASED" ? input.userId : null,
        qualityNotes: input.qualityNotes ?? null,
        sourceType: input.sourceType ?? null,
        sourceId: input.sourceId ?? null,
        createdById: input.userId,
      },
    });
    await recordAudit(tx, auditor, {
      action: "CREATE",
      module: "stock",
      entityType: "batch",
      entityId: batch.id,
      summary: `Lot ${batchNumber} créé pour ${product.code} ${product.name} (${status}, expire le ${input.expiresAt})`,
      after: { batchNumber, productId: input.productId, expiresAt: input.expiresAt, status, unitCost: money.normalize(input.unitCost), receivedQuantity: quantity.normalize(input.receivedQuantity) },
    });
    return batch;
  }

  /** Quelle permission ouvre une transition de lot. */
  private assertTransitionPermission(security: UserSecurity | undefined, from: BatchStatus, to: BatchStatus): void {
    if (!security) return;
    const ok = (() => {
      switch (to) {
        case "RELEASED":
          return hasPermission(security, "batches.release");
        case "BLOCKED":
        case "RECALLED":
          return hasPermission(security, "batches.block");
        case "QUALITY_CONTROL":
        case "QUARANTINE":
          return hasPermission(security, "batches.update");
        case "DESTROYED":
          return hasPermission(security, "stock.adjust");
        case "EXPIRED":
          return hasPermission(security, "expiry.update");
        default:
          return false;
      }
    })();
    if (!ok) throw new ForbiddenError(`Vous n'avez pas la permission de passer un lot en ${to}`);
  }

  async setBatchStatus(tx: TxClient, actor: StockActor, batchId: string, status: BatchStatus, options: { reason?: string | null; notes?: string | null }, auditor: AuditActor) {
    const batch = await tx.inventoryBatch.findFirst({ where: { id: batchId, tenantId: actor.tenantId }, include: { product: { select: { code: true, name: true } } } });
    if (!batch) throw new NotFoundError("Lot");
    const from = batch.status as BatchStatus;
    if (!BATCH_TRANSITIONS[from]?.includes(status)) {
      throw new BusinessRuleError(`Transition ${from} → ${status} refusée pour le lot ${batch.batchNumber}`, "BUSINESS_RULE", { messageKey: "errors.invalidBatchTransition", messageParams: { from, to: status } });
    }
    this.assertTransitionPermission(actor.security, from, status);
    const reason = options.reason?.trim() || null;
    if (REASON_REQUIRED.has(status) && !reason) throw new BusinessRuleError("Un motif est obligatoire pour bloquer, rappeler ou détruire un lot", "BUSINESS_RULE", { messageKey: "errors.batchReasonRequired" });
    if (status === "EXPIRED" && daysUntil(batch.expiresAt) > 0) throw new BusinessRuleError(`Le lot ${batch.batchNumber} n'est pas encore expiré`, "BUSINESS_RULE", { messageKey: "errors.batchNotYetExpired" });

    let destroyed = quantity.zero;
    if (status === "DESTROYED") {
      const levels = await tx.stockLevel.findMany({ where: { batchId, tenantId: actor.tenantId }, select: { warehouseId: true, locationId: true, quantityOnHand: true, quantityReserved: true } });
      for (const level of levels) {
        if (quantity.isPositive(dec(level.quantityReserved))) throw new BusinessRuleError(`Le lot ${batch.batchNumber} porte encore une réservation`, "BUSINESS_RULE", { messageKey: "errors.batchReserved" });
        const onHand = dec(level.quantityOnHand);
        if (!quantity.isPositive(onHand)) continue;
        await this.applyMovement(tx, {
          tenantId: actor.tenantId, userId: actor.userId, warehouseId: level.warehouseId, productId: batch.productId, batchId, locationId: level.locationId,
          transactionType: "DESTRUCTION", quantity: quantity.subtract(quantity.zero, onHand), referenceType: "BATCH", referenceId: batchId, referenceNumber: batch.batchNumber, reason,
        });
        destroyed = quantity.add(destroyed, onHand);
      }
    }

    const now = new Date();
    const updated = await tx.inventoryBatch.update({
      where: { id: batchId },
      data: {
        status,
        statusReason: reason ?? (REASON_REQUIRED.has(status) ? batch.statusReason : null),
        qualityNotes: options.notes !== undefined && options.notes !== null ? options.notes : batch.qualityNotes,
        ...(status === "RELEASED" ? { releasedAt: now, releasedById: actor.userId } : {}),
      },
    });
    await recordAudit(tx, auditor, {
      action: "STATUS_CHANGE",
      module: "stock",
      entityType: "batch",
      entityId: batchId,
      summary: `Lot ${batch.batchNumber} (${batch.product.code}) : ${from} → ${status}${reason ? ` — ${reason}` : ""}${quantity.isPositive(destroyed) ? ` ; ${destroyed} détruit(s)` : ""}`,
      before: { status: from, statusReason: batch.statusReason },
      after: { status, statusReason: updated.statusReason, destroyedQuantity: destroyed },
    });
    return updated;
  }

  // ---------------------------------------------------------------------------
  // Stock initial
  // ---------------------------------------------------------------------------

  async openingStock(actor: RequestActor, input: OpeningStockInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const created: Array<{ batchId: string; batchNumber: string; productId: string; warehouseId: string; quantity: string; balanceAfter: string }> = [];
      let totalValue = money.zero;
      for (const [index, line] of input.lines.entries()) {
        const warehouse = await this.warehouseOf(tx, actor.tenantId, line.warehouseId);
        if (warehouse.status !== "ACTIVE") throw new BusinessRuleError(`L'entrepôt ${warehouse.name} est inactif`, "BUSINESS_RULE", { messageKey: "errors.warehouseInactive" });
        try {
          const batch = await this.createBatch(tx, {
            tenantId: actor.tenantId, userId: actor.id, productId: line.productId, batchNumber: line.batchNumber, expiresAt: line.expiresAt, manufacturedAt: line.manufacturedAt ?? null,
            supplierId: line.supplierId ?? null, unitCost: line.unitCost, receivedQuantity: line.quantity, sourceType: "OPENING_STOCK", status: "RELEASED",
          }, auditor);
          const movement = await this.applyMovement(tx, {
            tenantId: actor.tenantId, userId: actor.id, warehouseId: line.warehouseId, productId: line.productId, batchId: batch.id, locationId: line.locationId ?? null,
            transactionType: "OPENING_STOCK", quantity: line.quantity, unitCost: line.unitCost, referenceType: "OPENING_STOCK", referenceNumber: "STOCK-INITIAL", notes: input.notes ?? null,
          });
          totalValue = money.add(totalValue, movement.totalCost);
          created.push({ batchId: batch.id, batchNumber: batch.batchNumber, productId: line.productId, warehouseId: line.warehouseId, quantity: movement.quantity, balanceAfter: movement.balanceAfter });
        } catch (error) {
          if (error instanceof BusinessRuleError || error instanceof NotFoundError) {
            throw new BusinessRuleError(`Ligne ${index + 1} : ${error.message}`, error.code, { messageKey: error.messageKey, messageParams: { ...(error.messageParams ?? {}), line: index + 1 } });
          }
          throw error;
        }
      }
      await recordAudit(tx, auditor, {
        action: "STOCK_MOVE",
        module: "stock",
        entityType: "opening_stock",
        summary: `Stock initial : ${created.length} lot(s) créé(s), valeur ${totalValue}`,
        after: { lines: created.length, totalValue, batches: created.map((c) => c.batchNumber) },
      });
      return { lines: created, totalValue };
    });
  }

  // ---------------------------------------------------------------------------
  // Lectures : niveaux, journal, lots
  // ---------------------------------------------------------------------------

  async levels(actor: RequestActor, query: ListStockLevelsQuery) {
    const filters: Prisma.Sql[] = [Prisma.sql`sl.tenant_id = ${actor.tenantId}::uuid`, Prisma.sql`p.deleted_at IS NULL`];
    if (query.warehouseId) filters.push(Prisma.sql`sl.warehouse_id = ${query.warehouseId}::uuid`);
    const branchScope = branchWhere(actor, query.branchId);
    if (typeof branchScope.branchId === "string") filters.push(Prisma.sql`w.branch_id = ${branchScope.branchId}::uuid`);
    else if (branchScope.branchId) filters.push(Prisma.sql`w.branch_id = ANY(${branchScope.branchId.in}::uuid[])`);
    if (query.categoryId) filters.push(Prisma.sql`p.category_id = ${query.categoryId}::uuid`);
    if (query.q) {
      const like = `%${query.q}%`;
      filters.push(Prisma.sql`(p.name ILIKE ${like} OR p.code ILIKE ${like} OR p.generic_name ILIKE ${like} OR p.barcode ILIKE ${like})`);
    }
    const having: Prisma.Sql[] = [];
    if (query.outOnly) having.push(Prisma.sql`SUM(sl.quantity_on_hand) <= 0 AND p.min_stock > 0`);
    if (query.lowOnly) having.push(Prisma.sql`SUM(sl.quantity_on_hand) > 0 AND GREATEST(p.reorder_point, p.min_stock) > 0 AND SUM(sl.quantity_on_hand) <= GREATEST(p.reorder_point, p.min_stock)`);
    const where = Prisma.join(filters, " AND ");
    const havingSql = having.length ? Prisma.sql`HAVING ${Prisma.join(having, " AND ")}` : Prisma.empty;
    const groupBy = Prisma.sql`GROUP BY p.id, p.code, p.name, p.generic_name, p.min_stock, p.max_stock, p.reorder_point, u.symbol, c.name, w.id, w.code, w.name`;
    const offset = (query.page - 1) * query.pageSize;

    const rows = await prisma.$queryRaw<
      Array<{
        product_id: string; code: string; name: string; generic_name: string | null; unit_symbol: string | null; category_name: string | null;
        warehouse_id: string; warehouse_code: string; warehouse_name: string; on_hand: string; reserved: string; value: string; min_stock: string; max_stock: string; reorder_point: string; batch_count: number;
      }>
    >`
      SELECT p.id AS product_id, p.code, p.name, p.generic_name, u.symbol AS unit_symbol, c.name AS category_name,
             w.id AS warehouse_id, w.code AS warehouse_code, w.name AS warehouse_name,
             SUM(sl.quantity_on_hand)::text AS on_hand, SUM(sl.quantity_reserved)::text AS reserved,
             SUM(sl.quantity_on_hand * COALESCE(b.unit_cost, p.purchase_price))::text AS value,
             p.min_stock::text AS min_stock, p.max_stock::text AS max_stock, p.reorder_point::text AS reorder_point,
             COUNT(DISTINCT sl.batch_id)::int AS batch_count
      FROM stock_levels sl
      JOIN products p ON p.id = sl.product_id
      JOIN warehouses w ON w.id = sl.warehouse_id
      LEFT JOIN inventory_batches b ON b.id = sl.batch_id
      LEFT JOIN units u ON u.id = p.unit_id
      LEFT JOIN product_categories c ON c.id = p.category_id
      WHERE ${where}
      ${groupBy}
      ${havingSql}
      ORDER BY p.name ASC, w.name ASC
      LIMIT ${query.pageSize} OFFSET ${offset}
    `;
    const countRows = await prisma.$queryRaw<Array<{ total: number }>>`
      SELECT COUNT(*)::int AS total FROM (
        SELECT p.id FROM stock_levels sl
        JOIN products p ON p.id = sl.product_id
        JOIN warehouses w ON w.id = sl.warehouse_id
        LEFT JOIN units u ON u.id = p.unit_id
        LEFT JOIN product_categories c ON c.id = p.category_id
        WHERE ${where}
        ${groupBy}
        ${havingSql}
      ) grouped
    `;
    const data = rows.map((row) => {
      const onHand = quantity.normalize(row.on_hand);
      const reserved = quantity.normalize(row.reserved);
      const threshold = qmax(row.reorder_point, row.min_stock);
      const minStock = quantity.normalize(row.min_stock);
      const isOut = !quantity.isPositive(onHand) && quantity.isPositive(minStock);
      const isLow = quantity.isPositive(onHand) && quantity.isPositive(threshold) && quantity.compare(onHand, threshold) <= 0;
      return {
        productId: row.product_id,
        productCode: row.code,
        productName: row.name,
        genericName: row.generic_name,
        unitSymbol: row.unit_symbol,
        categoryName: row.category_name,
        warehouseId: row.warehouse_id,
        warehouseCode: row.warehouse_code,
        warehouseName: row.warehouse_name,
        quantityOnHand: onHand,
        quantityReserved: reserved,
        quantityAvailable: quantity.subtract(onHand, reserved),
        value: money.normalize(row.value),
        minStock,
        maxStock: quantity.normalize(row.max_stock),
        reorderPoint: quantity.normalize(row.reorder_point),
        batchCount: row.batch_count,
        level: isOut ? ("OUT" as const) : isLow ? ("LOW" as const) : ("OK" as const),
      };
    });
    return { data, total: countRows[0]?.total ?? 0 };
  }

  private movementWhere(actor: RequestActor, query: Omit<ListStockMovementsQuery, "page" | "pageSize" | "sort" | "order">): Prisma.InventoryTransactionWhereInput {
    return {
      tenantId: actor.tenantId,
      ...warehouseBranchWhere(actor, query.branchId),
      ...(query.productId ? { productId: query.productId } : {}),
      ...(query.warehouseId ? { warehouseId: query.warehouseId } : {}),
      ...(query.batchId ? { batchId: query.batchId } : {}),
      ...(query.transactionType ? { transactionType: query.transactionType } : {}),
      ...(query.referenceType ? { referenceType: query.referenceType } : {}),
      ...(query.referenceNumber ? { referenceNumber: { contains: query.referenceNumber, mode: "insensitive" } } : {}),
      ...(query.from || query.to
        ? { createdAt: { ...(query.from ? { gte: dateOnly(query.from) } : {}), ...(query.to ? { lt: dayOffset(1, dateOnly(query.to)) } : {}) } }
        : {}),
      ...(query.q
        ? { OR: [{ product: { name: { contains: query.q, mode: "insensitive" } } }, { product: { code: { contains: query.q, mode: "insensitive" } } }, { batch: { batchNumber: { contains: query.q, mode: "insensitive" } } }, { referenceNumber: { contains: query.q, mode: "insensitive" } }] }
        : {}),
    };
  }

  private shapeMovement(row: MovementRow) {
    return {
      id: row.id,
      transactionType: row.transactionType,
      quantity: dec(row.quantity),
      balanceAfter: row.balanceAfter === null ? null : dec(row.balanceAfter),
      unitCost: dec(row.unitCost, "m"),
      totalCost: dec(row.totalCost, "m"),
      referenceType: row.referenceType,
      referenceId: row.referenceId,
      referenceNumber: row.referenceNumber,
      reason: row.reason,
      notes: row.notes,
      createdAt: row.createdAt.toISOString(),
      product: { id: row.product.id, code: row.product.code, name: row.product.name, unitSymbol: row.product.unit?.symbol ?? null },
      warehouse: row.warehouse,
      batch: row.batch ? { id: row.batch.id, batchNumber: row.batch.batchNumber, expiresAt: isoDate(row.batch.expiresAt) } : null,
      user: row.user,
      sourceLocation: row.sourceLocation,
      destinationLocation: row.destinationLocation,
    };
  }

  async movements(actor: RequestActor, query: ListStockMovementsQuery) {
    const where = this.movementWhere(actor, query);
    const [rows, total] = await Promise.all([
      prisma.inventoryTransaction.findMany({ where, select: movementSelect, orderBy: { createdAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.inventoryTransaction.count({ where }),
    ]);
    return { data: rows.map((r) => this.shapeMovement(r)), total };
  }

  async exportMovements(actor: RequestActor, query: ExportStockMovementsQuery, auditor: AuditActor) {
    const rows = await prisma.inventoryTransaction.findMany({ where: this.movementWhere(actor, query), select: movementSelect, orderBy: { createdAt: "desc" }, take: 20_000 });
    const data = rows.map((r) => this.shapeMovement(r));
    const columns = [
      { header: "Date", key: "createdAt", width: 20 },
      { header: "Type", key: "transactionType", width: 20 },
      { header: "Code produit", key: "productCode", width: 18 },
      { header: "Produit", key: "productName", width: 32 },
      { header: "Entrepôt", key: "warehouse", width: 20 },
      { header: "Lot", key: "batch", width: 16 },
      { header: "Expiration", key: "expiresAt", width: 12 },
      { header: "Quantité", key: "quantity", width: 12 },
      { header: "Solde après", key: "balanceAfter", width: 12 },
      { header: "Coût unitaire", key: "unitCost", width: 14 },
      { header: "Valeur", key: "totalCost", width: 14 },
      { header: "Référence", key: "reference", width: 22 },
      { header: "Motif", key: "reason", width: 28 },
      { header: "Utilisateur", key: "user", width: 22 },
    ] as const;
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Mouvements");
    sheet.columns = columns.map((c) => ({ ...c }));
    sheet.getRow(1).font = { bold: true };
    for (const m of data) {
      sheet.addRow({
        createdAt: m.createdAt, transactionType: m.transactionType, productCode: m.product.code, productName: m.product.name, warehouse: m.warehouse.name, batch: m.batch?.batchNumber ?? "",
        expiresAt: m.batch?.expiresAt ?? "", quantity: m.quantity, balanceAfter: m.balanceAfter ?? "", unitCost: m.unitCost, totalCost: m.totalCost,
        reference: [m.referenceType, m.referenceNumber].filter(Boolean).join(" "), reason: m.reason ?? "", user: m.user?.fullName ?? "",
      });
    }
    const stamp = new Date().toISOString().slice(0, 10);
    const file =
      query.format === "pdf"
        ? await exportTablePdf(actor, `mouvements-stock-${stamp}`, {
            title: "Mouvements de stock",
            meta: [],
            columns: [
              { header: "Date", width: 11, type: "datetime" }, { header: "Type", width: 13, type: "code" }, { header: "Code produit", width: 11 }, { header: "Produit", width: 22 },
              { header: "Entrepôt", width: 12 }, { header: "Lot", width: 10 }, { header: "Expiration", width: 8, type: "date" }, { header: "Quantité", width: 8, type: "quantity" },
              { header: "Solde après", width: 8, type: "quantity" }, { header: "Valeur", width: 10, type: "money" }, { header: "Référence", width: 13 }, { header: "Utilisateur", width: 12 },
            ],
            rows: data.map((m) => [m.createdAt, m.transactionType, m.product.code, m.product.name, m.warehouse.name, m.batch?.batchNumber, m.batch?.expiresAt, m.quantity, m.balanceAfter, m.totalCost, [m.referenceType, m.referenceNumber].filter(Boolean).join(" "), m.user?.fullName]),
          })
        : query.format === "csv"
        ? { buffer: Buffer.from(await workbook.csv.writeBuffer({ formatterOptions: { delimiter: ";" } })), fileName: `mouvements-stock-${stamp}.csv`, contentType: "text/csv; charset=utf-8" }
        : { buffer: Buffer.from(await workbook.xlsx.writeBuffer()), fileName: `mouvements-stock-${stamp}.xlsx`, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
    await transaction((tx) => recordAudit(tx, auditor, { action: "EXPORT", module: "stock", entityType: "inventory_transaction", summary: `Export ${query.format.toUpperCase()} de ${data.length} mouvement(s) de stock` }));
    return file;
  }

  private shapeBatch(row: BatchRow, warehouseId?: string) {
    const levels = row.stockLevels.filter((l) => !warehouseId || l.warehouseId === warehouseId);
    const onHand = levels.reduce((sum, l) => quantity.add(sum, dec(l.quantityOnHand)), quantity.zero);
    const reserved = levels.reduce((sum, l) => quantity.add(sum, dec(l.quantityReserved)), quantity.zero);
    return {
      id: row.id,
      batchNumber: row.batchNumber,
      manufacturedAt: row.manufacturedAt ? isoDate(row.manufacturedAt) : null,
      expiresAt: isoDate(row.expiresAt),
      daysLeft: daysUntil(row.expiresAt),
      receivedAt: row.receivedAt.toISOString(),
      receivedQuantity: dec(row.receivedQuantity),
      unitCost: dec(row.unitCost, "m"),
      status: row.status,
      statusReason: row.statusReason,
      releasedAt: row.releasedAt?.toISOString() ?? null,
      qualityNotes: row.qualityNotes,
      sourceType: row.sourceType,
      sourceId: row.sourceId,
      createdAt: row.createdAt.toISOString(),
      product: { id: row.product.id, code: row.product.code, name: row.product.name, unitSymbol: row.product.unit?.symbol ?? null },
      supplier: row.supplier,
      manufacturer: row.manufacturer,
      quantityOnHand: onHand,
      quantityReserved: reserved,
      value: money.multiply(dec(row.unitCost, "m"), onHand),
      levels: levels.map((l) => ({ warehouseId: l.warehouseId, warehouseName: l.warehouse.name, warehouseCode: l.warehouse.code, locationId: l.locationId, locationCode: l.location?.code ?? null, quantityOnHand: dec(l.quantityOnHand), quantityReserved: dec(l.quantityReserved) })),
    };
  }

  async batches(actor: RequestActor, query: ListBatchesQuery) {
    const scope = branchWhere(actor, query.branchId);
    const where: Prisma.InventoryBatchWhereInput = {
      tenantId: actor.tenantId,
      ...(scope.branchId ? { stockLevels: { some: { warehouse: { branchId: scope.branchId } } } } : {}),
      ...(query.productId ? { productId: query.productId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.expiresBefore || query.expiresAfter
        ? { expiresAt: { ...(query.expiresAfter ? { gte: dateOnly(query.expiresAfter) } : {}), ...(query.expiresBefore ? { lte: dateOnly(query.expiresBefore) } : {}) } }
        : {}),
      ...(query.warehouseId ? { stockLevels: { some: { warehouseId: query.warehouseId, ...(query.inStockOnly ? { quantityOnHand: { gt: 0 } } : {}) } } } : query.inStockOnly ? { stockLevels: { some: { quantityOnHand: { gt: 0 } } } } : {}),
      ...(query.q ? { OR: [{ batchNumber: { contains: query.q, mode: "insensitive" } }, { product: { name: { contains: query.q, mode: "insensitive" } } }, { product: { code: { contains: query.q, mode: "insensitive" } } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.inventoryBatch.findMany({ where, select: batchSelect, orderBy: [{ expiresAt: "asc" }, { batchNumber: "asc" }], skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.inventoryBatch.count({ where }),
    ]);
    return { data: rows.map((r) => this.shapeBatch(r, query.warehouseId)), total };
  }

  async batch(actor: RequestActor, id: string) {
    const row = await prisma.inventoryBatch.findFirst({ where: { id, tenantId: actor.tenantId }, select: batchSelect });
    if (!row) throw new NotFoundError("Lot");
    const movements = await prisma.inventoryTransaction.findMany({ where: { batchId: id, tenantId: actor.tenantId }, select: movementSelect, orderBy: { createdAt: "desc" }, take: 200 });
    return { ...this.shapeBatch(row), movements: movements.map((m) => this.shapeMovement(m)) };
  }

  async setBatchStatusHttp(actor: RequestActor, id: string, input: { status: BatchStatus; reason?: string; notes?: string | null }, auditor: AuditActor) {
    await transaction((tx) => this.setBatchStatus(tx, { tenantId: actor.tenantId, userId: actor.id, security: actor.security }, id, input.status, { reason: input.reason, notes: input.notes }, auditor));
    return this.batch(actor, id);
  }
}
