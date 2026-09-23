import { z } from "zod";
import { APPROVAL_STATUSES } from "../constants/statuses.js";
import { codeSchema, nonNegativeMoneySchema, paginationSchema, partialUpdate, uuidSchema } from "./common.js";

/**
 * Approbations (§29) : workflows configurables, demandes et décisions.
 *
 * Les types d'entité reflètent `approval_workflows_entity_check` ; une étape
 * désigne son approbateur par un rôle **ou** une permission, jamais ni l'un ni
 * l'autre (`approval_steps_has_approver`).
 */

export const APPROVAL_ENTITY_TYPES = [
  "PURCHASE_REQUEST",
  "PURCHASE_ORDER",
  "SALES_ORDER_CREDIT",
  "STOCK_ADJUSTMENT",
  "PAYMENT",
  "EXPENSE",
  "SUPPLIER_QUOTATION",
  "SALES_RETURN",
  "PURCHASE_RETURN",
] as const;
export type ApprovalEntityType = (typeof APPROVAL_ENTITY_TYPES)[number];

/**
 * Les familles de la boîte unifiée : les demandes du moteur, et les
 * approbations que les autres modules gèrent en ligne dans leur propre table.
 */
export const PENDING_APPROVAL_KINDS = [
  "APPROVAL_REQUEST",
  "STOCK_ADJUSTMENT",
  "STOCK_TRANSFER",
  "INVENTORY_COUNT",
  "PURCHASE_ORDER",
  "SALES_ORDER_CREDIT",
  "EXPENSE",
  "PAYMENT",
] as const;
export type PendingApprovalKind = (typeof PENDING_APPROVAL_KINDS)[number];

export const APPROVAL_DECISIONS = ["APPROVED", "REJECTED"] as const;
export type ApprovalDecision = (typeof APPROVAL_DECISIONS)[number];

const comment = z.string().trim().max(1000).nullable().optional();

// --- Workflows -------------------------------------------------------------------

export const approvalStepSchema = z
  .object({
    stepOrder: z.coerce.number().int().min(1).max(20),
    name: z.string().trim().min(2, "Un intitulé d'étape est requis").max(120),
    roleCode: z.string().trim().max(40).nullable().optional(),
    permissionKey: z.string().trim().max(80).nullable().optional(),
    minAmount: nonNegativeMoneySchema.nullable().optional(),
  })
  .refine((step) => Boolean(step.roleCode ?? step.permissionKey), {
    message: "Une étape désigne un rôle ou une permission",
    path: ["roleCode"],
  });
export type ApprovalStepInput = z.infer<typeof approvalStepSchema>;

export const approvalWorkflowFields = z.object({
  code: codeSchema,
  name: z.string().trim().min(2, "Un nom est requis").max(160),
  entityType: z.enum(APPROVAL_ENTITY_TYPES),
  /** Déclenché seulement au-delà de ce montant ; absent = toujours. */
  thresholdAmount: nonNegativeMoneySchema.nullable().optional(),
  isActive: z.boolean().default(true),
  description: z.string().trim().max(1000).nullable().optional(),
  steps: z.array(approvalStepSchema).min(1, "Au moins une étape est requise").max(10),
});

const stepsAreOrdered = (value: { steps?: ApprovalStepInput[] }): boolean => {
  if (!value.steps) return true;
  const orders = value.steps.map((s) => s.stepOrder);
  return new Set(orders).size === orders.length;
};
const stepsMessage = { message: "Deux étapes ne peuvent pas porter le même rang", path: ["steps"] };

export const createApprovalWorkflowSchema = approvalWorkflowFields.refine(stepsAreOrdered, stepsMessage);
export type CreateApprovalWorkflowInput = z.infer<typeof createApprovalWorkflowSchema>;

export const updateApprovalWorkflowSchema = partialUpdate(approvalWorkflowFields).refine(stepsAreOrdered, stepsMessage);
export type UpdateApprovalWorkflowInput = z.infer<typeof updateApprovalWorkflowSchema>;

export const listApprovalWorkflowsSchema = paginationSchema.extend({
  entityType: z.enum(APPROVAL_ENTITY_TYPES).optional(),
});
export type ListApprovalWorkflowsQuery = z.infer<typeof listApprovalWorkflowsSchema>;

// --- Demandes ----------------------------------------------------------------------

export const listApprovalRequestsSchema = paginationSchema.extend({
  /** `inbox` : ce que l'acteur peut traiter ; `mine` : ses propres demandes. */
  scope: z.enum(["inbox", "mine", "all"]).default("inbox"),
  status: z.enum(APPROVAL_STATUSES).optional(),
  entityType: z.enum(APPROVAL_ENTITY_TYPES).optional(),
});
export type ListApprovalRequestsQuery = z.infer<typeof listApprovalRequestsSchema>;

export const approvalHistorySchema = paginationSchema.extend({
  entityType: z.enum(APPROVAL_ENTITY_TYPES).optional(),
  status: z.enum(APPROVAL_STATUSES).optional(),
  entityId: uuidSchema.optional(),
});
export type ApprovalHistoryQuery = z.infer<typeof approvalHistorySchema>;

export const approveRequestSchema = z.object({ comment });
export type ApproveRequestInput = z.infer<typeof approveRequestSchema>;

export const rejectRequestSchema = z.object({
  comment: z.string().trim().min(3, "Un motif d'au moins 3 caractères est requis").max(1000),
});
export type RejectRequestInput = z.infer<typeof rejectRequestSchema>;

export const cancelRequestSchema = z.object({ comment });
export type CancelRequestInput = z.infer<typeof cancelRequestSchema>;

/** La boîte unifiée : une ligne, quelle que soit la table d'origine. */
export interface PendingApprovalRow {
  kind: PendingApprovalKind;
  id: string;
  number: string;
  amount: string;
  summary: string;
  requestedBy: string | null;
  requestedAt: string;
  link: string;
  canAct: boolean;
}
