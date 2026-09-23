import { Controller, Get, HttpCode, Patch, Post } from "@nestjs/common";
import {
  createInvoiceSchema,
  idParamSchema,
  invoiceFromOrderSchema,
  issueInvoiceSchema,
  listInvoicesSchema,
  salesReasonSchema,
  updateInvoiceSchema,
  type CreateInvoiceInput,
  type InvoiceFromOrderInput,
  type IssueInvoiceInput,
  type ListInvoicesQuery,
  type SalesReasonInput,
  type UpdateInvoiceInput,
} from "@medpharma/shared";
import { z } from "zod";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated, withMessage } from "../../core/http/transform.interceptor.js";
import { InvoicesService } from "./invoices.service.js";

type IdParam = { id: string };
const orderIdParam = z.object({ orderId: z.uuid() });
const deliveryIdParam = z.object({ deliveryId: z.uuid() });

@Controller("ventes/factures")
export class InvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  @Get()
  @Permissions("receivables.view")
  async list(@Actor() actor: RequestActor, @ZQuery(listInvoicesSchema) query: ListInvoicesQuery) {
    const { data, total } = await this.invoices.list(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  /** Déclarée avant `:id` : « echues » n'est pas un identifiant. */
  @Get("echues")
  @Permissions("receivables.view")
  async overdue(@Actor() actor: RequestActor, @ZQuery(listInvoicesSchema) query: ListInvoicesQuery) {
    const { data, total } = await this.invoices.list(actor, { ...query, overdueOnly: true });
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @HttpCode(200)
  @Post("marquer-echues")
  @Permissions("receivables.approve")
  async markOverdue(@Actor() actor: RequestActor, @Auditor() auditor: AuditActor) {
    const result = await this.invoices.markOverdue(actor.companyId, auditor);
    return withMessage(result, `${result.marked} facture(s) passée(s) en échue(s)`);
  }

  @Get(":id")
  @Permissions("receivables.view")
  get(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.invoices.get(actor, id);
  }

  @Get(":id/document")
  @Permissions("receivables.print")
  document(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    return this.invoices.document(actor, id, auditor);
  }

  @Post()
  @Permissions("receivables.create")
  async create(@Actor() actor: RequestActor, @ZBody(createInvoiceSchema) body: CreateInvoiceInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.invoices.create(actor, body, auditor), "Facture brouillon créée");
  }

  @Post("depuis-commande/:orderId")
  @Permissions("receivables.create")
  async fromOrder(@Actor() actor: RequestActor, @ZParams(orderIdParam) { orderId }: { orderId: string }, @ZBody(invoiceFromOrderSchema) body: InvoiceFromOrderInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.invoices.createFromOrder(actor, orderId, body, auditor), "Facture brouillon créée depuis la commande");
  }

  @Post("depuis-livraison/:deliveryId")
  @Permissions("receivables.create")
  async fromDelivery(@Actor() actor: RequestActor, @ZParams(deliveryIdParam) { deliveryId }: { deliveryId: string }, @ZBody(invoiceFromOrderSchema) body: InvoiceFromOrderInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.invoices.createFromDelivery(actor, deliveryId, body, auditor), "Facture brouillon créée depuis la livraison");
  }

  @Patch(":id")
  @Permissions("receivables.create")
  async update(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(updateInvoiceSchema) body: UpdateInvoiceInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.invoices.update(actor, id, body, auditor), "Facture enregistrée");
  }

  @HttpCode(200)
  @Post(":id/emettre")
  @Permissions("receivables.create")
  async issue(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(issueInvoiceSchema) body: IssueInvoiceInput, @Auditor() auditor: AuditActor) {
    const issued = await this.invoices.issue(actor, id, body, auditor);
    return withMessage(issued, `Facture ${issued.number} émise`);
  }

  @HttpCode(200)
  @Post(":id/annuler")
  @Permissions("receivables.cancel")
  async cancel(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(salesReasonSchema) body: SalesReasonInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.invoices.cancel(actor, id, body.reason, auditor), "Facture annulée");
  }
}
