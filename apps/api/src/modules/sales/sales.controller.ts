import { Controller, Get, HttpCode, Patch, Post } from "@nestjs/common";
import {
  approveCustomerReturnSchema,
  createCustomerReturnSchema,
  customerReturnReasonSchema,
  listCustomerReturnsSchema,
  type ApproveCustomerReturnInput,
  type CreateCustomerReturnInput,
  type CustomerReturnReasonInput,
  type ListCustomerReturnsQuery,
  cancelPrescriptionSchema,
  cancelSaleSchema,
  createPrescriptionSchema,
  listPrescriptionsSchema,
  updatePrescriptionSchema,
  type CancelPrescriptionInput,
  type CreatePrescriptionInput,
  type ListPrescriptionsQuery,
  type UpdatePrescriptionInput,
  closePosSessionSchema,
  createCashRegisterSchema,
  createSaleSchema,
  idParamSchema,
  listCashRegistersSchema,
  listPosSessionsSchema,
  listSalesSchema,
  openPosSessionSchema,
  posProductSearchSchema,
  updateCashRegisterSchema,
  type CancelSaleInput,
  type ClosePosSessionInput,
  type CreateCashRegisterInput,
  type CreateSaleInput,
  type ListCashRegistersQuery,
  type ListPosSessionsQuery,
  type ListSalesQuery,
  type OpenPosSessionInput,
  type PosProductSearchQuery,
  type UpdateCashRegisterInput,
} from "@technova/shared";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, AnyPermission, Auditor, Permissions, RequireFeature, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated, withMessage } from "../../core/http/transform.interceptor.js";
import { CustomerReturnsService } from "./customer-returns.service.js";
import { PosService } from "./pos.service.js";
import { PrescriptionsService } from "./prescriptions.service.js";
import { SalesService } from "./sales.service.js";

type IdParam = { id: string };

/** Le comptoir : postes de caisse, sessions, recherche produit. */
@Controller("caisse")
@RequireFeature("POS")
export class PosController {
  constructor(
    private readonly pos: PosService,
    private readonly sales: SalesService,
  ) {}

  @Get("postes")
  @Permissions("pos.view")
  registers(@Actor() actor: RequestActor, @ZQuery(listCashRegistersSchema) query: ListCashRegistersQuery) {
    return this.pos.registers(actor, query);
  }

  @Get("postes/:id")
  @Permissions("pos.view")
  register(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.pos.register(actor, id);
  }

  @Post("postes")
  @Permissions("pos.manage")
  async createRegister(@Actor() actor: RequestActor, @ZBody(createCashRegisterSchema) body: CreateCashRegisterInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.pos.createRegister(actor, body, auditor), "Caisse créée");
  }

  @Patch("postes/:id")
  @Permissions("pos.manage")
  async updateRegister(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(updateCashRegisterSchema) body: UpdateCashRegisterInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.pos.updateRegister(actor, id, body, auditor), "Caisse modifiée");
  }

  @Get("postes/:id/session")
  @Permissions("pos.view")
  current(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.pos.currentSession(actor, id);
  }

  @Get("sessions")
  @Permissions("pos.view")
  async sessions(@Actor() actor: RequestActor, @ZQuery(listPosSessionsSchema) query: ListPosSessionsQuery) {
    const { data, total } = await this.pos.sessions(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get("sessions/:id")
  @Permissions("pos.view")
  session(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.pos.session(actor, id);
  }

  @Post("sessions")
  @Permissions("pos.open")
  async open(@Actor() actor: RequestActor, @ZBody(openPosSessionSchema) body: OpenPosSessionInput, @Auditor() auditor: AuditActor) {
    const session = await this.pos.open(actor, body, auditor);
    return withMessage(session, `Session ${session.number} ouverte`);
  }

  @HttpCode(200)
  @Post("sessions/:id/cloturer")
  @Permissions("pos.close")
  async close(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(closePosSessionSchema) body: ClosePosSessionInput, @Auditor() auditor: AuditActor) {
    const session = await this.pos.close(actor, id, body, auditor);
    return withMessage(session, `Session ${session.number} clôturée`);
  }

  @Get("produits")
  @Permissions("pos.view")
  products(@Actor() actor: RequestActor, @ZQuery(posProductSearchSchema) query: PosProductSearchQuery) {
    return this.sales.searchProducts(actor, query);
  }
}

/** Les ventes : création au comptoir, consultation, facture, annulation. */
@Controller("ventes")
@RequireFeature("POS")
export class SalesController {
  constructor(private readonly sales: SalesService) {}

  @Get()
  @Permissions("sales.view")
  async list(@Actor() actor: RequestActor, @ZQuery(listSalesSchema) query: ListSalesQuery) {
    const { data, total } = await this.sales.list(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get(":id")
  @Permissions("sales.view")
  get(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.sales.get(actor, id);
  }

  @Get(":id/document")
  @Permissions("sales.view")
  document(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.sales.document(actor, id);
  }

  @Post()
  @Permissions("pos.sell")
  async create(@Actor() actor: RequestActor, @ZBody(createSaleSchema) body: CreateSaleInput, @Auditor() auditor: AuditActor) {
    const sale = await this.sales.create(actor, body, auditor);
    return withMessage(sale, `Vente ${sale.number} enregistrée`);
  }

  @HttpCode(200)
  @Post(":id/facture")
  @Permissions("sales.print")
  async invoice(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    const sale = await this.sales.invoice(actor, id, auditor);
    return withMessage(sale, `Facture ${sale.invoiceNumber} attribuée`);
  }

  @HttpCode(200)
  @Post(":id/annuler")
  @Permissions("sales.cancel")
  async cancel(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(cancelSaleSchema) body: CancelSaleInput, @Auditor() auditor: AuditActor) {
    const sale = await this.sales.cancel(actor, id, body.reason, auditor);
    return withMessage(sale, `Vente ${sale.number} annulée`);
  }
}

/** Les ordonnances : enregistrement, consultation, modification avant délivrance, annulation. */
@Controller("ordonnances")
@RequireFeature("PRESCRIPTIONS")
export class PrescriptionsController {
  constructor(private readonly prescriptions: PrescriptionsService) {}

  @Get()
  @AnyPermission("prescriptions.view", "pos.sell")
  async list(@Actor() actor: RequestActor, @ZQuery(listPrescriptionsSchema) query: ListPrescriptionsQuery) {
    const { data, total } = await this.prescriptions.list(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get(":id")
  @AnyPermission("prescriptions.view", "pos.sell")
  get(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.prescriptions.get(actor, id);
  }

  @Post()
  @Permissions("prescriptions.create")
  async create(@Actor() actor: RequestActor, @ZBody(createPrescriptionSchema) body: CreatePrescriptionInput, @Auditor() auditor: AuditActor) {
    const created = await this.prescriptions.create(actor, body, auditor);
    return withMessage(created, `Ordonnance ${created.number} enregistrée`);
  }

  @Patch(":id")
  @Permissions("prescriptions.update")
  async update(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(updatePrescriptionSchema) body: UpdatePrescriptionInput, @Auditor() auditor: AuditActor) {
    const updated = await this.prescriptions.update(actor, id, body, auditor);
    return withMessage(updated, `Ordonnance ${updated.number} modifiée`);
  }

  @HttpCode(200)
  @Post(":id/annuler")
  @Permissions("prescriptions.cancel")
  async cancel(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(cancelPrescriptionSchema) body: CancelPrescriptionInput, @Auditor() auditor: AuditActor) {
    const cancelled = await this.prescriptions.cancel(actor, id, body.reason, auditor);
    return withMessage(cancelled, `Ordonnance ${cancelled.number} annulée`);
  }
}

/** Les retours clients : demande sur une vente, approbation qui rend stock et argent, rejet, annulation. */
@Controller("retours")
@RequireFeature("RETURNS")
export class CustomerReturnsController {
  constructor(private readonly returns: CustomerReturnsService) {}

  @Get()
  @Permissions("customer_returns.view")
  async list(@Actor() actor: RequestActor, @ZQuery(listCustomerReturnsSchema) query: ListCustomerReturnsQuery) {
    const { data, total } = await this.returns.list(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get("vente/:id")
  @Permissions("customer_returns.create")
  returnable(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.returns.returnable(actor, id);
  }

  @Get(":id")
  @Permissions("customer_returns.view")
  get(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.returns.get(actor, id);
  }

  @Post()
  @Permissions("customer_returns.create")
  async create(@Actor() actor: RequestActor, @ZBody(createCustomerReturnSchema) body: CreateCustomerReturnInput, @Auditor() auditor: AuditActor) {
    const created = await this.returns.create(actor, body, auditor);
    return withMessage(created, `Retour ${created.number} demandé`);
  }

  @HttpCode(200)
  @Post(":id/approuver")
  @Permissions("customer_returns.approve")
  async approve(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(approveCustomerReturnSchema) body: ApproveCustomerReturnInput, @Auditor() auditor: AuditActor) {
    const approved = await this.returns.approve(actor, id, body.refundMethodId, auditor);
    return withMessage(approved, `Retour ${approved.number} approuvé`);
  }

  @HttpCode(200)
  @Post(":id/rejeter")
  @Permissions("customer_returns.reject")
  async reject(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(customerReturnReasonSchema) body: CustomerReturnReasonInput, @Auditor() auditor: AuditActor) {
    const rejected = await this.returns.reject(actor, id, body.reason, auditor);
    return withMessage(rejected, `Retour ${rejected.number} rejeté`);
  }

  @HttpCode(200)
  @Post(":id/annuler")
  @Permissions("customer_returns.cancel")
  async cancel(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(customerReturnReasonSchema) body: CustomerReturnReasonInput, @Auditor() auditor: AuditActor) {
    const cancelled = await this.returns.cancel(actor, id, body.reason, auditor);
    return withMessage(cancelled, `Retour ${cancelled.number} annulé`);
  }
}
