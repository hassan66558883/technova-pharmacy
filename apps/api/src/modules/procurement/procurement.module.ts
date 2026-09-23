import { Module } from "@nestjs/common";
import { NotificationsModule } from "../notifications/notifications.module.js";
import { StockModule } from "../stock/stock.module.js";
import { ExchangeRatesController, SupplierPerformanceController } from "./exchange-rates.controller.js";
import { ExchangeRatesService } from "./exchange-rates.service.js";
import { GoodsReceiptsController } from "./goods-receipts.controller.js";
import { GoodsReceiptsService } from "./goods-receipts.service.js";
import { ImportsController } from "./imports.controller.js";
import { ImportsService } from "./imports.service.js";
import { PurchaseOrdersController } from "./purchase-orders.controller.js";
import { PurchaseOrdersService } from "./purchase-orders.service.js";
import { PurchaseRequestsController } from "./purchase-requests.controller.js";
import { PurchaseRequestsService } from "./purchase-requests.service.js";
import { PurchaseReturnsController } from "./purchase-returns.controller.js";
import { PurchaseReturnsService } from "./purchase-returns.service.js";
import { QuotationsController } from "./quotations.controller.js";
import { QuotationsService } from "./quotations.service.js";
import { SupplierPerformanceService } from "./supplier-performance.service.js";

/**
 * Approvisionnement et importation (§14, §15, §22, §44). Tout mouvement de
 * stock et tout lot passent par `StockService` ; la facture fournisseur naît
 * ici, son paiement appartient à la finance.
 */
@Module({
  imports: [StockModule, NotificationsModule],
  controllers: [PurchaseRequestsController, QuotationsController, PurchaseOrdersController, GoodsReceiptsController, ImportsController, PurchaseReturnsController, ExchangeRatesController, SupplierPerformanceController],
  providers: [PurchaseRequestsService, QuotationsService, PurchaseOrdersService, GoodsReceiptsService, ImportsService, PurchaseReturnsService, ExchangeRatesService, SupplierPerformanceService],
  exports: [PurchaseOrdersService],
})
export class ProcurementModule {}
