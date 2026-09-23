import { Module } from "@nestjs/common";
import { NotificationsModule } from "../notifications/notifications.module.js";
import { StockModule } from "../stock/stock.module.js";
import { CreditNotesController } from "./credit-notes.controller.js";
import { CreditNotesService } from "./credit-notes.service.js";
import { InvoicesController } from "./invoices.controller.js";
import { InvoicesService } from "./invoices.service.js";
import { SalesOrdersController } from "./orders.controller.js";
import { SalesOrdersService } from "./orders.service.js";
import { PricingController } from "./pricing.controller.js";
import { PricingService } from "./pricing.service.js";
import { QuotationsController } from "./quotations.controller.js";
import { QuotationsService } from "./quotations.service.js";
import { SalesReturnsController } from "./returns.controller.js";
import { SalesReturnsService } from "./returns.service.js";
import { SalesScheduler } from "./sales.scheduler.js";

/**
 * Ventes (§19, §22, §36, §37). `SalesOrdersService` (markDelivered) et
 * `InvoicesService` (facturation depuis une livraison) sont exportés pour le
 * module livraisons ; tout mouvement de stock passe par `StockService`.
 */
@Module({
  imports: [StockModule, NotificationsModule],
  controllers: [PricingController, QuotationsController, SalesOrdersController, InvoicesController, CreditNotesController, SalesReturnsController],
  providers: [PricingService, QuotationsService, SalesOrdersService, InvoicesService, CreditNotesService, SalesReturnsService, SalesScheduler],
  exports: [PricingService, SalesOrdersService, InvoicesService, CreditNotesService],
})
export class SalesModule {}
