import { z } from "zod";
import { CUSTOMER_RETURN_STATUSES, PRESCRIPTION_STATUSES, RETURN_CONDITIONS, SALE_PAYMENT_STATUSES, SALE_STATUSES } from "../constants/statuses.js";
import { booleanQuery, codeSchema, dateOnlySchema, dateRangeSchema, nonNegativeMoneySchema, paginationSchema, percentSchema, positiveMoneySchema, positiveQuantitySchema, uuidSchema } from "./common.js";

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

// --- Ordonnances ---------------------------------------------------------------

export const prescriptionItemSchema = z.object({
  /** Le produit du catalogue quand il est connu ; sinon le libellé prescrit seul. */
  productId: uuidSchema.nullish(),
  medicationName: z.string().trim().min(2).max(160).optional(),
  dosage: z.string().trim().max(80).nullish(),
  frequency: z.string().trim().max(160).nullish(),
  durationDays: z.coerce.number().int().min(1).max(3650).nullish(),
  quantityPrescribed: positiveQuantitySchema,
  instructions: z.string().trim().max(500).nullish(),
});
export type PrescriptionItemInput = z.infer<typeof prescriptionItemSchema>;

const prescriptionFields = {
  customerId: uuidSchema.nullish(),
  patientName: z.string().trim().min(2).max(120).optional(),
  patientPhone: z.string().trim().max(40).nullish(),
  patientBirthDate: dateOnlySchema.nullish(),
  doctorName: z.string().trim().min(2).max(120),
  doctorLicenseNumber: z.string().trim().max(60).nullish(),
  doctorPhone: z.string().trim().max(40).nullish(),
  facility: z.string().trim().max(160).nullish(),
  prescribedAt: dateOnlySchema,
  validUntil: dateOnlySchema.nullish(),
  notes: z.string().trim().max(1000).nullish(),
  items: z.array(prescriptionItemSchema).min(1, "Au moins une ligne").max(50),
};

const prescriptionRefinements = <T extends { customerId?: string | null; patientName?: string; prescribedAt: string; validUntil?: string | null; items: PrescriptionItemInput[] }>(schema: z.ZodType<T>) =>
  schema
    .refine((v) => Boolean(v.customerId) || Boolean(v.patientName), { message: "Indiquez le patient ou un client", path: ["patientName"] })
    .refine((v) => !v.validUntil || v.validUntil >= v.prescribedAt, { message: "La validité précède la prescription", path: ["validUntil"] })
    .refine((v) => v.items.every((i) => Boolean(i.productId) || Boolean(i.medicationName)), { message: "Chaque ligne nomme un médicament", path: ["items"] });

export const createPrescriptionSchema = prescriptionRefinements(z.object({ branchId: uuidSchema.optional(), ...prescriptionFields }));
export type CreatePrescriptionInput = z.infer<typeof createPrescriptionSchema>;

export const updatePrescriptionSchema = prescriptionRefinements(z.object(prescriptionFields));
export type UpdatePrescriptionInput = z.infer<typeof updatePrescriptionSchema>;

export const listPrescriptionsSchema = paginationSchema.merge(dateRangeSchema).extend({
  branchId: uuidSchema.optional(),
  customerId: uuidSchema.optional(),
  status: z.enum(PRESCRIPTION_STATUSES).optional(),
  /** Seulement ce qui peut encore se délivrer aujourd'hui (ouverte ou partielle, non expirée). */
  dispensable: booleanQuery(false),
});
export type ListPrescriptionsQuery = z.infer<typeof listPrescriptionsSchema>;

export const cancelPrescriptionSchema = z.object({ reason: z.string().trim().min(3).max(500) });
export type CancelPrescriptionInput = z.infer<typeof cancelPrescriptionSchema>;

// --- Retours clients ---------------------------------------------------------

export const customerReturnLineSchema = z.object({
  /** Le lot servi par la vente d'origine : c'est lui qui revient. */
  saleItemBatchId: uuidSchema,
  quantity: positiveQuantitySchema,
  condition: z.enum(RETURN_CONDITIONS).default("RESALABLE"),
  reason: z.string().trim().max(300).nullish(),
});
export type CustomerReturnLineInput = z.infer<typeof customerReturnLineSchema>;

export const createCustomerReturnSchema = z
  .object({
    saleId: uuidSchema,
    reason: z.string().trim().min(3).max(500),
    notes: z.string().trim().max(1000).nullish(),
    items: z.array(customerReturnLineSchema).min(1, "Au moins une ligne").max(200),
  })
  .refine((v) => new Set(v.items.map((i) => i.saleItemBatchId)).size === v.items.length, { message: "Un lot apparaît deux fois", path: ["items"] });
export type CreateCustomerReturnInput = z.infer<typeof createCustomerReturnSchema>;

export const approveCustomerReturnSchema = z.object({
  /** Obligatoire quand le retour dépasse ce que le client doit encore : il faut rendre de l'argent. */
  refundMethodId: uuidSchema.nullish(),
});
export type ApproveCustomerReturnInput = z.infer<typeof approveCustomerReturnSchema>;

export const listCustomerReturnsSchema = paginationSchema.merge(dateRangeSchema).extend({
  branchId: uuidSchema.optional(),
  saleId: uuidSchema.optional(),
  customerId: uuidSchema.optional(),
  status: z.enum(CUSTOMER_RETURN_STATUSES).optional(),
});
export type ListCustomerReturnsQuery = z.infer<typeof listCustomerReturnsSchema>;

export const customerReturnReasonSchema = z.object({ reason: z.string().trim().min(3).max(500) });
export type CustomerReturnReasonInput = z.infer<typeof customerReturnReasonSchema>;
