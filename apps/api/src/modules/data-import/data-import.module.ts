import { Module } from "@nestjs/common";
import { StockModule } from "../stock/stock.module.js";
import { DataImportController } from "./data-import.controller.js";
import { DataImportService } from "./data-import.service.js";

/**
 * Importation de données (§45). Le stock initial passe par `StockService` :
 * aucune quantité n'est écrite directement, même par une importation.
 */
@Module({
  imports: [StockModule],
  controllers: [DataImportController],
  providers: [DataImportService],
})
export class DataImportModule {}
