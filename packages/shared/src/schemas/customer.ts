import { z } from "zod";
import { CUSTOMER_TYPES } from "../constants/statuses.js";
import { CURRENCIES } from "../utils/money.js";
import {
  dateOnlySchema,
  emailSchema,
  nonNegativeMoneySchema,
  paginationSchema,
  passwordSchema,
  percentSchema,
  phoneSchema,
  uuidSchema,
  partialUpdate,
} from "./common.js";

/**
 * Clients (§18) : pharmacies, hôpitaux, cliniques, ONG… avec leurs conditions
 * commerciales, leurs contacts et leurs adresses de livraison.
 */

export const CUSTOMER_STATUSES = ["ACTIVE", "INACTIVE", "BLOCKED"] as const;
export type CustomerStatus = (typeof CUSTOMER_STATUSES)[number];

const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();

export const createCustomerSchema = z.object({
  name: z.string().trim().min(2, "Nom requis").max(160),
  legalName: optionalText(200),
  customerType: z.enum(CUSTOMER_TYPES).default("PHARMACY"),
  contactName: optionalText(120),
  phone: phoneSchema.nullable().optional(),
  email: emailSchema.nullable().optional(),
  address: optionalText(400),
  city: optionalText(80),
  country: optionalText(80),
  taxNumber: optionalText(60),
  registrationNumber: optionalText(60),
  licenseNumber: optionalText(60),
  licenseExpiresAt: dateOnlySchema.nullable().optional(),
  creditLimit: nonNegativeMoneySchema.default("0.00"),
  paymentTermDays: z.coerce.number().int().min(0, "Échéance invalide").max(365, "Échéance invalide").default(0),
  discountPercent: percentSchema.default("0.00"),
  currency: z.enum(CURRENCIES).default("XAF"),
  allowCredit: z.boolean().default(false),
  salesRepId: uuidSchema.nullable().optional(),
  notes: optionalText(2000),
  status: z.enum(CUSTOMER_STATUSES).default("ACTIVE"),
});
export type CreateCustomerInput = z.infer<typeof createCustomerSchema>;

/** Le statut ne se modifie que par l'action dédiée (motif, permission de déblocage). */
export const updateCustomerSchema = partialUpdate(createCustomerSchema.omit({ status: true }));
export type UpdateCustomerInput = z.infer<typeof updateCustomerSchema>;

export const setCustomerStatusSchema = z.object({
  status: z.enum(CUSTOMER_STATUSES),
  reason: z.string().trim().max(500).optional(),
});
export type SetCustomerStatusInput = z.infer<typeof setCustomerStatusSchema>;

export const listCustomersSchema = paginationSchema.extend({
  status: z.enum(CUSTOMER_STATUSES).optional(),
  customerType: z.enum(CUSTOMER_TYPES).optional(),
  city: z.string().trim().max(80).optional(),
  salesRepId: uuidSchema.optional(),
});
export type ListCustomersQuery = z.infer<typeof listCustomersSchema>;

export const exportCustomersSchema = listCustomersSchema.omit({ page: true, pageSize: true }).extend({
  format: z.enum(["csv", "xlsx", "pdf"]).default("xlsx"),
});
export type ExportCustomersQuery = z.infer<typeof exportCustomersSchema>;

export const createCustomerContactSchema = z.object({
  name: z.string().trim().min(2, "Nom requis").max(120),
  role: optionalText(80),
  phone: phoneSchema.nullable().optional(),
  email: emailSchema.nullable().optional(),
  isPrimary: z.boolean().default(false),
});
export type CreateCustomerContactInput = z.infer<typeof createCustomerContactSchema>;

export const updateCustomerContactSchema = partialUpdate(createCustomerContactSchema);
export type UpdateCustomerContactInput = z.infer<typeof updateCustomerContactSchema>;

export const createCustomerAddressSchema = z.object({
  label: z.string().trim().min(1, "Libellé requis").max(80),
  address: z.string().trim().min(1, "Adresse requise").max(400),
  city: optionalText(80),
  country: optionalText(80),
  phone: phoneSchema.nullable().optional(),
  contactName: optionalText(120),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  isDefault: z.boolean().default(false),
});
export type CreateCustomerAddressInput = z.infer<typeof createCustomerAddressSchema>;

export const updateCustomerAddressSchema = partialUpdate(createCustomerAddressSchema);
export type UpdateCustomerAddressInput = z.infer<typeof updateCustomerAddressSchema>;

/** Compte du portail client : un utilisateur CUSTOMER_USER rattaché au client. */
export const createCustomerPortalUserSchema = z.object({
  fullName: z.string().trim().min(2, "Nom requis").max(120),
  email: emailSchema,
  phone: phoneSchema.nullable().optional(),
  password: passwordSchema,
  language: z.enum(["fr", "ar"]).default("fr"),
});
export type CreateCustomerPortalUserInput = z.infer<typeof createCustomerPortalUserSchema>;

export const customerContactParamsSchema = z.object({ id: uuidSchema, contactId: uuidSchema });
export const customerAddressParamsSchema = z.object({ id: uuidSchema, addressId: uuidSchema });
