import { Controller, Delete, Get, Patch, Post } from "@nestjs/common";
import {
  createManufacturerSchema,
  idParamSchema,
  listManufacturersSchema,
  updateManufacturerSchema,
  type CreateManufacturerInput,
  type ListManufacturersQuery,
  type UpdateManufacturerInput,
} from "@medpharma/shared";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated, withMessage } from "../../core/http/transform.interceptor.js";
import { ReferencesService } from "./references.service.js";

@Controller("fabricants")
export class ManufacturersController {
  constructor(private readonly references: ReferencesService) {}

  @Get()
  @Permissions("manufacturers.view")
  async list(@Actor() actor: RequestActor, @ZQuery(listManufacturersSchema) query: ListManufacturersQuery) {
    const { data, total } = await this.references.listManufacturers(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get(":id")
  @Permissions("manufacturers.view")
  get(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }) {
    return this.references.getManufacturer(actor, id);
  }

  @Post()
  @Permissions("manufacturers.create")
  create(@Actor() actor: RequestActor, @ZBody(createManufacturerSchema) body: CreateManufacturerInput, @Auditor() auditor: AuditActor) {
    return this.references.createManufacturer(actor, body, auditor);
  }

  @Patch(":id")
  @Permissions("manufacturers.update")
  update(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }, @ZBody(updateManufacturerSchema) body: UpdateManufacturerInput, @Auditor() auditor: AuditActor) {
    return this.references.updateManufacturer(actor, id, body, auditor);
  }

  @Delete(":id")
  @Permissions("manufacturers.delete")
  async remove(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }, @Auditor() auditor: AuditActor) {
    await this.references.removeManufacturer(actor, id, auditor);
    return withMessage(null, "Fabricant archivé");
  }
}
