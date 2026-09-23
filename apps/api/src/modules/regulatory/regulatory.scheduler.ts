import { Injectable } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { env } from "../../config/env.js";
import { prisma } from "../../core/db.js";
import { logger } from "../../core/logger.js";
import { RegulatoryService } from "./regulatory.service.js";

/**
 * Passe réglementaire quotidienne à 02:00, heure du serveur (§26), société par
 * société : les documents qui approchent de leur date passent en EXPIRING, ceux
 * qui l'ont dépassée en EXPIRED, et les détenteurs de `regulatory.view` sont
 * prévenus une fois par jour et par document.
 */
@Injectable()
export class RegulatoryScheduler {
  constructor(private readonly regulatory: RegulatoryService) {}

  @Cron("0 2 * * *")
  async nightly(): Promise<void> {
    if (env.isTest) return;
    const companies = await prisma.company.findMany({ select: { id: true } });
    for (const company of companies) {
      try {
        const result = await this.regulatory.runPass(company.id, { id: null, label: "Planificateur", companyId: company.id, branchId: null });
        logger.info({ companyId: company.id, ...result }, "passe réglementaire terminée");
      } catch (error) {
        logger.error({ err: error, companyId: company.id }, "passe réglementaire échouée");
      }
    }
  }
}
