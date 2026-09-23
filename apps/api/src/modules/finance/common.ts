import { money, type TreasuryAccountKind } from "@medpharma/shared";
import type { DbClient } from "../../core/db.js";
import { BusinessRuleError, NotFoundError } from "../../core/errors.js";
import type { Prisma } from "../../generated/prisma/client.js";

/**
 * Ce que partagent les services de la finance : conversion des décimales,
 * lecture d'un taux de change historisé (§44), résolution du compte de
 * trésorerie d'un paiement et calcul d'un solde de caisse ou de banque.
 */

export const RATE_ONE = "1.000000";

type DecimalLike = Prisma.Decimal | string | number | null | undefined;

/** Montant canonique "0.00" depuis une colonne Prisma. */
export const m = (value: DecimalLike): string => money.normalize(value === null || value === undefined ? "0" : String(value));

/** Une colonne Decimal(18,6) sort en chaîne à 6 décimales, jamais en flottant. */
export function rate(value: DecimalLike): string {
  const raw = value === null || value === undefined ? "1" : String(value).trim();
  const [whole = "0", fraction = ""] = raw.replace("-", "").split(".");
  return `${raw.startsWith("-") ? "-" : ""}${whole || "0"}.${fraction.slice(0, 6).padEnd(6, "0")}`;
}

export const pct = (value: DecimalLike): string => Number(value === null || value === undefined ? 0 : String(value)).toFixed(2);

export const isoDate = (value: Date | null | undefined): string | null => (value ? value.toISOString().slice(0, 10) : null);
export const isoDateTime = (value: Date | null | undefined): string | null => (value ? value.toISOString() : null);
export const dateOnly = (value: string): Date => new Date(`${value}T00:00:00.000Z`);
export const todayUtc = (): Date => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
};
export const todayIso = (): string => new Date().toISOString().slice(0, 10);
export const addDays = (from: Date, days: number): Date => new Date(from.getTime() + days * 86_400_000);

/** Jours de retard d'une échéance dépassée ; 0 sinon. */
export function daysLate(dueDate: Date, asOf: Date = todayUtc()): number {
  const diff = Math.round((asOf.getTime() - Date.UTC(dueDate.getUTCFullYear(), dueDate.getUTCMonth(), dueDate.getUTCDate())) / 86_400_000);
  return diff > 0 ? diff : 0;
}

export async function companyCurrency(db: DbClient, companyId: string): Promise<string> {
  const company = await db.company.findUnique({ where: { id: companyId }, select: { currency: true } });
  return company?.currency ?? "XAF";
}

/**
 * Le taux applicable à une date : le dernier taux dont `validFrom` ne dépasse
 * pas la date, 1 pour la devise de la société (§44). Un taux enregistré plus
 * tard ne revalorise jamais un paiement déjà encaissé.
 */
export async function rateAt(db: DbClient, companyId: string, currency: string, date: string = todayIso()): Promise<string> {
  if (currency === (await companyCurrency(db, companyId))) return RATE_ONE;
  const row = await db.exchangeRate.findFirst({ where: { companyId, currency, validFrom: { lte: dateOnly(date) } }, orderBy: { validFrom: "desc" }, select: { rate: true } });
  if (!row) throw new BusinessRuleError(`Aucun taux de change enregistré pour ${currency} au ${date}`, "BUSINESS_RULE", { messageKey: "errors.noExchangeRate", messageParams: { currency, date } });
  return rate(row.rate);
}

/** Le taux fourni explicitement, sinon celui du jour de l'opération. */
export async function resolveRate(db: DbClient, companyId: string, currency: string, explicit?: string | null, date?: string): Promise<string> {
  if (explicit) return rate(explicit);
  return rateAt(db, companyId, currency, date);
}

// --- Comptes de trésorerie ---------------------------------------------------

export interface TreasuryAccountRef {
  kind: TreasuryAccountKind;
  id: string;
  code: string;
  name: string;
  currency: string;
}

export async function cashAccountOf(db: DbClient, companyId: string, id: string): Promise<TreasuryAccountRef> {
  const row = await db.cashAccount.findFirst({ where: { id, companyId }, select: { id: true, code: true, name: true, currency: true, status: true } });
  if (!row) throw new NotFoundError("Caisse");
  if (row.status !== "ACTIVE") throw new BusinessRuleError(`La caisse ${row.name} est inactive`, "BUSINESS_RULE", { messageKey: "errors.treasuryAccountInactive", messageParams: { account: row.name } });
  return { kind: "CASH", id: row.id, code: row.code, name: row.name, currency: row.currency };
}

export async function bankAccountOf(db: DbClient, companyId: string, id: string): Promise<TreasuryAccountRef> {
  const row = await db.bankAccount.findFirst({ where: { id, companyId }, select: { id: true, code: true, bankName: true, accountNumber: true, currency: true, status: true } });
  if (!row) throw new NotFoundError("Compte bancaire");
  if (row.status !== "ACTIVE") throw new BusinessRuleError(`Le compte ${row.bankName} est inactif`, "BUSINESS_RULE", { messageKey: "errors.treasuryAccountInactive", messageParams: { account: row.bankName } });
  return { kind: "BANK", id: row.id, code: row.code, name: `${row.bankName} — ${row.accountNumber}`, currency: row.currency };
}

export function treasuryAccountOf(db: DbClient, companyId: string, kind: TreasuryAccountKind, id: string): Promise<TreasuryAccountRef> {
  return kind === "CASH" ? cashAccountOf(db, companyId, id) : bankAccountOf(db, companyId, id);
}

/**
 * Le compte qui reçoit ou verse un paiement : celui du mode de paiement quand
 * il en porte un, sinon celui que l'opérateur a choisi. Jamais les deux — la
 * contrainte `payments_one_treasury_account` le refuserait de toute façon.
 */
export async function resolveTreasuryAccount(
  db: DbClient,
  companyId: string,
  method: { cashAccountId: string | null; bankAccountId: string | null; name: string },
  chosen: { cashAccountId?: string | null; bankAccountId?: string | null },
): Promise<TreasuryAccountRef> {
  if (chosen.cashAccountId && chosen.bankAccountId) {
    throw new BusinessRuleError("Un paiement va en caisse ou en banque, jamais les deux", "BUSINESS_RULE", { messageKey: "errors.oneTreasuryAccount" });
  }
  if (chosen.cashAccountId) return cashAccountOf(db, companyId, chosen.cashAccountId);
  if (chosen.bankAccountId) return bankAccountOf(db, companyId, chosen.bankAccountId);
  if (method.cashAccountId) return cashAccountOf(db, companyId, method.cashAccountId);
  if (method.bankAccountId) return bankAccountOf(db, companyId, method.bankAccountId);
  throw new BusinessRuleError(`Le mode de paiement ${method.name} n'est lié à aucun compte : indiquez une caisse ou une banque`, "BUSINESS_RULE", { messageKey: "errors.treasuryAccountRequired", messageParams: { method: method.name } });
}

export interface TreasuryBalance {
  openingBalance: string;
  totalIn: string;
  totalOut: string;
  balance: string;
  movements: number;
}

/**
 * Le solde d'un compte : ouverture + Σ entrées − Σ sorties. Le mouvement
 * OPENING est exclu de la somme — il porte déjà l'ouverture, le compter deux
 * fois doublerait le solde initial.
 */
export async function treasuryBalance(db: DbClient, kind: TreasuryAccountKind, accountId: string, openingBalance: string, until?: Date): Promise<TreasuryBalance> {
  const where: Prisma.TreasuryMovementWhereInput = {
    ...(kind === "CASH" ? { cashAccountId: accountId } : { bankAccountId: accountId }),
    movementType: { not: "OPENING" },
    ...(until ? { movementDate: { lte: until } } : {}),
  };
  const [inSum, outSum, count] = await Promise.all([
    db.treasuryMovement.aggregate({ where: { ...where, direction: "IN" }, _sum: { amount: true } }),
    db.treasuryMovement.aggregate({ where: { ...where, direction: "OUT" }, _sum: { amount: true } }),
    db.treasuryMovement.count({ where }),
  ]);
  const totalIn = m(inSum._sum.amount);
  const totalOut = m(outSum._sum.amount);
  return {
    openingBalance: m(openingBalance),
    totalIn,
    totalOut,
    balance: money.add(m(openingBalance), money.subtract(totalIn, totalOut)),
    movements: count,
  };
}

/** Les statuts d'une facture (client ou fournisseur) qui pèsent encore. */
export const OPEN_INVOICE_STATUSES = ["ISSUED", "PARTIALLY_PAID", "OVERDUE"] as const;

export function invalidStatus(what: string, number: string, status: string, messageKey: string): BusinessRuleError {
  return new BusinessRuleError(`${what} ${number} est ${status}`, "BUSINESS_RULE", { messageKey, messageParams: { status } });
}

/** Un utilisateur nommé dans une fiche (demandeur, approbateur). */
export async function userLabels(db: DbClient, ids: Array<string | null | undefined>): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((value): value is string => Boolean(value)))];
  if (wanted.length === 0) return new Map();
  const users = await db.user.findMany({ where: { id: { in: wanted } }, select: { id: true, fullName: true } });
  return new Map(users.map((u) => [u.id, u.fullName]));
}

/** L'en-tête « société » d'un document imprimable (reçu, relevé). */
export async function companyHeader(db: DbClient, companyId: string) {
  const company = await db.company.findUnique({
    where: { id: companyId },
    select: { name: true, legalName: true, code: true, currency: true, logoUrl: true, address: true, city: true, country: true, phone: true, email: true, website: true, taxNumber: true, registrationNumber: true, licenseNumber: true },
  });
  if (!company) throw new NotFoundError("Société");
  return company;
}

/** Les tranches d'une balance âgée (§34). */
export const AGING_BUCKETS = ["current", "d0_30", "d31_60", "d61_90", "d90_plus"] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];

export function agingBucketOf(days: number): AgingBucket {
  if (days <= 0) return "current";
  if (days <= 30) return "d0_30";
  if (days <= 60) return "d31_60";
  if (days <= 90) return "d61_90";
  return "d90_plus";
}

export function emptyAging(): Record<AgingBucket, string> {
  return { current: money.zero, d0_30: money.zero, d31_60: money.zero, d61_90: money.zero, d90_plus: money.zero };
}
