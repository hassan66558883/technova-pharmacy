import { Controller, Delete, Get, Patch, Post } from "@nestjs/common";
import { createUnitSchema, idParamSchema, updateUnitSchema, type CreateUnitInput, type UpdateUnitInput } from "@medpharma/shared";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, Auditor, Permissions, ZBody, ZParams } from "../../core/http/decorators.js";
import { withMessage } from "../../core/http/transform.interceptor.js";
import { ReferencesService } from "./references.service.js";

/** Unités de mesure — un paramètre de la société, d'où `settings.*`. */
@Controller("unites")
export class UnitsController {
  constructor(private readonly references: ReferencesService) {}

  @Get()
  @Permissions("settings.view")
  list(@Actor() actor: RequestActor) {
    return this.references.listUnits(actor);
  }

  @Post()
  @Permissions("settings.update")
  create(@Actor() actor: RequestActor, @ZBody(createUnitSchema) body: CreateUnitInput, @Auditor() auditor: AuditActor) {
    return this.references.createUnit(actor, body, auditor);
  }

  @Patch(":id")
  @Permissions("settings.update")
  update(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }, @ZBody(updateUnitSchema) body: UpdateUnitInput, @Auditor() auditor: AuditActor) {
    return this.references.updateUnit(actor, id, body, auditor);
  }

  @Delete(":id")
  @Permissions("settings.update")
  async remove(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }, @Auditor() auditor: AuditActor) {
    await this.references.removeUnit(actor, id, auditor);
    return withMessage(null, "Unité supprimée");
  }
}
