import { z } from "zod";
import { CURRENCIES } from "../utils/money.js";
import { codeSchema, emailSchema, paginationSchema, phoneSchema } from "./common.js";

/** Fiche de la pharmacie, modifiable par son administrateur. */
export const updateCompanySchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  legalName: z.string().trim().max(160).nullable().optional(),
  currency: z.enum(CURRENCIES).optional(),
  timezone: z.string().trim().max(60).optional(),
  locale: z.enum(["fr", "en"]).optional(),
  address: z.string().trim().max(400).nullable().optional(),
  city: z.string().trim().max(80).nullable().optional(),
  country: z.string().trim().max(80).nullable().optional(),
  phone: phoneSchema.nullable().optional(),
  email: emailSchema.nullable().optional(),
  website: z.string().trim().max(160).nullable().optional(),
  taxNumber: z.string().trim().max(60).nullable().optional(),
  registrationNumber: z.string().trim().max(60).nullable().optional(),
  licenseNumber: z.string().trim().max(60).nullable().optional(),
  receiptHeader: z.string().trim().max(500).nullable().optional(),
  receiptFooter: z.string().trim().max(500).nullable().optional(),
  invoiceHeader: z.string().trim().max(1000).nullable().optional(),
  invoiceFooter: z.string().trim().max(1000).nullable().optional(),
});
export type UpdateCompanyInput = z.infer<typeof updateCompanySchema>;

const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Heure HH:MM");
/** Horaires d'ouverture : un créneau [ouverture, fermeture] par jour ouvert. */
export const businessHoursSchema = z
  .object({
    mon: z.tuple([timeSchema, timeSchema]).optional(),
    tue: z.tuple([timeSchema, timeSchema]).optional(),
    wed: z.tuple([timeSchema, timeSchema]).optional(),
    thu: z.tuple([timeSchema, timeSchema]).optional(),
    fri: z.tuple([timeSchema, timeSchema]).optional(),
    sat: z.tuple([timeSchema, timeSchema]).optional(),
    sun: z.tuple([timeSchema, timeSchema]).optional(),
  })
  .strict();
export type BusinessHours = z.infer<typeof businessHoursSchema>;

export const createBranchSchema = z.object({
  code: codeSchema.transform((v) => v.toUpperCase()),
  name: z.string().trim().min(2).max(120),
  address: z.string().trim().max(400).optional(),
  city: z.string().trim().max(80).optional(),
  phone: phoneSchema.optional(),
  email: emailSchema.optional(),
  businessHours: businessHoursSchema.nullable().optional(),
  isMain: z.boolean().default(false),
});
export type CreateBranchInput = z.infer<typeof createBranchSchema>;

// Écrit à la main plutôt que par .partial() : en zod 4, .partial() conserve les
// .default(), et isMain retomberait à false à chaque modification sans le champ.
export const updateBranchSchema = z.object({
  code: codeSchema.transform((v) => v.toUpperCase()).optional(),
  name: z.string().trim().min(2).max(120).optional(),
  address: z.string().trim().max(400).nullable().optional(),
  city: z.string().trim().max(80).nullable().optional(),
  phone: phoneSchema.nullable().optional(),
  email: emailSchema.nullable().optional(),
  businessHours: businessHoursSchema.nullable().optional(),
  isMain: z.boolean().optional(),
  status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
});
export type UpdateBranchInput = z.infer<typeof updateBranchSchema>;

export const listBranchesSchema = paginationSchema.extend({
  status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
});
