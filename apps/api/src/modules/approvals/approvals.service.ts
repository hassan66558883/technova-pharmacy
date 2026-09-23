import { Injectable } from "@nestjs/common";
import {
  money,
  type ApprovalDecision,
  type ApprovalEntityType,
  type ApprovalHistoryQuery,
  type ListApprovalRequestsQuery,
} from "@medpharma/shared";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient, type TxClient } from "../../core/db.js";
import { BusinessRuleError, ForbiddenError, NotFoundError } from "../../core/errors.js";
import { nextDocumentNumber } from "../../core/numbering.js";
import { hasPermission, type UserSecurity } from "../../core/permissions.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { linkForEntity } from "./links.js";
import { pendingApprovals } from "./pending.js";

/**
 * Le moteur d'approbation (§29).
 *
 * Un workflow est une chaîne d'étapes ; chaque étape nomme qui peut trancher,
 * par rôle ou par permission, et à partir de quel montant elle s'applique. Une
 * demande avance d'une étape à la fois, et chaque décision est une ligne
 * `approval_actions` — une table que le déclencheur rend strictement append-only,
 * donc l'historique ne peut pas être réécrit après coup.
 *
 * Le demandeur n'approuve jamais sa propre demande, super administrateur compris.
 */

const requestSelect = {
  id: true, companyId: true, number: true, entityType: true, entityId: true, entityNumber: true, amount: true, status: true,
  currentStep: true, summary: true, requestedById: true, requestedAt: true, completedAt: true,
  workflow: {
    select: {
      id: true, code: true, name: true, entityType: true, thresholdAmount: true,
      steps: { select: { id: true, stepOrder: true, name: true, roleCode: true, permissionKey: true, minAmount: true }, orderBy: { stepOrder: "asc" as const } },
    },
  },
  actions: { select: { id: true, stepOrder: true, actorId: true, actorLabel: true, action: true, comment: true, actedAt: true }, orderBy: { actedAt: "asc" as const } },
} satisfies Prisma.ApprovalRequestSelect;

type RequestRow = Prisma.ApprovalRequestGetPayload<{ select: typeof requestSelect }>;
type StepRow = RequestRow["workflow"]["steps"][number];

const m = (value: Prisma.Decimal | string | null): string | null => (value === null ? null : money.normalize(String(value)));

export interface OpenApprovalInput {
  companyId: string;
  entityType: ApprovalEntityType;
  entityId: string;
  entityNumber?: string | null;
  amount: string;
  requestedById: string | null;
  summary?: string | null;
}

/** L'étape s'applique-t-elle à ce montant ? */
function stepApplies(step: StepRow, amount: string): boolean {
  return step.minAmount === null || money.compare(amount, money.normalize(String(step.minAmount))) >= 0;
}

/** L'acteur détient-il le rôle ou la permission de l'étape ? */
export function canActOnStep(security: UserSecurity, step: Pick<StepRow, "roleCode" | "permissionKey">): boolean {
  if (security.isSuperAdmin) return true;
  if (step.roleCode && security.roles.some((role) => role.code === step.roleCode)) return true;
  if (step.permissionKey && hasPermission(security, step.permissionKey)) return true;
  return false;
}

function shape(row: RequestRow) {
  const amount = money.normalize(String(row.amount));
  const steps = row.workflow.steps.map((step) => ({
    id: step.id,
    stepOrder: step.stepOrder,
    name: step.name,
    roleCode: step.roleCode,
    permissionKey: step.permissionKey,
    minAmount: m(step.minAmount),
    applies: stepApplies(step, amount),
  }));
  return {
    id: row.id,
    number: row.number,
    entityType: row.entityType,
    entityId: row.entityId,
    entityNumber: row.entityNumber,
    amount,
    status: row.status,
    currentStep: row.currentStep,
    currentStepName: steps.find((s) => s.stepOrder === row.currentStep)?.name ?? null,
    summary: row.summary,
    requestedById: row.requestedById,
    requestedAt: row.requestedAt.toISOString(),
    completedAt: row.completedAt?.toISOString() ?? null,
    link: linkForEntity(row.entityType, row.entityId),
    workflow: { id: row.workflow.id, code: row.workflow.code, name: row.workflow.name, thresholdAmount: m(row.workflow.thresholdAmount) },
    steps,
    actions: row.actions.map((action) => ({ ...action, actedAt: action.actedAt.toISOString() })),
  };
}

@Injectable()
export class ApprovalsService {
  constructor(private readonly notifications: NotificationsService) {}

  private async load(db: DbClient, companyId: string, id: string): Promise<RequestRow> {
    const row = await db.approvalRequest.findFirst({ where: { id, companyId }, select: requestSelect });
    if (!row) throw new NotFoundError("Demande d'approbation");
    return row;
  }

  /** Les utilisateurs actifs qui satisfont l'étape, par rôle ou par permission. */
  private async approverIds(db: DbClient, companyId: string, step: StepRow): Promise<string[]> {
    const clauses: Prisma.UserWhereInput[] = [];
    if (step.roleCode) clauses.push({ roles: { some: { role: { code: step.roleCode } } } });
    if (step.permissionKey) clauses.push({ roles: { some: { role: { permissions: { some: { permission: { key: step.permissionKey } } } } } } });
    if (clauses.length === 0) return [];
    const users = await db.user.findMany({ where: { companyId, status: "ACTIVE", deletedAt: null, OR: clauses }, select: { id: true } });
    return users.map((user) => user.id);
  }

  private async notifyStep(db: DbClient, request: RequestRow, step: StepRow): Promise<void> {
    const userIds = (await this.approverIds(db, request.companyId, step)).filter((id) => id !== request.requestedById);
    if (userIds.length === 0) return;
    await this.notifications.notify(db, {
      companyId: request.companyId,
      userIds,
      type: "APPROVAL_PENDING",
      severity: "warning",
      title: `Approbation ${request.number} — ${step.name}`,
      body: request.summary ?? `${request.entityType} ${request.entityNumber ?? ""}`.trim(),
      link: `/approbations?id=${request.id}`,
      entityType: "approval_request",
      entityId: request.id,
      dedupKey: `APPROVAL_PENDING:${request.id}:${step.stepOrder}`,
    });
  }

  // ---------------------------------------------------------------------------
  // Ouverture
  // ---------------------------------------------------------------------------

  /**
   * Ouvre une demande pour un document, dans la transaction de l'appelant.
   * Renvoie `null` quand aucun workflow actif ne couvre ce type et ce montant :
   * le document n'a alors rien à attendre.
   */
  async open(tx: TxClient, input: OpenApprovalInput, auditor?: AuditActor) {
    const amount = money.normalize(input.amount);
    const workflows = await tx.approvalWorkflow.findMany({
      where: { companyId: input.companyId, entityType: input.entityType, isActive: true },
      select: { id: true, code: true, name: true, thresholdAmount: true, steps: { select: { id: true, stepOrder: true, name: true, roleCode: true, permissionKey: true, minAmount: true }, orderBy: { stepOrder: "asc" } } },
    });
    // Le workflow le plus spécifique gagne : le seuil le plus élevé que le montant atteint.
    const eligible = workflows
      .filter((w) => w.thresholdAmount === null || money.compare(amount, money.normalize(String(w.thresholdAmount))) >= 0)
      .sort((a, b) => money.compare(money.normalize(String(b.thresholdAmount ?? 0)), money.normalize(String(a.thresholdAmount ?? 0))));
    const workflow = eligible[0];
    if (!workflow) return null;

    const first = workflow.steps.find((step) => stepApplies(step, amount));
    if (!first) return null;

    const number = await nextDocumentNumber(tx, input.companyId, "APPROVAL");
    const created = await tx.approvalRequest.create({
      data: {
        companyId: input.companyId,
        workflowId: workflow.id,
        number,
        entityType: input.entityType,
        entityId: input.entityId,
        entityNumber: input.entityNumber ?? null,
        amount,
        status: "PENDING",
        currentStep: first.stepOrder,
        summary: input.summary ?? null,
        requestedById: input.requestedById,
      },
      select: requestSelect,
    });

    const userIds = (await this.approverIds(tx, input.companyId, first)).filter((id) => id !== input.requestedById);
    if (userIds.length > 0) {
      await this.notifications.notify(tx, {
        companyId: input.companyId,
        userIds,
        type: "APPROVAL_PENDING",
        severity: "warning",
        title: `Approbation ${number} — ${first.name}`,
        body: input.summary ?? `${input.entityType} ${input.entityNumber ?? ""}`.trim(),
        link: `/approbations?id=${created.id}`,
        entityType: "approval_request",
        entityId: created.id,
        dedupKey: `APPROVAL_PENDING:${created.id}:${first.stepOrder}`,
      });
    }

    if (auditor) {
      await recordAudit(tx, auditor, {
        action: "CREATE",
        module: "approvals",
        entityType: "approval_request",
        entityId: created.id,
        summary: `Demande d'approbation ${number} ouverte (${input.entityType} ${input.entityNumber ?? input.entityId}, montant ${amount}) — étape ${first.stepOrder} : ${first.name}`,
        after: { number, entityType: input.entityType, entityId: input.entityId, amount, workflow: workflow.code, currentStep: first.stepOrder },
      });
    }
    return shape(created);
  }

  // ---------------------------------------------------------------------------
  // Décisions
  // ---------------------------------------------------------------------------

  async act(actor: RequestActor, id: string, decision: ApprovalDecision, comment: string | null | undefined, auditor: AuditActor) {
    return transaction(async (tx) => {
      const request = await this.load(tx, actor.companyId, id);
      if (request.status !== "PENDING") {
        throw new BusinessRuleError(`La demande ${request.number} est ${request.status}`, "BUSINESS_RULE", { messageKey: "errors.approvalNotPending", messageParams: { status: request.status } });
      }
      const amount = money.normalize(String(request.amount));
      const step = request.workflow.steps.find((s) => s.stepOrder === request.currentStep);
      if (!step) throw new BusinessRuleError(`L'étape ${request.currentStep} n'existe plus dans ce workflow`, "BUSINESS_RULE", { messageKey: "errors.approvalStepMissing" });
      if (!canActOnStep(actor.security, step)) {
        throw new ForbiddenError(`L'étape « ${step.name} » revient à ${step.roleCode ?? step.permissionKey}`);
      }
      if (request.requestedById === actor.id) {
        throw new BusinessRuleError("Le demandeur ne peut pas approuver sa propre demande", "BUSINESS_RULE", { messageKey: "errors.selfApproval" });
      }

      await tx.approvalAction.create({
        data: { requestId: id, stepOrder: step.stepOrder, actorId: actor.id, actorLabel: actor.fullName, action: decision, comment: comment ?? null },
      });

      const next = decision === "APPROVED" ? request.workflow.steps.find((s) => s.stepOrder > step.stepOrder && stepApplies(s, amount)) : undefined;
      const status = decision === "REJECTED" ? "REJECTED" : next ? "PENDING" : "APPROVED";
      const updated = await tx.approvalRequest.update({
        where: { id },
        data: {
          status,
          currentStep: next ? next.stepOrder : step.stepOrder,
          completedAt: status === "PENDING" ? null : new Date(),
        },
        select: requestSelect,
      });

      if (next) await this.notifyStep(tx, updated, next);

      if (request.requestedById) {
        await this.notifications.notify(tx, {
          companyId: actor.companyId,
          userIds: [request.requestedById],
          type: "APPROVAL_PENDING",
          severity: status === "REJECTED" ? "critical" : "info",
          title:
            status === "REJECTED"
              ? `Demande ${request.number} rejetée`
              : status === "APPROVED"
                ? `Demande ${request.number} approuvée`
                : `Demande ${request.number} : étape ${step.name} approuvée`,
          body: comment ?? request.summary ?? "",
          link: `/approbations?id=${id}`,
          entityType: "approval_request",
          entityId: id,
          dedupKey: `APPROVAL_RESULT:${id}:${step.stepOrder}:${decision}`,
        });
      }

      await recordAudit(tx, auditor, {
        action: decision === "APPROVED" ? "APPROVE" : "REJECT",
        module: "approvals",
        entityType: "approval_request",
        entityId: id,
        summary: `Demande ${request.number} — étape ${step.stepOrder} (${step.name}) ${decision === "APPROVED" ? "approuvée" : "rejetée"} par ${actor.fullName}${comment ? ` : ${comment}` : ""} → ${status}`,
        before: { status: request.status, currentStep: request.currentStep },
        after: { status, currentStep: updated.currentStep, decision, comment: comment ?? null },
      });

      return shape(updated);
    });
  }

  async cancel(actor: RequestActor, id: string, comment: string | null | undefined, auditor: AuditActor) {
    return transaction(async (tx) => {
      const request = await this.load(tx, actor.companyId, id);
      if (request.status !== "PENDING") {
        throw new BusinessRuleError(`La demande ${request.number} est ${request.status}`, "BUSINESS_RULE", { messageKey: "errors.approvalNotPending", messageParams: { status: request.status } });
      }
      const isOwner = request.requestedById === actor.id;
      if (!isOwner && !hasPermission(actor.security, "approvals.manage")) {
        throw new ForbiddenError("Seul le demandeur ou un gestionnaire des approbations peut annuler une demande");
      }
      await tx.approvalAction.create({
        data: { requestId: id, stepOrder: request.currentStep, actorId: actor.id, actorLabel: actor.fullName, action: "CANCELLED", comment: comment ?? null },
      });
      const updated = await tx.approvalRequest.update({ where: { id }, data: { status: "CANCELLED", completedAt: new Date() }, select: requestSelect });
      await recordAudit(tx, auditor, {
        action: "CANCEL",
        module: "approvals",
        entityType: "approval_request",
        entityId: id,
        summary: `Demande ${request.number} annulée par ${actor.fullName}${comment ? ` : ${comment}` : ""}`,
        before: { status: request.status },
        after: { status: "CANCELLED", comment: comment ?? null },
      });
      return shape(updated);
    });
  }

  // ---------------------------------------------------------------------------
  // Lecture
  // ---------------------------------------------------------------------------

  async get(actor: RequestActor, id: string) {
    const row = await this.load(prisma, actor.companyId, id);
    const step = row.workflow.steps.find((s) => s.stepOrder === row.currentStep);
    return { ...shape(row), canAct: row.status === "PENDING" && step !== undefined && canActOnStep(actor.security, step) && row.requestedById !== actor.id };
  }

  /** La boîte de réception du moteur : ce que l'acteur peut trancher, ou ses propres demandes. */
  async list(actor: RequestActor, query: ListApprovalRequestsQuery) {
    const where: Prisma.ApprovalRequestWhereInput = {
      companyId: actor.companyId,
      ...(query.entityType ? { entityType: query.entityType } : {}),
      ...(query.q ? { OR: [{ number: { contains: query.q, mode: "insensitive" as const } }, { entityNumber: { contains: query.q, mode: "insensitive" as const } }, { summary: { contains: query.q, mode: "insensitive" as const } }] } : {}),
      ...(query.scope === "mine" ? { requestedById: actor.id } : {}),
      ...(query.scope === "inbox" ? { status: "PENDING" } : query.status ? { status: query.status } : {}),
    };
    const rows = await prisma.approvalRequest.findMany({ where, select: requestSelect, orderBy: { requestedAt: "desc" }, take: 500 });
    const shaped = rows
      .map((row) => {
        const step = row.workflow.steps.find((s) => s.stepOrder === row.currentStep);
        const actionable = row.status === "PENDING" && step !== undefined && canActOnStep(actor.security, step) && row.requestedById !== actor.id;
        return { ...shape(row), canAct: actionable };
      })
      .filter((row) => (query.scope === "inbox" ? row.canAct : true));
    const start = (query.page - 1) * query.pageSize;
    return { data: shaped.slice(start, start + query.pageSize), total: shaped.length };
  }

  async history(actor: RequestActor, query: ApprovalHistoryQuery) {
    const where: Prisma.ApprovalRequestWhereInput = {
      companyId: actor.companyId,
      ...(query.entityType ? { entityType: query.entityType } : {}),
      ...(query.entityId ? { entityId: query.entityId } : {}),
      status: query.status ?? { in: ["APPROVED", "REJECTED", "CANCELLED"] },
      ...(query.q ? { OR: [{ number: { contains: query.q, mode: "insensitive" as const } }, { entityNumber: { contains: query.q, mode: "insensitive" as const } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.approvalRequest.findMany({ where, select: requestSelect, orderBy: { completedAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.approvalRequest.count({ where }),
    ]);
    return { data: rows.map(shape), total };
  }

  /** La boîte unifiée : le moteur et les approbations en ligne des autres modules. */
  async pending(actor: RequestActor) {
    return pendingApprovals(actor.companyId, { id: actor.id, security: actor.security });
  }
}
