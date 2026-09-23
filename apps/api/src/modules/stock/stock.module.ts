import { Module } from "@nestjs/common";
import { NotificationsModule } from "../notifications/notifications.module.js";
import { AdjustmentsController } from "./adjustments.controller.js";
import { AdjustmentsService } from "./adjustments.service.js";
import { ExpiryService } from "./expiry.service.js";
import { InventoryCountsController } from "./inventory-counts.controller.js";
import { InventoryCountsService } from "./inventory-counts.service.js";
import { StockController } from "./stock.controller.js";
import { StockScheduler } from "./stock.scheduler.js";
import { StockService } from "./stock.service.js";
import { TransfersController } from "./transfers.controller.js";
import { TransfersService } from "./transfers.service.js";

/** Stock (§10–§12, §16, §17, §36). `StockService` est exporté : les ventes et les achats passent par lui. */
@Module({
  imports: [NotificationsModule],
  controllers: [StockController, TransfersController, AdjustmentsController, InventoryCountsController],
  providers: [StockService, TransfersService, AdjustmentsService, InventoryCountsService, ExpiryService, StockScheduler],
  exports: [StockService, ExpiryService],
})
export class StockModule {}
