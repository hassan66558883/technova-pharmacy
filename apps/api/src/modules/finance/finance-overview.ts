import { money } from "@technova/shared";
import { prisma } from "../../core/db.js";
import { m, OPEN_INVOICE_STATUSES } from "./common.js";

/**
 * Les chiffres de la finance lus sans injection : le tableau de bord (§8) les
 * importe sans dépendre du module finance, comme il le fait déjà pour les ventes.
 */

export interface FinanceOverview {
  /** Σ solde des factures fournisseurs ouvertes. */
  payables: string;
  /** Σ (ouverture + entrées − sorties) de toutes les caisses actives. */
  cashBalance: string;
  /** La même chose pour les comptes bancaires. */
  bankBalance: string;
  /** Σ des encaissements confirmés du mois en cours, en devise société. */
  collections: string;
}

/**
 * Le solde de tous les comptes d'un type : ouverture + Σ entrées − Σ sorties.
 * Le mouvement OPENING est exclu — il porte déjà l'ouverture.
 */
async function balanceOf(tenantId: string, kind: "CASH" | "BANK"): Promise<string> {
  const movementWhere = {
    tenantId,
    movementType: { not: "OPENING" },
    ...(kind === "CASH" ? { cashAccountId: { not: null } } : { bankAccountId: { not: null } }),
  } as const;
  const [opening, byDirection] = await Promise.all([
    kind === "CASH"
      ? prisma.cashAccount.aggregate({ where: { tenantId, status: "ACTIVE" }, _sum: { openingBalance: true } })
      : prisma.bankAccount.aggregate({ where: { tenantId, status: "ACTIVE" }, _sum: { openingBalance: true } }),
    prisma.treasuryMovement.groupBy({ by: ["direction"], where: movementWhere, _sum: { amount: true } }),
  ]);
  const totalIn = m(byDirection.find((row) => row.direction === "IN")?._sum.amount);
  const totalOut = m(byDirection.find((row) => row.direction === "OUT")?._sum.amount);
  return money.add(m(opening._sum.openingBalance), money.subtract(totalIn, totalOut));
}

export async function financeOverview(tenantId: string): Promise<FinanceOverview> {
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const [payables, collections, cashBalance, bankBalance] = await Promise.all([
    prisma.supplierInvoice.aggregate({ where: { tenantId, status: { in: [...OPEN_INVOICE_STATUSES] } }, _sum: { balance: true } }),
    prisma.payment.aggregate({ where: { tenantId, direction: "IN", status: "CONFIRMED", paidAt: { gte: monthStart } }, _sum: { amountBase: true } }),
    balanceOf(tenantId, "CASH"),
    balanceOf(tenantId, "BANK"),
  ]);
  return { payables: m(payables._sum.balance), cashBalance, bankBalance, collections: m(collections._sum.amountBase) };
}

/** Paiements à autoriser et dépenses à approuver : le compteur d'approbations de la finance. */
export async function pendingFinanceApprovals(tenantId: string): Promise<number> {
  const [payments, expenses] = await Promise.all([
    prisma.payment.count({ where: { tenantId, status: "PENDING_APPROVAL" } }),
    prisma.expense.count({ where: { tenantId, status: "SUBMITTED" } }),
  ]);
  return payments + expenses;
}
