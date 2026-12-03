import { Controller, Get } from "@nestjs/common";
import { uuidSchema } from "@technova/shared";
import { z } from "zod";
import type { RequestActor } from "../../core/context.js";
import { Actor, Permissions, ZQuery } from "../../core/http/decorators.js";
import { DashboardService } from "./dashboard.service.js";

// eslint-disable-next-line no-useless-assignment -- faux positif : le schéma sert dans le décorateur @ZQuery.
const dashboardQuery = z.object({ branchId: uuidSchema.optional() });

@Controller("dashboard")
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  /** Une agence (`branchId`) ou, pour un accès « toutes agences », la vue consolidée. */
  @Get()
  @Permissions("dashboard.view")
  overview(@Actor() actor: RequestActor, @ZQuery(dashboardQuery) query: { branchId?: string }) {
    return this.dashboard.overview(actor, query.branchId);
  }
}
