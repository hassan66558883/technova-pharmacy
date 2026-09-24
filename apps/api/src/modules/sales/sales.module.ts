import { Module } from "@nestjs/common";
import { StockModule } from "../stock/stock.module.js";
import { PosService } from "./pos.service.js";
import { PosController, SalesController } from "./sales.controller.js";
import { SalesService } from "./sales.service.js";

/** Comptoir et ventes (§13). La vente sort le stock par `StockService`, jamais directement. */
@Module({
  imports: [StockModule],
  controllers: [PosController, SalesController],
  providers: [PosService, SalesService],
  exports: [SalesService],
})
export class SalesModule {}
