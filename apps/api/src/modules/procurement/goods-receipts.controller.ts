import { Controller, Get, HttpCode, Post } from "@nestjs/common";
import { createGoodsReceiptSchema, idParamSchema, listGoodsReceiptsSchema, procurementReasonSchema, qualityControlSchema, receiveGoodsReceiptSchema, type CreateGoodsReceiptInput, type ListGoodsReceiptsQuery, type ProcurementReasonInput, type QualityControlInput, type ReceiveGoodsReceiptInput } from "@medpharma/shared";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, AnyPermission, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated, withMessage } from "../../core/http/transform.interceptor.js";
import { GoodsReceiptsService } from "./goods-receipts.service.js";

type IdParam = { id: string };

@Controller("achats/receptions")
export class GoodsReceiptsController {
  constructor(private readonly receipts: GoodsReceiptsService) {}

  @Get()
  @Permissions("goods_receipts.view")
  async list(@Actor() actor: RequestActor, @ZQuery(listGoodsReceiptsSchema) query: ListGoodsReceiptsQuery) {
    const { data, total } = await this.receipts.list(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get(":id")
  @Permissions("goods_receipts.view")
  get(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.receipts.get(actor, id);
  }

  @Post()
  @Permissions("goods_receipts.create")
  async create(@Actor() actor: RequestActor, @ZBody(createGoodsReceiptSchema) body: CreateGoodsReceiptInput, @Auditor() auditor: AuditActor) {
    const created = await this.receipts.create(actor, body, auditor);
    return withMessage(created, `Réception ${created.number} préparée`);
  }

  @HttpCode(200)
  @Post(":id/receptionner")
  @Permissions("goods_receipts.receive")
  async receive(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(receiveGoodsReceiptSchema) body: ReceiveGoodsReceiptInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.receipts.receive(actor, id, body.notes, auditor), "Marchandise réceptionnée : lots créés");
  }

  @HttpCode(200)
  @Post(":id/controle-qualite")
  @AnyPermission("quality.release", "quality.block")
  async qualityControl(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(qualityControlSchema) body: QualityControlInput, @Auditor() auditor: AuditActor) {
    const receipt = await this.receipts.qualityControl(actor, id, body, auditor);
    return withMessage(receipt, `Contrôle qualité terminé (${receipt.qcStatus})`);
  }

  @HttpCode(200)
  @Post(":id/annuler")
  @Permissions("goods_receipts.cancel")
  async cancel(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(procurementReasonSchema) body: ProcurementReasonInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.receipts.cancel(actor, id, body.reason, auditor), "Réception annulée");
  }
}
