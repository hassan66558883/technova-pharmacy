import { Controller, Get, HttpCode, Patch, Post } from "@nestjs/common";
import {
  createSalesOrderSchema,
  creditDecisionSchema,
  idParamSchema,
  listSalesOrdersSchema,
  salesReasonSchema,
  updateSalesOrderSchema,
  type CreateSalesOrderInput,
  type CreditDecisionInput,
  type ListSalesOrdersQuery,
  type SalesReasonInput,
  type UpdateSalesOrderInput,
} from "@medpharma/shared";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated, withMessage } from "../../core/http/transform.interceptor.js";
import { SalesOrdersService } from "./orders.service.js";

type IdParam = { id: string };

@Controller("ventes/commandes")
export class SalesOrdersController {
  constructor(private readonly orders: SalesOrdersService) {}

  @Get()
  @Permissions("sales_orders.view")
  async list(@Actor() actor: RequestActor, @ZQuery(listSalesOrdersSchema) query: ListSalesOrdersQuery) {
    const { data, total } = await this.orders.list(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get(":id")
  @Permissions("sales_orders.view")
  get(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.orders.get(actor, id);
  }

  @Get(":id/document")
  @Permissions("sales_orders.print")
  document(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    return this.orders.document(actor, id, auditor);
  }

  @Post()
  @Permissions("sales_orders.create")
  async create(@Actor() actor: RequestActor, @ZBody(createSalesOrderSchema) body: CreateSalesOrderInput, @Auditor() auditor: AuditActor) {
    const created = await this.orders.create(actor, body, auditor);
    return withMessage(created, `Commande ${created.number} créée`);
  }

  @Patch(":id")
  @Permissions("sales_orders.update")
  async update(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(updateSalesOrderSchema) body: UpdateSalesOrderInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.orders.update(actor, id, body, auditor), "Commande enregistrée");
  }

  /** Contrôle crédit puis réservation FEFO, en une transaction. */
  @HttpCode(200)
  @Post(":id/confirmer")
  @Permissions("sales_orders.update")
  async confirm(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    const order = await this.orders.confirm(actor, id, auditor);
    return withMessage(order, order.status === "PENDING_CREDIT" ? `Commande ${order.number} en attente de validation crédit` : `Commande ${order.number} confirmée`);
  }

  @HttpCode(200)
  @Post(":id/approuver-credit")
  @Permissions("sales_orders.approve")
  async approveCredit(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(creditDecisionSchema) body: CreditDecisionInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.orders.approveCredit(actor, id, body.note ?? null, auditor), "Crédit approuvé, commande confirmée");
  }

  @HttpCode(200)
  @Post(":id/refuser-credit")
  @Permissions("sales_orders.approve")
  async rejectCredit(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(salesReasonSchema) body: SalesReasonInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.orders.rejectCredit(actor, id, body.reason, auditor), "Crédit refusé");
  }

  @HttpCode(200)
  @Post(":id/liberer")
  @Permissions("sales_orders.release")
  async release(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(salesReasonSchema) body: SalesReasonInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.orders.release(actor, id, body.reason, auditor), "Réservations libérées");
  }

  @HttpCode(200)
  @Post(":id/annuler")
  @Permissions("sales_orders.cancel")
  async cancel(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(salesReasonSchema) body: SalesReasonInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.orders.cancel(actor, id, body.reason, auditor), "Commande annulée");
  }

  @HttpCode(200)
  @Post(":id/cloturer")
  @Permissions("sales_orders.update")
  async close(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    return withMessage(await this.orders.close(actor, id, auditor), "Commande clôturée");
  }
}
