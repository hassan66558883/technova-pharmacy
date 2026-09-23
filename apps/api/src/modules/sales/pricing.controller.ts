import { Controller, Get, HttpCode, Patch, Post } from "@nestjs/common";
import {
  createPriceListSchema,
  createPromotionSchema,
  idParamSchema,
  listPriceListsSchema,
  listPromotionsSchema,
  simulatePriceSchema,
  updatePriceListSchema,
  updatePromotionSchema,
  type CreatePriceListInput,
  type CreatePromotionInput,
  type ListPriceListsQuery,
  type ListPromotionsQuery,
  type SimulatePriceInput,
  type UpdatePriceListInput,
  type UpdatePromotionInput,
} from "@medpharma/shared";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated, withMessage } from "../../core/http/transform.interceptor.js";
import { PricingService } from "./pricing.service.js";

type IdParam = { id: string };

/** Listes de prix, promotions et simulation de prix. */
@Controller("ventes")
export class PricingController {
  constructor(private readonly pricing: PricingService) {}

  @Get("tarifs")
  @Permissions("sales_orders.view")
  async listPriceLists(@Actor() actor: RequestActor, @ZQuery(listPriceListsSchema) query: ListPriceListsQuery) {
    const { data, total } = await this.pricing.listPriceLists(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get("tarifs/:id")
  @Permissions("sales_orders.view")
  getPriceList(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.pricing.getPriceList(actor, id);
  }

  @Post("tarifs")
  @Permissions("sales_orders.update")
  async createPriceList(@Actor() actor: RequestActor, @ZBody(createPriceListSchema) body: CreatePriceListInput, @Auditor() auditor: AuditActor) {
    const created = await this.pricing.createPriceList(actor, body, auditor);
    return withMessage(created, `Liste de prix ${created.code} créée`);
  }

  @Patch("tarifs/:id")
  @Permissions("sales_orders.update")
  async updatePriceList(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(updatePriceListSchema) body: UpdatePriceListInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.pricing.updatePriceList(actor, id, body, auditor), "Liste de prix enregistrée");
  }

  @Get("promotions")
  @Permissions("sales_orders.view")
  async listPromotions(@Actor() actor: RequestActor, @ZQuery(listPromotionsSchema) query: ListPromotionsQuery) {
    const { data, total } = await this.pricing.listPromotions(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Post("promotions")
  @Permissions("sales_orders.update")
  async createPromotion(@Actor() actor: RequestActor, @ZBody(createPromotionSchema) body: CreatePromotionInput, @Auditor() auditor: AuditActor) {
    const created = await this.pricing.createPromotion(actor, body, auditor);
    return withMessage(created, `Promotion ${created.code} créée`);
  }

  @Patch("promotions/:id")
  @Permissions("sales_orders.update")
  async updatePromotion(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(updatePromotionSchema) body: UpdatePromotionInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.pricing.updatePromotion(actor, id, body, auditor), "Promotion enregistrée");
  }

  @HttpCode(200)
  @Post("tarification/simuler")
  @Permissions("sales_orders.view")
  simulate(@Actor() actor: RequestActor, @ZBody(simulatePriceSchema) body: SimulatePriceInput) {
    return this.pricing.simulate(actor, body);
  }
}
