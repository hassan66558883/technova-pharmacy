import { Module } from "@nestjs/common";
import { NotificationsModule } from "../notifications/notifications.module.js";
import { ApprovalsController } from "./approvals.controller.js";
import { ApprovalsService } from "./approvals.service.js";
import { ApprovalWorkflowsController } from "./workflows.controller.js";
import { ApprovalWorkflowsService } from "./workflows.service.js";

/**
 * Approbations (§29). `ApprovalsService` est exporté : un module qui veut une
 * chaîne d'approbation appelle `open()` dans sa propre transaction.
 *
 * Le contrôleur des workflows est déclaré en premier : sans cela,
 * `/approbations/:id` apparierait « workflows » comme un identifiant.
 */
@Module({
  imports: [NotificationsModule],
  controllers: [ApprovalWorkflowsController, ApprovalsController],
  providers: [ApprovalsService, ApprovalWorkflowsService],
  exports: [ApprovalsService],
})
export class ApprovalsModule {}
