import { z } from "zod";
import {
  ANNOUNCEMENT_STATUSES,
  BILLING_CYCLES,
  LICENSE_STATUSES,
  PLATFORM_ROLES,
  SUBSCRIPTION_PAYMENT_METHODS,
  SUPPORT_TICKET_CATEGORIES,
  SUPPORT_TICKET_PRIORITIES,
  SUPPORT_TICKET_STATUSES,
  TENANT_STATUSES,
} from "../constants/platform.js";
import { CURRENCIES } from "../utils/money.js";
import {
  dateOnlySchema,
  emailSchema,
  nonNegativeMoneySchema,
  paginationSchema,
  partialUpdate,
  passwordSchema,
  phoneSchema,
  positiveMoneySchema,
  uuidSchema,
} from "./common.js";

/**
 * L'administration TECHNOVA : pharmacies clientes, plans, fonctionnalités,
 * abonnements, licences, annonces, support et comptes TECHNOTCHAD.
 */

const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const limitSchema = z.coerce.number().int().min(1).max(1_000_000).nullable();
const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/, "Identifiant : lettres minuscules, chiffres et tirets (3 à 50)");

// --- Pharmacies -------------------------------------------------------------

/** Création d'une pharmacie par TECHNOTCHAD : la fiche, son administrateur, son plan. */
export const createTenantSchema = z.object({
  name: z.string().trim().min(2, "Nom requis").max(120),
  slug: slugSchema.optional(),
  legalName: optionalText(160),
  country: optionalText(80),
  city: optionalText(80),
  phone: phoneSchema.nullable().optional(),
  email: emailSchema.nullable().optional(),
  currency: z.enum(CURRENCIES).default("XAF"),
  timezone: z.string().trim().max(60).default("Africa/Ndjamena"),
  locale: z.enum(["fr", "ar"]).default("fr"),
  planId: uuidSchema,
  billingCycle: z.enum(BILLING_CYCLES).default("MONTHLY"),
  /** Commencer par la période d'essai du plan (sinon : abonnement actif immédiat, à régler). */
  startWithTrial: z.boolean().default(true),
  admin: z.object({
    fullName: z.string().trim().min(2, "Nom requis").max(120),
    email: emailSchema,
    phone: phoneSchema.nullable().optional(),
    password: passwordSchema,
  }),
  platformNotes: optionalText(2000),
});
export type CreateTenantInput = z.infer<typeof createTenantSchema>;

export const updateTenantPlatformSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  legalName: optionalText(160),
  country: optionalText(80),
  city: optionalText(80),
  phone: phoneSchema.nullable().optional(),
  email: emailSchema.nullable().optional(),
  platformNotes: optionalText(2000),
});
export type UpdateTenantPlatformInput = z.infer<typeof updateTenantPlatformSchema>;

export const setTenantStatusSchema = z.object({
  status: z.enum(TENANT_STATUSES),
  reason: z.string().trim().min(3, "Motif requis").max(500),
});
export type SetTenantStatusInput = z.infer<typeof setTenantStatusSchema>;

export const listTenantsSchema = paginationSchema.extend({
  status: z.enum(TENANT_STATUSES).optional(),
  planId: uuidSchema.optional(),
  licenseStatus: z.enum(LICENSE_STATUSES).optional(),
  /** Licences qui expirent dans les N jours. */
  expiringWithinDays: z.coerce.number().int().min(1).max(365).optional(),
});
export type ListTenantsQuery = z.infer<typeof listTenantsSchema>;

// --- Fonctionnalités et plans -------------------------------------------------

export const updateFeatureSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  description: optionalText(500),
  status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
  sortOrder: z.coerce.number().int().min(0).max(999).optional(),
});
export type UpdateFeatureInput = z.infer<typeof updateFeatureSchema>;

const planFields = {
  code: z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9_]{1,29}$/, "Code : lettres majuscules, chiffres et _"),
  name: z.string().trim().min(2).max(80),
  description: optionalText(500),
  currency: z.enum(CURRENCIES).default("XAF"),
  priceMonthly: nonNegativeMoneySchema.nullable().optional(),
  priceQuarterly: nonNegativeMoneySchema.nullable().optional(),
  priceAnnual: nonNegativeMoneySchema.nullable().optional(),
  trialDays: z.coerce.number().int().min(0).max(365).default(14),
  maxUsers: limitSchema.optional(),
  maxBranches: limitSchema.optional(),
  maxWarehouses: limitSchema.optional(),
  maxProducts: limitSchema.optional(),
  isPublic: z.boolean().default(true),
  sortOrder: z.coerce.number().int().min(0).max(999).default(0),
  status: z.enum(["ACTIVE", "INACTIVE"]).default("ACTIVE"),
  /** Les codes des fonctionnalités incluses. */
  featureCodes: z.array(z.string().trim().min(2).max(40)).max(100).default([]),
};

export const createPlanSchema = z.object(planFields);
export type CreatePlanInput = z.infer<typeof createPlanSchema>;
export const updatePlanSchema = partialUpdate(z.object(planFields).omit({ code: true }));
export type UpdatePlanInput = z.infer<typeof updatePlanSchema>;

// --- Abonnements ----------------------------------------------------------------

/** Changer le plan ou le cycle d'une pharmacie : la souscription vivante est remplacée. */
export const changeSubscriptionSchema = z.object({
  planId: uuidSchema,
  billingCycle: z.enum(BILLING_CYCLES),
  /** Prix convenu ; absent = le tarif du plan pour ce cycle. */
  price: nonNegativeMoneySchema.optional(),
  /** Début de la nouvelle période ; absent = maintenant. */
  startsAt: dateOnlySchema.optional(),
  autoRenew: z.boolean().default(true),
  notes: optionalText(1000),
});
export type ChangeSubscriptionInput = z.infer<typeof changeSubscriptionSchema>;

/** Un règlement reçu : il prolonge la période payée d'un (ou plusieurs) cycle(s). */
export const recordSubscriptionPaymentSchema = z.object({
  amount: positiveMoneySchema,
  method: z.enum(SUBSCRIPTION_PAYMENT_METHODS),
  reference: optionalText(120),
  paidAt: dateOnlySchema.optional(),
  /** Nombre de cycles couverts par ce règlement. */
  periods: z.coerce.number().int().min(1).max(36).default(1),
  notes: optionalText(1000),
});
export type RecordSubscriptionPaymentInput = z.infer<typeof recordSubscriptionPaymentSchema>;

export const cancelSubscriptionSchema = z.object({ reason: z.string().trim().min(3).max(500) });
export type CancelSubscriptionInput = z.infer<typeof cancelSubscriptionSchema>;

export const listSubscriptionsSchema = paginationSchema.extend({
  tenantId: uuidSchema.optional(),
  status: z.string().trim().max(20).optional(),
});
export type ListSubscriptionsQuery = z.infer<typeof listSubscriptionsSchema>;

// --- Licences ---------------------------------------------------------------------

export const updateLicenseSchema = z.object({
  expiresAt: dateOnlySchema.optional(),
  graceDays: z.coerce.number().int().min(0).max(90).optional(),
  maxUsers: limitSchema.optional(),
  maxBranches: limitSchema.optional(),
  maxWarehouses: limitSchema.optional(),
  maxProducts: limitSchema.optional(),
  extraFeatures: z.array(z.string().trim().min(2).max(40)).max(100).optional(),
  disabledFeatures: z.array(z.string().trim().min(2).max(40)).max(100).optional(),
  notes: optionalText(1000),
});
export type UpdateLicenseInput = z.infer<typeof updateLicenseSchema>;

export const suspendLicenseSchema = z.object({ reason: z.string().trim().min(3, "Motif requis").max(500) });
export type SuspendLicenseInput = z.infer<typeof suspendLicenseSchema>;

// --- Annonces --------------------------------------------------------------------

const announcementFields = {
  title: z.string().trim().min(3).max(160),
  body: z.string().trim().min(3).max(5000),
  severity: z.enum(["info", "warning", "critical"]).default("info"),
  audience: z.enum(["ALL", "SELECTED"]).default("ALL"),
  targetTenantIds: z.array(uuidSchema).max(1000).default([]),
  startsAt: z.iso.datetime({ offset: true }).optional(),
  endsAt: z.iso.datetime({ offset: true }).nullable().optional(),
  status: z.enum(ANNOUNCEMENT_STATUSES).default("DRAFT"),
};
export const createAnnouncementSchema = z
  .object(announcementFields)
  .refine((v) => v.audience === "ALL" || v.targetTenantIds.length > 0, { message: "Choisissez au moins une pharmacie", path: ["targetTenantIds"] });
export type CreateAnnouncementInput = z.infer<typeof createAnnouncementSchema>;
export const updateAnnouncementSchema = partialUpdate(z.object(announcementFields));
export type UpdateAnnouncementInput = z.infer<typeof updateAnnouncementSchema>;

// --- Support ------------------------------------------------------------------------

export const createSupportTicketSchema = z.object({
  subject: z.string().trim().min(3).max(160),
  category: z.enum(SUPPORT_TICKET_CATEGORIES).default("TECHNICAL"),
  priority: z.enum(SUPPORT_TICKET_PRIORITIES).default("NORMAL"),
  body: z.string().trim().min(3).max(5000),
});
export type CreateSupportTicketInput = z.infer<typeof createSupportTicketSchema>;

export const supportMessageSchema = z.object({
  body: z.string().trim().min(1).max(5000),
  /** Note interne TECHNOTCHAD : invisible pour la pharmacie (ignoré côté pharmacie). */
  internal: z.boolean().default(false),
});
export type SupportMessageInput = z.infer<typeof supportMessageSchema>;

export const updateSupportTicketSchema = z.object({
  status: z.enum(SUPPORT_TICKET_STATUSES).optional(),
  priority: z.enum(SUPPORT_TICKET_PRIORITIES).optional(),
  assignedToId: uuidSchema.nullable().optional(),
});
export type UpdateSupportTicketInput = z.infer<typeof updateSupportTicketSchema>;

export const listSupportTicketsSchema = paginationSchema.extend({
  status: z.enum(SUPPORT_TICKET_STATUSES).optional(),
  tenantId: uuidSchema.optional(),
});
export type ListSupportTicketsQuery = z.infer<typeof listSupportTicketsSchema>;

// --- Comptes TECHNOTCHAD -----------------------------------------------------------

export const createPlatformUserSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: emailSchema,
  phone: phoneSchema.nullable().optional(),
  role: z.enum(PLATFORM_ROLES),
  password: passwordSchema,
  language: z.enum(["fr", "ar"]).default("fr"),
});
export type CreatePlatformUserInput = z.infer<typeof createPlatformUserSchema>;

export const updatePlatformUserSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  phone: phoneSchema.nullable().optional(),
  role: z.enum(PLATFORM_ROLES).optional(),
  status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
  language: z.enum(["fr", "ar"]).optional(),
});
export type UpdatePlatformUserInput = z.infer<typeof updatePlatformUserSchema>;

export const updatePlatformSettingsSchema = z.object({
  values: z.record(z.string().min(3).max(80), z.union([z.string().max(500), z.number(), z.boolean()])),
});
export type UpdatePlatformSettingsInput = z.infer<typeof updatePlatformSettingsSchema>;

// --- Ouverture d'une pharmacie (assistant) -------------------------------------------

/** L'assistant d'ouverture, rempli par l'administrateur de la pharmacie à sa première connexion. */
export const onboardingSchema = z.object({
  company: z.object({
    name: z.string().trim().min(2).max(120),
    legalName: optionalText(160),
    address: optionalText(400),
    city: optionalText(80),
    country: optionalText(80),
    phone: phoneSchema.nullable().optional(),
    email: emailSchema.nullable().optional(),
    taxNumber: optionalText(60),
    registrationNumber: optionalText(60),
    licenseNumber: optionalText(60),
    currency: z.enum(CURRENCIES),
    timezone: z.string().trim().min(3).max(60),
    locale: z.enum(["fr", "ar"]).default("fr"),
  }),
  configuration: z.object({
    defaultTaxRate: z.string().trim().regex(/^\d{1,3}(\.\d{1,2})?$/, "Taux invalide").refine((v) => Number(v) <= 100, "100 % au plus"),
    taxLabel: z.string().trim().min(1).max(20).default("TVA"),
    pricesIncludeTax: z.boolean().default(true),
    invoicePrefix: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{2,8}$/, "2 à 8 lettres ou chiffres").default("FAC"),
    receiptPrefix: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{2,8}$/, "2 à 8 lettres ou chiffres").default("TCK"),
    expiryWarningDays: z.coerce.number().int().min(1).max(730).default(90),
    lowStockThreshold: z.coerce.number().int().min(0).max(100_000).default(5),
    /** Codes des modes de paiement à garder actifs (les autres sont désactivés). */
    paymentMethods: z.array(z.string().trim().min(2).max(40)).min(1, "Au moins un mode de paiement").max(20),
    receiptHeader: optionalText(500),
    receiptFooter: optionalText(500),
    invoiceHeader: optionalText(1000),
    invoiceFooter: optionalText(1000),
  }),
  branch: z.object({
    code: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9_-]{0,19}$/, "Code d'agence invalide"),
    name: z.string().trim().min(2).max(120),
    address: optionalText(400),
    city: optionalText(80),
    phone: phoneSchema.nullable().optional(),
    businessHours: z.partialRecord(z.enum(["mon", "tue", "wed", "thu", "fri", "sat", "sun"]), z.tuple([z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)])).optional(),
  }),
});
export type OnboardingInput = z.infer<typeof onboardingSchema>;

/** Inscription libre d'une pharmacie (essai), si TECHNOTCHAD l'ouvre. */
export const tenantSignupSchema = z.object({
  pharmacyName: z.string().trim().min(2).max(120),
  country: z.string().trim().min(2).max(80),
  city: z.string().trim().min(2).max(80),
  phone: phoneSchema,
  adminName: z.string().trim().min(2).max(120),
  adminEmail: emailSchema,
  password: passwordSchema,
  planCode: z.string().trim().toUpperCase().max(30).optional(),
  acceptTerms: z.literal(true, { message: "Vous devez accepter les conditions d'utilisation" }),
});
export type TenantSignupInput = z.infer<typeof tenantSignupSchema>;
