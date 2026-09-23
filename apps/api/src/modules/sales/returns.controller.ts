import { Controller, Get, HttpCode, Post } from "@nestjs/common";
import {
  createSalesReturnSchema,
  idParamSchema,
  listSalesReturnsSchema,
  receiveSalesReturnSchema,
  salesReasonSchema,
  salesReturnQcSchema,
  type CreateSalesReturnInput,
  type ListSalesReturnsQuery,
  type ReceiveSalesReturnInput,
  type SalesReasonInput,
  type SalesReturnQcInput,
} from "@medpharma/shared";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, AnyPermission, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated, withMessage } from "../../core/http/transform.interceptor.js";
import { SalesReturnsService } from "./returns.service.js";

type IdParam = { id: string };

@Controller("ventes/retours")
export class SalesReturnsController {
  constructor(private readonly returns: SalesReturnsService) {}

  @Get()
  @Permissions("sales_returns.view")
  async list(@Actor() actor: RequestActor, @ZQuery(listSalesReturnsSchema) query: ListSalesReturnsQuery) {
    const { data, total } = await this.returns.list(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get(":id")
  @Permissions("sales_returns.view")
  get(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.returns.get(actor, id);
  }

  @Post()
  @Permissions("sales_returns.create")
  async create(@Actor() actor: RequestActor, @ZBody(createSalesReturnSchema) body: CreateSalesReturnInput, @Auditor() auditor: AuditActor) {
    const created = await this.returns.create(actor, body, auditor);
    return withMessage(created, `Retour ${created.number} demandé`);
  }

  @HttpCode(200)
  @Post(":id/approuver")
  @Permissions("sales_returns.approve")
  async approve(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    return withMessage(await this.returns.approve(actor, id, auditor), "Retour approuvé");
  }

  @HttpCode(200)
  @Post(":id/rejeter")
  @Permissions("sales_returns.reject")
  async reject(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(salesReasonSchema) body: SalesReasonInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.returns.reject(actor, id, body.reason, auditor), "Retour rejeté");
  }

  @HttpCode(200)
  @Post(":id/annuler")
  @Permissions("sales_returns.cancel")
  async cancel(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(salesReasonSchema) body: SalesReasonInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.returns.cancel(actor, id, body.reason, auditor), "Retour annulé");
  }

  /** Réception : un lot de retour par ligne, toujours en quarantaine (§22). */
  @HttpCode(200)
  @Post(":id/receptionner")
  @Permissions("sales_returns.receive")
  async receive(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(receiveSalesReturnSchema) body: ReceiveSalesReturnInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.returns.receive(actor, id, body, auditor), "Retour réceptionné en quarantaine");
  }

  /** La permission exacte dépend du résultat demandé ; le service la vérifie ligne par ligne. */
  @HttpCode(200)
  @Post(":id/controle-qualite")
  @AnyPermission("sales_returns.release", "sales_returns.block")
  async qualityControl(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(salesReturnQcSchema) body: SalesReturnQcInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.returns.qualityControl(actor, id, body, auditor), "Contrôle qualité enregistré");
  }

  @HttpCode(200)
  @Post(":id/cloturer")
  @Permissions("sales_returns.update")
  async close(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    return withMessage(await this.returns.close(actor, id, auditor), "Retour clôturé");
  }

  @Post(":id/generer-avoir")
  @Permissions("sales_returns.approve")
  async generateCreditNote(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    const note = await this.returns.generateCreditNote(actor, id, auditor);
    return withMessage(note, `Avoir ${note.number} émis pour le retour`);
  }
}
