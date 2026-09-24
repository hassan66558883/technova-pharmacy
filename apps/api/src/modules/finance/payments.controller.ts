import { Controller, Delete, Get, HttpCode, Patch, Post, Res } from "@nestjs/common";
import {
  allocatePaymentSchema,
  createCustomerPaymentSchema,
  createPaymentMethodSchema,
  createSupplierPaymentSchema,
  exportPaymentsSchema,
  financeReasonSchema,
  idParamSchema,
  listPaymentMethodsSchema,
  listPaymentsSchema,
  updatePaymentMethodSchema,
  type AllocatePaymentInput,
  type CreateCustomerPaymentInput,
  type CreatePaymentMethodInput,
  type CreateSupplierPaymentInput,
  type ExportPaymentsQuery,
  type FinanceReasonInput,
  type ListPaymentMethodsQuery,
  type ListPaymentsQuery,
  type UpdatePaymentMethodInput,
} from "@technova/shared";
import type { Response } from "express";
import { z } from "zod";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, AnyPermission, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated, raw, withMessage } from "../../core/http/transform.interceptor.js";
import { PaymentMethodsService } from "./payment-methods.service.js";
import { PaymentsService } from "./payments.service.js";

type IdParam = { id: string };

const openDocumentsSchema = z.object({ customerId: z.uuid().optional(), supplierId: z.uuid().optional() });

/** Modes de paiement (§24) : configurables, y compris le fournisseur d'un Mobile Money. */
@Controller("finance/modes-paiement")
export class PaymentMethodsController {
  constructor(private readonly methods: PaymentMethodsService) {}

  @Get()
  @AnyPermission("settings.view", "payments.view", "expenses.view", "pos.sell")
  async list(@Actor() actor: RequestActor, @ZQuery(listPaymentMethodsSchema) query: ListPaymentMethodsQuery) {
    const { data, total } = await this.methods.list(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get(":id")
  @AnyPermission("settings.view", "payments.view")
  get(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.methods.get(actor, id);
  }

  @Post()
  @Permissions("settings.update")
  async create(@Actor() actor: RequestActor, @ZBody(createPaymentMethodSchema) body: CreatePaymentMethodInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.methods.create(actor, body, auditor), "Mode de paiement créé");
  }

  @Patch(":id")
  @Permissions("settings.update")
  async update(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(updatePaymentMethodSchema) body: UpdatePaymentMethodInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.methods.update(actor, id, body, auditor), "Mode de paiement enregistré");
  }

  @Delete(":id")
  @Permissions("settings.update")
  async remove(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    return withMessage(await this.methods.remove(actor, id, auditor), "Mode de paiement supprimé");
  }
}

/** Paiements (§23, §29, §36) : encaissements, décaissements, autorisation, reçu. */
@Controller("finance/paiements")
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Get()
  @Permissions("payments.view")
  async list(@Actor() actor: RequestActor, @ZQuery(listPaymentsSchema) query: ListPaymentsQuery) {
    const { data, total } = await this.payments.list(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  /** Déclaré avant `:id` : « totaux » n'est pas un identifiant. */
  @Get("totaux")
  @Permissions("payments.view")
  async totals(@Actor() actor: RequestActor, @ZQuery(listPaymentsSchema) query: ListPaymentsQuery) {
    const { total, totalIn, totalOut } = await this.payments.list(actor, { ...query, page: 1, pageSize: 1 });
    return { total, totalIn, totalOut };
  }

  @Get("documents-ouverts")
  @Permissions("payments.view")
  openDocuments(@Actor() actor: RequestActor, @ZQuery(openDocumentsSchema) query: { customerId?: string; supplierId?: string }) {
    return this.payments.openDocuments(actor, query);
  }

  @Get("export")
  @Permissions("payments.export")
  async export(@Actor() actor: RequestActor, @ZQuery(exportPaymentsSchema) query: ExportPaymentsQuery, @Auditor() auditor: AuditActor, @Res() res: Response) {
    const file = await this.payments.export(actor, query, auditor);
    res.setHeader("content-type", file.contentType);
    res.setHeader("content-disposition", `attachment; filename="${file.fileName}"`);
    res.send(file.body);
    return raw(undefined);
  }

  @Post("encaissement")
  @Permissions("payments.create")
  async receive(@Actor() actor: RequestActor, @ZBody(createCustomerPaymentSchema) body: CreateCustomerPaymentInput, @Auditor() auditor: AuditActor) {
    const payment = await this.payments.receive(actor, body, auditor);
    return withMessage(payment, `Encaissement ${payment.number} enregistré — reçu ${payment.receiptNumber ?? ""}`);
  }

  /** Le décaissement exige en plus les droits des dettes : un commercial n'y accède pas. */
  @Post("decaissement")
  @Permissions("payments.create", "payables.create")
  async pay(@Actor() actor: RequestActor, @ZBody(createSupplierPaymentSchema) body: CreateSupplierPaymentInput, @Auditor() auditor: AuditActor) {
    this.payments.assertCanDisburse(actor);
    const payment = await this.payments.pay(actor, body, auditor);
    return withMessage(payment, payment.status === "PENDING_APPROVAL" ? `Décaissement ${payment.number} en attente d'autorisation` : `Décaissement ${payment.number} enregistré`);
  }

  @Get(":id")
  @Permissions("payments.view")
  get(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.payments.get(actor, id);
  }

  @Get(":id/recu")
  @Permissions("payments.print")
  receipt(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    return this.payments.receipt(actor, id, auditor);
  }

  @HttpCode(200)
  @Post(":id/imputer")
  @Permissions("payments.update")
  async allocate(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(allocatePaymentSchema) body: AllocatePaymentInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.payments.allocate(actor, id, body, auditor), "Imputation enregistrée");
  }

  @HttpCode(200)
  @Post(":id/approuver")
  @Permissions("payments.approve")
  async approve(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    const payment = await this.payments.approve(actor, id, auditor);
    return withMessage(payment, `Décaissement ${payment.number} autorisé`);
  }

  @HttpCode(200)
  @Post(":id/rejeter")
  @Permissions("payments.approve")
  async reject(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(financeReasonSchema) body: FinanceReasonInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.payments.reject(actor, id, body.reason, auditor), "Décaissement refusé");
  }

  @HttpCode(200)
  @Post(":id/annuler")
  @Permissions("payments.cancel")
  async cancel(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(financeReasonSchema) body: FinanceReasonInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.payments.cancel(actor, id, body.reason, auditor), "Paiement annulé et contre-passé");
  }
}
