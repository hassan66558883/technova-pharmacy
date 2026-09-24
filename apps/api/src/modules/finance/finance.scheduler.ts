import { Injectable } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { env } from "../../config/env.js";
import { forEachTenant } from "../../core/tenant-jobs.js";
import { PayablesService } from "./payables.service.js";

/**
 * Passe des échéances fournisseurs, tous les jours à 01:35 — après la passe
 * d'expiration du stock, pour ne pas se disputer la base (§23).
 */
@Injectable()
export class FinanceScheduler {
  constructor(private readonly payables: PayablesService) {}

  @Cron("35 1 * * *")
  async nightly(): Promise<void> {
    if (env.isTest) return;
    await this.run();
  }

  /** Exposé pour les tests : la même passe, sur demande. */
  run() {
    return forEachTenant("passe des échéances fournisseurs", (tenantId) => this.payables.markOverdue(tenantId, { id: null, label: "Planificateur", tenantId, branchId: null }));
  }
}
