import { Injectable } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { env } from "../../config/env.js";
import { prisma } from "../../core/db.js";
import { logger } from "../../core/logger.js";
import { FleetService } from "./fleet.service.js";

/** Échéances de la flotte chaque nuit à 01:45 (permis, assurance, visite technique), société par société. */
@Injectable()
export class DeliveriesScheduler {
  constructor(private readonly fleet: FleetService) {}

  @Cron("45 1 * * *")
  async nightly(): Promise<void> {
    if (env.isTest) return;
    const companies = await prisma.company.findMany({ select: { id: true } });
    for (const company of companies) {
      try {
        const result = await this.fleet.expiryAlerts(company.id);
        logger.info({ companyId: company.id, ...result }, "alertes d'échéance de la flotte émises");
      } catch (error) {
        logger.error({ err: error, companyId: company.id }, "passe d'échéance de la flotte échouée");
      }
    }
  }
}
