import { Module } from "@nestjs/common";
import { NotificationsModule } from "../notifications/notifications.module.js";
import { SalesModule } from "../sales/sales.module.js";
import { PortalController } from "./portal.controller.js";
import { PortalService } from "./portal.service.js";

/**
 * Portail client (§10, §27). Rien n'est réécrit ici : la tarification, la
 * création de commande et le document de facture viennent du module ventes —
 * le portail n'ajoute qu'un périmètre, celui du client connecté.
 */
@Module({
  imports: [SalesModule, NotificationsModule],
  controllers: [PortalController],
  providers: [PortalService],
})
export class PortalModule {}
