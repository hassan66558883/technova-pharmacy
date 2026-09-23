import { Controller, Get, HttpCode, Post } from "@nestjs/common";
import { applyCreditNoteSchema, createCreditNoteSchema, idParamSchema, listCreditNotesSchema, salesReasonSchema, type ApplyCreditNoteInput, type CreateCreditNoteInput, type ListCreditNotesQuery, type SalesReasonInput } from "@medpharma/shared";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated, withMessage } from "../../core/http/transform.interceptor.js";
import { CreditNotesService } from "./credit-notes.service.js";

type IdParam = { id: string };

@Controller("ventes/avoirs")
export class CreditNotesController {
  constructor(private readonly creditNotes: CreditNotesService) {}

  @Get()
  @Permissions("receivables.view")
  async list(@Actor() actor: RequestActor, @ZQuery(listCreditNotesSchema) query: ListCreditNotesQuery) {
    const { data, total } = await this.creditNotes.list(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get(":id")
  @Permissions("receivables.view")
  get(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.creditNotes.get(actor, id);
  }

  @Get(":id/document")
  @Permissions("receivables.print")
  document(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    return this.creditNotes.document(actor, id, auditor);
  }

  @Post()
  @Permissions("receivables.create")
  async create(@Actor() actor: RequestActor, @ZBody(createCreditNoteSchema) body: CreateCreditNoteInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.creditNotes.create(actor, body, auditor), "Avoir brouillon créé");
  }

  @HttpCode(200)
  @Post(":id/emettre")
  @Permissions("receivables.create")
  async issue(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    const issued = await this.creditNotes.issue(actor, id, auditor);
    return withMessage(issued, `Avoir ${issued.number} émis`);
  }

  @HttpCode(200)
  @Post(":id/imputer")
  @Permissions("receivables.create")
  async apply(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(applyCreditNoteSchema) body: ApplyCreditNoteInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.creditNotes.apply(actor, id, body, auditor), "Avoir imputé sur la facture");
  }

  @HttpCode(200)
  @Post(":id/annuler")
  @Permissions("receivables.cancel")
  async cancel(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(salesReasonSchema) body: SalesReasonInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.creditNotes.cancel(actor, id, body.reason, auditor), "Avoir annulé");
  }
}
