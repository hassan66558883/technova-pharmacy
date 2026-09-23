import { Controller, Get, HttpCode, Patch, Post } from "@nestjs/common";
import {
  convertQuotationSchema,
  createQuotationSchema,
  idParamSchema,
  listQuotationsSchema,
  salesReasonSchema,
  updateQuotationSchema,
  type ConvertQuotationInput,
  type CreateQuotationInput,
  type ListQuotationsQuery,
  type SalesReasonInput,
  type UpdateQuotationInput,
} from "@medpharma/shared";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated, withMessage } from "../../core/http/transform.interceptor.js";
import { QuotationsService } from "./quotations.service.js";

type IdParam = { id: string };

@Controller("ventes/devis")
export class QuotationsController {
  constructor(private readonly quotations: QuotationsService) {}

  @Get()
  @Permissions("sales_quotations.view")
  async list(@Actor() actor: RequestActor, @ZQuery(listQuotationsSchema) query: ListQuotationsQuery) {
    const { data, total } = await this.quotations.list(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get(":id")
  @Permissions("sales_quotations.view")
  get(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.quotations.get(actor, id);
  }

  @Get(":id/document")
  @Permissions("sales_quotations.print")
  document(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    return this.quotations.document(actor, id, auditor);
  }

  @Post()
  @Permissions("sales_quotations.create")
  async create(@Actor() actor: RequestActor, @ZBody(createQuotationSchema) body: CreateQuotationInput, @Auditor() auditor: AuditActor) {
    const created = await this.quotations.create(actor, body, auditor);
    return withMessage(created, `Devis ${created.number} créé`);
  }

  @Patch(":id")
  @Permissions("sales_quotations.update")
  async update(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(updateQuotationSchema) body: UpdateQuotationInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.quotations.update(actor, id, body, auditor), "Devis enregistré");
  }

  @HttpCode(200)
  @Post(":id/envoyer")
  @Permissions("sales_quotations.update")
  async send(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    return withMessage(await this.quotations.send(actor, id, auditor), "Devis marqué envoyé");
  }

  @HttpCode(200)
  @Post(":id/accepter")
  @Permissions("sales_quotations.update")
  async accept(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    return withMessage(await this.quotations.accept(actor, id, auditor), "Devis accepté");
  }

  @HttpCode(200)
  @Post(":id/refuser")
  @Permissions("sales_quotations.update")
  async reject(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(salesReasonSchema) body: SalesReasonInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.quotations.reject(actor, id, body.reason, auditor), "Devis refusé");
  }

  @HttpCode(200)
  @Post(":id/convertir")
  @Permissions("sales_orders.create")
  async convert(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(convertQuotationSchema) body: ConvertQuotationInput, @Auditor() auditor: AuditActor) {
    const order = await this.quotations.convert(actor, id, body, auditor);
    return withMessage(order, `Commande ${order.number} créée à partir du devis`);
  }

  @HttpCode(200)
  @Post(":id/annuler")
  @Permissions("sales_quotations.cancel")
  async cancel(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(salesReasonSchema) body: SalesReasonInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.quotations.cancel(actor, id, body.reason, auditor), "Devis annulé");
  }
}
