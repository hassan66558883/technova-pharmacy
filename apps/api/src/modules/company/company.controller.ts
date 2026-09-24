import { Controller, Get, Patch, Post, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import {
  createBranchSchema,
  idParamSchema,
  updateBranchSchema,
  updateCompanySchema,
  type CreateBranchInput,
  type UpdateBranchInput,
  type UpdateCompanyInput,
} from "@technova/shared";
import { z } from "zod";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { ValidationError } from "../../core/errors.js";
import { Actor, AnyPermission, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { storeUpload } from "../../core/storage.js";
import { CompanyService } from "./company.service.js";

const branchQuery = z.object({ status: z.enum(["ACTIVE", "INACTIVE"]).optional() });

@Controller()
export class CompanyController {
  constructor(private readonly company: CompanyService) {}

  @Get("company")
  @Permissions("company.view")
  get(@Actor() actor: RequestActor) {
    return this.company.get(actor);
  }

  @Patch("company")
  @Permissions("company.update")
  update(@Actor() actor: RequestActor, @ZBody(updateCompanySchema) body: UpdateCompanyInput, @Auditor() auditor: AuditActor) {
    return this.company.update(actor, body, auditor);
  }

  @Post("company/logo")
  @Permissions("company.update")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: 2 * 1024 * 1024 } }))
  async logo(@Actor() actor: RequestActor, @UploadedFile() file: Express.Multer.File | undefined, @Auditor() auditor: AuditActor) {
    if (!file) throw new ValidationError("Aucun fichier reçu", [{ path: "body.file", message: "Fichier requis" }]);
    const url = await storeUpload(file, { folder: "logos", allowed: ["image/png", "image/jpeg", "image/webp", "image/svg+xml"] });
    return this.company.setLogo(actor, url, auditor);
  }

  @Get("branches")
  @AnyPermission("branches.view", "company.view")
  branches(@Actor() actor: RequestActor, @ZQuery(branchQuery) query: { status?: string }) {
    return this.company.listBranches(actor, query.status);
  }

  @Get("branches/:id")
  @AnyPermission("branches.view", "company.view")
  branch(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }) {
    return this.company.getBranch(actor, id);
  }

  @Post("branches")
  @Permissions("branches.create")
  createBranch(@Actor() actor: RequestActor, @ZBody(createBranchSchema) body: CreateBranchInput, @Auditor() auditor: AuditActor) {
    return this.company.createBranch(actor, body, auditor);
  }

  @Patch("branches/:id")
  @Permissions("branches.update")
  updateBranch(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }, @ZBody(updateBranchSchema) body: UpdateBranchInput, @Auditor() auditor: AuditActor) {
    return this.company.updateBranch(actor, id, body, auditor);
  }
}
