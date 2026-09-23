import { Module } from "@nestjs/common";
import { NotificationsModule } from "../notifications/notifications.module.js";
import { StockModule } from "../stock/stock.module.js";
import { RecallsController } from "./recalls.controller.js";
import { RecallsService } from "./recalls.service.js";
import { RegulatoryController } from "./regulatory.controller.js";
import { RegulatoryScheduler } from "./regulatory.scheduler.js";
import { RegulatoryService } from "./regulatory.service.js";

/**
 * Réglementation (§26) : documents réglementaires, rappels de produits,
 * conformité. Les rappels passent par `StockService` pour bloquer les lots —
 * aucune quantité n'est touchée ici.
 *
 * Le contrôleur des rappels est déclaré en premier : `reglementation/rappels`
 * doit être apparié avant toute route paramétrée de `reglementation`.
 */
@Module({
  imports: [StockModule, NotificationsModule],
  controllers: [RecallsController, RegulatoryController],
  providers: [RegulatoryService, RecallsService, RegulatoryScheduler],
  exports: [RegulatoryService],
})
export class RegulatoryModule {}
