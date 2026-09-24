import { Injectable } from "@nestjs/common";
import { money } from "@technova/shared";
import { branchWhere } from "../../core/branches.js";
import type { RequestActor } from "../../core/context.js";
import { prisma } from "../../core/db.js";
import { Prisma } from "../../generated/prisma/client.js";
import { financeOverview, pendingFinanceApprovals } from "../finance/finance-overview.js";
import { recentSales, salesOverview } from "../sales/sales-overview.js";
import { SettingsService } from "../settings/settings.service.js";
import { activeTransfers, stockOverview } from "../stock/stock-overview.js";

/**
 * Le tableau de bord de la pharmacie : ventes (jour, semaine, mois, année),
 * stock (produits, faible, rupture, expiré, bientôt expiré), finance (revenu,
 * dépenses, marge brute, crédit client) et opérations (achats en attente,
 * dernières ventes, derniers mouvements). Une agence ou la vue consolidée.
 */
@Injectable()
export class DashboardService {
  constructor(private readonly settings: SettingsService) {}

  async overview(actor: RequestActor, requestedBranch?: string) {
    const scope = branchWhere(actor, requestedBranch);
    const branchIds = scope.branchId === undefined ? null : typeof scope.branchId === "string" ? [scope.branchId] : scope.branchId.in;
    const tenantId = actor.tenantId;
    const slowMovingDays = await this.settings.getNumber(prisma, tenantId, "stock.slowMovingDays");
    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const warehouseScope = branchIds === null ? {} : { warehouse: { branchId: { in: branchIds } } };
    const branchScope = branchIds === null ? {} : { branchId: { in: branchIds } };
    const expenseBranch = branchIds === null ? Prisma.empty : Prisma.sql`AND e.branch_id = ANY(${branchIds}::uuid[])`;

    const [sales, stock, finance, monthExpenses, pendingPurchaseOrders, pendingReceipts, pendingReturns, openPrescriptions, transfers, approvals, latestSales, movements, unread] = await Promise.all([
      salesOverview(tenantId, branchIds),
      stockOverview(tenantId, slowMovingDays, branchIds),
      financeOverview(tenantId),
      prisma.$queryRaw<Array<{ total: string }>>`
        SELECT COALESCE(SUM(amount_base), 0)::text AS total FROM expenses e
        WHERE e.tenant_id = ${tenantId}::uuid AND e.status IN ('APPROVED', 'PAID') AND e.expense_date >= ${monthStart}::date ${expenseBranch}
      `,
      prisma.purchaseOrder.count({ where: { tenantId, status: { in: ["PENDING_APPROVAL", "APPROVED", "SENT", "PARTIALLY_RECEIVED"] }, ...warehouseScope } }),
      prisma.goodsReceipt.count({ where: { tenantId, status: { in: ["DRAFT", "RECEIVED", "IN_QUALITY_CONTROL"] }, ...warehouseScope } }),
      prisma.customerReturn.count({ where: { tenantId, status: "REQUESTED", ...branchScope } }),
      prisma.prescription.count({ where: { tenantId, status: { in: ["OPEN", "PARTIALLY_DISPENSED"] }, ...branchScope } }),
      activeTransfers(tenantId, branchIds),
      pendingFinanceApprovals(tenantId),
      recentSales(tenantId, branchIds),
      prisma.inventoryTransaction.findMany({
        where: { tenantId, ...warehouseScope, transactionType: { notIn: ["RESERVATION", "RESERVATION_RELEASE"] } },
        orderBy: { createdAt: "desc" },
        take: 8,
        select: { id: true, transactionType: true, quantity: true, createdAt: true, referenceNumber: true, product: { select: { name: true } }, warehouse: { select: { name: true } } },
      }),
      prisma.notification.count({ where: { tenantId, userId: actor.id, channel: "INTERNAL", readAt: null } }),
    ]);

    const expenses = money.normalize(monthExpenses[0]?.total ?? "0");
    return {
      generatedAt: now.toISOString(),
      branchId: typeof scope.branchId === "string" ? scope.branchId : null,
      sales,
      stock,
      finance: {
        revenue: sales.month.revenue,
        expenses,
        grossMargin: sales.month.margin,
        netResult: money.subtract(sales.month.margin, expenses),
        customerCredit: sales.customerCredit,
        payables: finance.payables,
        cashBalance: finance.cashBalance,
        bankBalance: finance.bankBalance,
      },
      operations: {
        pendingPurchaseOrders,
        pendingReceipts,
        pendingReturns,
        openPrescriptions,
        activeTransfers: transfers,
        pendingApprovals: approvals,
        recentSales: latestSales,
        recentMovements: movements.map((mv) => ({
          id: mv.id,
          type: mv.transactionType,
          quantity: String(mv.quantity),
          createdAt: mv.createdAt.toISOString(),
          reference: mv.referenceNumber,
          productName: mv.product.name,
          warehouseName: mv.warehouse.name,
        })),
      },
      unreadNotifications: unread,
    };
  }
}
