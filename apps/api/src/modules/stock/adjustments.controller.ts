import { Controller, Get, HttpCode, Post } from "@nestjs/common";
import { createAdjustmentSchema, idParamSchema, listAdjustmentsSchema, stockReasonSchema, type CreateAdjustmentInput, type ListAdjustmentsQuery, type StockReasonInput } from "@medpharma/shared";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated, withMessage } from "../../core/http/transform.interceptor.js";
import { AdjustmentsService } from "./adjustments.service.js";

type IdParam = { id: string };

@Controller("stocks/ajustements")
export class AdjustmentsController {
  constructor(private readonly adjustments: AdjustmentsService) {}

  @Get()
  @Permissions("stock.view")
  async list(@Actor() actor: RequestActor, @ZQuery(listAdjustmentsSchema) query: ListAdjustmentsQuery) {
    const { data, total } = await this.adjustments.list(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get(":id")
  @Permissions("stock.view")
  get(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.adjustments.get(actor, id);
  }

  @Post()
  @Permissions("stock.adjust")
  async create(@Actor() actor: RequestActor, @ZBody(createAdjustmentSchema) body: CreateAdjustmentInput, @Auditor() auditor: AuditActor) {
    const created = await this.adjustments.create(actor, body, auditor);
    return withMessage(created, created.status === "APPROVED" ? `Ajustement ${created.number} appliqué` : `Ajustement ${created.number} en attente d'approbation`);
  }

  @HttpCode(200)
  @Post(":id/approuver")
  @Permissions("stock.approve")
  async approve(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    return withMessage(await this.adjustments.approve(actor, id, auditor), "Ajustement approuvé et appliqué");
  }

  @HttpCode(200)
  @Post(":id/rejeter")
  @Permissions("stock.approve")
  async reject(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(stockReasonSchema) body: StockReasonInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.adjustments.reject(actor, id, body.reason, auditor), "Ajustement rejeté");
  }
}
