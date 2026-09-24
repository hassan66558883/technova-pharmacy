import { Module } from "@nestjs/common";
import { StockModule } from "../stock/stock.module.js";
import { PosService } from "./pos.service.js";
import { PrescriptionsService } from "./prescriptions.service.js";
import { PosController, PrescriptionsController, SalesController } from "./sales.controller.js";
import { SalesService } from "./sales.service.js";

/** Comptoir et ventes (§13). La vente sort le stock par `StockService`, jamais directement. */
@Module({
  imports: [StockModule],
  controllers: [PosController, SalesController, PrescriptionsController],
  providers: [PosService, SalesService, PrescriptionsService],
  exports: [SalesService],
})
export class SalesModule {}
