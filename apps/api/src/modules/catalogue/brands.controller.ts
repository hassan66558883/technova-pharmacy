import { Controller, Delete, Get, Patch, Post } from "@nestjs/common";
import { createBrandSchema, idParamSchema, listBrandsSchema, updateBrandSchema, type CreateBrandInput, type ListBrandsQuery, type UpdateBrandInput } from "@medpharma/shared";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated, withMessage } from "../../core/http/transform.interceptor.js";
import { ReferencesService } from "./references.service.js";

@Controller("marques")
export class BrandsController {
  constructor(private readonly references: ReferencesService) {}

  @Get()
  @Permissions("brands.view")
  async list(@Actor() actor: RequestActor, @ZQuery(listBrandsSchema) query: ListBrandsQuery) {
    const { data, total } = await this.references.listBrands(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get(":id")
  @Permissions("brands.view")
  get(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }) {
    return this.references.getBrand(actor, id);
  }

  @Post()
  @Permissions("brands.create")
  create(@Actor() actor: RequestActor, @ZBody(createBrandSchema) body: CreateBrandInput, @Auditor() auditor: AuditActor) {
    return this.references.createBrand(actor, body, auditor);
  }

  @Patch(":id")
  @Permissions("brands.update")
  update(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }, @ZBody(updateBrandSchema) body: UpdateBrandInput, @Auditor() auditor: AuditActor) {
    return this.references.updateBrand(actor, id, body, auditor);
  }

  @Delete(":id")
  @Permissions("brands.delete")
  async remove(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }, @Auditor() auditor: AuditActor) {
    await this.references.removeBrand(actor, id, auditor);
    return withMessage(null, "Marque archivée");
  }
}
