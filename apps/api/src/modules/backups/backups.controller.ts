import { Controller, Get, Param, Post, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuditActor } from "../../core/audit.js";
import type { PlatformActor } from "../../core/context.js";
import { Auditor, PlatformActorParam, PlatformPermissions, PlatformRoute } from "../../core/http/decorators.js";
import { raw } from "../../core/http/transform.interceptor.js";
import { BackupsService } from "./backups.service.js";

/** Sauvegardes : réservées à l'administration TECHNOVA. */
@Controller("platform/backups")
@PlatformRoute()
export class BackupsController {
  constructor(private readonly backups: BackupsService) {}

  @Get()
  @PlatformPermissions("backups.view")
  list() {
    return this.backups.list();
  }

  @Get("status")
  @PlatformPermissions("backups.view")
  status() {
    return this.backups.status();
  }

  @Post()
  @PlatformPermissions("backups.manage")
  run(@PlatformActorParam() actor: PlatformActor, @Auditor() auditor: AuditActor) {
    return this.backups.run(actor.id, auditor, "MANUAL");
  }

  @Get(":id/download")
  @PlatformPermissions("backups.manage")
  async download(@Param("id") id: string, @Res() res: Response) {
    const file = await this.backups.filePath(id);
    res.download(file.path, file.fileName);
    return raw(undefined);
  }
}
