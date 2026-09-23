import { Controller, Delete, Get, HttpCode, Patch, Post } from "@nestjs/common";
import {
  adminResetPasswordSchema,
  createUserSchema,
  idParamSchema,
  listUsersSchema,
  setUserStatusSchema,
  updateUserSchema,
  type AdminResetPasswordInput,
  type CreateUserInput,
  type ListUsersQuery,
  type SetUserStatusInput,
  type UpdateUserInput,
} from "@medpharma/shared";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated, withMessage } from "../../core/http/transform.interceptor.js";
import { AuthService } from "../auth/auth.service.js";
import { UsersService } from "./users.service.js";

@Controller("users")
export class UsersController {
  constructor(
    private readonly users: UsersService,
    private readonly auth: AuthService,
  ) {}

  @Get()
  @Permissions("users.view")
  async list(@Actor() actor: RequestActor, @ZQuery(listUsersSchema) query: ListUsersQuery) {
    const { data, total } = await this.users.list(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get(":id")
  @Permissions("users.view")
  get(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }) {
    return this.users.get(actor, id);
  }

  @Post()
  @Permissions("users.create")
  create(@Actor() actor: RequestActor, @ZBody(createUserSchema) body: CreateUserInput, @Auditor() auditor: AuditActor) {
    return this.users.create(actor, body, auditor);
  }

  @Patch(":id")
  @Permissions("users.update")
  update(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }, @ZBody(updateUserSchema) body: UpdateUserInput, @Auditor() auditor: AuditActor) {
    return this.users.update(actor, id, body, auditor);
  }

  @Post(":id/status")
  @Permissions("users.manage")
  setStatus(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }, @ZBody(setUserStatusSchema) body: SetUserStatusInput, @Auditor() auditor: AuditActor) {
    return this.users.setStatus(actor, id, body, auditor);
  }

  @HttpCode(200)
  @Post(":id/reset-password")
  @Permissions("users.manage")
  async resetPassword(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }, @ZBody(adminResetPasswordSchema) body: AdminResetPasswordInput, @Auditor() auditor: AuditActor) {
    await this.users.resetPassword(actor, id, body, auditor);
    return withMessage(null, "Mot de passe réinitialisé");
  }

  @HttpCode(200)
  @Post(":id/reset-mfa")
  @Permissions("users.manage")
  async resetMfa(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }, @Auditor() auditor: AuditActor) {
    await this.users.get(actor, id);
    await this.auth.adminResetMfa(id, auditor);
    return withMessage(null, "Second facteur réinitialisé");
  }

  @Delete(":id")
  @Permissions("users.delete")
  async remove(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }, @Auditor() auditor: AuditActor) {
    await this.users.remove(actor, id, auditor);
    return withMessage(null, "Compte archivé");
  }
}
