import { Controller, Delete, Get, HttpCode, Patch, Post, Res, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import {
  barcodeParamSchema,
  createProductSchema,
  exportProductsSchema,
  idParamSchema,
  listProductsSchema,
  qrTokenParamSchema,
  setProductStatusSchema,
  updateProductSchema,
  type CreateProductInput,
  type ExportProductsQuery,
  type ListProductsQuery,
  type SetProductStatusInput,
  type UpdateProductInput,
} from "@medpharma/shared";
import type { Response } from "express";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { ValidationError } from "../../core/errors.js";
import { Actor, Auditor, Permissions, Public, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated, raw, withMessage } from "../../core/http/transform.interceptor.js";
import { storeUpload } from "../../core/storage.js";
import { CatalogueService } from "./catalogue.service.js";

/**
 * Produits. Les routes fixes (`export`, `code-barres/:code`) sont déclarées
 * avant `:id` : Express prend la première qui correspond.
 */
@Controller("produits")
export class CatalogueController {
  constructor(private readonly products: CatalogueService) {}

  @Get()
  @Permissions("products.view")
  async list(@Actor() actor: RequestActor, @ZQuery(listProductsSchema) query: ListProductsQuery) {
    const { data, total } = await this.products.list(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get("export")
  @Permissions("products.export")
  async export(@Actor() actor: RequestActor, @ZQuery(exportProductsSchema) query: ExportProductsQuery, @Auditor() auditor: AuditActor, @Res() res: Response) {
    const file = await this.products.export(actor, query, auditor);
    res.setHeader("Content-Type", file.contentType);
    res.setHeader("Content-Disposition", `attachment; filename="${file.fileName}"`);
    res.setHeader("Content-Length", String(file.buffer.length));
    res.end(file.buffer);
    return raw(undefined);
  }

  @Get("code-barres/:code")
  @Permissions("products.view")
  byBarcode(@Actor() actor: RequestActor, @ZParams(barcodeParamSchema) { code }: { code: string }) {
    return this.products.findByBarcode(actor, code);
  }

  /** Vérification par le QR d'enregistrement (§43) : publique, sans prix ni stock. Déclarée avant `:id`. */
  @Public()
  @Get("verification/:qrToken")
  verify(@ZParams(qrTokenParamSchema) { qrToken }: { qrToken: string }) {
    return this.products.verifyRegistration(qrToken);
  }

  @Get(":id")
  @Permissions("products.view")
  get(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }) {
    return this.products.get(actor, id);
  }

  @Post()
  @Permissions("products.create")
  create(@Actor() actor: RequestActor, @ZBody(createProductSchema) body: CreateProductInput, @Auditor() auditor: AuditActor) {
    return this.products.create(actor, body, auditor);
  }

  @Patch(":id")
  @Permissions("products.update")
  update(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }, @ZBody(updateProductSchema) body: UpdateProductInput, @Auditor() auditor: AuditActor) {
    return this.products.update(actor, id, body, auditor);
  }

  @HttpCode(200)
  @Post(":id/statut")
  @Permissions("products.update")
  setStatus(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }, @ZBody(setProductStatusSchema) body: SetProductStatusInput, @Auditor() auditor: AuditActor) {
    return this.products.setStatus(actor, id, body, auditor);
  }

  @HttpCode(200)
  @Post(":id/image")
  @Permissions("products.update")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: 4 * 1024 * 1024 } }))
  async image(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }, @UploadedFile() file: Express.Multer.File | undefined, @Auditor() auditor: AuditActor) {
    if (!file) throw new ValidationError("Aucun fichier reçu", [{ path: "body.file", message: "Fichier requis" }]);
    const url = await storeUpload(file, { folder: "products", allowed: ["image/png", "image/jpeg", "image/webp"], maxBytes: 4 * 1024 * 1024 });
    return this.products.setImage(actor, id, url, auditor);
  }

  @Delete(":id")
  @Permissions("products.delete")
  async remove(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }, @Auditor() auditor: AuditActor) {
    await this.products.remove(actor, id, auditor);
    return withMessage(null, "Produit archivé");
  }
}
