import { Controller, Get } from "@nestjs/common";
import type { RequestActor } from "../../core/context.js";
import { Actor, Permissions } from "../../core/http/decorators.js";
import { DashboardService } from "./dashboard.service.js";

@Controller("dashboard")
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get()
  @Permissions("dashboard.view")
  overview(@Actor() actor: RequestActor) {
    return this.dashboard.overview(actor);
  }
}
