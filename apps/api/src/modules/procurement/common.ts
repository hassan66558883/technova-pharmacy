import { money, quantity } from "@medpharma/shared";
import type { DbClient } from "../../core/db.js";
import { BusinessRuleError, NotFoundError } from "../../core/errors.js";
import type { Prisma } from "../../generated/prisma/client.js";

/**
 * Ce que tous les services de l'approvisionnement partagent : la lecture d'un
 * taux de change historisé (§44), la mise en forme des décimales et les
 * contrôles d'existence des référentiels.
 */

export const RATE_ONE = "1.000000";

/** Une colonne Decimal(18,6) sort en chaîne à 6 décimales, jamais en flottant. */
export function rate(value: Prisma.Decimal | string | number | null | undefined): string {
  const raw = value === null || value === undefined ? "1" : String(value).trim();
  const negative = raw.startsWith("-");
  const [whole = "0", fraction = ""] = raw.replace("-", "").split(".");
  return `${negative ? "-" : ""}${whole || "0"}.${fraction.slice(0, 6).padEnd(6, "0")}`;
}

export const m = (value: Prisma.Decimal | string | number | null | undefined): string => money.normalize(value === null || value === undefined ? "0" : String(value));
export const q = (value: Prisma.Decimal | string | number | null | undefined): string => quantity.normalize(value === null || value === undefined ? "0" : String(value));

export function dateOnly(value: Date | null | undefined): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}

export function toDate(value: string | null | undefined): Date | null {
  return value ? new Date(`${value}T00:00:00.000Z`) : null;
}

export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86_400_000);
}

export async function companyCurrency(db: DbClient, companyId: string): Promise<string> {
  const company = await db.company.findUnique({ where: { id: companyId }, select: { currency: true } });
  return company?.currency ?? "XAF";
}

/**
 * Le taux applicable à une date : le dernier taux dont `validFrom` ne dépasse
 * pas la date. 1 pour la devise de la société. Un nouveau taux enregistré plus
 * tard ne modifie jamais un document déjà valorisé : chacun conserve le sien.
 */
export async function rateAt(db: DbClient, companyId: string, currency: string, date: string = todayIso()): Promise<string> {
  const base = await companyCurrency(db, companyId);
  if (currency === base) return RATE_ONE;
  const row = await db.exchangeRate.findFirst({ where: { companyId, currency, validFrom: { lte: toDate(date)! } }, orderBy: { validFrom: "desc" }, select: { rate: true } });
  if (!row) throw new BusinessRuleError(`Aucun taux de change enregistré pour ${currency} au ${date}`, "BUSINESS_RULE", { messageKey: "errors.noExchangeRate", messageParams: { currency, date } });
  return rate(row.rate);
}

/** Le taux fourni explicitement, sinon celui du jour. */
export async function resolveRate(db: DbClient, companyId: string, currency: string, explicit?: string | null, date?: string): Promise<string> {
  if (explicit) return rate(explicit);
  return rateAt(db, companyId, currency, date);
}

export async function supplierOf(db: DbClient, companyId: string, supplierId: string) {
  const supplier = await db.supplier.findFirst({ where: { id: supplierId, companyId, deletedAt: null }, select: { id: true, code: true, name: true, currency: true, paymentTermDays: true, status: true } });
  if (!supplier) throw new NotFoundError("Fournisseur");
  if (supplier.status === "BLOCKED") throw new BusinessRuleError(`Le fournisseur ${supplier.name} est bloqué`, "BUSINESS_RULE", { messageKey: "errors.supplierBlocked", messageParams: { supplier: supplier.name } });
  return supplier;
}

export async function warehouseOf(db: DbClient, companyId: string, warehouseId: string) {
  const warehouse = await db.warehouse.findFirst({ where: { id: warehouseId, companyId, deletedAt: null }, select: { id: true, code: true, name: true, status: true } });
  if (!warehouse) throw new NotFoundError("Entrepôt");
  return warehouse;
}

export async function productsOf(db: DbClient, companyId: string, productIds: string[]) {
  const ids = [...new Set(productIds)];
  const rows = await db.product.findMany({ where: { id: { in: ids }, companyId, deletedAt: null }, select: { id: true, code: true, name: true, purchasePrice: true, taxRate: { select: { ratePercent: true } } } });
  if (rows.length !== ids.length) throw new NotFoundError("Produit");
  return new Map(rows.map((p) => [p.id, p]));
}

export const productSelect = { select: { id: true, code: true, name: true, unit: { select: { symbol: true } } } } as const;

export function shapeProduct(p: { id: string; code: string; name: string; unit: { symbol: string | null } | null }) {
  return { id: p.id, code: p.code, name: p.name, unitSymbol: p.unit?.symbol ?? null };
}

/** Un utilisateur nommé dans une fiche (demandeur, approbateur). */
export async function userLabels(db: DbClient, ids: Array<string | null | undefined>): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((v): v is string => Boolean(v)))];
  if (wanted.length === 0) return new Map();
  const users = await db.user.findMany({ where: { id: { in: wanted } }, select: { id: true, fullName: true } });
  return new Map(users.map((u) => [u.id, u.fullName]));
}
