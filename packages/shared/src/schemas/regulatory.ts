import { z } from "zod";
import { RECALL_STATUSES, REGULATORY_STATUSES } from "../constants/statuses.js";
import { booleanQuery, dateOnlySchema, paginationSchema, partialUpdate, quantitySchema, uuidSchema } from "./common.js";

/**
 * Réglementation (§26) : documents réglementaires, rappels de produits et
 * statut de conformité.
 *
 * Les vocabulaires reflètent les contraintes CHECK de la migration
 * (`regulatory_documents_type_check`, `regulatory_documents_entity_check`,
 * `product_recalls_severity_check`, `product_recalls_initiator_check`) : une
 * valeur refusée ici est une valeur que la base refuserait aussi.
 */

export const REGULATORY_DOC_TYPES = [
  "AUTHORIZATION",
  "PRODUCT_REGISTRATION",
  "LICENSE",
  "CERTIFICATE",
  "MANUFACTURER_DOC",
  "QUALITY_CERT",
  "IMPORT_DOC",
  "OTHER",
] as const;
export type RegulatoryDocType = (typeof REGULATORY_DOC_TYPES)[number];

export const REGULATORY_ENTITY_TYPES = ["COMPANY", "PRODUCT", "SUPPLIER", "MANUFACTURER", "CUSTOMER", "IMPORT", "BATCH"] as const;
export type RegulatoryEntityType = (typeof REGULATORY_ENTITY_TYPES)[number];

export const RECALL_SEVERITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"] as const;
export type RecallSeverity = (typeof RECALL_SEVERITIES)[number];

export const RECALL_INITIATORS = ["AUTHORITY", "MANUFACTURER", "INTERNAL"] as const;
export type RecallInitiator = (typeof RECALL_INITIATORS)[number];

/** Motifs de non-conformité renvoyés par `GET /reglementation/conformite`. */
export const COMPLIANCE_REASONS = [
  "REGISTRATION_MISSING",
  "REGISTRATION_EXPIRED",
  "REGISTRATION_SUSPENDED",
  "MANUFACTURER_CERTIFICATE_MISSING",
  "SUPPLIER_LICENSE_MISSING",
] as const;
export type ComplianceReason = (typeof COMPLIANCE_REASONS)[number];

const optionalNotes = z.string().trim().max(2000).nullable().optional();
const reasonText = z.string().trim().min(3, "Un motif d'au moins 3 caractères est requis").max(1000);

// --- Documents réglementaires --------------------------------------------------

/** La forme nue : `partialUpdate()` en dérive le schéma de modification. */
export const regulatoryDocumentFields = z.object({
  docType: z.enum(REGULATORY_DOC_TYPES),
  title: z.string().trim().min(2, "Un intitulé est requis").max(200),
  reference: z.string().trim().max(120).nullable().optional(),
  entityType: z.enum(REGULATORY_ENTITY_TYPES).default("COMPANY"),
  entityId: uuidSchema.nullable().optional(),
  entityLabel: z.string().trim().max(200).nullable().optional(),
  issuedBy: z.string().trim().max(200).nullable().optional(),
  issuedAt: dateOnlySchema.nullable().optional(),
  expiresAt: dateOnlySchema.nullable().optional(),
  status: z.enum(REGULATORY_STATUSES).default("VALID"),
  notes: optionalNotes,
  ownerId: uuidSchema.nullable().optional(),
});

/** Même ordre que `regulatory_documents_dates_order` : délivré avant d'expirer. */
const datesInOrder = (value: { issuedAt?: string | null; expiresAt?: string | null }): boolean =>
  !value.issuedAt || !value.expiresAt || value.issuedAt <= value.expiresAt;
const datesMessage = { message: "La date d'expiration doit suivre la date de délivrance", path: ["expiresAt"] };

export const createRegulatoryDocumentSchema = regulatoryDocumentFields.refine(datesInOrder, datesMessage);
export type CreateRegulatoryDocumentInput = z.infer<typeof createRegulatoryDocumentSchema>;

export const updateRegulatoryDocumentSchema = partialUpdate(regulatoryDocumentFields).refine(datesInOrder, datesMessage);
export type UpdateRegulatoryDocumentInput = z.infer<typeof updateRegulatoryDocumentSchema>;

export const listRegulatoryDocumentsSchema = paginationSchema.extend({
  docType: z.enum(REGULATORY_DOC_TYPES).optional(),
  entityType: z.enum(REGULATORY_ENTITY_TYPES).optional(),
  entityId: uuidSchema.optional(),
  status: z.enum(REGULATORY_STATUSES).optional(),
  /** Documents qui expirent dans les N prochains jours. */
  expiringWithinDays: z.coerce.number().int().min(0).max(730).optional(),
  expiredOnly: booleanQuery(false),
});
export type ListRegulatoryDocumentsQuery = z.infer<typeof listRegulatoryDocumentsSchema>;

export const regulatoryEntityParamsSchema = z.object({
  entityType: z.enum(REGULATORY_ENTITY_TYPES),
  entityId: uuidSchema,
});
export type RegulatoryEntityParams = z.infer<typeof regulatoryEntityParamsSchema>;

export const regulatoryDashboardSchema = z.object({
  /** Horizon d'alerte ; à défaut, `notifications.regulatoryExpiryDays`. */
  days: z.coerce.number().int().min(1).max(365).optional(),
});
export type RegulatoryDashboardQuery = z.infer<typeof regulatoryDashboardSchema>;

// --- Rappels de produits ---------------------------------------------------------

export const createRecallSchema = z.object({
  productId: uuidSchema,
  batchIds: z.array(uuidSchema).min(1, "Au moins un lot est requis").max(100),
  reason: reasonText,
  severity: z.enum(RECALL_SEVERITIES).default("HIGH"),
  initiatedBy: z.enum(RECALL_INITIATORS).default("INTERNAL"),
  reference: z.string().trim().max(120).nullable().optional(),
  actions: z.string().trim().max(2000).nullable().optional(),
  notes: optionalNotes,
});
export type CreateRecallInput = z.infer<typeof createRecallSchema>;

export const listRecallsSchema = paginationSchema.extend({
  status: z.enum(RECALL_STATUSES).optional(),
  productId: uuidSchema.optional(),
  severity: z.enum(RECALL_SEVERITIES).optional(),
});
export type ListRecallsQuery = z.infer<typeof listRecallsSchema>;

export const recordRecoverySchema = z.object({
  items: z
    .array(
      z.object({
        batchId: uuidSchema,
        quantityRecovered: quantitySchema,
        customersNotified: z.coerce.number().int().min(0).max(100_000).optional(),
        notes: optionalNotes,
      }),
    )
    .min(1, "Au moins une ligne est requise")
    .max(100),
  notes: optionalNotes,
});
export type RecordRecoveryInput = z.infer<typeof recordRecoverySchema>;

export const closeRecallSchema = z.object({
  actions: z.string().trim().max(2000).nullable().optional(),
  notes: optionalNotes,
});
export type CloseRecallInput = z.infer<typeof closeRecallSchema>;

// --- Conformité ------------------------------------------------------------------

export const complianceSchema = paginationSchema.extend({
  nonCompliantOnly: booleanQuery(false),
});
export type ComplianceQuery = z.infer<typeof complianceSchema>;
