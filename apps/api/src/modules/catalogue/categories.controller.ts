import { Controller, Delete, Get, Patch, Post } from "@nestjs/common";
import {
  createCategorySchema,
  idParamSchema,
  listCategoriesSchema,
  updateCategorySchema,
  type CreateCategoryInput,
  type ListCategoriesQuery,
  type UpdateCategoryInput,
} from "@medpharma/shared";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { withMessage } from "../../core/http/transform.interceptor.js";
import { ReferencesService } from "./references.service.js";

/** Catégories de produits — une liste plate portant `parentId`, que le client replie en arbre. */
@Controller("categories")
export class CategoriesController {
  constructor(private readonly references: ReferencesService) {}

  @Get()
  @Permissions("categories.view")
  list(@Actor() actor: RequestActor, @ZQuery(listCategoriesSchema) query: ListCategoriesQuery) {
    return this.references.listCategories(actor, query);
  }

  @Get(":id")
  @Permissions("categories.view")
  get(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }) {
    return this.references.getCategory(actor, id);
  }

  @Post()
  @Permissions("categories.create")
  create(@Actor() actor: RequestActor, @ZBody(createCategorySchema) body: CreateCategoryInput, @Auditor() auditor: AuditActor) {
    return this.references.createCategory(actor, body, auditor);
  }

  @Patch(":id")
  @Permissions("categories.update")
  update(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }, @ZBody(updateCategorySchema) body: UpdateCategoryInput, @Auditor() auditor: AuditActor) {
    return this.references.updateCategory(actor, id, body, auditor);
  }

  @Delete(":id")
  @Permissions("categories.delete")
  async remove(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }, @Auditor() auditor: AuditActor) {
    await this.references.removeCategory(actor, id, auditor);
    return withMessage(null, "Catégorie archivée");
  }
}
