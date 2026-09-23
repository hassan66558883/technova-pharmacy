import { Controller, Get, Res } from "@nestjs/common";
import { reportQuerySchema, reportSlugParamsSchema, type ReportQuery, type ReportSlugParams } from "@medpharma/shared";
import type { Response } from "express";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { ForbiddenError } from "../../core/errors.js";
import { Actor, Auditor, Permissions, ZParams, ZQuery } from "../../core/http/decorators.js";
import { raw } from "../../core/http/transform.interceptor.js";
import { hasPermission } from "../../core/permissions.js";
import { ReportsService } from "./reports.service.js";

/**
 * Les rapports (§33, §34).
 *
 * Un seul point d'entrée par rapport : `GET /rapports/<groupe>/<nom>`. Le
 * paramètre `format` décide de la sortie — JSON pour l'écran, CSV ou XLSX pour
 * un fichier, et un fichier exige `reports.export` en plus de `reports.view`.
 * La route fixe `catalogue` est déclarée avant la route à deux segments.
 */
@Controller("rapports")
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get("catalogue")
  @Permissions("reports.view")
  catalogue() {
    return this.reports.catalogue();
  }

  @Get(":group/:name")
  @Permissions("reports.view")
  async report(
    @Actor() actor: RequestActor,
    @ZParams(reportSlugParamsSchema) params: ReportSlugParams,
    @ZQuery(reportQuerySchema) query: ReportQuery,
    @Auditor() auditor: AuditActor,
    @Res({ passthrough: true }) res: Response,
  ) {
    const slug = `${params.group}/${params.name}`;
    if (query.format === "json") return this.reports.run(actor, slug, query);

    // L'export est une seconde permission : lire un chiffre à l'écran n'autorise pas à sortir le fichier.
    if (!hasPermission(actor.security, "reports.export")) throw new ForbiddenError("Permission requise : reports.export");
    const file = await this.reports.export(actor, slug, query, auditor);
    res.setHeader("Content-Type", file.contentType);
    res.setHeader("Content-Disposition", `attachment; filename="${file.fileName}"`);
    res.setHeader("Content-Length", String(file.buffer.length));
    res.end(file.buffer);
    return raw(undefined);
  }
}
