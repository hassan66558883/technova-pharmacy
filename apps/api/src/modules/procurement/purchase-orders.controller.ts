import { Controller, Get, HttpCode, Patch, Post } from "@nestjs/common";
import { createPurchaseOrderSchema, idParamSchema, listPurchaseOrdersSchema, procurementReasonSchema, updatePurchaseOrderSchema, type CreatePurchaseOrderInput, type ListPurchaseOrdersQuery, type ProcurementReasonInput, type UpdatePurchaseOrderInput } from "@medpharma/shared";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated, withMessage } from "../../core/http/transform.interceptor.js";
import { PurchaseOrdersService } from "./purchase-orders.service.js";

type IdParam = { id: string };

@Controller("achats/commandes")
export class PurchaseOrdersController {
  constructor(private readonly orders: PurchaseOrdersService) {}

  @Get()
  @Permissions("purchase_orders.view")
  async list(@Actor() actor: RequestActor, @ZQuery(listPurchaseOrdersSchema) query: ListPurchaseOrdersQuery) {
    const { data, total } = await this.orders.list(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get(":id")
  @Permissions("purchase_orders.view")
  get(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.orders.get(actor, id);
  }

  /** Les données complètes du bon de commande imprimable ; le client rend le document. */
  @Get(":id/document")
  @Permissions("purchase_orders.print")
  document(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    return this.orders.document(actor, id, auditor);
  }

  @Post()
  @Permissions("purchase_orders.create")
  async create(@Actor() actor: RequestActor, @ZBody(createPurchaseOrderSchema) body: CreatePurchaseOrderInput, @Auditor() auditor: AuditActor) {
    const created = await this.orders.create(actor, body, auditor);
    return withMessage(created, `Bon de commande ${created.number} créé`);
  }

  @Patch(":id")
  @Permissions("purchase_orders.update")
  update(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(updatePurchaseOrderSchema) body: UpdatePurchaseOrderInput, @Auditor() auditor: AuditActor) {
    return this.orders.update(actor, id, body, auditor);
  }

  @HttpCode(200)
  @Post(":id/soumettre")
  @Permissions("purchase_orders.update")
  async submit(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    const order = await this.orders.submit(actor, id, auditor);
    return withMessage(order, order.status === "APPROVED" ? "Bon de commande approuvé" : "Bon de commande en attente d'approbation");
  }

  @HttpCode(200)
  @Post(":id/approuver")
  @Permissions("purchase_orders.approve")
  async approve(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    return withMessage(await this.orders.approve(actor, id, auditor), "Bon de commande approuvé");
  }

  @HttpCode(200)
  @Post(":id/rejeter")
  @Permissions("purchase_orders.reject")
  async reject(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(procurementReasonSchema) body: ProcurementReasonInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.orders.reject(actor, id, body.reason, auditor), "Bon de commande rejeté");
  }

  @HttpCode(200)
  @Post(":id/envoyer")
  @Permissions("purchase_orders.update")
  async send(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    return withMessage(await this.orders.send(actor, id, auditor), "Bon de commande envoyé au fournisseur");
  }

  @HttpCode(200)
  @Post(":id/annuler")
  @Permissions("purchase_orders.cancel")
  async cancel(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(procurementReasonSchema) body: ProcurementReasonInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.orders.cancel(actor, id, body.reason, auditor), "Bon de commande annulé");
  }

  @HttpCode(200)
  @Post(":id/cloturer")
  @Permissions("purchase_orders.update")
  async close(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    return withMessage(await this.orders.close(actor, id, auditor), "Bon de commande clôturé");
  }
}
