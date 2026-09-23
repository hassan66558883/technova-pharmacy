import { randomUUID } from "node:crypto";
import { money, quantity } from "@medpharma/shared";
import type { RequestActor } from "../../core/context.js";
import type { DbClient } from "../../core/db.js";
import { BusinessRuleError, NotFoundError } from "../../core/errors.js";
import { hasPermission } from "../../core/permissions.js";
import { dayOffset } from "../stock/fefo.js";

/**
 * Ce que partagent devis, commandes, factures, avoirs et retours : conversion
 * des décimaux Prisma, arithmétique d'une ligne de vente, périmètre d'un
 * commercial, garde-fous client.
 */

type DecimalLike = { toString(): string } | string | number | null | undefined;

/** Montant canonique "0.00" depuis une colonne Prisma. */
export const m = (value: DecimalLike): string => money.normalize(value === null || value === undefined ? "0" : String(value));
/** Quantité canonique "0.000" depuis une colonne Prisma. */
export const q = (value: DecimalLike): string => quantity.normalize(value === null || value === undefined ? "0" : String(value));
/** Pourcentage à deux décimales, tel que stocké. */
export const pct = (value: DecimalLike): string => Number(value === null || value === undefined ? 0 : String(value)).toFixed(2);

export const isoDate = (value: Date | null | undefined): string | null => (value ? value.toISOString().slice(0, 10) : null);
export const isoDateTime = (value: Date | null | undefined): string | null => (value ? value.toISOString() : null);
export const dateOnly = (value: string): Date => new Date(`${value}T00:00:00.000Z`);
/** Minuit UTC d'aujourd'hui : la valeur d'une colonne `date` du jour. */
export const today = (): Date => dayOffset(0);
export const addDays = (from: Date, days: number): Date => dayOffset(days, from);

/** Numéro provisoire d'un brouillon ; le numéro officiel (FAC, AV) n'est alloué qu'à l'émission. */
export const draftNumber = (prefix: string): string => `${prefix}-BROUILLON-${randomUUID().slice(0, 8).toUpperCase()}`;

export interface LineAmounts {
  /** prix × quantité, avant remise. */
  gross: string;
  discount: string;
  /** Après remise, hors taxe : le `lineTotal` stocké. */
  net: string;
  tax: string;
  /** Net + taxe. */
  total: string;
}

/** L'arithmétique d'une ligne : remise en % du brut, taxe en % du net. */
export function lineAmounts(input: { quantity: string; unitPrice: string; discountPercent: string; taxRatePercent: string }): LineAmounts {
  const gross = money.multiply(input.unitPrice, input.quantity);
  const discount = money.percentage(gross, input.discountPercent);
  const net = money.subtract(gross, discount);
  const tax = money.percentage(net, input.taxRatePercent);
  return { gross, discount, net, tax, total: money.add(net, tax) };
}

export interface DocumentTotals {
  subtotal: string;
  discountTotal: string;
  taxTotal: string;
  total: string;
}

export function sumTotals(lines: LineAmounts[]): DocumentTotals {
  const subtotal = money.sum(lines.map((l) => l.gross));
  const discountTotal = money.sum(lines.map((l) => l.discount));
  const taxTotal = money.sum(lines.map((l) => l.tax));
  return { subtotal, discountTotal, taxTotal, total: money.add(money.subtract(subtotal, discountTotal), taxTotal) };
}

/**
 * Le périmètre d'un commercial (§18, §20) : un acteur au rôle SALES_REP sans
 * `sales_reps.manage` ne voit que les documents qui portent son identifiant.
 */
export function restrictedSalesRep(actor: RequestActor): string | null {
  if (actor.security.isSuperAdmin || hasPermission(actor.security, "sales_reps.manage")) return null;
  return actor.security.roles.some((r) => r.code === "SALES_REP") ? actor.id : null;
}

export function salesRepScope(actor: RequestActor): { salesRepId?: string } {
  const repId = restrictedSalesRep(actor);
  return repId ? { salesRepId: repId } : {};
}

export const customerBriefSelect = {
  id: true, code: true, name: true, legalName: true, customerType: true, address: true, city: true, country: true, phone: true, email: true, taxNumber: true,
  creditLimit: true, paymentTermDays: true, discountPercent: true, currency: true, allowCredit: true, salesRepId: true, priceListId: true, status: true,
} as const;

/** Un client de la société, dans le périmètre du commercial ; la fiche archivée n'existe plus. */
export async function customerOf(db: DbClient, actor: RequestActor, customerId: string) {
  const customer = await db.customer.findFirst({ where: { id: customerId, companyId: actor.companyId, deletedAt: null, ...salesRepScope(actor) }, select: customerBriefSelect });
  if (!customer) throw new NotFoundError("Client");
  return customer;
}

/** Un client bloqué ou inactif ne passe plus de commande et ne reçoit plus de facture. */
export function assertCustomerCanTrade(customer: { name: string; status: string }): void {
  if (customer.status === "BLOCKED") throw new BusinessRuleError(`Le client ${customer.name} est bloqué`, "BUSINESS_RULE", { messageKey: "errors.customerBlocked", messageParams: { customer: customer.name } });
  if (customer.status !== "ACTIVE") throw new BusinessRuleError(`Le client ${customer.name} est inactif`, "BUSINESS_RULE", { messageKey: "errors.customerInactive", messageParams: { customer: customer.name } });
}

export async function warehouseOf(db: DbClient, companyId: string, warehouseId: string) {
  const warehouse = await db.warehouse.findFirst({ where: { id: warehouseId, companyId, deletedAt: null }, select: { id: true, code: true, name: true, status: true } });
  if (!warehouse) throw new NotFoundError("Entrepôt");
  if (warehouse.status !== "ACTIVE") throw new BusinessRuleError(`L'entrepôt ${warehouse.name} est inactif`, "BUSINESS_RULE", { messageKey: "errors.warehouseInactive" });
  return warehouse;
}

export function invalidStatus(what: string, number: string, status: string, messageKey: string): BusinessRuleError {
  return new BusinessRuleError(`${what} ${number} est ${status}`, "BUSINESS_RULE", { messageKey, messageParams: { status } });
}

/** Le bloc « société » d'un document imprimable. */
export async function companyHeader(db: DbClient, companyId: string) {
  const company = await db.company.findUnique({
    where: { id: companyId },
    select: { name: true, legalName: true, code: true, currency: true, logoUrl: true, address: true, city: true, country: true, phone: true, email: true, website: true, taxNumber: true, registrationNumber: true, licenseNumber: true },
  });
  if (!company) throw new NotFoundError("Société");
  return company;
}

export const productBriefSelect = { id: true, code: true, name: true, nameAr: true, salePrice: true, purchasePrice: true, categoryId: true, requiresBatch: true, unit: { select: { symbol: true } }, taxRate: { select: { ratePercent: true } } } as const;

export async function productOf(db: DbClient, companyId: string, productId: string) {
  const product = await db.product.findFirst({ where: { id: productId, companyId, deletedAt: null }, select: productBriefSelect });
  if (!product) throw new NotFoundError("Produit");
  return product;
}
