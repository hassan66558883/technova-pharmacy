import { Controller, Get, HttpCode, Post } from "@nestjs/common";
import {
  approvalHistorySchema,
  approveRequestSchema,
  cancelRequestSchema,
  idParamSchema,
  listApprovalRequestsSchema,
  rejectRequestSchema,
  type ApprovalHistoryQuery,
  type ApproveRequestInput,
  type CancelRequestInput,
  type ListApprovalRequestsQuery,
  type RejectRequestInput,
} from "@medpharma/shared";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated, withMessage } from "../../core/http/transform.interceptor.js";
import { ApprovalsService } from "./approvals.service.js";

/** Boîte de réception des approbations (§29). */
@Controller("approbations")
export class ApprovalsController {
  constructor(private readonly approvals: ApprovalsService) {}

  @Get()
  @Permissions("approvals.view")
  async list(@Actor() actor: RequestActor, @ZQuery(listApprovalRequestsSchema) query: ListApprovalRequestsQuery) {
    const { data, total } = await this.approvals.list(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  /** La boîte unifiée : le moteur plus les approbations en ligne des autres modules. */
  @Get("en-attente")
  @Permissions("approvals.view")
  pending(@Actor() actor: RequestActor) {
    return this.approvals.pending(actor);
  }

  @Get("historique")
  @Permissions("approvals.view")
  async history(@Actor() actor: RequestActor, @ZQuery(approvalHistorySchema) query: ApprovalHistoryQuery) {
    const { data, total } = await this.approvals.history(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get(":id")
  @Permissions("approvals.view")
  get(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }) {
    return this.approvals.get(actor, id);
  }

  @HttpCode(200)
  @Post(":id/approuver")
  @Permissions("approvals.approve")
  async approve(
    @Actor() actor: RequestActor,
    @ZParams(idParamSchema) { id }: { id: string },
    @ZBody(approveRequestSchema) body: ApproveRequestInput,
    @Auditor() auditor: AuditActor,
  ) {
    return withMessage(await this.approvals.act(actor, id, "APPROVED", body.comment, auditor), "Demande approuvée");
  }

  @HttpCode(200)
  @Post(":id/rejeter")
  @Permissions("approvals.reject")
  async reject(
    @Actor() actor: RequestActor,
    @ZParams(idParamSchema) { id }: { id: string },
    @ZBody(rejectRequestSchema) body: RejectRequestInput,
    @Auditor() auditor: AuditActor,
  ) {
    return withMessage(await this.approvals.act(actor, id, "REJECTED", body.comment, auditor), "Demande rejetée");
  }

  @HttpCode(200)
  // `approvals.view` suffit ici : le service n’autorise que le demandeur lui-même ou un détenteur de `approvals.manage`.
  @Post(":id/annuler")
  @Permissions("approvals.view")
  async cancel(
    @Actor() actor: RequestActor,
    @ZParams(idParamSchema) { id }: { id: string },
    @ZBody(cancelRequestSchema) body: CancelRequestInput,
    @Auditor() auditor: AuditActor,
  ) {
    return withMessage(await this.approvals.cancel(actor, id, body.comment, auditor), "Demande annulée");
  }
}
