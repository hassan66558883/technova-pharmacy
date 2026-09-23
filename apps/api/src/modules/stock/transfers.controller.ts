import { Controller, Get, HttpCode, Post } from "@nestjs/common";
import {
  createTransferSchema,
  idParamSchema,
  listTransfersSchema,
  receiveTransferSchema,
  stockReasonSchema,
  type CreateTransferInput,
  type ListTransfersQuery,
  type ReceiveTransferInput,
  type StockReasonInput,
} from "@medpharma/shared";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated, withMessage } from "../../core/http/transform.interceptor.js";
import { TransfersService } from "./transfers.service.js";

type IdParam = { id: string };

@Controller("stocks/transferts")
export class TransfersController {
  constructor(private readonly transfers: TransfersService) {}

  @Get()
  @Permissions("stock.view")
  async list(@Actor() actor: RequestActor, @ZQuery(listTransfersSchema) query: ListTransfersQuery) {
    const { data, total } = await this.transfers.list(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get(":id")
  @Permissions("stock.view")
  get(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.transfers.get(actor, id);
  }

  @Post()
  @Permissions("stock.transfer")
  create(@Actor() actor: RequestActor, @ZBody(createTransferSchema) body: CreateTransferInput, @Auditor() auditor: AuditActor) {
    return this.transfers.create(actor, body, auditor);
  }

  @HttpCode(200)
  @Post(":id/approuver")
  @Permissions("stock.approve")
  async approve(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    return withMessage(await this.transfers.approve(actor, id, auditor), "Transfert approuvé");
  }

  @HttpCode(200)
  @Post(":id/expedier")
  @Permissions("stock.transfer")
  async ship(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    return withMessage(await this.transfers.ship(actor, id, auditor), "Transfert expédié");
  }

  @HttpCode(200)
  @Post(":id/recevoir")
  @Permissions("stock.transfer")
  async receive(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(receiveTransferSchema) body: ReceiveTransferInput, @Auditor() auditor: AuditActor) {
    const result = await this.transfers.receive(actor, id, body, auditor);
    return withMessage(result, result.discrepancies.length ? `Transfert reçu avec ${result.discrepancies.length} écart(s)` : "Transfert reçu");
  }

  @HttpCode(200)
  @Post(":id/annuler")
  @Permissions("stock.transfer")
  async cancel(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(stockReasonSchema) body: StockReasonInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.transfers.cancel(actor, id, body.reason, auditor), "Transfert annulé");
  }
}
