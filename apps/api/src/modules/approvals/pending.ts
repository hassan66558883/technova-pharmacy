import { money, type PendingApprovalKind, type PendingApprovalRow } from "@medpharma/shared";
import { prisma } from "../../core/db.js";
import { hasPermission, type UserSecurity } from "../../core/permissions.js";
import { KIND_PERMISSIONS, linkForEntity, linkForKind } from "./links.js";

/**
 * La boîte unifiée (§29).
 *
 * Toutes les approbations ne passent pas par le moteur : l'ajustement de stock,
 * le bon de commande, la validation crédit, le transfert, l'inventaire, la
 * dépense et le paiement décident chez eux, dans leur propre table. Plutôt que
 * de les forcer à publier un événement, on lit leurs tables : une seule liste,
 * sans état dupliqué à maintenir synchronisé.
 *
 * Sans DI : le tableau de bord l'appelle comme une fonction.
 */

const m = (value: unknown): string => money.normalize(String(value ?? 0));

interface RawPending {
  kind: PendingApprovalKind;
  id: string;
  number: string;
  amount: string;
  summary: string;
  requestedById: string | null;
  requestedAt: Date;
}

async function collect(companyId: string): Promise<RawPending[]> {
  const [requests, adjustments, transfers, counts, orders, salesOrders, expenses, payments] = await Promise.all([
    prisma.approvalRequest.findMany({
      where: { companyId, status: "PENDING" },
      select: { id: true, number: true, amount: true, summary: true, entityType: true, entityId: true, entityNumber: true, requestedById: true, requestedAt: true },
    }),
    prisma.stockAdjustment.findMany({
      where: { companyId, status: "PENDING_APPROVAL" },
      select: { id: true, number: true, totalValue: true, reason: true, reasonCode: true, requestedById: true, createdAt: true, warehouse: { select: { name: true } } },
    }),
    prisma.stockTransfer.findMany({
      where: { companyId, status: "PENDING_APPROVAL" },
      select: { id: true, number: true, requestedById: true, createdAt: true, fromWarehouse: { select: { name: true } }, toWarehouse: { select: { name: true } } },
    }),
    prisma.inventoryCount.findMany({
      where: { companyId, status: "PENDING_APPROVAL" },
      select: { id: true, number: true, startedById: true, createdAt: true, warehouse: { select: { name: true } } },
    }),
    prisma.purchaseOrder.findMany({
      where: { companyId, status: "PENDING_APPROVAL" },
      select: { id: true, number: true, totalBase: true, createdById: true, createdAt: true, supplier: { select: { name: true } } },
    }),
    prisma.salesOrder.findMany({
      where: { companyId, status: "PENDING_CREDIT" },
      select: { id: true, number: true, total: true, createdById: true, createdAt: true, customer: { select: { name: true } } },
    }),
    prisma.expense.findMany({
      where: { companyId, status: "SUBMITTED" },
      select: { id: true, number: true, amountBase: true, description: true, requestedById: true, createdAt: true },
    }),
    prisma.payment.findMany({
      where: { companyId, status: "PENDING_APPROVAL" },
      select: { id: true, number: true, amountBase: true, direction: true, reference: true, createdById: true, createdAt: true },
    }),
  ]);

  return [
    ...requests.map((r) => ({
      kind: "APPROVAL_REQUEST" as const,
      id: r.id,
      number: r.number,
      amount: m(r.amount),
      summary: r.summary ?? `${r.entityType} ${r.entityNumber ?? ""}`.trim(),
      requestedById: r.requestedById,
      requestedAt: r.requestedAt,
      entityType: r.entityType,
      entityId: r.entityId,
    })),
    ...adjustments.map((a) => ({
      kind: "STOCK_ADJUSTMENT" as const,
      id: a.id,
      number: a.number,
      amount: m(a.totalValue),
      summary: `${a.warehouse.name} — ${a.reasonCode} : ${a.reason}`,
      requestedById: a.requestedById,
      requestedAt: a.createdAt,
    })),
    ...transfers.map((t) => ({
      kind: "STOCK_TRANSFER" as const,
      id: t.id,
      number: t.number,
      amount: money.zero,
      summary: `${t.fromWarehouse.name} → ${t.toWarehouse.name}`,
      requestedById: t.requestedById,
      requestedAt: t.createdAt,
    })),
    ...counts.map((c) => ({
      kind: "INVENTORY_COUNT" as const,
      id: c.id,
      number: c.number,
      amount: money.zero,
      summary: c.warehouse.name,
      requestedById: c.startedById,
      requestedAt: c.createdAt,
    })),
    ...orders.map((o) => ({
      kind: "PURCHASE_ORDER" as const,
      id: o.id,
      number: o.number,
      amount: m(o.totalBase),
      summary: o.supplier.name,
      requestedById: o.createdById,
      requestedAt: o.createdAt,
    })),
    ...salesOrders.map((o) => ({
      kind: "SALES_ORDER_CREDIT" as const,
      id: o.id,
      number: o.number,
      amount: m(o.total),
      summary: o.customer.name,
      requestedById: o.createdById,
      requestedAt: o.createdAt,
    })),
    ...expenses.map((e) => ({
      kind: "EXPENSE" as const,
      id: e.id,
      number: e.number,
      amount: m(e.amountBase),
      summary: e.description,
      requestedById: e.requestedById,
      requestedAt: e.createdAt,
    })),
    ...payments.map((p) => ({
      kind: "PAYMENT" as const,
      id: p.id,
      number: p.number,
      amount: m(p.amountBase),
      summary: `${p.direction === "OUT" ? "Décaissement" : "Encaissement"}${p.reference ? ` — ${p.reference}` : ""}`,
      requestedById: p.createdById,
      requestedAt: p.createdAt,
    })),
  ];
}

/**
 * Toutes les approbations en attente d'une société, sous une forme commune.
 * `canAct` dépend de la permission d'approbation de chaque famille ; sans
 * acteur, il vaut `false` (le compteur du tableau de bord n'en a pas besoin).
 */
export async function pendingApprovals(
  companyId: string,
  actor?: { id: string | null; security: UserSecurity },
): Promise<PendingApprovalRow[]> {
  const rows = await collect(companyId);
  const userIds = [...new Set(rows.map((r) => r.requestedById).filter((id): id is string => id !== null))];
  const users = userIds.length === 0 ? [] : await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true } });
  const nameById = new Map(users.map((u) => [u.id, u.fullName]));

  return rows
    .map((row) => {
      const entity = row as RawPending & { entityType?: string; entityId?: string };
      return {
        kind: row.kind,
        id: row.id,
        number: row.number,
        amount: row.amount,
        summary: row.summary,
        requestedBy: row.requestedById ? (nameById.get(row.requestedById) ?? null) : null,
        requestedAt: row.requestedAt.toISOString(),
        link:
          row.kind === "APPROVAL_REQUEST" && entity.entityType && entity.entityId
            ? linkForEntity(entity.entityType, entity.entityId)
            : linkForKind(row.kind, row.id),
        canAct: actor ? hasPermission(actor.security, KIND_PERMISSIONS[row.kind]) && row.requestedById !== actor.id : false,
      };
    })
    .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt));
}

/** Le compteur du tableau de bord (`operations.pendingApprovals`). */
export async function countPendingApprovals(companyId: string): Promise<number> {
  return (await collect(companyId)).length;
}
