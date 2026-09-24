import { Controller, Delete, Get, Patch, Post } from "@nestjs/common";
import { createRoleSchema, idParamSchema, updateRoleSchema, type CreateRoleInput, type UpdateRoleInput } from "@technova/shared";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, Auditor, Permissions, RequireFeature, ZBody, ZParams } from "../../core/http/decorators.js";
import { withMessage } from "../../core/http/transform.interceptor.js";
import { RolesService } from "./roles.service.js";

@Controller()
export class RolesController {
  constructor(private readonly roles: RolesService) {}

  @Get("roles")
  @Permissions("roles.view")
  list(@Actor() actor: RequestActor) {
    return this.roles.list(actor);
  }

  @Get("permissions")
  @Permissions("roles.view")
  catalogue() {
    return this.roles.catalogue();
  }

  @Get("roles/:id")
  @Permissions("roles.view")
  get(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }) {
    return this.roles.get(actor, id);
  }

  @RequireFeature("ADVANCED_PERMISSIONS")
  @Post("roles")
  @Permissions("roles.create")
  create(@Actor() actor: RequestActor, @ZBody(createRoleSchema) body: CreateRoleInput, @Auditor() auditor: AuditActor) {
    return this.roles.create(actor, body, auditor);
  }

  @RequireFeature("ADVANCED_PERMISSIONS")
  @Patch("roles/:id")
  @Permissions("roles.update")
  update(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }, @ZBody(updateRoleSchema) body: UpdateRoleInput, @Auditor() auditor: AuditActor) {
    return this.roles.update(actor, id, body, auditor);
  }

  @RequireFeature("ADVANCED_PERMISSIONS")
  @Delete("roles/:id")
  @Permissions("roles.delete")
  async remove(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }, @Auditor() auditor: AuditActor) {
    await this.roles.remove(actor, id, auditor);
    return withMessage(null, "Rôle supprimé");
  }
}
