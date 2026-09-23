import { Controller, Get, HttpCode, Post } from "@nestjs/common";
import {
  createInventoryCountSchema,
  idParamSchema,
  inventoryCountEntriesSchema,
  listInventoryCountsSchema,
  stockReasonSchema,
  type CreateInventoryCountInput,
  type InventoryCountEntriesInput,
  type ListInventoryCountsQuery,
  type StockReasonInput,
} from "@medpharma/shared";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated, withMessage } from "../../core/http/transform.interceptor.js";
import { InventoryCountsService } from "./inventory-counts.service.js";

type IdParam = { id: string };

@Controller("stocks/inventaires")
export class InventoryCountsController {
  constructor(private readonly counts: InventoryCountsService) {}

  @Get()
  @Permissions("stock.view")
  async list(@Actor() actor: RequestActor, @ZQuery(listInventoryCountsSchema) query: ListInventoryCountsQuery) {
    const { data, total } = await this.counts.list(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get(":id")
  @Permissions("stock.view")
  get(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.counts.get(actor, id);
  }

  @Post()
  @Permissions("stock.adjust")
  create(@Actor() actor: RequestActor, @ZBody(createInventoryCountSchema) body: CreateInventoryCountInput, @Auditor() auditor: AuditActor) {
    return this.counts.create(actor, body, auditor);
  }

  @HttpCode(200)
  @Post(":id/comptages")
  @Permissions("stock.adjust")
  async enterCounts(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(inventoryCountEntriesSchema) body: InventoryCountEntriesInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.counts.enterCounts(actor, id, body, auditor), "Comptages enregistrés");
  }

  @HttpCode(200)
  @Post(":id/cloturer")
  @Permissions("stock.adjust")
  async close(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    return withMessage(await this.counts.close(actor, id, auditor), "Inventaire clôturé, en attente d'approbation");
  }

  @HttpCode(200)
  @Post(":id/approuver")
  @Permissions("stock.approve")
  async approve(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    return withMessage(await this.counts.approve(actor, id, auditor), "Inventaire approuvé");
  }

  @HttpCode(200)
  @Post(":id/annuler")
  @Permissions("stock.adjust")
  async cancel(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(stockReasonSchema) body: StockReasonInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.counts.cancel(actor, id, body.reason, auditor), "Inventaire annulé");
  }
}
