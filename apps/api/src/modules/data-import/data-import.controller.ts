import { Controller, Get, HttpCode, Post, Res, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import {
  confirmImportSchema,
  importTypeParamSchema,
  listImportHistorySchema,
  IMPORT_MAX_BYTES,
  type ConfirmImportInput,
  type ImportTypeParam,
  type ListImportHistoryQuery,
} from "@medpharma/shared";
import type { Response } from "express";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { ValidationError } from "../../core/errors.js";
import { Actor, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated, raw } from "../../core/http/transform.interceptor.js";
import { DataImportService } from "./data-import.service.js";

/**
 * Importation de données (§45). La route `historique` est déclarée avant
 * `:type` : Express prend la première qui correspond.
 */
@Controller("importation")
export class DataImportController {
  constructor(private readonly imports: DataImportService) {}

  @Get("historique")
  @Permissions("data_import.view")
  async history(@Actor() actor: RequestActor, @ZQuery(listImportHistorySchema) query: ListImportHistoryQuery) {
    const { data, total } = await this.imports.history(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get("modeles/:type")
  @Permissions("data_import.view")
  async template(@Actor() actor: RequestActor, @ZParams(importTypeParamSchema) { type }: ImportTypeParam, @Res() res: Response) {
    const file = await this.imports.template(actor, type);
    res.setHeader("Content-Type", file.contentType);
    res.setHeader("Content-Disposition", `attachment; filename="${file.fileName}"`);
    res.setHeader("Content-Length", String(file.buffer.length));
    res.end(file.buffer);
    return raw(undefined);
  }

  /** Analyse : lit, valide, prévisualise. Rien n'est écrit — la confirmation s'en charge. */
  @HttpCode(200)
  @Post(":type/analyser")
  @Permissions("data_import.create")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: IMPORT_MAX_BYTES } }))
  async analyse(
    @Actor() actor: RequestActor,
    @ZParams(importTypeParamSchema) { type }: ImportTypeParam,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    if (!file) throw new ValidationError("Aucun fichier reçu", [{ path: "body.file", message: "Fichier requis" }]);
    return this.imports.analyse(actor, type, file);
  }

  @HttpCode(200)
  @Post(":type/confirmer")
  @Permissions("data_import.create")
  confirm(
    @Actor() actor: RequestActor,
    @ZParams(importTypeParamSchema) { type }: ImportTypeParam,
    @ZBody(confirmImportSchema) body: ConfirmImportInput,
    @Auditor() auditor: AuditActor,
  ) {
    return this.imports.confirm(actor, type, body, auditor);
  }
}
