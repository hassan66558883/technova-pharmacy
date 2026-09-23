import { Controller, Delete, Get, HttpCode, Patch, Post, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import {
  advanceImportShipmentSchema,
  allocateLandedCostsSchema,
  createImportShipmentSchema,
  idParamSchema,
  importChildParamsSchema,
  importDocumentSchema,
  landedCostSchema,
  listImportShipmentsSchema,
  updateImportShipmentSchema,
  type AdvanceImportShipmentInput,
  type AllocateLandedCostsInput,
  type CreateImportShipmentInput,
  type ImportDocumentInput,
  type LandedCostInput,
  type ListImportShipmentsQuery,
  type UpdateImportShipmentInput,
} from "@medpharma/shared";
import { z } from "zod";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated, withMessage } from "../../core/http/transform.interceptor.js";
import { storeUpload } from "../../core/storage.js";
import { ImportsService } from "./imports.service.js";

type IdParam = { id: string };
type ChildParams = { id: string; childId: string };

/** Un formulaire multipart ne sait pas envoyer `null` : un champ vide vaut absence. */
const multipartDocumentSchema = z.preprocess(
  (value) => (value && typeof value === "object" ? Object.fromEntries(Object.entries(value).filter(([, v]) => v !== "")) : value),
  importDocumentSchema,
);

@Controller("achats/importations")
export class ImportsController {
  constructor(private readonly imports: ImportsService) {}

  @Get()
  @Permissions("imports.view")
  async list(@Actor() actor: RequestActor, @ZQuery(listImportShipmentsSchema) query: ListImportShipmentsQuery) {
    const { data, total } = await this.imports.list(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get(":id")
  @Permissions("imports.view")
  get(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.imports.get(actor, id);
  }

  /** Le détail du calcul du coût rendu (§15). */
  @Get(":id/cout-rendu")
  @Permissions("imports.view")
  landedCost(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZQuery(allocateLandedCostsSchema) query: AllocateLandedCostsInput) {
    return this.imports.landedCostDetail(actor, id, query.allocationMethod);
  }

  @Post()
  @Permissions("imports.create")
  async create(@Actor() actor: RequestActor, @ZBody(createImportShipmentSchema) body: CreateImportShipmentInput, @Auditor() auditor: AuditActor) {
    const created = await this.imports.create(actor, body, auditor);
    return withMessage(created, `Dossier d'importation ${created.number} ouvert`);
  }

  @Patch(":id")
  @Permissions("imports.update")
  update(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(updateImportShipmentSchema) body: UpdateImportShipmentInput, @Auditor() auditor: AuditActor) {
    return this.imports.update(actor, id, body, auditor);
  }

  @HttpCode(200)
  @Post(":id/avancer")
  @Permissions("imports.update")
  async advance(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(advanceImportShipmentSchema) body: AdvanceImportShipmentInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.imports.advance(actor, id, body, auditor), `Dossier passé en ${body.status}`);
  }

  @Post(":id/frais")
  @Permissions("imports.update")
  async addCost(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(landedCostSchema) body: LandedCostInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.imports.addCost(actor, id, body, auditor), "Frais ajouté");
  }

  @Delete(":id/frais/:childId")
  @Permissions("imports.update")
  async removeCost(@Actor() actor: RequestActor, @ZParams(importChildParamsSchema) params: ChildParams, @Auditor() auditor: AuditActor) {
    return withMessage(await this.imports.removeCost(actor, params.id, params.childId, auditor), "Frais retiré");
  }

  @HttpCode(200)
  @Post(":id/repartir-frais")
  @Permissions("imports.post")
  async allocate(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(allocateLandedCostsSchema) body: AllocateLandedCostsInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.imports.allocate(actor, id, body.allocationMethod, auditor), "Frais répartis et coût rendu calculé");
  }

  @HttpCode(200)
  @Post(":id/annuler-repartition")
  @Permissions("imports.post")
  async unallocate(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    return withMessage(await this.imports.unallocate(actor, id, auditor), "Répartition annulée");
  }

  @Post(":id/documents")
  @Permissions("imports.update")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: 10 * 1024 * 1024 } }))
  async addDocument(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(multipartDocumentSchema) body: ImportDocumentInput, @UploadedFile() file: Express.Multer.File | undefined, @Auditor() auditor: AuditActor) {
    const fileUrl = file ? await storeUpload(file, { folder: "imports", allowed: ["application/pdf", "image/png", "image/jpeg", "image/webp"] }) : null;
    return withMessage(await this.imports.addDocument(actor, id, body, fileUrl, auditor), "Document ajouté");
  }

  @Delete(":id/documents/:childId")
  @Permissions("imports.update")
  async removeDocument(@Actor() actor: RequestActor, @ZParams(importChildParamsSchema) params: ChildParams, @Auditor() auditor: AuditActor) {
    return withMessage(await this.imports.removeDocument(actor, params.id, params.childId, auditor), "Document retiré");
  }
}
