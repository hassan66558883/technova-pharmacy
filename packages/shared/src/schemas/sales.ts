import { z } from "zod";
import { CREDIT_NOTE_STATUSES, CUSTOMER_TYPES, INVOICE_STATUSES, RETURN_STATUSES, SALES_ORDER_STATUSES, SALES_QUOTATION_STATUSES } from "../constants/statuses.js";
import { booleanQuery, codeSchema, dateOnlySchema, dateRangeSchema, nonNegativeMoneySchema, paginationSchema, percentSchema, positiveQuantitySchema, quantitySchema, uuidSchema,
  partialUpdate,
} from "./common.js";

/**
 * Ventes (§19, §22, §36, §37) : tarification, devis, commandes, factures,
 * avoirs et retours clients.
 */

export const PAYMENT_MODES = ["CASH", "CREDIT"] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];

export const PROMOTION_DISCOUNT_TYPES = ["PERCENT", "AMOUNT"] as const;
export type PromotionDiscountType = (typeof PROMOTION_DISCOUNT_TYPES)[number];

export const RETURN_CONDITIONS = ["GOOD", "DAMAGED", "EXPIRED"] as const;
export type ReturnCondition = (typeof RETURN_CONDITIONS)[number];

export const RETURN_QC_RESULTS = ["PENDING", "RELEASED", "BLOCKED"] as const;
export type ReturnQcResult = (typeof RETURN_QC_RESULTS)[number];

export const CREDIT_CHECK_STATUSES = ["NOT_REQUIRED", "PENDING", "APPROVED", "REJECTED"] as const;

const reasonText = z.string().trim().min(3, "Un motif d'au moins 3 caractères est requis").max(500);
const optionalNotes = z.string().trim().max(2000).nullable().optional();
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();

/** Annulation, rejet, refus : toujours motivés. */
export const salesReasonSchema = z.object({ reason: reasonText });
export type SalesReasonInput = z.infer<typeof salesReasonSchema>;

// --- Tarification ----------------------------------------------------------------

export const priceListItemSchema = z.object({
  productId: uuidSchema,
  unitPrice: nonNegativeMoneySchema,
  minQuantity: quantitySchema.default("0"),
});
export type PriceListItemInput = z.infer<typeof priceListItemSchema>;

export const createPriceListSchema = z.object({
  code: codeSchema,
  name: z.string().trim().min(2).max(120),
  currency: z.enum(["XAF", "USD", "EUR", "CNY"]).default("XAF"),
  status: z.enum(["ACTIVE", "INACTIVE"]).default("ACTIVE"),
  items: z.array(priceListItemSchema).max(2000).default([]),
});
export type CreatePriceListInput = z.infer<typeof createPriceListSchema>;

/** `items` absent : lignes inchangées ; présent : remplace toutes les lignes. */
export const updatePriceListSchema = partialUpdate(createPriceListSchema);
export type UpdatePriceListInput = z.infer<typeof updatePriceListSchema>;

export const listPriceListsSchema = paginationSchema.extend({ status: z.enum(["ACTIVE", "INACTIVE"]).optional() });
export type ListPriceListsQuery = z.infer<typeof listPriceListsSchema>;

export const createPromotionSchema = z
  .object({
    code: codeSchema,
    name: z.string().trim().min(2).max(120),
    discountType: z.enum(PROMOTION_DISCOUNT_TYPES).default("PERCENT"),
    value: nonNegativeMoneySchema,
    productId: uuidSchema.nullable().optional(),
    categoryId: uuidSchema.nullable().optional(),
    customerType: z.enum(CUSTOMER_TYPES).nullable().optional(),
    minQuantity: quantitySchema.default("0"),
    startsAt: dateOnlySchema,
    endsAt: dateOnlySchema,
    status: z.enum(["ACTIVE", "INACTIVE"]).default("ACTIVE"),
  })
  .refine((v) => v.startsAt <= v.endsAt, { message: "La date de fin doit suivre la date de début", path: ["endsAt"] })
  .refine((v) => v.discountType !== "PERCENT" || Number(v.value) <= 100, { message: "Une remise en pourcentage ne dépasse pas 100", path: ["value"] });
export type CreatePromotionInput = z.infer<typeof createPromotionSchema>;

export const updatePromotionSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  discountType: z.enum(PROMOTION_DISCOUNT_TYPES).optional(),
  value: nonNegativeMoneySchema.optional(),
  productId: uuidSchema.nullable().optional(),
  categoryId: uuidSchema.nullable().optional(),
  customerType: z.enum(CUSTOMER_TYPES).nullable().optional(),
  minQuantity: quantitySchema.optional(),
  startsAt: dateOnlySchema.optional(),
  endsAt: dateOnlySchema.optional(),
  status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
});
export type UpdatePromotionInput = z.infer<typeof updatePromotionSchema>;

export const listPromotionsSchema = paginationSchema.extend({
  status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
  /** Seulement celles en cours à cette date. */
  activeOn: dateOnlySchema.optional(),
});
export type ListPromotionsQuery = z.infer<typeof listPromotionsSchema>;

export const simulatePriceSchema = z.object({
  customerId: uuidSchema,
  productId: uuidSchema,
  quantity: positiveQuantitySchema.default("1"),
  date: dateOnlySchema.optional(),
});
export type SimulatePriceInput = z.infer<typeof simulatePriceSchema>;

// --- Lignes de vente (devis, commandes) ----------------------------------------

/** Prix et remise absents : proposés par la tarification ; présents : contrôlés (remise plafonnée). */
export const salesLineSchema = z.object({
  productId: uuidSchema,
  quantity: positiveQuantitySchema,
  unitPrice: nonNegativeMoneySchema.optional(),
  discountPercent: percentSchema.optional(),
  notes: optionalText(500),
});
export type SalesLineInput = z.infer<typeof salesLineSchema>;

const salesLines = z.array(salesLineSchema).min(1, "Au moins une ligne est requise").max(300);

// --- Devis ------------------------------------------------------------------------

export const createQuotationSchema = z.object({
  customerId: uuidSchema,
  validUntil: dateOnlySchema.nullable().optional(),
  notes: optionalNotes,
  terms: optionalNotes,
  items: salesLines,
});
export type CreateQuotationInput = z.infer<typeof createQuotationSchema>;

export const updateQuotationSchema = partialUpdate(createQuotationSchema);
export type UpdateQuotationInput = z.infer<typeof updateQuotationSchema>;

export const convertQuotationSchema = z.object({
  warehouseId: uuidSchema,
  paymentMode: z.enum(PAYMENT_MODES).default("CASH"),
  deliveryAddressId: uuidSchema.nullable().optional(),
  requestedDeliveryAt: dateOnlySchema.nullable().optional(),
  customerReference: optionalText(80),
});
export type ConvertQuotationInput = z.infer<typeof convertQuotationSchema>;

export const listQuotationsSchema = paginationSchema.merge(dateRangeSchema).extend({
  status: z.enum(SALES_QUOTATION_STATUSES).optional(),
  customerId: uuidSchema.optional(),
});
export type ListQuotationsQuery = z.infer<typeof listQuotationsSchema>;

// --- Commandes (§19) --------------------------------------------------------------

export const createSalesOrderSchema = z.object({
  customerId: uuidSchema,
  warehouseId: uuidSchema,
  deliveryAddressId: uuidSchema.nullable().optional(),
  paymentMode: z.enum(PAYMENT_MODES).default("CASH"),
  requestedDeliveryAt: dateOnlySchema.nullable().optional(),
  customerReference: optionalText(80),
  notes: optionalNotes,
  items: salesLines,
});
export type CreateSalesOrderInput = z.infer<typeof createSalesOrderSchema>;

export const updateSalesOrderSchema = partialUpdate(createSalesOrderSchema);
export type UpdateSalesOrderInput = z.infer<typeof updateSalesOrderSchema>;

export const listSalesOrdersSchema = paginationSchema.merge(dateRangeSchema).extend({
  status: z.enum(SALES_ORDER_STATUSES).optional(),
  customerId: uuidSchema.optional(),
  warehouseId: uuidSchema.optional(),
  paymentMode: z.enum(PAYMENT_MODES).optional(),
  /** Seulement les commandes en attente de validation de crédit. */
  pendingCredit: booleanQuery(false),
});
export type ListSalesOrdersQuery = z.infer<typeof listSalesOrdersSchema>;

export const creditDecisionSchema = z.object({ note: optionalText(500) });
export type CreditDecisionInput = z.infer<typeof creditDecisionSchema>;

// --- Factures (§19, §23) ----------------------------------------------------------

export const invoiceLineSchema = z.object({
  productId: uuidSchema.nullable().optional(),
  batchId: uuidSchema.nullable().optional(),
  description: z.string().trim().min(1).max(200).optional(),
  quantity: positiveQuantitySchema,
  unitPrice: nonNegativeMoneySchema,
  discountPercent: percentSchema.default("0"),
  taxRatePercent: percentSchema.optional(),
});
export type InvoiceLineInput = z.infer<typeof invoiceLineSchema>;

export const createInvoiceSchema = z.object({
  customerId: uuidSchema,
  paymentMode: z.enum(PAYMENT_MODES).default("CASH"),
  notes: optionalNotes,
  items: z.array(invoiceLineSchema).min(1, "Au moins une ligne est requise").max(300),
});
export type CreateInvoiceInput = z.infer<typeof createInvoiceSchema>;

export const updateInvoiceSchema = z.object({
  paymentMode: z.enum(PAYMENT_MODES).optional(),
  notes: optionalNotes,
  items: z.array(invoiceLineSchema).min(1).max(300).optional(),
});
export type UpdateInvoiceInput = z.infer<typeof updateInvoiceSchema>;

export const invoiceFromOrderSchema = z.object({
  paymentMode: z.enum(PAYMENT_MODES).optional(),
  notes: optionalNotes,
});
export type InvoiceFromOrderInput = z.infer<typeof invoiceFromOrderSchema>;

export const issueInvoiceSchema = z.object({
  /** Vente comptant sans livraison : la facture sort elle-même le stock réservé. */
  deductStock: z.boolean().default(false),
  /**
   * Date d'émission à utiliser à la place du jour courant : reprise
   * d'antériorité (factures papier antérieures à la mise en service), saisie
   * différée, jeu de démonstration. Jamais dans le futur ; l'échéance et
   * l'écriture comptable en découlent.
   */
  issueDate: dateOnlySchema.optional(),
});
export type IssueInvoiceInput = z.infer<typeof issueInvoiceSchema>;

export const listInvoicesSchema = paginationSchema.merge(dateRangeSchema).extend({
  status: z.enum(INVOICE_STATUSES).optional(),
  customerId: uuidSchema.optional(),
  salesOrderId: uuidSchema.optional(),
  paymentMode: z.enum(PAYMENT_MODES).optional(),
  /** Échues : statut OVERDUE, ou échéance dépassée et impayée. */
  overdueOnly: booleanQuery(false),
  /** Impayées : ISSUED, PARTIALLY_PAID, OVERDUE. */
  unpaidOnly: booleanQuery(false),
});
export type ListInvoicesQuery = z.infer<typeof listInvoicesSchema>;

// --- Avoirs -----------------------------------------------------------------------

export const creditNoteLineSchema = z.object({
  productId: uuidSchema.nullable().optional(),
  description: z.string().trim().min(1).max(200),
  quantity: positiveQuantitySchema.default("1"),
  unitPrice: nonNegativeMoneySchema,
});
export type CreditNoteLineInput = z.infer<typeof creditNoteLineSchema>;

export const createCreditNoteSchema = z.object({
  customerId: uuidSchema,
  invoiceId: uuidSchema.nullable().optional(),
  reason: reasonText,
  notes: optionalNotes,
  items: z.array(creditNoteLineSchema).min(1, "Au moins une ligne est requise").max(300),
});
export type CreateCreditNoteInput = z.infer<typeof createCreditNoteSchema>;

export const applyCreditNoteSchema = z.object({
  /** Absent : la facture liée à l'avoir. */
  invoiceId: uuidSchema.optional(),
  /** Absent : le maximum imputable (reste de l'avoir, solde de la facture). */
  amount: nonNegativeMoneySchema.optional(),
});
export type ApplyCreditNoteInput = z.infer<typeof applyCreditNoteSchema>;

export const listCreditNotesSchema = paginationSchema.merge(dateRangeSchema).extend({
  status: z.enum(CREDIT_NOTE_STATUSES).optional(),
  customerId: uuidSchema.optional(),
  invoiceId: uuidSchema.optional(),
});
export type ListCreditNotesQuery = z.infer<typeof listCreditNotesSchema>;

// --- Retours clients (§22) --------------------------------------------------------

export const salesReturnItemSchema = z.object({
  productId: uuidSchema,
  /** Lot d'origine s'il est connu. */
  batchId: uuidSchema.nullable().optional(),
  quantity: positiveQuantitySchema,
  /** Absent : prix de la facture d'origine, sinon prix de vente du produit. */
  unitPrice: nonNegativeMoneySchema.optional(),
  condition: z.enum(RETURN_CONDITIONS).default("GOOD"),
  notes: optionalText(500),
});
export type SalesReturnItemInput = z.infer<typeof salesReturnItemSchema>;

export const createSalesReturnSchema = z.object({
  customerId: uuidSchema,
  warehouseId: uuidSchema,
  invoiceId: uuidSchema.nullable().optional(),
  salesOrderId: uuidSchema.nullable().optional(),
  deliveryId: uuidSchema.nullable().optional(),
  reason: reasonText,
  notes: optionalNotes,
  items: z.array(salesReturnItemSchema).min(1, "Au moins une ligne est requise").max(300),
});
export type CreateSalesReturnInput = z.infer<typeof createSalesReturnSchema>;

export const receiveSalesReturnSchema = z.object({
  notes: optionalNotes,
  /** Lignes absentes : reçues en totalité, lot `<origine>-RET-<n>`, même expiration que l'origine. */
  items: z
    .array(
      z.object({
        itemId: uuidSchema,
        returnBatchNumber: z.string().trim().min(1).max(60).optional(),
        /** Requis quand la ligne n'a pas de lot d'origine. */
        expiresAt: dateOnlySchema.optional(),
        quantity: positiveQuantitySchema.optional(),
      }),
    )
    .max(300)
    .default([]),
});
export type ReceiveSalesReturnInput = z.infer<typeof receiveSalesReturnSchema>;

export const salesReturnQcSchema = z.object({
  notes: optionalNotes,
  items: z
    .array(
      z.object({
        itemId: uuidSchema,
        result: z.enum(["RELEASED", "BLOCKED"]),
        reason: z.string().trim().max(500).optional(),
      }),
    )
    .min(1, "Au moins une ligne est requise")
    .max(300),
});
export type SalesReturnQcInput = z.infer<typeof salesReturnQcSchema>;

export const listSalesReturnsSchema = paginationSchema.merge(dateRangeSchema).extend({
  status: z.enum(RETURN_STATUSES).optional(),
  customerId: uuidSchema.optional(),
  warehouseId: uuidSchema.optional(),
});
export type ListSalesReturnsQuery = z.infer<typeof listSalesReturnsSchema>;
