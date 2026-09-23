import { z } from "zod";
import { GOODS_RECEIPT_STATUSES, IMPORT_SHIPMENT_STATUSES, PURCHASE_ORDER_STATUSES, PURCHASE_REQUEST_STATUSES, RETURN_STATUSES, SUPPLIER_QUOTATION_STATUSES } from "../constants/statuses.js";
import { CURRENCIES } from "../utils/money.js";
import { booleanQuery, dateOnlySchema, dateRangeSchema, nonNegativeMoneySchema, paginationSchema, percentSchema, positiveQuantitySchema, quantitySchema, rateSchema, uuidSchema,
  partialUpdate,
} from "./common.js";

/**
 * Approvisionnement et importation (§14, §15, §22, §44) : demandes d'achat,
 * demandes de prix, bons de commande, réceptions et contrôle qualité, dossiers
 * d'importation et coût rendu, retours fournisseurs, taux de change.
 */

export const PURCHASE_REQUEST_PRIORITIES = ["LOW", "NORMAL", "HIGH", "URGENT"] as const;
export type PurchaseRequestPriority = (typeof PURCHASE_REQUEST_PRIORITIES)[number];

export const LANDED_COST_TYPES = ["FREIGHT", "INSURANCE", "CUSTOMS", "CLEARANCE", "TRANSPORT", "OTHER"] as const;
export type LandedCostType = (typeof LANDED_COST_TYPES)[number];

export const LANDED_COST_ALLOCATION_METHODS = ["VALUE", "QUANTITY", "WEIGHT"] as const;
export type LandedCostAllocationMethod = (typeof LANDED_COST_ALLOCATION_METHODS)[number];

export const IMPORT_DOCUMENT_TYPES = ["PROFORMA", "COMMERCIAL_INVOICE", "PACKING_LIST", "BILL_OF_LADING", "CERTIFICATE", "CUSTOMS", "OTHER"] as const;
export type ImportDocumentType = (typeof IMPORT_DOCUMENT_TYPES)[number];

export const TRANSPORT_MODES = ["SEA", "AIR", "ROAD"] as const;
export type TransportMode = (typeof TRANSPORT_MODES)[number];

export const QC_STATUSES = ["PENDING", "PASSED", "PARTIAL", "FAILED"] as const;
export const QC_RESULTS = ["PENDING", "ACCEPTED", "REJECTED", "PARTIAL"] as const;

/** Les statuts d'un retour fournisseur : sous-ensemble du vocabulaire des retours. */
export const PURCHASE_RETURN_STATUSES = ["REQUESTED", "APPROVED", "REJECTED", "RECEIVED", "CLOSED", "CANCELLED"] as const satisfies readonly (typeof RETURN_STATUSES)[number][];

const reasonText = z.string().trim().min(3, "Un motif d'au moins 3 caractères est requis").max(500);
const optionalNotes = z.string().trim().max(2000).nullable().optional();
const optionalRef = z.string().trim().max(80).nullable().optional();

export const procurementReasonSchema = z.object({ reason: reasonText });
export type ProcurementReasonInput = z.infer<typeof procurementReasonSchema>;

// --- Demandes d'achat (§14) ------------------------------------------------------

export const purchaseRequestItemSchema = z.object({
  productId: uuidSchema,
  quantity: positiveQuantitySchema,
  estimatedUnitPrice: nonNegativeMoneySchema.default("0.00"),
  notes: optionalNotes,
});
export type PurchaseRequestItemInput = z.infer<typeof purchaseRequestItemSchema>;

export const createPurchaseRequestSchema = z.object({
  warehouseId: uuidSchema.nullable().optional(),
  priority: z.enum(PURCHASE_REQUEST_PRIORITIES).default("NORMAL"),
  neededBy: dateOnlySchema.nullable().optional(),
  justification: optionalNotes,
  notes: optionalNotes,
  items: z.array(purchaseRequestItemSchema).min(1, "Au moins une ligne est requise").max(200),
});
export type CreatePurchaseRequestInput = z.infer<typeof createPurchaseRequestSchema>;

export const updatePurchaseRequestSchema = partialUpdate(createPurchaseRequestSchema);
export type UpdatePurchaseRequestInput = z.infer<typeof updatePurchaseRequestSchema>;

export const listPurchaseRequestsSchema = paginationSchema.merge(dateRangeSchema).extend({
  status: z.enum(PURCHASE_REQUEST_STATUSES).optional(),
  priority: z.enum(PURCHASE_REQUEST_PRIORITIES).optional(),
  warehouseId: uuidSchema.optional(),
});
export type ListPurchaseRequestsQuery = z.infer<typeof listPurchaseRequestsSchema>;

// --- Demandes de prix / devis fournisseurs -----------------------------------------

export const quotationItemSchema = z.object({
  productId: uuidSchema,
  quantity: positiveQuantitySchema,
  unitPrice: nonNegativeMoneySchema.default("0.00"),
  notes: optionalNotes,
});

export const createSupplierQuotationSchema = z.object({
  supplierId: uuidSchema,
  purchaseRequestId: uuidSchema.nullable().optional(),
  currency: z.enum(CURRENCIES).optional(),
  validUntil: dateOnlySchema.nullable().optional(),
  notes: optionalNotes,
  /** Absentes quand la demande de prix est issue d'une demande d'achat : les lignes en sont reprises. */
  items: z.array(quotationItemSchema).max(200).optional(),
});
export type CreateSupplierQuotationInput = z.infer<typeof createSupplierQuotationSchema>;

export const recordQuotationOfferSchema = z.object({
  currency: z.enum(CURRENCIES),
  /** Taux explicite ; sinon le dernier taux enregistré à la date du jour. */
  exchangeRate: rateSchema.optional(),
  leadTimeDays: z.coerce.number().int().min(0).max(730).nullable().optional(),
  validUntil: dateOnlySchema.nullable().optional(),
  notes: optionalNotes,
  items: z.array(z.object({ itemId: uuidSchema, unitPrice: nonNegativeMoneySchema, quantity: positiveQuantitySchema.optional() })).min(1, "Au moins une ligne est requise").max(200),
});
export type RecordQuotationOfferInput = z.infer<typeof recordQuotationOfferSchema>;

export const listSupplierQuotationsSchema = paginationSchema.extend({
  status: z.enum(SUPPLIER_QUOTATION_STATUSES).optional(),
  supplierId: uuidSchema.optional(),
  purchaseRequestId: uuidSchema.optional(),
});
export type ListSupplierQuotationsQuery = z.infer<typeof listSupplierQuotationsSchema>;

export const quotationComparisonSchema = z.object({ purchaseRequestId: uuidSchema });
export type QuotationComparisonQuery = z.infer<typeof quotationComparisonSchema>;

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
  purchaseRequestId: uuidSchema.nullable().optional(),
  supplierQuotationId: uuidSchema.nullable().optional(),
  currency: z.enum(CURRENCIES).optional(),
  exchangeRate: rateSchema.optional(),
  orderDate: dateOnlySchema.optional(),
  expectedAt: dateOnlySchema.nullable().optional(),
  supplierReference: optionalRef,
  isImport: z.boolean().default(false),
  paymentTermDays: z.coerce.number().int().min(0).max(365).optional(),
  notes: optionalNotes,
  /** Absentes quand la commande est issue d'un devis sélectionné ou d'une demande approuvée. */
  items: z.array(purchaseOrderItemSchema).max(200).optional(),
});
export type CreatePurchaseOrderInput = z.infer<typeof createPurchaseOrderSchema>;

export const updatePurchaseOrderSchema = partialUpdate(createPurchaseOrderSchema.omit({ purchaseRequestId: true, supplierQuotationId: true }));
export type UpdatePurchaseOrderInput = z.infer<typeof updatePurchaseOrderSchema>;

export const listPurchaseOrdersSchema = paginationSchema.merge(dateRangeSchema).extend({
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
  /** Coût unitaire (devise société) d'une réception libre ; ignoré quand une commande ou un dossier le fixe. */
  unitCost: nonNegativeMoneySchema.optional(),
  notes: optionalNotes,
});
export type GoodsReceiptItemInput = z.infer<typeof goodsReceiptItemSchema>;

export const createGoodsReceiptSchema = z
  .object({
    purchaseOrderId: uuidSchema.nullable().optional(),
    importShipmentId: uuidSchema.nullable().optional(),
    supplierId: uuidSchema.nullable().optional(),
    warehouseId: uuidSchema.nullable().optional(),
    deliveryNoteRef: optionalRef,
    invoiceRef: optionalRef,
    notes: optionalNotes,
    items: z.array(goodsReceiptItemSchema).min(1, "Au moins une ligne est requise").max(200),
  })
  .refine((v) => v.purchaseOrderId || v.importShipmentId || (v.supplierId && v.warehouseId), { message: "Une réception libre exige un fournisseur et un entrepôt", path: ["supplierId"] });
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
  status: z.enum(GOODS_RECEIPT_STATUSES).optional(),
  supplierId: uuidSchema.optional(),
  warehouseId: uuidSchema.optional(),
  purchaseOrderId: uuidSchema.optional(),
});
export type ListGoodsReceiptsQuery = z.infer<typeof listGoodsReceiptsSchema>;

// --- Importations et coût rendu (§15) ----------------------------------------------

export const importShipmentItemSchema = z.object({
  productId: uuidSchema,
  purchaseOrderItemId: uuidSchema.nullable().optional(),
  quantity: positiveQuantitySchema,
  unitPrice: nonNegativeMoneySchema,
  weightKg: quantitySchema.nullable().optional(),
});
export type ImportShipmentItemInput = z.infer<typeof importShipmentItemSchema>;

const shipmentFields = {
  supplierId: uuidSchema,
  purchaseOrderId: uuidSchema.nullable().optional(),
  proformaInvoiceRef: optionalRef,
  commercialInvoiceRef: optionalRef,
  packingListRef: optionalRef,
  billOfLadingRef: optionalRef,
  containerNumber: optionalRef,
  transportMode: z.enum(TRANSPORT_MODES).default("SEA"),
  departurePort: z.string().trim().max(120).nullable().optional(),
  arrivalPort: z.string().trim().max(120).nullable().optional(),
  currency: z.enum(CURRENCIES).default("USD"),
  exchangeRate: rateSchema.optional(),
  allocationMethod: z.enum(LANDED_COST_ALLOCATION_METHODS).optional(),
  notes: optionalNotes,
};

export const createImportShipmentSchema = z.object({
  ...shipmentFields,
  /** Absentes quand le dossier est issu d'une commande : les lignes en sont reprises. */
  items: z.array(importShipmentItemSchema).max(200).optional(),
});
export type CreateImportShipmentInput = z.infer<typeof createImportShipmentSchema>;

export const updateImportShipmentSchema = partialUpdate(z.object({ ...shipmentFields, items: z.array(importShipmentItemSchema).min(1).max(200) }));
export type UpdateImportShipmentInput = z.infer<typeof updateImportShipmentSchema>;

export const advanceImportShipmentSchema = z.object({
  status: z.enum(IMPORT_SHIPMENT_STATUSES),
  date: dateOnlySchema.optional(),
  reason: z.string().trim().max(500).optional(),
});
export type AdvanceImportShipmentInput = z.infer<typeof advanceImportShipmentSchema>;

export const landedCostSchema = z.object({
  costType: z.enum(LANDED_COST_TYPES),
  description: z.string().trim().max(200).nullable().optional(),
  currency: z.enum(CURRENCIES).default("XAF"),
  exchangeRate: rateSchema.optional(),
  amountOriginal: nonNegativeMoneySchema,
  invoiceRef: optionalRef,
  supplierName: z.string().trim().max(160).nullable().optional(),
});
export type LandedCostInput = z.infer<typeof landedCostSchema>;

export const allocateLandedCostsSchema = z.object({ allocationMethod: z.enum(LANDED_COST_ALLOCATION_METHODS).optional() });
export type AllocateLandedCostsInput = z.infer<typeof allocateLandedCostsSchema>;

/** Métadonnées d'un document d'importation ; le fichier arrive en multipart. */
export const importDocumentSchema = z.object({
  type: z.enum(IMPORT_DOCUMENT_TYPES),
  title: z.string().trim().min(2, "Titre requis").max(160),
  reference: optionalRef,
  notes: optionalNotes,
});
export type ImportDocumentInput = z.infer<typeof importDocumentSchema>;

export const listImportShipmentsSchema = paginationSchema.extend({
  status: z.enum(IMPORT_SHIPMENT_STATUSES).optional(),
  supplierId: uuidSchema.optional(),
});
export type ListImportShipmentsQuery = z.infer<typeof listImportShipmentsSchema>;

export const importChildParamsSchema = z.object({ id: uuidSchema, childId: uuidSchema });

// --- Retours fournisseurs (§22) ----------------------------------------------------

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
  status: z.enum(PURCHASE_RETURN_STATUSES).optional(),
  supplierId: uuidSchema.optional(),
  warehouseId: uuidSchema.optional(),
});
export type ListPurchaseReturnsQuery = z.infer<typeof listPurchaseReturnsSchema>;

// --- Taux de change (§44) ----------------------------------------------------------

export const createExchangeRateSchema = z.object({
  currency: z.enum(CURRENCIES),
  rate: rateSchema,
  validFrom: dateOnlySchema,
  source: z.string().trim().max(120).nullable().optional(),
});
export type CreateExchangeRateInput = z.infer<typeof createExchangeRateSchema>;

export const listExchangeRatesSchema = z.object({
  currency: z.enum(CURRENCIES).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});
export type ListExchangeRatesQuery = z.infer<typeof listExchangeRatesSchema>;
