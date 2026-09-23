import { Injectable } from "@nestjs/common";
import { money, type CreateApprovalWorkflowInput, type ListApprovalWorkflowsQuery, type UpdateApprovalWorkflowInput } from "@medpharma/shared";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient } from "../../core/db.js";
import { BusinessRuleError, ConflictError, NotFoundError } from "../../core/errors.js";
import type { Prisma } from "../../generated/prisma/client.js";

/**
 * Configuration des workflows (§29). Les étapes sont remplacées en bloc à
 * chaque modification : une chaîne d'approbation se lit d'un coup, et un ordre
 * partiellement réécrit serait pire qu'inutile.
 */

const workflowSelect = {
  id: true, code: true, name: true, entityType: true, thresholdAmount: true, isActive: true, description: true, createdAt: true, updatedAt: true,
  steps: { select: { id: true, stepOrder: true, name: true, roleCode: true, permissionKey: true, minAmount: true }, orderBy: { stepOrder: "asc" as const } },
  _count: { select: { requests: true } },
} satisfies Prisma.ApprovalWorkflowSelect;

type WorkflowRow = Prisma.ApprovalWorkflowGetPayload<{ select: typeof workflowSelect }>;

const m = (value: Prisma.Decimal | string | null): string | null => (value === null ? null : money.normalize(String(value)));

function shape(row: WorkflowRow) {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    entityType: row.entityType,
    thresholdAmount: m(row.thresholdAmount),
    isActive: row.isActive,
    description: row.description,
    requestCount: row._count.requests,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    steps: row.steps.map((step) => ({ ...step, minAmount: m(step.minAmount) })),
  };
}

@Injectable()
export class ApprovalWorkflowsService {
  private async load(db: DbClient, companyId: string, id: string): Promise<WorkflowRow> {
    const row = await db.approvalWorkflow.findFirst({ where: { id, companyId }, select: workflowSelect });
    if (!row) throw new NotFoundError("Workflow d'approbation");
    return row;
  }

  async list(actor: RequestActor, query: ListApprovalWorkflowsQuery) {
    const where: Prisma.ApprovalWorkflowWhereInput = {
      companyId: actor.companyId,
      ...(query.entityType ? { entityType: query.entityType } : {}),
      ...(query.q ? { OR: [{ code: { contains: query.q, mode: "insensitive" as const } }, { name: { contains: query.q, mode: "insensitive" as const } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.approvalWorkflow.findMany({ where, select: workflowSelect, orderBy: [{ entityType: "asc" }, { code: "asc" }], skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.approvalWorkflow.count({ where }),
    ]);
    return { data: rows.map(shape), total };
  }

  async get(actor: RequestActor, id: string) {
    return shape(await this.load(prisma, actor.companyId, id));
  }

  async create(actor: RequestActor, input: CreateApprovalWorkflowInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const existing = await tx.approvalWorkflow.findFirst({ where: { companyId: actor.companyId, code: input.code }, select: { id: true } });
      if (existing) throw new ConflictError(`Le code ${input.code} est déjà utilisé`, "DUPLICATE");
      const created = await tx.approvalWorkflow.create({
        data: {
          companyId: actor.companyId,
          code: input.code,
          name: input.name,
          entityType: input.entityType,
          thresholdAmount: input.thresholdAmount ?? null,
          isActive: input.isActive,
          description: input.description ?? null,
          steps: { create: input.steps.map((step) => ({ stepOrder: step.stepOrder, name: step.name, roleCode: step.roleCode ?? null, permissionKey: step.permissionKey ?? null, minAmount: step.minAmount ?? null })) },
        },
        select: workflowSelect,
      });
      await recordAudit(tx, auditor, {
        action: "CREATE",
        module: "approvals",
        entityType: "approval_workflow",
        entityId: created.id,
        summary: `Workflow d'approbation ${created.code} créé (${created.entityType}, ${created.steps.length} étape(s))`,
        after: shape(created),
      });
      return shape(created);
    });
  }

  async update(actor: RequestActor, id: string, input: UpdateApprovalWorkflowInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await this.load(tx, actor.companyId, id);
      if (input.code !== undefined && input.code !== before.code) {
        const clash = await tx.approvalWorkflow.findFirst({ where: { companyId: actor.companyId, code: input.code }, select: { id: true } });
        if (clash) throw new ConflictError(`Le code ${input.code} est déjà utilisé`, "DUPLICATE");
      }
      if (input.entityType !== undefined && input.entityType !== before.entityType && before._count.requests > 0) {
        throw new BusinessRuleError("Ce workflow porte déjà des demandes : son type d'entité ne peut plus changer", "BUSINESS_RULE", { messageKey: "errors.workflowInUse" });
      }
      if (input.steps) {
        await tx.approvalStep.deleteMany({ where: { workflowId: id } });
        await tx.approvalStep.createMany({
          data: input.steps.map((step) => ({ workflowId: id, stepOrder: step.stepOrder, name: step.name, roleCode: step.roleCode ?? null, permissionKey: step.permissionKey ?? null, minAmount: step.minAmount ?? null })),
        });
      }
      const updated = await tx.approvalWorkflow.update({
        where: { id },
        data: {
          ...(input.code !== undefined ? { code: input.code } : {}),
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.entityType !== undefined ? { entityType: input.entityType } : {}),
          ...(input.thresholdAmount !== undefined ? { thresholdAmount: input.thresholdAmount } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
        },
        select: workflowSelect,
      });
      await recordAudit(tx, auditor, {
        action: "CONFIG_CHANGE",
        module: "approvals",
        entityType: "approval_workflow",
        entityId: id,
        summary: `Workflow d'approbation ${updated.code} modifié`,
        before: shape(before),
        after: shape(updated),
      });
      return shape(updated);
    });
  }

  async remove(actor: RequestActor, id: string, auditor: AuditActor): Promise<void> {
    await transaction(async (tx) => {
      const before = await this.load(tx, actor.companyId, id);
      if (before._count.requests > 0) {
        throw new BusinessRuleError(`Le workflow ${before.code} porte des demandes : désactivez-le plutôt`, "BUSINESS_RULE", { messageKey: "errors.workflowInUse" });
      }
      await tx.approvalWorkflow.delete({ where: { id } });
      await recordAudit(tx, auditor, {
        action: "DELETE",
        module: "approvals",
        entityType: "approval_workflow",
        entityId: id,
        summary: `Workflow d'approbation ${before.code} supprimé`,
        before: shape(before),
      });
    });
  }
}
