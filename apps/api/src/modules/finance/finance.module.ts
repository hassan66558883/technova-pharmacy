import { Module } from "@nestjs/common";
import { NotificationsModule } from "../notifications/notifications.module.js";
import { ExpensesController } from "./expenses.controller.js";
import { ExpensesService } from "./expenses.service.js";
import { FinanceScheduler } from "./finance.scheduler.js";
import { PayablesController } from "./payables.controller.js";
import { PayablesService } from "./payables.service.js";
import { PaymentMethodsService } from "./payment-methods.service.js";
import { PaymentMethodsController, PaymentsController } from "./payments.controller.js";
import { PaymentsService } from "./payments.service.js";
import { BankController, CashController, TreasuryController } from "./treasury.controller.js";
import { TreasuryService } from "./treasury.service.js";

/**
 * Finance : trésorerie (caisses, banques), modes de paiement, encaissements des
 * ventes à crédit, décaissements fournisseurs, dettes et dépenses.
 */
@Module({
  imports: [NotificationsModule],
  controllers: [CashController, BankController, TreasuryController, PaymentMethodsController, PaymentsController, PayablesController, ExpensesController],
  providers: [TreasuryService, PaymentMethodsService, PaymentsService, PayablesService, ExpensesService, FinanceScheduler],
  exports: [TreasuryService, PaymentsService, PayablesService, PaymentMethodsService],
})
export class FinanceModule {}
