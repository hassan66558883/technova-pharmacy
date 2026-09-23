import { Controller, Get, HttpCode, Patch, Post } from "@nestjs/common";
import {
  agingSchema,
  createSupplierInvoiceSchema,
  dueScheduleSchema,
  financeReasonSchema,
  idParamSchema,
  listPayablesSchema,
  listSupplierInvoicesSchema,
  updateSupplierInvoiceSchema,
  type AgingQuery,
  type CreateSupplierInvoiceInput,
  type DueScheduleQuery,
  type FinanceReasonInput,
  type ListPayablesQuery,
  type ListSupplierInvoicesQuery,
  type UpdateSupplierInvoiceInput,
} from "@medpharma/shared";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated, withMessage } from "../../core/http/transform.interceptor.js";
import { PayablesService } from "./payables.service.js";

type IdParam = { id: string };

/** Dettes fournisseurs (§23) : encours, balance âgée, échéancier, factures. */
@Controller("finance/dettes")
export class PayablesController {
  constructor(private readonly payables: PayablesService) {}

  @Get()
  @Permissions("payables.view")
  async bySupplier(@Actor() actor: RequestActor, @ZQuery(listPayablesSchema) query: ListPayablesQuery) {
    const { data, total } = await this.payables.bySupplier(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get("totaux")
  @Permissions("payables.view")
  async totals(@Actor() actor: RequestActor, @ZQuery(listPayablesSchema) query: ListPayablesQuery) {
    const { total, totalDue, totalOverdue, totalNotDue } = await this.payables.bySupplier(actor, { ...query, page: 1, pageSize: 1 });
    return { suppliers: total, totalDue, totalOverdue, totalNotDue };
  }

  @Get("balance-agee")
  @Permissions("payables.view")
  aging(@Actor() actor: RequestActor, @ZQuery(agingSchema) query: AgingQuery) {
    return this.payables.aging(actor, query);
  }

  @Get("echeances")
  @Permissions("payables.view")
  dueSchedule(@Actor() actor: RequestActor, @ZQuery(dueScheduleSchema) query: DueScheduleQuery) {
    return this.payables.dueSchedule(actor, query);
  }

  @Get("factures")
  @Permissions("payables.view")
  async listInvoices(@Actor() actor: RequestActor, @ZQuery(listSupplierInvoicesSchema) query: ListSupplierInvoicesQuery) {
    const { data, total } = await this.payables.listInvoices(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Post("factures")
  @Permissions("payables.create")
  async createInvoice(@Actor() actor: RequestActor, @ZBody(createSupplierInvoiceSchema) body: CreateSupplierInvoiceInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.payables.createInvoice(actor, body, auditor), "Facture fournisseur enregistrée en brouillon");
  }

  @Get("factures/:id")
  @Permissions("payables.view")
  getInvoice(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.payables.getInvoice(actor, id);
  }

  @Patch("factures/:id")
  @Permissions("payables.create")
  async updateInvoice(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(updateSupplierInvoiceSchema) body: UpdateSupplierInvoiceInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.payables.updateInvoice(actor, id, body, auditor), "Facture fournisseur enregistrée");
  }

  @HttpCode(200)
  @Post("factures/:id/emettre")
  @Permissions("payables.create")
  async issueInvoice(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    const invoice = await this.payables.issueInvoice(actor, id, auditor);
    return withMessage(invoice, `Facture fournisseur ${invoice.number} émise`);
  }

  @HttpCode(200)
  @Post("factures/:id/annuler")
  @Permissions("payables.cancel")
  async cancelInvoice(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(financeReasonSchema) body: FinanceReasonInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.payables.cancelInvoice(actor, id, body.reason, auditor), "Facture fournisseur annulée");
  }

  @HttpCode(200)
  @Post("marquer-echues")
  @Permissions("payables.approve")
  async markOverdue(@Actor() actor: RequestActor, @Auditor() auditor: AuditActor) {
    const result = await this.payables.markOverdue(actor.companyId, auditor);
    return withMessage(result, `${result.marked} facture(s) fournisseur(s) passée(s) en échue(s)`);
  }
}
