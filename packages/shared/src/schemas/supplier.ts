import { z } from "zod";
import { CURRENCIES } from "../utils/money.js";
import { dateOnlySchema, emailSchema, paginationSchema, phoneSchema, partialUpdate } from "./common.js";

/** Fournisseurs (§13) : fiche, contacts, documents. */

export const SUPPLIER_STATUSES = ["ACTIVE", "INACTIVE", "BLOCKED"] as const;
export type SupplierStatus = (typeof SUPPLIER_STATUSES)[number];

export const SUPPLIER_DOCUMENT_TYPES = ["CONTRACT", "LICENSE", "CERTIFICATE", "TAX", "OTHER"] as const;
export type SupplierDocumentType = (typeof SUPPLIER_DOCUMENT_TYPES)[number];

const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();

const supplierFields = {
  name: z.string().trim().min(2, "Nom requis").max(160),
  legalName: optionalText(200),
  country: optionalText(80),
  city: optionalText(80),
  address: optionalText(400),
  contactName: optionalText(120),
  phone: phoneSchema.nullable().optional(),
  email: emailSchema.nullable().optional(),
  website: optionalText(160),
  taxNumber: optionalText(60),
  registrationNumber: optionalText(60),
  paymentTermDays: z.coerce.number().int().min(0).max(365).default(30),
  currency: z.enum(CURRENCIES).default("XAF"),
  bankName: optionalText(120),
  bankAccount: optionalText(60),
  bankIban: optionalText(40),
  bankSwift: optionalText(20),
  contractReference: optionalText(80),
  contractStart: dateOnlySchema.nullable().optional(),
  contractEnd: dateOnlySchema.nullable().optional(),
  rating: z.coerce.number().int().min(1).max(5).nullable().optional(),
  notes: optionalText(2000),
  status: z.enum(SUPPLIER_STATUSES).default("ACTIVE"),
};

const contractDatesOrdered = (v: { contractStart?: string | null; contractEnd?: string | null }) =>
  !v.contractStart || !v.contractEnd || v.contractStart <= v.contractEnd;

export const createSupplierSchema = z
  .object(supplierFields)
  .refine(contractDatesOrdered, { message: "La fin du contrat précède son début", path: ["contractEnd"] });
export type CreateSupplierInput = z.infer<typeof createSupplierSchema>;

export const updateSupplierSchema = partialUpdate(z.object(supplierFields).omit({ status: true }))
  .refine(contractDatesOrdered, { message: "La fin du contrat précède son début", path: ["contractEnd"] });
export type UpdateSupplierInput = z.infer<typeof updateSupplierSchema>;

export const setSupplierStatusSchema = z.object({
  status: z.enum(SUPPLIER_STATUSES),
  reason: z.string().trim().max(500).optional(),
});
export type SetSupplierStatusInput = z.infer<typeof setSupplierStatusSchema>;

export const listSuppliersSchema = paginationSchema.extend({
  status: z.enum(SUPPLIER_STATUSES).optional(),
  country: z.string().trim().max(80).optional(),
  currency: z.enum(CURRENCIES).optional(),
});
export type ListSuppliersQuery = z.infer<typeof listSuppliersSchema>;

export const exportSuppliersSchema = listSuppliersSchema.omit({ page: true, pageSize: true }).extend({
  format: z.enum(["csv", "xlsx", "pdf"]).default("xlsx"),
});
export type ExportSuppliersQuery = z.infer<typeof exportSuppliersSchema>;

export const supplierContactSchema = z.object({
  name: z.string().trim().min(2, "Nom requis").max(120),
  role: optionalText(80),
  phone: phoneSchema.nullable().optional(),
  email: emailSchema.nullable().optional(),
  isPrimary: z.boolean().default(false),
});
export type SupplierContactInput = z.infer<typeof supplierContactSchema>;

export const updateSupplierContactSchema = partialUpdate(supplierContactSchema);
export type UpdateSupplierContactInput = z.infer<typeof updateSupplierContactSchema>;

/** Métadonnées d'un document ; le fichier arrive à côté, en multipart. */
export const supplierDocumentSchema = z.object({
  type: z.enum(SUPPLIER_DOCUMENT_TYPES),
  title: z.string().trim().min(2, "Titre requis").max(160),
  reference: optionalText(80),
  issuedAt: dateOnlySchema.nullable().optional(),
  expiresAt: dateOnlySchema.nullable().optional(),
  notes: optionalText(1000),
});
export type SupplierDocumentInput = z.infer<typeof supplierDocumentSchema>;

export const supplierContactParamsSchema = z.object({ id: z.uuid(), contactId: z.uuid() });
export const supplierDocumentParamsSchema = z.object({ id: z.uuid(), documentId: z.uuid() });
