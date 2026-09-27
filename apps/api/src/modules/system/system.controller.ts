import { Controller, Get, Param, Res } from "@nestjs/common";
import type { Response } from "express";
import { env } from "../../config/env.js";
import { prisma } from "../../core/db.js";
import { NotFoundError } from "../../core/errors.js";
import { Public } from "../../core/http/decorators.js";
import { raw } from "../../core/http/transform.interceptor.js";
import { PUBLIC_UPLOAD_FOLDERS, sendStoredFile } from "../../core/storage.js";

@Controller()
export class SystemController {
  /** Vivacité : le processus répond et la base répond. */
  @Public()
  @Get("health")
  async health() {
    await prisma.$queryRaw`SELECT 1`;
    return { status: "ok", environment: env.NODE_ENV, time: new Date().toISOString() };
  }

  /** Disponibilité : migrations appliquées et extensions présentes. */
  @Public()
  @Get("ready")
  async ready(@Res() res: Response) {
    const [extensions, pending] = await Promise.all([
      prisma.$queryRaw<Array<{ extname: string }>>`SELECT extname FROM pg_extension WHERE extname IN ('btree_gist', 'pg_trgm')`,
      prisma.$queryRaw<Array<{ count: bigint }>>`SELECT unfinished_migrations() AS count`,
    ]);
    const installed = extensions.map((row) => row.extname);
    const missing = ["btree_gist", "pg_trgm"].filter((name) => !installed.includes(name));
    const unfinished = Number(pending[0]?.count ?? 0);
    const ready = missing.length === 0 && unfinished === 0;
    res.status(ready ? 200 : 503).json({
      success: ready,
      data: { status: ready ? "ready" : "not-ready", extensions: { installed, missing }, unfinishedMigrations: unfinished, environment: env.NODE_ENV, time: new Date().toISOString() },
    });
    return raw(undefined);
  }

  /**
   * Logos et photos de produits, servis sans session pour les balises <img>.
   * Les autres dossiers (justificatifs, documents fournisseurs) passent par
   * leur route authentifiée : ici, ils n'existent pas.
   */
  @Public()
  @Get("files/:folder/:name")
  file(@Param("folder") folder: string, @Param("name") name: string, @Res() res: Response) {
    if (!PUBLIC_UPLOAD_FOLDERS.has(folder)) throw new NotFoundError("Fichier");
    sendStoredFile(res, `/api/v1/files/${folder}/${name}`);
    return raw(undefined);
  }
}
