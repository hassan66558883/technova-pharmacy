import { z } from "zod";
import { JOURNAL_ENTRY_STATUSES } from "../constants/statuses.js";
import { codeSchema, dateOnlySchema, dateRangeSchema, nonNegativeMoneySchema, paginationSchema, partialUpdate, uuidSchema } from "./common.js";

/**
 * Comptabilité (§25) : plan comptable arborescent, journaux, écritures en
 * partie double. Une écriture comptabilisée est immuable — elle s'extourne,
 * elle ne se corrige pas.
 */

export const ACCOUNT_TYPES = ["ASSET", "LIABILITY", "EQUITY", "REVENUE", "EXPENSE"] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

export const JOURNAL_TYPES = ["SALES", "PURCHASES", "CASH", "BANK", "INVENTORY", "GENERAL"] as const;
export type JournalType = (typeof JOURNAL_TYPES)[number];

/** Documents source d'une écriture automatique (§25). */
export const ENTRY_REFERENCE_TYPES = [
  "INVOICE",
  "CREDIT_NOTE",
  "PAYMENT",
  "SUPPLIER_INVOICE",
  "EXPENSE",
  "GOODS_RECEIPT",
  "STOCK_ADJUSTMENT",
  "MANUAL",
] as const;
export type EntryReferenceType = (typeof ENTRY_REFERENCE_TYPES)[number];

const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const accountingReason = z.string().trim().min(3, "Un motif d'au moins 3 caractères est requis").max(500);

export const accountingReasonSchema = z.object({ reason: accountingReason });
export type AccountingReasonInput = z.infer<typeof accountingReasonSchema>;

// --- Plan comptable ---------------------------------------------------------------

export const createAccountSchema = z.object({
  code: codeSchema,
  name: z.string().trim().min(2).max(160),
  nameAr: optionalText(160),
  type: z.enum(ACCOUNT_TYPES),
  parentId: uuidSchema.nullable().optional(),
  /** Compte de regroupement : jamais mouvementé. */
  isHeader: z.boolean().default(false),
  status: z.enum(["ACTIVE", "INACTIVE"]).default("ACTIVE"),
});
export type CreateAccountInput = z.infer<typeof createAccountSchema>;

export const updateAccountSchema = partialUpdate(createAccountSchema);
export type UpdateAccountInput = z.infer<typeof updateAccountSchema>;

export const listAccountsSchema = paginationSchema.extend({
  type: z.enum(ACCOUNT_TYPES).optional(),
  status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
  parentId: uuidSchema.optional(),
});
export type ListAccountsQuery = z.infer<typeof listAccountsSchema>;

// --- Journaux ----------------------------------------------------------------------

export const createJournalSchema = z.object({
  code: codeSchema,
  name: z.string().trim().min(2).max(120),
  type: z.enum(JOURNAL_TYPES),
});
export type CreateJournalInput = z.infer<typeof createJournalSchema>;

export const updateJournalSchema = partialUpdate(createJournalSchema);
export type UpdateJournalInput = z.infer<typeof updateJournalSchema>;

// --- Écritures ---------------------------------------------------------------------

export const journalEntryLineSchema = z
  .object({
    accountId: uuidSchema,
    description: optionalText(300),
    debit: nonNegativeMoneySchema.default("0.00"),
    credit: nonNegativeMoneySchema.default("0.00"),
    partyType: z.enum(["CUSTOMER", "SUPPLIER"]).nullable().optional(),
    partyId: uuidSchema.nullable().optional(),
  })
  .refine((v) => (Number(v.debit) > 0) !== (Number(v.credit) > 0), { message: "Une ligne porte un débit ou un crédit, jamais les deux ni aucun" });
export type JournalEntryLineInput = z.infer<typeof journalEntryLineSchema>;

export const createJournalEntrySchema = z.object({
  journalId: uuidSchema,
  entryDate: dateOnlySchema.optional(),
  description: z.string().trim().min(2).max(300),
  referenceNumber: optionalText(80),
  lines: z.array(journalEntryLineSchema).min(2, "Une écriture porte au moins deux lignes").max(200),
});
export type CreateJournalEntryInput = z.infer<typeof createJournalEntrySchema>;

export const updateJournalEntrySchema = z.object({
  journalId: uuidSchema.optional(),
  entryDate: dateOnlySchema.optional(),
  description: z.string().trim().min(2).max(300).optional(),
  referenceNumber: optionalText(80),
  lines: z.array(journalEntryLineSchema).min(2).max(200).optional(),
});
export type UpdateJournalEntryInput = z.infer<typeof updateJournalEntrySchema>;

export const listJournalEntriesSchema = paginationSchema.merge(dateRangeSchema).extend({
  journalId: uuidSchema.optional(),
  accountId: uuidSchema.optional(),
  status: z.enum(JOURNAL_ENTRY_STATUSES).optional(),
  referenceType: z.enum(ENTRY_REFERENCE_TYPES).optional(),
  referenceId: uuidSchema.optional(),
});
export type ListJournalEntriesQuery = z.infer<typeof listJournalEntriesSchema>;

export const ledgerSchema = paginationSchema.merge(dateRangeSchema).extend({
  accountId: uuidSchema,
});
export type LedgerQuery = z.infer<typeof ledgerSchema>;

export const trialBalanceSchema = dateRangeSchema.extend({
  /** Inclure les comptes sans mouvement sur la période. */
  includeEmpty: z.union([z.boolean(), z.string()]).default(false).transform((v) => (typeof v === "boolean" ? v : ["true", "1", "yes", "on"].includes(v.toLowerCase()))),
});
export type TrialBalanceQuery = z.infer<typeof trialBalanceSchema>;

export const incomeStatementSchema = dateRangeSchema;
export type IncomeStatementQuery = z.infer<typeof incomeStatementSchema>;

export const exportAccountingSchema = dateRangeSchema.extend({
  format: z.enum(["csv", "xlsx", "pdf"]).default("xlsx"),
  journalId: uuidSchema.optional(),
});
export type ExportAccountingQuery = z.infer<typeof exportAccountingSchema>;
