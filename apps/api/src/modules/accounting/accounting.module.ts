import { Module } from "@nestjs/common";
import { AccountingController } from "./accounting.controller.js";
import { AccountingService } from "./accounting.service.js";

/**
 * Comptabilité (§25). `AccountingService` est exporté pour la finance ; les
 * ventes, les achats et le stock passent par les fonctions sans injection de
 * `postings.ts` pour ne pas créer de cycle d'import.
 */
@Module({
  controllers: [AccountingController],
  providers: [AccountingService],
  exports: [AccountingService],
})
export class AccountingModule {}
