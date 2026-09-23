import { Injectable } from "@nestjs/common";
import type { RequestActor } from "../../core/context.js";
import { prisma } from "../../core/db.js";
import { countPendingApprovals } from "../approvals/pending.js";
import { financeOverview } from "../finance/finance-overview.js";
import { pendingSalesOrders, pendingSalesReturns, receivablesOverview, salesOverview } from "../sales/sales-overview.js";
import { SettingsService } from "../settings/settings.service.js";
import { activeTransfers, stockOverview } from "../stock/stock-overview.js";

/**
 * Tableau de bord de la direction (§8). Chaque phase ajoute ses blocs ; la
 * phase 1 porte l'état du système et de la sécurité, la phase 3 le stock.
 */
@Injectable()
export class DashboardService {
  constructor(private readonly settings: SettingsService) {}

  async overview(actor: RequestActor) {
    const since24h = new Date(Date.now() - 86_400_000);
    const slowMovingDays = await this.settings.getNumber(prisma, actor.companyId, "stock.slowMovingDays");
    const [users, activeUsers, mfaUsers, logins24h, failedLogins24h, lastBackup, notifications, stock, transfers, pendingDeliveries, pendingPurchaseOrders, sales, receivables, pendingOrders, pendingReturns, pendingApprovals, finance] = await Promise.all([
      prisma.user.count({ where: { companyId: actor.companyId, deletedAt: null } }),
      prisma.user.count({ where: { companyId: actor.companyId, deletedAt: null, status: "ACTIVE" } }),
      prisma.mfaCredential.count({ where: { verifiedAt: { not: null }, user: { companyId: actor.companyId, deletedAt: null } } }),
      prisma.auditLog.count({ where: { companyId: actor.companyId, action: "LOGIN", createdAt: { gte: since24h } } }),
      prisma.auditLog.count({ where: { companyId: actor.companyId, action: { in: ["LOGIN_FAILED", "ACCOUNT_LOCKED", "MFA_FAILED"] }, createdAt: { gte: since24h } } }),
      prisma.backup.findFirst({ where: { companyId: actor.companyId, status: "VERIFIED" }, orderBy: { startedAt: "desc" }, select: { startedAt: true } }),
      prisma.notification.count({ where: { companyId: actor.companyId, userId: actor.id, channel: "INTERNAL", readAt: null } }),
      stockOverview(actor.companyId, slowMovingDays),
      activeTransfers(actor.companyId),
      prisma.delivery.count({ where: { companyId: actor.companyId, status: { in: ["PREPARING", "READY", "SHIPPED", "IN_TRANSIT"] } } }),
      prisma.purchaseOrder.count({ where: { companyId: actor.companyId, status: { in: ["DRAFT", "PENDING_APPROVAL", "APPROVED", "SENT", "PARTIALLY_RECEIVED"] } } }),
      salesOverview(actor.companyId),
      receivablesOverview(actor.companyId),
      pendingSalesOrders(actor.companyId),
      pendingSalesReturns(actor.companyId),
      countPendingApprovals(actor.companyId),
      financeOverview(actor.companyId),
    ]);

    return {
      generatedAt: new Date().toISOString(),
      sales,
      stock,
      finance: { ...receivables, ...finance },
      operations: { pendingPurchaseOrders, pendingSalesOrders: pendingOrders, pendingDeliveries, pendingApprovals, transfers, pendingReturns },
      system: {
        users,
        activeUsers,
        mfaUsers,
        logins24h,
        failedLogins24h,
        lastVerifiedBackupAt: lastBackup?.startedAt.toISOString() ?? null,
        unreadNotifications: notifications,
      },
    };
  }
}
