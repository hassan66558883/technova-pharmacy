import { Controller, Get, HttpCode, Post } from "@nestjs/common";
import { closePurchaseReturnSchema, createPurchaseReturnSchema, idParamSchema, listPurchaseReturnsSchema, procurementReasonSchema, type ClosePurchaseReturnInput, type CreatePurchaseReturnInput, type ListPurchaseReturnsQuery, type ProcurementReasonInput } from "@medpharma/shared";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated, withMessage } from "../../core/http/transform.interceptor.js";
import { PurchaseReturnsService } from "./purchase-returns.service.js";

type IdParam = { id: string };

@Controller("achats/retours")
export class PurchaseReturnsController {
  constructor(private readonly returns: PurchaseReturnsService) {}

  @Get()
  @Permissions("purchase_returns.view")
  async list(@Actor() actor: RequestActor, @ZQuery(listPurchaseReturnsSchema) query: ListPurchaseReturnsQuery) {
    const { data, total } = await this.returns.list(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get(":id")
  @Permissions("purchase_returns.view")
  get(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.returns.get(actor, id);
  }

  @Post()
  @Permissions("purchase_returns.create")
  async create(@Actor() actor: RequestActor, @ZBody(createPurchaseReturnSchema) body: CreatePurchaseReturnInput, @Auditor() auditor: AuditActor) {
    const created = await this.returns.create(actor, body, auditor);
    return withMessage(created, `Retour fournisseur ${created.number} demandé`);
  }

  @HttpCode(200)
  @Post(":id/approuver")
  @Permissions("purchase_returns.approve")
  async approve(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    return withMessage(await this.returns.approve(actor, id, auditor), "Retour approuvé");
  }

  @HttpCode(200)
  @Post(":id/rejeter")
  @Permissions("purchase_returns.reject")
  async reject(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(procurementReasonSchema) body: ProcurementReasonInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.returns.reject(actor, id, body.reason, auditor), "Retour rejeté");
  }

  @HttpCode(200)
  @Post(":id/expedier")
  @Permissions("purchase_returns.update")
  async ship(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    return withMessage(await this.returns.ship(actor, id, auditor), "Retour expédié : stock sorti");
  }

  @HttpCode(200)
  @Post(":id/cloturer")
  @Permissions("purchase_returns.update")
  async close(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(closePurchaseReturnSchema) body: ClosePurchaseReturnInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.returns.close(actor, id, body, auditor), "Retour clôturé");
  }

  @HttpCode(200)
  @Post(":id/annuler")
  @Permissions("purchase_returns.cancel")
  async cancel(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(procurementReasonSchema) body: ProcurementReasonInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.returns.cancel(actor, id, body.reason, auditor), "Retour annulé");
  }
}
