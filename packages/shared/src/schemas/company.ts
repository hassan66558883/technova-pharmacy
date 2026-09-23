import { z } from "zod";
import { CURRENCIES } from "../utils/money.js";
import { codeSchema, emailSchema, paginationSchema, phoneSchema } from "./common.js";

export const updateCompanySchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  legalName: z.string().trim().max(160).nullable().optional(),
  code: z.string().trim().min(2).max(6).regex(/^[A-Z0-9]+$/, "Lettres majuscules et chiffres").optional(),
  currency: z.enum(CURRENCIES).optional(),
  timezone: z.string().trim().max(60).optional(),
  address: z.string().trim().max(400).nullable().optional(),
  city: z.string().trim().max(80).nullable().optional(),
  country: z.string().trim().max(80).nullable().optional(),
  phone: phoneSchema.nullable().optional(),
  email: emailSchema.nullable().optional(),
  website: z.string().trim().max(160).nullable().optional(),
  taxNumber: z.string().trim().max(60).nullable().optional(),
  registrationNumber: z.string().trim().max(60).nullable().optional(),
  licenseNumber: z.string().trim().max(60).nullable().optional(),
});
export type UpdateCompanyInput = z.infer<typeof updateCompanySchema>;

export const createBranchSchema = z.object({
  code: codeSchema.transform((v) => v.toUpperCase()),
  name: z.string().trim().min(2).max(120),
  address: z.string().trim().max(400).optional(),
  city: z.string().trim().max(80).optional(),
  phone: phoneSchema.optional(),
  email: emailSchema.optional(),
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
  isMain: z.boolean().optional(),
  status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
});
export type UpdateBranchInput = z.infer<typeof updateBranchSchema>;

export const listBranchesSchema = paginationSchema.extend({
  status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
});
