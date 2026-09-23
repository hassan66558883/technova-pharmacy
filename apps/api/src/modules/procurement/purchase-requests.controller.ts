import { Controller, Delete, Get, HttpCode, Patch, Post } from "@nestjs/common";
import { createPurchaseRequestSchema, idParamSchema, listPurchaseRequestsSchema, procurementReasonSchema, updatePurchaseRequestSchema, type CreatePurchaseRequestInput, type ListPurchaseRequestsQuery, type ProcurementReasonInput, type UpdatePurchaseRequestInput } from "@medpharma/shared";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated, withMessage } from "../../core/http/transform.interceptor.js";
import { PurchaseRequestsService } from "./purchase-requests.service.js";

type IdParam = { id: string };

@Controller("achats/demandes")
export class PurchaseRequestsController {
  constructor(private readonly requests: PurchaseRequestsService) {}

  @Get()
  @Permissions("purchase_requests.view")
  async list(@Actor() actor: RequestActor, @ZQuery(listPurchaseRequestsSchema) query: ListPurchaseRequestsQuery) {
    const { data, total } = await this.requests.list(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get(":id")
  @Permissions("purchase_requests.view")
  get(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.requests.get(actor, id);
  }

  @Post()
  @Permissions("purchase_requests.create")
  async create(@Actor() actor: RequestActor, @ZBody(createPurchaseRequestSchema) body: CreatePurchaseRequestInput, @Auditor() auditor: AuditActor) {
    const created = await this.requests.create(actor, body, auditor);
    return withMessage(created, `Demande d'achat ${created.number} créée`);
  }

  @Patch(":id")
  @Permissions("purchase_requests.update")
  update(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(updatePurchaseRequestSchema) body: UpdatePurchaseRequestInput, @Auditor() auditor: AuditActor) {
    return this.requests.update(actor, id, body, auditor);
  }

  @Delete(":id")
  @Permissions("purchase_requests.delete")
  async remove(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    await this.requests.remove(actor, id, auditor);
    return withMessage(null, "Brouillon supprimé");
  }

  @HttpCode(200)
  @Post(":id/soumettre")
  @Permissions("purchase_requests.update")
  async submit(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    return withMessage(await this.requests.submit(actor, id, auditor), "Demande soumise pour approbation");
  }

  @HttpCode(200)
  @Post(":id/approuver")
  @Permissions("purchase_requests.approve")
  async approve(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    return withMessage(await this.requests.approve(actor, id, auditor), "Demande approuvée");
  }

  @HttpCode(200)
  @Post(":id/rejeter")
  @Permissions("purchase_requests.reject")
  async reject(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(procurementReasonSchema) body: ProcurementReasonInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.requests.reject(actor, id, body.reason, auditor), "Demande rejetée");
  }

  @HttpCode(200)
  @Post(":id/annuler")
  @Permissions("purchase_requests.cancel")
  async cancel(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(procurementReasonSchema) body: ProcurementReasonInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.requests.cancel(actor, id, body.reason, auditor), "Demande annulée");
  }
}
