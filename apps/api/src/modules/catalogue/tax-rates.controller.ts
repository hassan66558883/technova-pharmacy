import { Controller, Delete, Get, Patch, Post } from "@nestjs/common";
import { createTaxRateSchema, idParamSchema, updateTaxRateSchema, type CreateTaxRateInput, type UpdateTaxRateInput } from "@medpharma/shared";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, Auditor, Permissions, ZBody, ZParams } from "../../core/http/decorators.js";
import { withMessage } from "../../core/http/transform.interceptor.js";
import { ReferencesService } from "./references.service.js";

/** Taux de taxe (TVA, exonération) — un paramètre de la société, d'où `settings.*`. */
@Controller("taxes")
export class TaxRatesController {
  constructor(private readonly references: ReferencesService) {}

  @Get()
  @Permissions("settings.view")
  list(@Actor() actor: RequestActor) {
    return this.references.listTaxRates(actor);
  }

  @Post()
  @Permissions("settings.update")
  create(@Actor() actor: RequestActor, @ZBody(createTaxRateSchema) body: CreateTaxRateInput, @Auditor() auditor: AuditActor) {
    return this.references.createTaxRate(actor, body, auditor);
  }

  @Patch(":id")
  @Permissions("settings.update")
  update(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }, @ZBody(updateTaxRateSchema) body: UpdateTaxRateInput, @Auditor() auditor: AuditActor) {
    return this.references.updateTaxRate(actor, id, body, auditor);
  }

  @Delete(":id")
  @Permissions("settings.update")
  async remove(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }, @Auditor() auditor: AuditActor) {
    await this.references.removeTaxRate(actor, id, auditor);
    return withMessage(null, "Taux de taxe supprimé");
  }
}
