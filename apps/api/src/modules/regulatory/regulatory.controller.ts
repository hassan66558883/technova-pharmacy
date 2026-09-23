import { Controller, Delete, Get, HttpCode, Patch, Post, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import {
  complianceSchema,
  createRegulatoryDocumentSchema,
  idParamSchema,
  listRegulatoryDocumentsSchema,
  regulatoryDashboardSchema,
  regulatoryEntityParamsSchema,
  updateRegulatoryDocumentSchema,
  type ComplianceQuery,
  type CreateRegulatoryDocumentInput,
  type ListRegulatoryDocumentsQuery,
  type RegulatoryDashboardQuery,
  type RegulatoryEntityParams,
  type UpdateRegulatoryDocumentInput,
} from "@medpharma/shared";
import { z } from "zod";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated, withMessage } from "../../core/http/transform.interceptor.js";
import { storeUpload } from "../../core/storage.js";
import { RegulatoryService } from "./regulatory.service.js";

/** Les pièces acceptées pour un document réglementaire (§31 : signature vérifiée). */
const ALLOWED_UPLOADS = ["application/pdf", "image/png", "image/jpeg", "image/webp"];

/** Un formulaire multipart ne sait pas envoyer `null` : un champ vide vaut absence. */
const multipart = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value && typeof value === "object" ? Object.fromEntries(Object.entries(value).filter(([, v]) => v !== "")) : value), schema);

const createDocumentMultipart = multipart(createRegulatoryDocumentSchema);
const updateDocumentMultipart = multipart(updateRegulatoryDocumentSchema);

/** Réglementation (§26) : documents, tableau de bord, conformité. */
@Controller("reglementation")
export class RegulatoryController {
  constructor(private readonly regulatory: RegulatoryService) {}

  @Get("tableau-de-bord")
  @Permissions("regulatory.view")
  dashboard(@Actor() actor: RequestActor, @ZQuery(regulatoryDashboardSchema) query: RegulatoryDashboardQuery) {
    return this.regulatory.dashboard(actor, query.days);
  }

  @Get("conformite")
  @Permissions("regulatory.view")
  async compliance(@Actor() actor: RequestActor, @ZQuery(complianceSchema) query: ComplianceQuery) {
    const { data, total, compliantCount, nonCompliantCount } = await this.regulatory.compliance(actor, query);
    return paginated(data.map((row) => ({ ...row, compliantCount, nonCompliantCount })), { page: query.page, pageSize: query.pageSize, total });
  }

  @Get("documents")
  @Permissions("regulatory.view")
  async list(@Actor() actor: RequestActor, @ZQuery(listRegulatoryDocumentsSchema) query: ListRegulatoryDocumentsQuery) {
    const { data, total } = await this.regulatory.list(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  /** Déclarée avant `documents/:id` : « entite » n'est pas un identifiant. */
  @Get("documents/entite/:entityType/:entityId")
  @Permissions("regulatory.view")
  byEntity(@Actor() actor: RequestActor, @ZParams(regulatoryEntityParamsSchema) params: RegulatoryEntityParams) {
    return this.regulatory.byEntity(actor, params.entityType, params.entityId);
  }

  @Get("documents/:id")
  @Permissions("regulatory.view")
  get(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }) {
    return this.regulatory.get(actor, id);
  }

  @HttpCode(200)
  @Post("documents/rafraichir")
  @Permissions("regulatory.update")
  async refresh(@Actor() actor: RequestActor, @Auditor() auditor: AuditActor) {
    return withMessage(await this.regulatory.refresh(actor, auditor), "Statuts réglementaires actualisés");
  }

  @Post("documents")
  @Permissions("regulatory.create")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: 10 * 1024 * 1024 } }))
  async create(
    @Actor() actor: RequestActor,
    @ZBody(createDocumentMultipart) body: CreateRegulatoryDocumentInput,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Auditor() auditor: AuditActor,
  ) {
    const fileUrl = file ? await storeUpload(file, { folder: "regulatory", allowed: ALLOWED_UPLOADS }) : null;
    return withMessage(await this.regulatory.create(actor, body, fileUrl, auditor), "Document réglementaire enregistré");
  }

  @Patch("documents/:id")
  @Permissions("regulatory.update")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: 10 * 1024 * 1024 } }))
  async update(
    @Actor() actor: RequestActor,
    @ZParams(idParamSchema) { id }: { id: string },
    @ZBody(updateDocumentMultipart) body: UpdateRegulatoryDocumentInput,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Auditor() auditor: AuditActor,
  ) {
    const fileUrl = file ? await storeUpload(file, { folder: "regulatory", allowed: ALLOWED_UPLOADS }) : null;
    return withMessage(await this.regulatory.update(actor, id, body, fileUrl, auditor), "Document réglementaire modifié");
  }

  @Delete("documents/:id")
  @Permissions("regulatory.delete")
  async remove(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }, @Auditor() auditor: AuditActor) {
    await this.regulatory.remove(actor, id, auditor);
    return withMessage(null, "Document réglementaire supprimé");
  }
}
