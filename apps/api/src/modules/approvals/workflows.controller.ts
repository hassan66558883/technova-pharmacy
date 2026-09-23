import { Controller, Delete, Get, Patch, Post } from "@nestjs/common";
import {
  createApprovalWorkflowSchema,
  idParamSchema,
  listApprovalWorkflowsSchema,
  updateApprovalWorkflowSchema,
  type CreateApprovalWorkflowInput,
  type ListApprovalWorkflowsQuery,
  type UpdateApprovalWorkflowInput,
} from "@medpharma/shared";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated, withMessage } from "../../core/http/transform.interceptor.js";
import { ApprovalWorkflowsService } from "./workflows.service.js";

/** Configuration des chaînes d'approbation (§29) — réservée à `approvals.manage`. */
@Controller("approbations/workflows")
export class ApprovalWorkflowsController {
  constructor(private readonly workflows: ApprovalWorkflowsService) {}

  @Get()
  @Permissions("approvals.manage")
  async list(@Actor() actor: RequestActor, @ZQuery(listApprovalWorkflowsSchema) query: ListApprovalWorkflowsQuery) {
    const { data, total } = await this.workflows.list(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get(":id")
  @Permissions("approvals.manage")
  get(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }) {
    return this.workflows.get(actor, id);
  }

  @Post()
  @Permissions("approvals.manage")
  async create(@Actor() actor: RequestActor, @ZBody(createApprovalWorkflowSchema) body: CreateApprovalWorkflowInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.workflows.create(actor, body, auditor), "Workflow créé");
  }

  @Patch(":id")
  @Permissions("approvals.manage")
  async update(
    @Actor() actor: RequestActor,
    @ZParams(idParamSchema) { id }: { id: string },
    @ZBody(updateApprovalWorkflowSchema) body: UpdateApprovalWorkflowInput,
    @Auditor() auditor: AuditActor,
  ) {
    return withMessage(await this.workflows.update(actor, id, body, auditor), "Workflow modifié");
  }

  @Delete(":id")
  @Permissions("approvals.manage")
  async remove(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }, @Auditor() auditor: AuditActor) {
    await this.workflows.remove(actor, id, auditor);
    return withMessage(null, "Workflow supprimé");
  }
}
