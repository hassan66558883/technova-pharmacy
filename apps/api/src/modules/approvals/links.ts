import type { ApprovalEntityType, PendingApprovalKind } from "@medpharma/shared";

/**
 * Le lien vers le document derrière une approbation. Une boîte de réception qui
 * n'ouvrirait pas le document ne servirait qu'à cliquer à l'aveugle.
 */

const ENTITY_ROUTES: Record<ApprovalEntityType, string> = {
  PURCHASE_REQUEST: "/approvisionnement/demandes",
  SUPPLIER_QUOTATION: "/approvisionnement/devis",
  PURCHASE_ORDER: "/approvisionnement/commandes",
  PURCHASE_RETURN: "/approvisionnement/retours",
  SALES_ORDER_CREDIT: "/ventes/commandes",
  SALES_RETURN: "/ventes/retours",
  STOCK_ADJUSTMENT: "/stocks/ajustements",
  PAYMENT: "/finance/paiements",
  EXPENSE: "/finance/depenses",
};

const KIND_ROUTES: Record<PendingApprovalKind, string> = {
  APPROVAL_REQUEST: "/approbations",
  STOCK_ADJUSTMENT: "/stocks/ajustements",
  STOCK_TRANSFER: "/stocks/transferts",
  INVENTORY_COUNT: "/stocks/inventaires",
  PURCHASE_ORDER: "/approvisionnement/commandes",
  SALES_ORDER_CREDIT: "/ventes/commandes",
  EXPENSE: "/finance/depenses",
  PAYMENT: "/finance/paiements",
};

export function linkForEntity(entityType: string, entityId: string): string {
  const base = ENTITY_ROUTES[entityType as ApprovalEntityType] ?? "/approbations";
  return `${base}?id=${entityId}`;
}

export function linkForKind(kind: PendingApprovalKind, id: string): string {
  return `${KIND_ROUTES[kind]}?id=${id}`;
}

/** La permission qui autorise à trancher chaque famille d'approbation en ligne. */
export const KIND_PERMISSIONS: Record<PendingApprovalKind, string> = {
  APPROVAL_REQUEST: "approvals.approve",
  STOCK_ADJUSTMENT: "stock.approve",
  STOCK_TRANSFER: "stock.approve",
  INVENTORY_COUNT: "stock.approve",
  PURCHASE_ORDER: "purchase_orders.approve",
  SALES_ORDER_CREDIT: "sales_orders.approve",
  EXPENSE: "expenses.approve",
  PAYMENT: "payments.approve",
};
