import { z } from "zod";
import { CUSTOMER_TYPES } from "../constants/statuses.js";
import { CURRENCIES } from "../utils/money.js";
import { dateOnlySchema, emailSchema, nonNegativeMoneySchema, paginationSchema, percentSchema, phoneSchema, uuidSchema } from "./common.js";

/**
 * Représentants commerciaux (§20) : visites, prospects, objectifs et
 * commissions. Le responsable commercial (`sales_reps.manage`) voit toute
 * l'équipe ; un commercial ne voit que ses propres données.
 */

export const VISIT_STATUSES = ["PLANNED", "DONE", "CANCELLED"] as const;
export type VisitStatus = (typeof VISIT_STATUSES)[number];

export const VISIT_PURPOSES = ["PROSPECTING", "ORDER", "COLLECTION", "FOLLOW_UP", "COMPLAINT", "OTHER"] as const;
export type VisitPurpose = (typeof VISIT_PURPOSES)[number];

export const PROSPECT_STATUSES = ["NEW", "CONTACTED", "QUALIFIED", "CONVERTED", "LOST"] as const;
export type ProspectStatus = (typeof PROSPECT_STATUSES)[number];
/** Un prospect encore à travailler : ni converti, ni perdu. */
export const OPEN_PROSPECT_STATUSES: readonly ProspectStatus[] = ["NEW", "CONTACTED", "QUALIFIED"];

export const COMMISSION_BASES = ["INVOICED", "COLLECTED"] as const;
export type CommissionBasis = (typeof COMMISSION_BASES)[number];

export const COMMISSION_STATUSES = ["PENDING", "APPROVED", "PAID", "CANCELLED"] as const;
export type CommissionStatus = (typeof COMMISSION_STATUSES)[number];

export const COMMISSION_RULE_STATUSES = ["ACTIVE", "INACTIVE"] as const;

/** Un mois « AAAA-MM » : la période des objectifs, des commissions et du suivi. */
export const monthSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Mois invalide (AAAA-MM)");

const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const dateTimeSchema = z.iso.datetime({ offset: true, message: "Date et heure invalides" });

export const userIdParamSchema = z.object({ userId: uuidSchema });

export const salesRepDashboardQuerySchema = z.object({
  /** Le jour « aujourd'hui » vu du terminal du commercial ; défaut : la date du serveur. */
  date: dateOnlySchema.optional(),
});
export type SalesRepDashboardQuery = z.infer<typeof salesRepDashboardQuerySchema>;

export const salesTeamQuerySchema = z.object({ month: monthSchema.optional() });
export type SalesTeamQuery = z.infer<typeof salesTeamQuerySchema>;

// --- Visites ----------------------------------------------------------------

const visitTarget = { customerId: uuidSchema.nullable().optional(), prospectId: uuidSchema.nullable().optional() };

/** Une visite porte un client OU un prospect — jamais les deux, jamais aucun. */
const hasOneTarget = (v: { customerId?: string | null; prospectId?: string | null }) => Boolean(v.customerId) !== Boolean(v.prospectId);
const ONE_TARGET = { message: "Une visite porte un client ou un prospect", path: ["customerId"] };

export const createVisitSchema = z
  .object({
    /** Réservé au responsable : un commercial planifie pour lui-même. */
    salesRepId: uuidSchema.optional(),
    ...visitTarget,
    plannedAt: dateTimeSchema,
    purpose: z.enum(VISIT_PURPOSES).default("FOLLOW_UP"),
    notes: optionalText(2000),
  })
  .refine(hasOneTarget, ONE_TARGET);
export type CreateVisitInput = z.infer<typeof createVisitSchema>;

export const updateVisitSchema = z.object({
  ...visitTarget,
  plannedAt: dateTimeSchema.optional(),
  purpose: z.enum(VISIT_PURPOSES).optional(),
  notes: optionalText(2000),
});
export type UpdateVisitInput = z.infer<typeof updateVisitSchema>;

export const completeVisitSchema = z.object({
  visitedAt: dateTimeSchema.optional(),
  outcome: z.string().trim().min(1, "Résultat requis").max(500),
  notes: optionalText(2000),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  /** Planifie automatiquement la visite suivante à cette date. */
  nextVisitAt: dateOnlySchema.nullable().optional(),
});
export type CompleteVisitInput = z.infer<typeof completeVisitSchema>;

export const cancelVisitSchema = z.object({ reason: z.string().trim().max(500).optional() });
export type CancelVisitInput = z.infer<typeof cancelVisitSchema>;

export const listVisitsSchema = paginationSchema.extend({
  salesRepId: uuidSchema.optional(),
  customerId: uuidSchema.optional(),
  prospectId: uuidSchema.optional(),
  status: z.enum(VISIT_STATUSES).optional(),
  purpose: z.enum(VISIT_PURPOSES).optional(),
  from: dateOnlySchema.optional(),
  to: dateOnlySchema.optional(),
});
export type ListVisitsQuery = z.infer<typeof listVisitsSchema>;

export const todayVisitsSchema = z.object({ date: dateOnlySchema.optional(), salesRepId: uuidSchema.optional() });
export type TodayVisitsQuery = z.infer<typeof todayVisitsSchema>;

// --- Prospects --------------------------------------------------------------

export const createProspectSchema = z.object({
  salesRepId: uuidSchema.optional(),
  name: z.string().trim().min(2, "Nom requis").max(160),
  customerType: z.enum(CUSTOMER_TYPES).default("PHARMACY"),
  contactName: optionalText(120),
  phone: phoneSchema.nullable().optional(),
  email: emailSchema.nullable().optional(),
  address: optionalText(400),
  city: optionalText(80),
  notes: optionalText(2000),
  status: z.enum(["NEW", "CONTACTED", "QUALIFIED"]).default("NEW"),
});
export type CreateProspectInput = z.infer<typeof createProspectSchema>;

/**
 * CONVERTED ne se pose que par la conversion ; LOST est une décision explicite.
 * Écrit champ par champ : `.partial()` garde les `.default()` en zod 4, et un
 * PATCH sans `customerType` remettrait « PHARMACY ».
 */
export const updateProspectSchema = z.object({
  name: z.string().trim().min(2, "Nom requis").max(160).optional(),
  customerType: z.enum(CUSTOMER_TYPES).optional(),
  contactName: optionalText(120),
  phone: phoneSchema.nullable().optional(),
  email: emailSchema.nullable().optional(),
  address: optionalText(400),
  city: optionalText(80),
  notes: optionalText(2000),
  status: z.enum(["NEW", "CONTACTED", "QUALIFIED", "LOST"]).optional(),
});
export type UpdateProspectInput = z.infer<typeof updateProspectSchema>;

export const listProspectsSchema = paginationSchema.extend({
  salesRepId: uuidSchema.optional(),
  status: z.enum(PROSPECT_STATUSES).optional(),
  customerType: z.enum(CUSTOMER_TYPES).optional(),
  city: z.string().trim().max(80).optional(),
});
export type ListProspectsQuery = z.infer<typeof listProspectsSchema>;

/** Conditions commerciales initiales du client créé ; le reste vient du prospect. */
export const convertProspectSchema = z.object({
  creditLimit: nonNegativeMoneySchema.default("0.00"),
  paymentTermDays: z.coerce.number().int().min(0).max(365).default(0),
  allowCredit: z.boolean().default(false),
  currency: z.enum(CURRENCIES).optional(),
});
export type ConvertProspectInput = z.infer<typeof convertProspectSchema>;

// --- Objectifs --------------------------------------------------------------

export const createSalesTargetSchema = z
  .object({
    salesRepId: uuidSchema,
    periodStart: dateOnlySchema,
    periodEnd: dateOnlySchema,
    targetAmount: nonNegativeMoneySchema.default("0.00"),
    targetVisits: z.coerce.number().int().min(0).default(0),
    targetNewCustomers: z.coerce.number().int().min(0).default(0),
    notes: optionalText(1000),
  })
  .refine((v) => v.periodStart <= v.periodEnd, { message: "La fin de période précède son début", path: ["periodEnd"] });
export type CreateSalesTargetInput = z.infer<typeof createSalesTargetSchema>;

export const updateSalesTargetSchema = z.object({
  targetAmount: nonNegativeMoneySchema.optional(),
  targetVisits: z.coerce.number().int().min(0).optional(),
  targetNewCustomers: z.coerce.number().int().min(0).optional(),
  notes: optionalText(1000),
});
export type UpdateSalesTargetInput = z.infer<typeof updateSalesTargetSchema>;

export const listSalesTargetsSchema = paginationSchema.extend({
  salesRepId: uuidSchema.optional(),
  /** Les objectifs qui couvrent (même partiellement) ce mois. */
  month: monthSchema.optional(),
});
export type ListSalesTargetsQuery = z.infer<typeof listSalesTargetsSchema>;

export const targetsFollowUpSchema = z.object({ month: monthSchema.optional() });
export type TargetsFollowUpQuery = z.infer<typeof targetsFollowUpSchema>;

// --- Commissions ------------------------------------------------------------

export const createCommissionRuleSchema = z
  .object({
    name: z.string().trim().min(2, "Nom requis").max(120),
    /** Null : la règle vaut pour tous les commerciaux sans règle propre. */
    salesRepId: uuidSchema.nullable().optional(),
    ratePercent: percentSchema,
    basis: z.enum(COMMISSION_BASES).default("COLLECTED"),
    startsAt: dateOnlySchema,
    endsAt: dateOnlySchema.nullable().optional(),
    status: z.enum(COMMISSION_RULE_STATUSES).default("ACTIVE"),
  })
  .refine((v) => !v.endsAt || v.startsAt <= v.endsAt, { message: "La fin précède le début", path: ["endsAt"] });
export type CreateCommissionRuleInput = z.infer<typeof createCommissionRuleSchema>;

export const updateCommissionRuleSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  ratePercent: percentSchema.optional(),
  basis: z.enum(COMMISSION_BASES).optional(),
  startsAt: dateOnlySchema.optional(),
  endsAt: dateOnlySchema.nullable().optional(),
  status: z.enum(COMMISSION_RULE_STATUSES).optional(),
});
export type UpdateCommissionRuleInput = z.infer<typeof updateCommissionRuleSchema>;

export const listCommissionRulesSchema = paginationSchema.extend({
  salesRepId: uuidSchema.optional(),
  basis: z.enum(COMMISSION_BASES).optional(),
  status: z.enum(COMMISSION_RULE_STATUSES).optional(),
});
export type ListCommissionRulesQuery = z.infer<typeof listCommissionRulesSchema>;

export const computeCommissionsSchema = z.object({ month: monthSchema });
export type ComputeCommissionsInput = z.infer<typeof computeCommissionsSchema>;

export const listCommissionsSchema = paginationSchema.extend({
  salesRepId: uuidSchema.optional(),
  month: monthSchema.optional(),
  status: z.enum(COMMISSION_STATUSES).optional(),
});
export type ListCommissionsQuery = z.infer<typeof listCommissionsSchema>;

export const payCommissionSchema = z.object({
  paidAt: dateOnlySchema.optional(),
  reference: z.string().trim().max(120).optional(),
});
export type PayCommissionInput = z.infer<typeof payCommissionSchema>;
