import { Module } from "@nestjs/common";
import { NotificationsModule } from "../notifications/notifications.module.js";
import { StockModule } from "../stock/stock.module.js";
import { GoodsReceiptsController } from "./goods-receipts.controller.js";
import { GoodsReceiptsService } from "./goods-receipts.service.js";
import { PurchaseOrdersController } from "./purchase-orders.controller.js";
import { PurchaseOrdersService } from "./purchase-orders.service.js";
import { PurchaseReturnsController } from "./purchase-returns.controller.js";
import { PurchaseReturnsService } from "./purchase-returns.service.js";
import { SupplierPerformanceController } from "./supplier-performance.controller.js";
import { SupplierPerformanceService } from "./supplier-performance.service.js";

/**
 * Achats : fournisseur → bon de commande → réception (livraisons partielles,
 * écarts) → lots → entrée en stock → facture fournisseur → paiement. Tout
 * mouvement de stock et tout lot passent par `StockService` ; la facture
 * fournisseur naît ici, son paiement appartient à la finance.
 */
@Module({
  imports: [StockModule, NotificationsModule],
  controllers: [PurchaseOrdersController, GoodsReceiptsController, PurchaseReturnsController, SupplierPerformanceController],
  providers: [PurchaseOrdersService, GoodsReceiptsService, PurchaseReturnsService, SupplierPerformanceService],
  exports: [PurchaseOrdersService],
})
export class ProcurementModule {}
