import { Injectable } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { env } from "../../config/env.js";
import { prisma } from "../../core/db.js";
import { logger } from "../../core/logger.js";
import { ExpiryService } from "./expiry.service.js";

/** Passe d'expiration quotidienne à 01:15, heure du serveur (§12), société par société. */
@Injectable()
export class StockScheduler {
  constructor(private readonly expiry: ExpiryService) {}

  @Cron("15 1 * * *")
  async nightly(): Promise<void> {
    if (env.isTest) return;
    const companies = await prisma.tenant.findMany({ select: { id: true } });
    for (const company of companies) {
      try {
        const result = await this.expiry.runPass(company.id, { id: null, label: "Planificateur", tenantId: company.id, branchId: null });
        logger.info({ tenantId: company.id, ...result }, "passe d'expiration terminée");
      } catch (error) {
        logger.error({ err: error, tenantId: company.id }, "passe d'expiration échouée");
      }
    }
  }
}
