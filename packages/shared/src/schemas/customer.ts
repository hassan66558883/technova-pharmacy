import { z } from "zod";
import { CUSTOMER_TYPES } from "../constants/statuses.js";
import {
  dateOnlySchema,
  emailSchema,
  nonNegativeMoneySchema,
  paginationSchema,
  percentSchema,
  phoneSchema,
  uuidSchema,
  partialUpdate,
} from "./common.js";

/**
 * Clients : particuliers (patients), entreprises et institutions. Le client de
 * passage n'a pas de fiche. Les données personnelles (téléphone, date de
 * naissance, allergies) ne sortent qu'avec la permission `customers.view`.
 */

export const CUSTOMER_STATUSES = ["ACTIVE", "INACTIVE", "BLOCKED"] as const;
export type CustomerStatus = (typeof CUSTOMER_STATUSES)[number];

const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();

export const createCustomerSchema = z.object({
  name: z.string().trim().min(2, "Nom requis").max(160),
  customerType: z.enum(CUSTOMER_TYPES).default("INDIVIDUAL"),
  contactName: optionalText(120),
  phone: phoneSchema.nullable().optional(),
  email: emailSchema.nullable().optional(),
  address: optionalText(400),
  city: optionalText(80),
  birthDate: dateOnlySchema.nullable().optional(),
  gender: z.enum(["M", "F"]).nullable().optional(),
  taxNumber: optionalText(60),
  insuranceNumber: optionalText(60),
  allergies: optionalText(1000),
  allowCredit: z.boolean().default(false),
  creditLimit: nonNegativeMoneySchema.default("0.00"),
  paymentTermDays: z.coerce.number().int().min(0, "Échéance invalide").max(365, "Échéance invalide").default(0),
  discountPercent: percentSchema.default("0.00"),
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
  /** Seulement les clients qui doivent quelque chose. */
  withBalance: z.enum(["true", "false"]).optional(),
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

export const customerContactParamsSchema = z.object({ id: uuidSchema, contactId: uuidSchema });
