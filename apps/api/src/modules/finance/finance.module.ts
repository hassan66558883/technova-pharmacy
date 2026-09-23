import { Module } from "@nestjs/common";
import { AccountingModule } from "../accounting/accounting.module.js";
import { NotificationsModule } from "../notifications/notifications.module.js";
import { ExpensesController } from "./expenses.controller.js";
import { ExpensesService } from "./expenses.service.js";
import { FinanceScheduler } from "./finance.scheduler.js";
import { PayablesController } from "./payables.controller.js";
import { PayablesService } from "./payables.service.js";
import { PaymentMethodsService } from "./payment-methods.service.js";
import { PaymentMethodsController, PaymentsController } from "./payments.controller.js";
import { PaymentsService } from "./payments.service.js";
import { ReceivablesController } from "./receivables.controller.js";
import { ReceivablesService } from "./receivables.service.js";
import { BankController, CashController, TreasuryController } from "./treasury.controller.js";
import { TreasuryService } from "./treasury.service.js";

/**
 * Finance (§23, §24, §34, §36, §44) : trésorerie, modes de paiement,
 * encaissements et décaissements, créances, dettes et dépenses. La comptabilité
 * est importée pour les écritures automatiques ; elle n'importe rien d'ici.
 */
@Module({
  imports: [NotificationsModule, AccountingModule],
  controllers: [
    CashController,
    BankController,
    TreasuryController,
    PaymentMethodsController,
    PaymentsController,
    ReceivablesController,
    PayablesController,
    ExpensesController,
  ],
  providers: [TreasuryService, PaymentMethodsService, PaymentsService, ReceivablesService, PayablesService, ExpensesService, FinanceScheduler],
  exports: [TreasuryService, PaymentsService, PayablesService],
})
export class FinanceModule {}
