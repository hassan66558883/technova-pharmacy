import { Injectable } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { env } from "../../config/env.js";
import { prisma } from "../../core/db.js";
import { logger } from "../../core/logger.js";
import { PayablesService } from "./payables.service.js";

/**
 * Passe des échéances fournisseurs, tous les jours à 01:35 — cinq minutes
 * après celle des factures clients, pour ne pas se disputer la base (§23).
 */
@Injectable()
export class FinanceScheduler {
  constructor(private readonly payables: PayablesService) {}

  @Cron("35 1 * * *")
  async nightly(): Promise<void> {
    if (env.isTest) return;
    const companies = await prisma.tenant.findMany({ select: { id: true } });
    for (const company of companies) {
      try {
        const result = await this.payables.markOverdue(company.id, { id: null, label: "Planificateur", tenantId: company.id, branchId: null });
        logger.info({ tenantId: company.id, ...result }, "passe des échéances fournisseurs terminée");
      } catch (error) {
        logger.error({ err: error, tenantId: company.id }, "passe des échéances fournisseurs échouée");
      }
    }
  }
}
