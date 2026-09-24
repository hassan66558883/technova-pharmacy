import { z } from "zod";
import { SALE_PAYMENT_STATUSES, SALE_STATUSES } from "../constants/statuses.js";
import { booleanQuery, codeSchema, dateRangeSchema, nonNegativeMoneySchema, paginationSchema, percentSchema, positiveMoneySchema, positiveQuantitySchema, uuidSchema } from "./common.js";

/**
 * Comptoir (§13) : postes de caisse, sessions, ventes. Les montants d'une vente
 * ne viennent jamais du client : il envoie des produits et des quantités, le
 * serveur fixe prix, remises plafonnées, taxe, lots FEFO et coût.
 */

// --- Postes de caisse ---------------------------------------------------------

export const createCashRegisterSchema = z.object({
  branchId: uuidSchema,
  warehouseId: uuidSchema,
  cashAccountId: uuidSchema.nullish(),
  code: codeSchema,
  name: z.string().trim().min(2).max(80),
});
export type CreateCashRegisterInput = z.infer<typeof createCashRegisterSchema>;

export const updateCashRegisterSchema = z.object({
  warehouseId: uuidSchema.optional(),
  cashAccountId: uuidSchema.nullish(),
  name: z.string().trim().min(2).max(80).optional(),
  status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
});
export type UpdateCashRegisterInput = z.infer<typeof updateCashRegisterSchema>;

export const listCashRegistersSchema = z.object({
  branchId: uuidSchema.optional(),
  includeInactive: booleanQuery(false),
});
export type ListCashRegistersQuery = z.infer<typeof listCashRegistersSchema>;

// --- Sessions -----------------------------------------------------------------

export const openPosSessionSchema = z.object({
  registerId: uuidSchema,
  openingFloat: nonNegativeMoneySchema.default("0.00"),
});
export type OpenPosSessionInput = z.infer<typeof openPosSessionSchema>;

export const closePosSessionSchema = z.object({
  countedCash: nonNegativeMoneySchema,
  closingNotes: z.string().trim().max(500).nullish(),
});
export type ClosePosSessionInput = z.infer<typeof closePosSessionSchema>;

export const listPosSessionsSchema = paginationSchema.merge(dateRangeSchema).extend({
  branchId: uuidSchema.optional(),
  registerId: uuidSchema.optional(),
  status: z.enum(["OPEN", "CLOSED"]).optional(),
});
export type ListPosSessionsQuery = z.infer<typeof listPosSessionsSchema>;

// --- Recherche produit au comptoir -------------------------------------------

export const posProductSearchSchema = z.object({
  registerId: uuidSchema,
  q: z.string().trim().min(1).max(120),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type PosProductSearchQuery = z.infer<typeof posProductSearchSchema>;

// --- Ventes -------------------------------------------------------------------

export const saleLineSchema = z.object({
  productId: uuidSchema,
  quantity: positiveQuantitySchema,
  /** Remise de ligne ; absente = remise de base du client. */
  discountPercent: percentSchema.optional(),
  prescriptionItemId: uuidSchema.optional(),
});
export type SaleLineInput = z.infer<typeof saleLineSchema>;

export const salePaymentSchema = z.object({
  paymentMethodId: uuidSchema,
  amount: positiveMoneySchema,
  reference: z.string().trim().max(120).nullish(),
});
export type SalePaymentInput = z.infer<typeof salePaymentSchema>;

export const createSaleSchema = z
  .object({
    registerId: uuidSchema,
    customerId: uuidSchema.nullish(),
    walkInName: z.string().trim().max(120).nullish(),
    prescriptionId: uuidSchema.nullish(),
    items: z.array(saleLineSchema).min(1, "Au moins une ligne").max(200),
    payments: z.array(salePaymentSchema).max(10).default([]),
    /** Espèces remises par le client ; la monnaie en découle. */
    amountTendered: nonNegativeMoneySchema.optional(),
    /** Attribuer tout de suite une facture (FAC-…). */
    withInvoice: z.boolean().default(false),
    notes: z.string().trim().max(500).nullish(),
  })
  .refine((v) => new Set(v.items.map((i) => `${i.productId}:${i.prescriptionItemId ?? ""}`)).size === v.items.length, {
    message: "Un produit apparaît deux fois : regroupez les quantités",
    path: ["items"],
  });
export type CreateSaleInput = z.infer<typeof createSaleSchema>;

export const listSalesSchema = paginationSchema.merge(dateRangeSchema).extend({
  branchId: uuidSchema.optional(),
  sessionId: uuidSchema.optional(),
  customerId: uuidSchema.optional(),
  soldById: uuidSchema.optional(),
  status: z.enum(SALE_STATUSES).optional(),
  paymentStatus: z.enum(SALE_PAYMENT_STATUSES).optional(),
});
export type ListSalesQuery = z.infer<typeof listSalesSchema>;

export const cancelSaleSchema = z.object({ reason: z.string().trim().min(3).max(500) });
export type CancelSaleInput = z.infer<typeof cancelSaleSchema>;
