import { Injectable } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { env } from "../../config/env.js";
import { forEachTenant } from "../../core/tenant-jobs.js";
import { ExpiryService } from "./expiry.service.js";

/** Passe d'expiration quotidienne à 01:15, heure du serveur (§12), pharmacie par pharmacie. */
@Injectable()
export class StockScheduler {
  constructor(private readonly expiry: ExpiryService) {}

  @Cron("15 1 * * *")
  async nightly(): Promise<void> {
    if (env.isTest) return;
    await this.run();
  }

  /** Exposé pour les tests : la même passe, sur demande. */
  run() {
    return forEachTenant("passe d'expiration", (tenantId) => this.expiry.runPass(tenantId, { id: null, label: "Planificateur", tenantId, branchId: null }));
  }
}
