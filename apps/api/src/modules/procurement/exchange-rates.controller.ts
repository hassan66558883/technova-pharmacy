import { Controller, Get, Post } from "@nestjs/common";
import { createExchangeRateSchema, idParamSchema, listExchangeRatesSchema, type CreateExchangeRateInput, type ListExchangeRatesQuery } from "@medpharma/shared";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { withMessage } from "../../core/http/transform.interceptor.js";
import { ExchangeRatesService } from "./exchange-rates.service.js";
import { SupplierPerformanceService } from "./supplier-performance.service.js";

/** Taux de change (§44) : historique par devise, ajout d'un taux daté. Jamais de modification. */
@Controller("parametres/taux-de-change")
export class ExchangeRatesController {
  constructor(private readonly rates: ExchangeRatesService) {}

  @Get()
  @Permissions("settings.view")
  list(@Actor() actor: RequestActor, @ZQuery(listExchangeRatesSchema) query: ListExchangeRatesQuery) {
    return this.rates.list(actor, query);
  }

  @Post()
  @Permissions("settings.update")
  async create(@Actor() actor: RequestActor, @ZBody(createExchangeRateSchema) body: CreateExchangeRateInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.rates.create(actor, body, auditor), `Taux ${body.currency} enregistré`);
  }
}

/** Performance d'un fournisseur, calculée depuis ses commandes et réceptions. */
@Controller("fournisseurs")
export class SupplierPerformanceController {
  constructor(private readonly performance: SupplierPerformanceService) {}

  @Get(":id/performance")
  @Permissions("suppliers.view")
  get(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }) {
    return this.performance.performance(actor, id);
  }
}
