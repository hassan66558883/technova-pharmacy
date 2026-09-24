import { z } from "zod";
import { BATCH_STATUSES, INVENTORY_COUNT_STATUSES, STOCK_TRANSACTION_TYPES, TRANSFER_STATUSES } from "../constants/statuses.js";
import { booleanQuery, dateOnlySchema, dateRangeSchema, nonNegativeMoneySchema, paginationSchema, positiveQuantitySchema, quantitySchema, uuidSchema } from "./common.js";

/**
 * Stock (§10, §11, §12, §16, §17, §36) : niveaux, journal des mouvements, lots,
 * stock initial, transferts, ajustements, inventaires, expiration.
 */

export const STOCK_ADJUSTMENT_REASON_CODES = ["COUNT_DIFFERENCE", "DAMAGE", "EXPIRY", "THEFT", "DATA_ERROR", "SAMPLE", "OTHER"] as const;
export type StockAdjustmentReasonCode = (typeof STOCK_ADJUSTMENT_REASON_CODES)[number];

export const STOCK_ADJUSTMENT_STATUSES = ["DRAFT", "PENDING_APPROVAL", "APPROVED", "REJECTED", "CANCELLED"] as const;
export type StockAdjustmentStatus = (typeof STOCK_ADJUSTMENT_STATUSES)[number];

const reasonText = z.string().trim().min(3, "Un motif d'au moins 3 caractères est requis").max(500);
const optionalNotes = z.string().trim().max(2000).nullable().optional();

// --- Niveaux et journal ----------------------------------------------------------

export const listStockLevelsSchema = paginationSchema.extend({
  branchId: uuidSchema.optional(),
  warehouseId: uuidSchema.optional(),
  categoryId: uuidSchema.optional(),
  lowOnly: booleanQuery(false),
  outOnly: booleanQuery(false),
});
export type ListStockLevelsQuery = z.infer<typeof listStockLevelsSchema>;

export const listStockMovementsSchema = paginationSchema.merge(dateRangeSchema).extend({
  branchId: uuidSchema.optional(),
  productId: uuidSchema.optional(),
  warehouseId: uuidSchema.optional(),
  batchId: uuidSchema.optional(),
  transactionType: z.enum(STOCK_TRANSACTION_TYPES).optional(),
  referenceType: z.string().trim().max(40).optional(),
  referenceNumber: z.string().trim().max(60).optional(),
});
export type ListStockMovementsQuery = z.infer<typeof listStockMovementsSchema>;

export const exportStockMovementsSchema = listStockMovementsSchema.omit({ page: true, pageSize: true }).extend({
  format: z.enum(["csv", "xlsx", "pdf"]).default("xlsx"),
});
export type ExportStockMovementsQuery = z.infer<typeof exportStockMovementsSchema>;

// --- Lots --------------------------------------------------------------------------

export const listBatchesSchema = paginationSchema.extend({
  branchId: uuidSchema.optional(),
  productId: uuidSchema.optional(),
  warehouseId: uuidSchema.optional(),
  status: z.enum(BATCH_STATUSES).optional(),
  expiresBefore: dateOnlySchema.optional(),
  expiresAfter: dateOnlySchema.optional(),
  /** Seulement les lots qui ont encore une quantité en main. */
  inStockOnly: booleanQuery(false),
});
export type ListBatchesQuery = z.infer<typeof listBatchesSchema>;

export const setBatchStatusSchema = z.object({
  status: z.enum(BATCH_STATUSES),
  reason: z.string().trim().max(500).optional(),
  notes: optionalNotes,
});
export type SetBatchStatusInput = z.infer<typeof setBatchStatusSchema>;

// --- Stock initial (§17) -------------------------------------------------------------

export const openingStockLineSchema = z.object({
  productId: uuidSchema,
  warehouseId: uuidSchema,
  locationId: uuidSchema.nullable().optional(),
  batchNumber: z.string().trim().min(1, "Numéro de lot requis").max(60),
  expiresAt: dateOnlySchema,
  manufacturedAt: dateOnlySchema.nullable().optional(),
  supplierId: uuidSchema.nullable().optional(),
  quantity: positiveQuantitySchema,
  unitCost: nonNegativeMoneySchema,
});
export type OpeningStockLine = z.infer<typeof openingStockLineSchema>;

export const openingStockSchema = z.object({
  notes: optionalNotes,
  lines: z.array(openingStockLineSchema).min(1, "Au moins une ligne est requise").max(500),
});
export type OpeningStockInput = z.infer<typeof openingStockSchema>;

// --- Transferts (§16) -------------------------------------------------------------

export const transferItemSchema = z.object({
  productId: uuidSchema,
  batchId: uuidSchema.nullable().optional(),
  quantity: positiveQuantitySchema,
});

export const createTransferSchema = z
  .object({
    fromWarehouseId: uuidSchema,
    toWarehouseId: uuidSchema,
    notes: optionalNotes,
    items: z.array(transferItemSchema).min(1, "Au moins une ligne est requise").max(200),
  })
  .refine((v) => v.fromWarehouseId !== v.toWarehouseId, { message: "L'entrepôt de destination doit être différent de l'origine", path: ["toWarehouseId"] });
export type CreateTransferInput = z.infer<typeof createTransferSchema>;

export const receiveTransferSchema = z.object({
  notes: optionalNotes,
  /** Lignes absentes : reçues en totalité. */
  items: z.array(z.object({ itemId: uuidSchema, receivedQuantity: quantitySchema })).max(200).default([]),
});
export type ReceiveTransferInput = z.infer<typeof receiveTransferSchema>;

export const listTransfersSchema = paginationSchema.extend({
  status: z.enum(TRANSFER_STATUSES).optional(),
  warehouseId: uuidSchema.optional(),
});
export type ListTransfersQuery = z.infer<typeof listTransfersSchema>;

/** Annulation ou rejet : toujours motivé. */
export const stockReasonSchema = z.object({ reason: reasonText });
export type StockReasonInput = z.infer<typeof stockReasonSchema>;

// --- Ajustements (§36) ------------------------------------------------------------

export const adjustmentItemSchema = z.object({
  productId: uuidSchema,
  batchId: uuidSchema.nullable().optional(),
  locationId: uuidSchema.nullable().optional(),
  quantityAfter: quantitySchema,
});

export const createAdjustmentSchema = z.object({
  warehouseId: uuidSchema,
  reasonCode: z.enum(STOCK_ADJUSTMENT_REASON_CODES),
  reason: reasonText,
  notes: optionalNotes,
  items: z.array(adjustmentItemSchema).min(1, "Au moins une ligne est requise").max(200),
});
export type CreateAdjustmentInput = z.infer<typeof createAdjustmentSchema>;

export const listAdjustmentsSchema = paginationSchema.extend({
  status: z.enum(STOCK_ADJUSTMENT_STATUSES).optional(),
  warehouseId: uuidSchema.optional(),
  reasonCode: z.enum(STOCK_ADJUSTMENT_REASON_CODES).optional(),
});
export type ListAdjustmentsQuery = z.infer<typeof listAdjustmentsSchema>;

// --- Inventaires ----------------------------------------------------------------

export const createInventoryCountSchema = z.object({
  warehouseId: uuidSchema,
  notes: optionalNotes,
  /** Limiter l'inventaire à certains produits ; sinon tout l'entrepôt. */
  productIds: z.array(uuidSchema).max(500).optional(),
});
export type CreateInventoryCountInput = z.infer<typeof createInventoryCountSchema>;

export const inventoryCountEntriesSchema = z.object({
  entries: z.array(z.object({ itemId: uuidSchema, countedQuantity: quantitySchema, notes: optionalNotes })).min(1).max(500),
});
export type InventoryCountEntriesInput = z.infer<typeof inventoryCountEntriesSchema>;

export const listInventoryCountsSchema = paginationSchema.extend({
  status: z.enum(INVENTORY_COUNT_STATUSES).optional(),
  warehouseId: uuidSchema.optional(),
});
export type ListInventoryCountsQuery = z.infer<typeof listInventoryCountsSchema>;

// --- Expiration (§12) et FEFO (§11) ------------------------------------------------

export const expiryDashboardSchema = z.object({ branchId: uuidSchema.optional(), warehouseId: uuidSchema.optional() });
export type ExpiryDashboardQuery = z.infer<typeof expiryDashboardSchema>;

export const fefoSimulateSchema = z.object({
  warehouseId: uuidSchema,
  productId: uuidSchema,
  quantity: positiveQuantitySchema,
  minShelfLifeDays: z.coerce.number().int().min(0).max(730).optional(),
});
export type FefoSimulateInput = z.infer<typeof fefoSimulateSchema>;
