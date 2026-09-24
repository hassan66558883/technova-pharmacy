import { Injectable } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { env } from "../../config/env.js";
import { asSystem } from "../../core/db.js";
import { logger } from "../../core/logger.js";
import { BackupsService } from "./backups.service.js";

/** Une sauvegarde de toute la base chaque nuit à 02:00, heure du serveur. */
@Injectable()
export class BackupsScheduler {
  constructor(private readonly backups: BackupsService) {}

  @Cron("0 2 * * *")
  async nightly(): Promise<void> {
    if (env.isTest) return;
    await asSystem(async () => {
      try {
        await this.backups.run(null, { id: null, label: "Planificateur TECHNOVA", tenantId: null, branchId: null }, "SCHEDULED");
      } catch (error) {
        logger.error({ err: error }, "sauvegarde planifiée échouée");
      }
    });
  }
}
