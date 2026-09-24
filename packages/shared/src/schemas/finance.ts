import { z } from "zod";
import { EXPENSE_STATUSES, PAYMENT_DIRECTIONS, PAYMENT_METHOD_KINDS, PAYMENT_STATUSES, SUPPLIER_INVOICE_STATUSES } from "../constants/statuses.js";
import { CURRENCIES } from "../utils/money.js";
import {
  booleanQuery,
  codeSchema,
  dateOnlySchema,
  dateRangeSchema,
  nonNegativeMoneySchema,
  paginationSchema,
  partialUpdate,
  percentSchema,
  positiveMoneySchema,
  rateSchema,
  uuidSchema,
} from "./common.js";

/**
 * Finance : caisses et banques, modes de paiement, encaissements des ventes à
 * crédit, décaissements fournisseurs, créances, dettes et dépenses.
 */

export const CURRENCY_ENUM = z.enum(CURRENCIES);

/** Types de mouvement de trésorerie, tels que la contrainte SQL les accepte. */
export const TREASURY_MOVEMENT_TYPES = ["SALE", "REFUND", "PAYMENT", "EXPENSE", "TRANSFER", "DEPOSIT", "WITHDRAWAL", "OPENING", "ADJUSTMENT"] as const;
export type TreasuryMovementType = (typeof TREASURY_MOVEMENT_TYPES)[number];

/** Un compte de trésorerie est soit une caisse, soit une banque. */
export const TREASURY_ACCOUNT_KINDS = ["CASH", "BANK"] as const;
export type TreasuryAccountKind = (typeof TREASURY_ACCOUNT_KINDS)[number];

/** Les parties d'un paiement, telles que la contrainte SQL les accepte. */
export const PAYMENT_PARTY_TYPES = ["CUSTOMER", "SUPPLIER", "OTHER"] as const;
export type PaymentPartyType = (typeof PAYMENT_PARTY_TYPES)[number];

const reasonText = z.string().trim().min(3, "Un motif d'au moins 3 caractères est requis").max(500);
const optionalNotes = z.string().trim().max(2000).nullable().optional();
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const label = (max = 120) => z.string().trim().min(2).max(max);

/** Annulation, rejet, refus : toujours motivés. */
export const financeReasonSchema = z.object({ reason: reasonText });
export type FinanceReasonInput = z.infer<typeof financeReasonSchema>;

export const exportFormatSchema = z.enum(["csv", "xlsx", "pdf"]).default("xlsx");

// --- Comptes de trésorerie -------------------------------------------------

export const createCashAccountSchema = z.object({
  code: codeSchema,
  name: label(),
  currency: CURRENCY_ENUM.default("XAF"),
  /** Solde d'ouverture : écrit une fois, en mouvement OPENING. */
  openingBalance: nonNegativeMoneySchema.default("0.00"),
  status: z.enum(["ACTIVE", "INACTIVE"]).default("ACTIVE"),
});
export type CreateCashAccountInput = z.infer<typeof createCashAccountSchema>;

export const updateCashAccountSchema = partialUpdate(createCashAccountSchema).omit({ openingBalance: true, currency: true });
export type UpdateCashAccountInput = z.infer<typeof updateCashAccountSchema>;

export const createBankAccountSchema = z.object({
  code: codeSchema,
  bankName: label(),
  accountNumber: z.string().trim().min(2).max(60),
  iban: optionalText(40),
  swift: optionalText(20),
  currency: CURRENCY_ENUM.default("XAF"),
  openingBalance: nonNegativeMoneySchema.default("0.00"),
  status: z.enum(["ACTIVE", "INACTIVE"]).default("ACTIVE"),
});
export type CreateBankAccountInput = z.infer<typeof createBankAccountSchema>;

export const updateBankAccountSchema = partialUpdate(createBankAccountSchema).omit({ openingBalance: true, currency: true });
export type UpdateBankAccountInput = z.infer<typeof updateBankAccountSchema>;

export const listTreasuryAccountsSchema = paginationSchema.extend({
  status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
});
export type ListTreasuryAccountsQuery = z.infer<typeof listTreasuryAccountsSchema>;

export const listTreasuryMovementsSchema = paginationSchema.merge(dateRangeSchema).extend({
  movementType: z.enum(TREASURY_MOVEMENT_TYPES).optional(),
  direction: z.enum(PAYMENT_DIRECTIONS).optional(),
  /** true : seulement les mouvements rapprochés ; false : seulement les autres. */
  reconciled: z.enum(["true", "false"]).optional(),
});
export type ListTreasuryMovementsQuery = z.infer<typeof listTreasuryMovementsSchema>;

/** Dépôt (caisse → banque hors transfert) ou retrait, sur un compte donné. */
export const treasuryEntrySchema = z.object({
  amount: positiveMoneySchema,
  movementDate: dateOnlySchema.optional(),
  description: optionalText(300),
  reference: optionalText(80),
});
export type TreasuryEntryInput = z.infer<typeof treasuryEntrySchema>;

/** Transfert caisse → banque, banque → caisse, banque → banque, caisse → caisse. */
export const treasuryTransferSchema = z
  .object({
    fromKind: z.enum(TREASURY_ACCOUNT_KINDS),
    fromId: uuidSchema,
    toKind: z.enum(TREASURY_ACCOUNT_KINDS),
    toId: uuidSchema,
    amount: positiveMoneySchema,
    movementDate: dateOnlySchema.optional(),
    description: optionalText(300),
  })
  .refine((v) => !(v.fromKind === v.toKind && v.fromId === v.toId), { message: "Les deux comptes doivent être différents", path: ["toId"] });
export type TreasuryTransferInput = z.infer<typeof treasuryTransferSchema>;

/** Rapprochement bancaire : les mouvements pointés sur un relevé. */
export const reconcileSchema = z.object({
  statementRef: z.string().trim().min(1).max(80),
  statementDate: dateOnlySchema.optional(),
  /** Solde du relevé : l'écart avec le solde pointé est signalé, jamais corrigé en silence. */
  statementBalance: nonNegativeMoneySchema.optional(),
  movementIds: z.array(uuidSchema).min(1, "Cochez au moins un mouvement").max(500),
});
export type ReconcileInput = z.infer<typeof reconcileSchema>;

// --- Modes de paiement -----------------------------------------------------

export const createPaymentMethodSchema = z.object({
  code: codeSchema,
  name: label(),
  kind: z.enum(PAYMENT_METHOD_KINDS),
  /** Mobile Money, carte… : le fournisseur est une donnée, pas du code. */
  providerName: optionalText(80),
  providerConfig: z.record(z.string(), z.unknown()).nullable().optional(),
  requiresReference: z.boolean().default(false),
  /** Proposé au comptoir. */
  availableAtPos: z.boolean().default(true),
  sortOrder: z.coerce.number().int().min(0).max(999).default(0),
  feePercent: percentSchema.default("0"),
  cashAccountId: uuidSchema.nullable().optional(),
  bankAccountId: uuidSchema.nullable().optional(),
  status: z.enum(["ACTIVE", "INACTIVE"]).default("ACTIVE"),
});
export type CreatePaymentMethodInput = z.infer<typeof createPaymentMethodSchema>;

export const updatePaymentMethodSchema = partialUpdate(createPaymentMethodSchema);
export type UpdatePaymentMethodInput = z.infer<typeof updatePaymentMethodSchema>;

export const listPaymentMethodsSchema = paginationSchema.extend({
  kind: z.enum(PAYMENT_METHOD_KINDS).optional(),
  status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
});
export type ListPaymentMethodsQuery = z.infer<typeof listPaymentMethodsSchema>;

// --- Paiements -------------------------------------------------------------

/** Imputation d'un encaissement sur une vente à crédit. */
export const saleAllocationSchema = z.object({ saleId: uuidSchema, amount: positiveMoneySchema });
export type SaleAllocationInput = z.infer<typeof saleAllocationSchema>;

export const supplierInvoiceAllocationSchema = z.object({ supplierInvoiceId: uuidSchema, amount: positiveMoneySchema });
export type SupplierInvoiceAllocationInput = z.infer<typeof supplierInvoiceAllocationSchema>;

const paymentBase = {
  paymentMethodId: uuidSchema,
  /** Absent : déduit du mode de paiement quand celui-ci porte un compte. */
  cashAccountId: uuidSchema.nullable().optional(),
  bankAccountId: uuidSchema.nullable().optional(),
  currency: CURRENCY_ENUM.default("XAF"),
  /** Absent : le dernier taux enregistré dont `validFrom` ne dépasse pas la date. */
  exchangeRate: rateSchema.optional(),
  amount: positiveMoneySchema,
  paidAt: dateOnlySchema.optional(),
  reference: optionalText(80),
  notes: optionalNotes,
};

/** Encaissement client : imputations sur les ventes à crédit ouvertes du client. */
export const createCustomerPaymentSchema = z.object({
  ...paymentBase,
  customerId: uuidSchema,
  allocations: z.array(saleAllocationSchema).max(100).default([]),
});
export type CreateCustomerPaymentInput = z.infer<typeof createCustomerPaymentSchema>;

/** Décaissement fournisseur : imputations sur les factures fournisseurs ouvertes. */
export const createSupplierPaymentSchema = z.object({
  ...paymentBase,
  supplierId: uuidSchema,
  allocations: z.array(supplierInvoiceAllocationSchema).max(100).default([]),
});
export type CreateSupplierPaymentInput = z.infer<typeof createSupplierPaymentSchema>;

/** Imputer plus tard la part non imputée d'un paiement (avance). */
export const allocatePaymentSchema = z.object({
  allocations: z
    .array(
      z
        .object({
          saleId: uuidSchema.optional(),
          supplierInvoiceId: uuidSchema.optional(),
          amount: positiveMoneySchema,
        })
        .refine((v) => Boolean(v.saleId) !== Boolean(v.supplierInvoiceId), { message: "Une imputation vise une vente à crédit ou une facture fournisseur" }),
    )
    .min(1, "Au moins une imputation est requise")
    .max(100),
});
export type AllocatePaymentInput = z.infer<typeof allocatePaymentSchema>;

export const listPaymentsSchema = paginationSchema.merge(dateRangeSchema).extend({
  direction: z.enum(PAYMENT_DIRECTIONS).optional(),
  partyType: z.enum(PAYMENT_PARTY_TYPES).optional(),
  customerId: uuidSchema.optional(),
  supplierId: uuidSchema.optional(),
  paymentMethodId: uuidSchema.optional(),
  status: z.enum(PAYMENT_STATUSES).optional(),
  cashAccountId: uuidSchema.optional(),
  bankAccountId: uuidSchema.optional(),
});
export type ListPaymentsQuery = z.infer<typeof listPaymentsSchema>;

export const exportPaymentsSchema = listPaymentsSchema.extend({ format: exportFormatSchema });
export type ExportPaymentsQuery = z.infer<typeof exportPaymentsSchema>;

// --- Créances clients (ventes à crédit) ------------------------------------------------------

export const listReceivablesSchema = paginationSchema.extend({
  customerId: uuidSchema.optional(),
  /** Ne garder que les clients porteurs d'un échu. */
  overdueOnly: booleanQuery(false),
});
export type ListReceivablesQuery = z.infer<typeof listReceivablesSchema>;

export const agingSchema = z.object({
  asOf: dateOnlySchema.optional(),
  customerId: uuidSchema.optional(),
  supplierId: uuidSchema.optional(),
});
export type AgingQuery = z.infer<typeof agingSchema>;

/** État de compte : solde initial, mouvements de la période, solde final. */
export const statementSchema = z.object({
  from: dateOnlySchema.optional(),
  to: dateOnlySchema.optional(),
});
export type StatementQuery = z.infer<typeof statementSchema>;

export const overdueInvoicesSchema = paginationSchema.extend({
  customerId: uuidSchema.optional(),
  minDaysLate: z.coerce.number().int().min(0).max(3650).default(0),
});
export type OverdueInvoicesQuery = z.infer<typeof overdueInvoicesSchema>;

// --- Dettes fournisseurs ---------------------------------------------------

export const listPayablesSchema = paginationSchema.extend({
  supplierId: uuidSchema.optional(),
  overdueOnly: booleanQuery(false),
});
export type ListPayablesQuery = z.infer<typeof listPayablesSchema>;

export const dueScheduleSchema = z.object({
  days: z.coerce.number().int().min(1).max(365).default(30),
  supplierId: uuidSchema.optional(),
});
export type DueScheduleQuery = z.infer<typeof dueScheduleSchema>;

/** Saisie manuelle d'une facture fournisseur, hors réception. */
export const createSupplierInvoiceSchema = z
  .object({
    supplierId: uuidSchema,
    supplierInvoiceNumber: optionalText(80),
    purchaseOrderId: uuidSchema.nullable().optional(),
    issueDate: dateOnlySchema,
    dueDate: dateOnlySchema,
    currency: CURRENCY_ENUM.default("XAF"),
    exchangeRate: rateSchema.optional(),
    subtotal: nonNegativeMoneySchema,
    taxTotal: nonNegativeMoneySchema.default("0.00"),
    notes: optionalNotes,
  })
  .refine((v) => v.dueDate >= v.issueDate, { message: "L'échéance doit suivre la date d'émission", path: ["dueDate"] })
  .refine((v) => Number(v.subtotal) + Number(v.taxTotal) > 0, { message: "Le total doit être positif", path: ["subtotal"] });
export type CreateSupplierInvoiceInput = z.infer<typeof createSupplierInvoiceSchema>;

export const updateSupplierInvoiceSchema = z.object({
  supplierInvoiceNumber: optionalText(80),
  issueDate: dateOnlySchema.optional(),
  dueDate: dateOnlySchema.optional(),
  exchangeRate: rateSchema.optional(),
  subtotal: nonNegativeMoneySchema.optional(),
  taxTotal: nonNegativeMoneySchema.optional(),
  notes: optionalNotes,
});
export type UpdateSupplierInvoiceInput = z.infer<typeof updateSupplierInvoiceSchema>;

export const listSupplierInvoicesSchema = paginationSchema.merge(dateRangeSchema).extend({
  supplierId: uuidSchema.optional(),
  status: z.enum(SUPPLIER_INVOICE_STATUSES).optional(),
  unpaidOnly: booleanQuery(false),
});
export type ListSupplierInvoicesQuery = z.infer<typeof listSupplierInvoicesSchema>;

// --- Dépenses --------------------------------------------------------------

export const createExpenseCategorySchema = z.object({
  code: codeSchema,
  name: label(),
  status: z.enum(["ACTIVE", "INACTIVE"]).default("ACTIVE"),
});
export type CreateExpenseCategoryInput = z.infer<typeof createExpenseCategorySchema>;

export const updateExpenseCategorySchema = partialUpdate(createExpenseCategorySchema);
export type UpdateExpenseCategoryInput = z.infer<typeof updateExpenseCategorySchema>;

export const createExpenseSchema = z.object({
  branchId: uuidSchema.nullable().optional(),
  categoryId: uuidSchema.nullable().optional(),
  supplierId: uuidSchema.nullable().optional(),
  description: z.string().trim().min(2).max(300),
  expenseDate: dateOnlySchema.optional(),
  currency: CURRENCY_ENUM.default("XAF"),
  exchangeRate: rateSchema.optional(),
  amount: positiveMoneySchema,
  notes: optionalNotes,
});
export type CreateExpenseInput = z.infer<typeof createExpenseSchema>;

export const updateExpenseSchema = partialUpdate(createExpenseSchema);
export type UpdateExpenseInput = z.infer<typeof updateExpenseSchema>;

/**
 * Le même formulaire quand il arrive en multipart avec son justificatif : tout
 * y est chaîne, et un champ vide veut dire « absent », pas « chaîne vide ».
 */
const blankToUndefined = <T extends z.ZodType>(schema: T) => z.preprocess((value) => (value === "" ? undefined : value), schema);

export const multipartExpenseSchema = z.object({
  branchId: blankToUndefined(uuidSchema.optional()),
  categoryId: blankToUndefined(uuidSchema.optional()),
  supplierId: blankToUndefined(uuidSchema.optional()),
  description: z.string().trim().min(2).max(300),
  expenseDate: blankToUndefined(dateOnlySchema.optional()),
  currency: CURRENCY_ENUM.default("XAF"),
  exchangeRate: blankToUndefined(rateSchema.optional()),
  amount: positiveMoneySchema,
  notes: blankToUndefined(z.string().trim().max(2000).optional()),
});
export type MultipartExpenseInput = z.infer<typeof multipartExpenseSchema>;

export const payExpenseSchema = z.object({
  paymentMethodId: uuidSchema,
  cashAccountId: uuidSchema.nullable().optional(),
  bankAccountId: uuidSchema.nullable().optional(),
  paidAt: dateOnlySchema.optional(),
  reference: optionalText(80),
});
export type PayExpenseInput = z.infer<typeof payExpenseSchema>;

export const listExpensesSchema = paginationSchema.merge(dateRangeSchema).extend({
  status: z.enum(EXPENSE_STATUSES).optional(),
  branchId: uuidSchema.optional(),
  categoryId: uuidSchema.optional(),
  supplierId: uuidSchema.optional(),
});
export type ListExpensesQuery = z.infer<typeof listExpensesSchema>;
