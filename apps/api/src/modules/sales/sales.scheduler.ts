import { Injectable } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { env } from "../../config/env.js";
import { prisma } from "../../core/db.js";
import { logger } from "../../core/logger.js";
import { InvoicesService } from "./invoices.service.js";

/** Passe des échéances quotidienne à 01:30, société par société (§23). */
@Injectable()
export class SalesScheduler {
  constructor(private readonly invoices: InvoicesService) {}

  @Cron("30 1 * * *")
  async nightly(): Promise<void> {
    if (env.isTest) return;
    const companies = await prisma.company.findMany({ select: { id: true } });
    for (const company of companies) {
      try {
        const result = await this.invoices.markOverdue(company.id, { id: null, label: "Planificateur", companyId: company.id, branchId: null });
        logger.info({ companyId: company.id, ...result }, "passe des échéances terminée");
      } catch (error) {
        logger.error({ err: error, companyId: company.id }, "passe des échéances échouée");
      }
    }
  }
}
