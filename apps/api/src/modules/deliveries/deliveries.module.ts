import { Module } from "@nestjs/common";
import { NotificationsModule } from "../notifications/notifications.module.js";
import { StockModule } from "../stock/stock.module.js";
import { DeliveriesController } from "./deliveries.controller.js";
import { DeliveriesScheduler } from "./deliveries.scheduler.js";
import { DeliveriesService } from "./deliveries.service.js";
import { FleetController } from "./fleet.controller.js";
import { FleetService } from "./fleet.service.js";

/** Livraisons et logistique (§21, §42, §43). Le stock sort par `StockService`, jamais autrement. */
@Module({
  imports: [StockModule, NotificationsModule],
  controllers: [DeliveriesController, FleetController],
  providers: [DeliveriesService, FleetService, DeliveriesScheduler],
  exports: [DeliveriesService, FleetService],
})
export class DeliveriesModule {}
