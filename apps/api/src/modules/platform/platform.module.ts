import { Module } from "@nestjs/common";
import { AccountController } from "./account.controller.js";
import { PlatformAdministrationService } from "./administration.service.js";
import { PlatformCatalogService } from "./catalog.service.js";
import { EngagementService } from "./engagement.service.js";
import { PlatformAuthController } from "./platform-auth.controller.js";
import { PlatformAuthService } from "./platform-auth.service.js";
import {
  PlatformAdministrationController,
  PlatformCatalogController,
  PlatformEngagementController,
  PlatformSubscriptionsController,
  PlatformTenantsController,
} from "./platform.controller.js";
import { PlatformScheduler } from "./platform.scheduler.js";
import { PlatformSubscriptionsService } from "./subscriptions.service.js";
import { PlatformTenantsService } from "./tenants.service.js";

/**
 * La plateforme TECHNOVA : son administration (routes /platform/*, comptes
 * TECHNOTCHAD uniquement) et l'espace « compte » vu par chaque pharmacie.
 */
@Module({
  controllers: [
    PlatformAuthController,
    PlatformTenantsController,
    PlatformSubscriptionsController,
    PlatformCatalogController,
    PlatformEngagementController,
    PlatformAdministrationController,
    AccountController,
  ],
  providers: [PlatformAuthService, PlatformTenantsService, PlatformSubscriptionsService, PlatformCatalogService, EngagementService, PlatformAdministrationService, PlatformScheduler],
  exports: [PlatformTenantsService, PlatformAdministrationService, EngagementService],
})
export class PlatformModule {}
