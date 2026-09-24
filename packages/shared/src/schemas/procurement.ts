import { z } from "zod";
import { GOODS_RECEIPT_STATUSES, PURCHASE_ORDER_STATUSES, PURCHASE_RETURN_STATUSES } from "../constants/statuses.js";
import { CURRENCIES } from "../utils/money.js";
import { booleanQuery, dateOnlySchema, dateRangeSchema, nonNegativeMoneySchema, paginationSchema, percentSchema, positiveQuantitySchema, quantitySchema, rateSchema, uuidSchema,
  partialUpdate,
} from "./common.js";

/**
 * Achats : bons de commande, réceptions (livraisons partielles, écarts, lots),
 * retours fournisseurs.
 */

export const QC_STATUSES = ["PENDING", "PASSED", "PARTIAL", "FAILED"] as const;
export const QC_RESULTS = ["PENDING", "ACCEPTED", "REJECTED", "PARTIAL"] as const;

const reasonText = z.string().trim().min(3, "Un motif d'au moins 3 caractères est requis").max(500);
const optionalNotes = z.string().trim().max(2000).nullable().optional();
const optionalRef = z.string().trim().max(80).nullable().optional();

export const procurementReasonSchema = z.object({ reason: reasonText });
export type ProcurementReasonInput = z.infer<typeof procurementReasonSchema>;

// --- Bons de commande (§14, §44) ---------------------------------------------------

export const purchaseOrderItemSchema = z.object({
  productId: uuidSchema,
  quantity: positiveQuantitySchema,
  unitPrice: nonNegativeMoneySchema,
  discountPercent: percentSchema.default("0"),
  taxRatePercent: percentSchema.default("0"),
  notes: optionalNotes,
});
export type PurchaseOrderItemInput = z.infer<typeof purchaseOrderItemSchema>;

export const createPurchaseOrderSchema = z.object({
  supplierId: uuidSchema,
  warehouseId: uuidSchema,
  currency: z.enum(CURRENCIES).optional(),
  exchangeRate: rateSchema.optional(),
  orderDate: dateOnlySchema.optional(),
  expectedAt: dateOnlySchema.nullable().optional(),
  supplierReference: optionalRef,
  paymentTermDays: z.coerce.number().int().min(0).max(365).optional(),
  notes: optionalNotes,
  items: z.array(purchaseOrderItemSchema).min(1, "Au moins une ligne est requise").max(200),
});
export type CreatePurchaseOrderInput = z.infer<typeof createPurchaseOrderSchema>;

export const updatePurchaseOrderSchema = partialUpdate(createPurchaseOrderSchema);
export type UpdatePurchaseOrderInput = z.infer<typeof updatePurchaseOrderSchema>;

export const listPurchaseOrdersSchema = paginationSchema.merge(dateRangeSchema).extend({
  branchId: uuidSchema.optional(),
  status: z.enum(PURCHASE_ORDER_STATUSES).optional(),
  supplierId: uuidSchema.optional(),
  warehouseId: uuidSchema.optional(),
  /** Seulement les commandes qu'une réception peut encore servir (SENT, PARTIALLY_RECEIVED). */
  receivable: booleanQuery(false),
});
export type ListPurchaseOrdersQuery = z.infer<typeof listPurchaseOrdersSchema>;

// --- Réceptions et contrôle qualité (§14) ------------------------------------------

export const goodsReceiptItemSchema = z.object({
  productId: uuidSchema,
  purchaseOrderItemId: uuidSchema.nullable().optional(),
  batchNumber: z.string().trim().min(1, "Numéro de lot requis").max(60),
  expiresAt: dateOnlySchema,
  manufacturedAt: dateOnlySchema.nullable().optional(),
  quantityReceived: positiveQuantitySchema,
  locationId: uuidSchema.nullable().optional(),
  /** Coût unitaire d'une réception libre ; ignoré quand une commande le fixe. */
  unitCost: nonNegativeMoneySchema.optional(),
  notes: optionalNotes,
});
export type GoodsReceiptItemInput = z.infer<typeof goodsReceiptItemSchema>;

export const createGoodsReceiptSchema = z
  .object({
    purchaseOrderId: uuidSchema.nullable().optional(),
    supplierId: uuidSchema.nullable().optional(),
    warehouseId: uuidSchema.nullable().optional(),
    deliveryNoteRef: optionalRef,
    invoiceRef: optionalRef,
    discrepancyNotes: optionalNotes,
    notes: optionalNotes,
    items: z.array(goodsReceiptItemSchema).min(1, "Au moins une ligne est requise").max(200),
  })
  .refine((v) => v.purchaseOrderId || (v.supplierId && v.warehouseId), { message: "Une réception libre exige un fournisseur et un entrepôt", path: ["supplierId"] });
export type CreateGoodsReceiptInput = z.infer<typeof createGoodsReceiptSchema>;

export const receiveGoodsReceiptSchema = z.object({ notes: optionalNotes });
export type ReceiveGoodsReceiptInput = z.infer<typeof receiveGoodsReceiptSchema>;

export const qualityControlItemSchema = z.object({
  itemId: uuidSchema,
  quantityAccepted: quantitySchema,
  quantityRejected: quantitySchema.default("0"),
  rejectReason: z.string().trim().max(500).nullable().optional(),
  notes: optionalNotes,
});

export const qualityControlSchema = z.object({
  notes: optionalNotes,
  /** `false` : aucune facture fournisseur automatique (seulement quand aucune référence de facture n'a été saisie). */
  createSupplierInvoice: z.boolean().default(true),
  items: z.array(qualityControlItemSchema).min(1, "Au moins une ligne est requise").max(200),
});
export type QualityControlInput = z.infer<typeof qualityControlSchema>;

export const listGoodsReceiptsSchema = paginationSchema.merge(dateRangeSchema).extend({
  branchId: uuidSchema.optional(),
  status: z.enum(GOODS_RECEIPT_STATUSES).optional(),
  supplierId: uuidSchema.optional(),
  warehouseId: uuidSchema.optional(),
  purchaseOrderId: uuidSchema.optional(),
});
export type ListGoodsReceiptsQuery = z.infer<typeof listGoodsReceiptsSchema>;

// --- Retours fournisseurs ----------------------------------------------------

export const purchaseReturnItemSchema = z.object({
  productId: uuidSchema,
  batchId: uuidSchema.nullable().optional(),
  quantity: positiveQuantitySchema,
  reason: z.string().trim().max(500).nullable().optional(),
});

export const createPurchaseReturnSchema = z.object({
  supplierId: uuidSchema,
  warehouseId: uuidSchema,
  goodsReceiptId: uuidSchema.nullable().optional(),
  reason: reasonText,
  notes: optionalNotes,
  items: z.array(purchaseReturnItemSchema).min(1, "Au moins une ligne est requise").max(200),
});
export type CreatePurchaseReturnInput = z.infer<typeof createPurchaseReturnSchema>;

export const closePurchaseReturnSchema = z.object({ creditNoteRef: z.string().trim().min(1, "Référence d'avoir requise").max(80), notes: optionalNotes });
export type ClosePurchaseReturnInput = z.infer<typeof closePurchaseReturnSchema>;

export const listPurchaseReturnsSchema = paginationSchema.extend({
  branchId: uuidSchema.optional(),
  status: z.enum(PURCHASE_RETURN_STATUSES).optional(),
  supplierId: uuidSchema.optional(),
  warehouseId: uuidSchema.optional(),
});
export type ListPurchaseReturnsQuery = z.infer<typeof listPurchaseReturnsSchema>;
