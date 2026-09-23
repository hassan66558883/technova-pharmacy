import { Controller, Get, Patch } from "@nestjs/common";
import { updateSettingsSchema, type UpdateSettingsInput } from "@medpharma/shared";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, Auditor, Permissions, ZBody } from "../../core/http/decorators.js";
import { SettingsService } from "./settings.service.js";

@Controller("settings")
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  @Permissions("settings.view")
  list(@Actor() actor: RequestActor) {
    return this.settings.list(actor);
  }

  @Patch()
  @Permissions("settings.update")
  update(@Actor() actor: RequestActor, @ZBody(updateSettingsSchema) body: UpdateSettingsInput, @Auditor() auditor: AuditActor) {
    return this.settings.update(actor, body, auditor);
  }
}
