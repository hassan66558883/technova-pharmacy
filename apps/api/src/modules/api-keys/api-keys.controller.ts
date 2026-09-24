import { Controller, Delete, Get, Post } from "@nestjs/common";
import { createApiKeySchema, idParamSchema, type CreateApiKeyInput } from "@technova/shared";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, Auditor, Permissions, RequireFeature, ZBody, ZParams } from "../../core/http/decorators.js";
import { withMessage } from "../../core/http/transform.interceptor.js";
import { ApiKeysService } from "./api-keys.service.js";

@Controller("cles-api")
@RequireFeature("API")
export class ApiKeysController {
  constructor(private readonly keys: ApiKeysService) {}

  @Get()
  @Permissions("api_keys.view")
  list(@Actor() actor: RequestActor) {
    return this.keys.list(actor);
  }

  @Post()
  @Permissions("api_keys.create")
  async create(@Actor() actor: RequestActor, @ZBody(createApiKeySchema) body: CreateApiKeyInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.keys.create(actor, body, auditor), "Clé créée : copiez-la maintenant, elle ne sera plus affichée");
  }

  @Delete(":id")
  @Permissions("api_keys.delete")
  async revoke(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }, @Auditor() auditor: AuditActor) {
    return withMessage(await this.keys.revoke(actor, id, auditor), "Clé révoquée");
  }
}
