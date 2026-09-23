import { Controller, Get, HttpCode, Post, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { createSupplierQuotationSchema, idParamSchema, listSupplierQuotationsSchema, procurementReasonSchema, quotationComparisonSchema, recordQuotationOfferSchema, type CreateSupplierQuotationInput, type ListSupplierQuotationsQuery, type ProcurementReasonInput, type QuotationComparisonQuery, type RecordQuotationOfferInput } from "@medpharma/shared";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { ValidationError } from "../../core/errors.js";
import { Actor, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated, withMessage } from "../../core/http/transform.interceptor.js";
import { storeUpload } from "../../core/storage.js";
import { QuotationsService } from "./quotations.service.js";

type IdParam = { id: string };

@Controller("achats/devis")
export class QuotationsController {
  constructor(private readonly quotations: QuotationsService) {}

  @Get()
  @Permissions("supplier_quotations.view")
  async list(@Actor() actor: RequestActor, @ZQuery(listSupplierQuotationsSchema) query: ListSupplierQuotationsQuery) {
    const { data, total } = await this.quotations.list(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  /** Déclarée avant `:id` : « comparaison » n'est pas un identifiant. */
  @Get("comparaison")
  @Permissions("supplier_quotations.view")
  comparison(@Actor() actor: RequestActor, @ZQuery(quotationComparisonSchema) query: QuotationComparisonQuery) {
    return this.quotations.comparison(actor, query.purchaseRequestId);
  }

  @Get(":id")
  @Permissions("supplier_quotations.view")
  get(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.quotations.get(actor, id);
  }

  @Post()
  @Permissions("supplier_quotations.create")
  async create(@Actor() actor: RequestActor, @ZBody(createSupplierQuotationSchema) body: CreateSupplierQuotationInput, @Auditor() auditor: AuditActor) {
    const created = await this.quotations.create(actor, body, auditor);
    return withMessage(created, `Demande de prix ${created.number} créée`);
  }

  @HttpCode(200)
  @Post(":id/envoyer")
  @Permissions("supplier_quotations.update")
  async send(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    return withMessage(await this.quotations.send(actor, id, auditor), "Demande de prix envoyée");
  }

  @HttpCode(200)
  @Post(":id/enregistrer-offre")
  @Permissions("supplier_quotations.update")
  async recordOffer(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(recordQuotationOfferSchema) body: RecordQuotationOfferInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.quotations.recordOffer(actor, id, body, auditor), "Offre enregistrée");
  }

  /** Le devis PDF du fournisseur, en multipart (`file`). */
  @HttpCode(200)
  @Post(":id/document")
  @Permissions("supplier_quotations.update")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: 10 * 1024 * 1024 } }))
  async attachDocument(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @UploadedFile() file: Express.Multer.File | undefined, @Auditor() auditor: AuditActor) {
    if (!file) throw new ValidationError("Fichier requis", [{ path: "body.file", message: "Aucun fichier reçu" }]);
    const fileUrl = await storeUpload(file, { folder: "quotations", allowed: ["application/pdf", "image/png", "image/jpeg", "image/webp"] });
    return withMessage(await this.quotations.attachDocument(actor, id, fileUrl, auditor), "Document joint");
  }

  @HttpCode(200)
  @Post(":id/selectionner")
  @Permissions("supplier_quotations.approve")
  async select(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    return withMessage(await this.quotations.select(actor, id, auditor), "Offre retenue");
  }

  @HttpCode(200)
  @Post(":id/annuler")
  @Permissions("supplier_quotations.cancel")
  async cancel(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(procurementReasonSchema) body: ProcurementReasonInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.quotations.cancel(actor, id, body.reason, auditor), "Demande de prix annulée");
  }
}
