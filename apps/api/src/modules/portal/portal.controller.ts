import { Controller, Get, Post } from "@nestjs/common";
import {
  createPortalOrderSchema,
  idParamSchema,
  portalCatalogueSchema,
  portalDocumentsSchema,
  portalListSchema,
  portalStatementSchema,
  type CreatePortalOrderInput,
  type PortalCatalogueQuery,
  type PortalDocumentsQuery,
  type PortalListQuery,
  type PortalStatementQuery,
} from "@medpharma/shared";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated } from "../../core/http/transform.interceptor.js";
import { PortalService } from "./portal.service.js";

type IdParam = { id: string };

/**
 * Portail client (§10, §27). Les permissions sont celles du rôle
 * `CUSTOMER_USER` ; le périmètre, lui, ne vient jamais de la requête — le
 * service le tire de `actor.customerId` et refuse un compte interne.
 */
@Controller("portail")
export class PortalController {
  constructor(private readonly portal: PortalService) {}

  @Get("moi")
  @Permissions("sales_orders.view")
  me(@Actor() actor: RequestActor) {
    return this.portal.me(actor);
  }

  @Get("catalogue")
  @Permissions("products.view")
  async catalogue(@Actor() actor: RequestActor, @ZQuery(portalCatalogueSchema) query: PortalCatalogueQuery) {
    const { data, total } = await this.portal.catalogue(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get("commandes")
  @Permissions("sales_orders.view")
  async orders(@Actor() actor: RequestActor, @ZQuery(portalListSchema) query: PortalListQuery) {
    const { data, total } = await this.portal.listOrders(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Post("commandes")
  @Permissions("sales_orders.create")
  createOrder(@Actor() actor: RequestActor, @ZBody(createPortalOrderSchema) body: CreatePortalOrderInput, @Auditor() auditor: AuditActor) {
    return this.portal.createOrder(actor, body, auditor);
  }

  @Get("commandes/:id")
  @Permissions("sales_orders.view")
  order(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.portal.getOrder(actor, id);
  }

  @Get("livraisons")
  @Permissions("deliveries.view")
  async deliveries(@Actor() actor: RequestActor, @ZQuery(portalListSchema) query: PortalListQuery) {
    const { data, total } = await this.portal.listDeliveries(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get("livraisons/:id")
  @Permissions("deliveries.view")
  delivery(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.portal.getDelivery(actor, id);
  }

  @Get("factures")
  @Permissions("receivables.view")
  async invoices(@Actor() actor: RequestActor, @ZQuery(portalListSchema) query: PortalListQuery) {
    const { data, total } = await this.portal.listInvoices(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get("factures/:id/document")
  @Permissions("receivables.print")
  invoiceDocument(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    return this.portal.invoiceDocument(actor, id, auditor);
  }

  @Get("releve")
  @Permissions("receivables.view")
  statement(@Actor() actor: RequestActor, @ZQuery(portalStatementSchema) query: PortalStatementQuery) {
    return this.portal.statement(actor, query);
  }

  @Get("documents")
  @Permissions("documents.view")
  documents(@Actor() actor: RequestActor, @ZQuery(portalDocumentsSchema) query: PortalDocumentsQuery) {
    return this.portal.documents(actor, query);
  }
}
