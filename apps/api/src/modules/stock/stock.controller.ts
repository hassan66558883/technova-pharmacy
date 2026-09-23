import { Controller, Get, HttpCode, Post, Res } from "@nestjs/common";
import {
  expiryDashboardSchema,
  exportStockMovementsSchema,
  fefoSimulateSchema,
  idParamSchema,
  listBatchesSchema,
  listStockLevelsSchema,
  listStockMovementsSchema,
  openingStockSchema,
  setBatchStatusSchema,
  type ExpiryDashboardQuery,
  type ExportStockMovementsQuery,
  type FefoSimulateInput,
  type ListBatchesQuery,
  type ListStockLevelsQuery,
  type ListStockMovementsQuery,
  type OpeningStockInput,
  type SetBatchStatusInput,
} from "@medpharma/shared";
import type { Response } from "express";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma } from "../../core/db.js";
import { Actor, AnyPermission, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated, raw, withMessage } from "../../core/http/transform.interceptor.js";
import { ExpiryService } from "./expiry.service.js";
import { StockService } from "./stock.service.js";

/** Niveaux, journal, lots, stock initial, expiration et FEFO. */
@Controller("stocks")
export class StockController {
  constructor(
    private readonly stock: StockService,
    private readonly expiry: ExpiryService,
  ) {}

  @Get()
  @Permissions("stock.view")
  async levels(@Actor() actor: RequestActor, @ZQuery(listStockLevelsSchema) query: ListStockLevelsQuery) {
    const { data, total } = await this.stock.levels(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get("produits/:id/resume")
  @Permissions("stock.view")
  summary(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }) {
    return this.stock.productSummary(actor.companyId, id);
  }

  /** Déclarée avant toute route paramétrée : « export » n'est pas un identifiant. */
  @Get("mouvements/export")
  @Permissions("stock.export")
  async exportMovements(@Actor() actor: RequestActor, @ZQuery(exportStockMovementsSchema) query: ExportStockMovementsQuery, @Auditor() auditor: AuditActor, @Res() res: Response) {
    const file = await this.stock.exportMovements(actor, query, auditor);
    res.setHeader("content-type", file.contentType);
    res.setHeader("content-disposition", `attachment; filename="${file.fileName}"`);
    res.send(file.buffer);
    return raw(undefined);
  }

  @Get("mouvements")
  @Permissions("stock.view")
  async movements(@Actor() actor: RequestActor, @ZQuery(listStockMovementsSchema) query: ListStockMovementsQuery) {
    const { data, total } = await this.stock.movements(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get("lots")
  @Permissions("batches.view")
  async batches(@Actor() actor: RequestActor, @ZQuery(listBatchesSchema) query: ListBatchesQuery) {
    const { data, total } = await this.stock.batches(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get("lots/:id")
  @Permissions("batches.view")
  batch(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }) {
    return this.stock.batch(actor, id);
  }

  /** La permission exacte dépend du statut visé ; le service la vérifie. */
  @HttpCode(200)
  @Post("lots/:id/statut")
  @AnyPermission("batches.update", "batches.release", "batches.block", "quality.release", "quality.block", "quality.update", "stock.adjust", "expiry.update")
  async setBatchStatus(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }, @ZBody(setBatchStatusSchema) body: SetBatchStatusInput, @Auditor() auditor: AuditActor) {
    const batch = await this.stock.setBatchStatusHttp(actor, id, body, auditor);
    return withMessage(batch, `Lot ${batch.batchNumber} : ${batch.status}`);
  }

  @Post("stock-initial")
  @Permissions("stock.adjust")
  async openingStock(@Actor() actor: RequestActor, @ZBody(openingStockSchema) body: OpeningStockInput, @Auditor() auditor: AuditActor) {
    const result = await this.stock.openingStock(actor, body, auditor);
    return withMessage(result, `${result.lines.length} lot(s) enregistré(s)`);
  }

  @Get("expiration")
  @Permissions("expiry.view")
  expiryDashboard(@Actor() actor: RequestActor, @ZQuery(expiryDashboardSchema) query: ExpiryDashboardQuery) {
    return this.expiry.dashboard(actor.companyId, query.warehouseId);
  }

  @HttpCode(200)
  @Post("expiration/rafraichir")
  @Permissions("expiry.update")
  async refreshExpiry(@Actor() actor: RequestActor, @Auditor() auditor: AuditActor) {
    const result = await this.expiry.runPass(actor.companyId, auditor);
    return withMessage(result, `${result.expiredMarked} lot(s) passé(s) en expiré`);
  }

  @HttpCode(200)
  @Post("fefo/simuler")
  @Permissions("stock.view")
  simulateFefo(@Actor() actor: RequestActor, @ZBody(fefoSimulateSchema) body: FefoSimulateInput) {
    return this.stock.allocateFefo(prisma, { companyId: actor.companyId, warehouseId: body.warehouseId, productId: body.productId, quantity: body.quantity, minShelfLifeDays: body.minShelfLifeDays });
  }
}
