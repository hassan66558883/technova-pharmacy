import { money, quantity, type ReportChart, type ReportColumn, type ReportColumnType, type ReportGroupBy, type ReportQuery, type ReportRow } from "@technova/shared";
import { Prisma } from "../../generated/prisma/client.js";

/**
 * Ce que partagent les vingt-sept rapports : la conversion des décimaux, les
 * fragments SQL de filtrage, la découpe d'une période en seaux et la ligne de
 * totaux. Aucun rapport ne recalcule ces briques pour son compte.
 */

type DecimalLike = { toString(): string } | string | number | null | undefined;

/** Montant canonique "0.00" depuis une colonne ou un agrégat SQL. */
export const m = (value: DecimalLike): string => money.normalize(value === null || value === undefined || value === "" ? "0" : String(value));
/** Quantité canonique "0.000". */
export const q = (value: DecimalLike): string => quantity.normalize(value === null || value === undefined || value === "" ? "0" : String(value));
/** Entier depuis un `COUNT(*)::int`. */
export const n = (value: DecimalLike): number => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
};
/** Pourcentage à deux décimales, ou null quand le dénominateur est nul. */
export function percent(numerator: DecimalLike, denominator: DecimalLike): string | null {
  const den = Number(denominator ?? 0);
  if (!Number.isFinite(den) || den === 0) return null;
  const num = Number(numerator ?? 0);
  return ((num / den) * 100).toFixed(2);
}

export const isoDate = (value: Date | null | undefined): string | null => (value ? value.toISOString().slice(0, 10) : null);
export const dateOnly = (value: string): Date => new Date(`${value}T00:00:00.000Z`);
/** Minuit UTC du lendemain de `to` : la borne haute exclusive d'une colonne `timestamptz`. */
export const endExclusive = (value: string): Date => new Date(dateOnly(value).getTime() + 86_400_000);
/** Nombre de jours entiers écoulés depuis une date (négatif si elle est à venir). */
export function daysSince(value: Date, now = new Date()): number {
  const day = 86_400_000;
  const a = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const b = Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate());
  return Math.round((a - b) / day);
}

// ---------------------------------------------------------------------------
// Colonnes
// ---------------------------------------------------------------------------

export function col(key: string, label: string, type: ReportColumnType = "text", options: { width?: number; total?: boolean } = {}): ReportColumn {
  return { key, label, type, ...(options.width !== undefined ? { width: options.width } : {}), ...(options.total ? { total: true } : {}) };
}

/** Colonne de mesure : elle porte un total de bas de tableau. */
export const measure = (key: string, label: string, type: ReportColumnType = "money", width?: number): ReportColumn => col(key, label, type, { total: true, ...(width !== undefined ? { width } : {}) });

export function chart(kind: ReportChart["kind"], labelKey: string, valueKey: string, limit?: number): ReportChart {
  return { kind, labelKey, valueKey, ...(limit !== undefined ? { limit } : {}) };
}

/**
 * La ligne de totaux. Les montants s'additionnent en arithmétique exacte, les
 * quantités à l'échelle 3, les entiers en entiers ; un pourcentage n'a pas de
 * total (la moyenne des taux n'est pas le taux moyen) et reste vide.
 */
export function totalsOf(rows: ReportRow[], columns: ReportColumn[]): ReportRow | null {
  if (rows.length === 0) return null;
  const totals: ReportRow = {};
  for (const column of columns) {
    if (!column.total) continue;
    if (column.type === "money") totals[column.key] = money.sum(rows.map((r) => m(r[column.key])));
    else if (column.type === "quantity") totals[column.key] = quantity.add(...rows.map((r) => q(r[column.key])));
    else if (column.type === "number") totals[column.key] = rows.reduce((sum, r) => sum + n(r[column.key]), 0);
    else totals[column.key] = null;
  }
  return totals;
}

// ---------------------------------------------------------------------------
// Périodes
// ---------------------------------------------------------------------------

/**
 * `date_trunc` du seau demandé, appliqué à une colonne `date`. L'unité est
 * écrite dans le SQL (`Prisma.raw`) et non liée : passée en paramètre, son type
 * resterait inconnu et PostgreSQL ne saurait pas quel `date_trunc` appeler.
 * `groupBy` vient d'un `z.enum`, jamais de la requête brute.
 */
export function bucketSql(column: Prisma.Sql, groupBy: ReportGroupBy): Prisma.Sql {
  if (groupBy === "day") return column;
  const unit = groupBy === "week" ? "week" : "month";
  return Prisma.sql`date_trunc('${Prisma.raw(unit)}', ${column})::date`;
}

/** L'étiquette d'un seau : « 05/03 » au jour, « sem. 05/03 » à la semaine, « 2026-03 » au mois. */
export function bucketLabel(date: Date, groupBy: ReportGroupBy): string {
  const iso = date.toISOString().slice(0, 10);
  if (groupBy === "month") return iso.slice(0, 7);
  const short = `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
  return groupBy === "week" ? `s. ${short}` : short;
}

/** Tous les seaux de la période, même vides : une courbe sans trou. */
export function bucketsBetween(from: string, to: string, groupBy: ReportGroupBy): string[] {
  const out: string[] = [];
  const last = dateOnly(to);
  let cursor = startOfBucket(dateOnly(from), groupBy);
  let guard = 0;
  while (cursor <= last && guard < 2000) {
    out.push(cursor.toISOString().slice(0, 10));
    cursor = nextBucket(cursor, groupBy);
    guard += 1;
  }
  return out;
}

function startOfBucket(date: Date, groupBy: ReportGroupBy): Date {
  if (groupBy === "month") return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
  if (groupBy === "week") {
    // `date_trunc('week')` de PostgreSQL commence le lundi (ISO-8601).
    const offset = (date.getUTCDay() + 6) % 7;
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - offset));
  }
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function nextBucket(date: Date, groupBy: ReportGroupBy): Date {
  if (groupBy === "month") return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1));
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + (groupBy === "week" ? 7 : 1)));
}

// ---------------------------------------------------------------------------
// Fragments SQL de filtrage
// ---------------------------------------------------------------------------

/** `AND` des fragments non vides, ou `TRUE` s'il n'y en a aucun. */
export function allOf(parts: Prisma.Sql[]): Prisma.Sql {
  return parts.length === 0 ? Prisma.sql`TRUE` : Prisma.join(parts, " AND ");
}

export const uuidEq = (column: Prisma.Sql, value: string | undefined): Prisma.Sql[] => (value ? [Prisma.sql`${column} = ${value}::uuid`] : []);

/**
 * La requête d'un rapport, bornée aux agences de l'utilisateur : `branchIds`
 * est `null` pour qui voit toute la pharmacie, sinon la liste de ses agences
 * (ou la seule agence demandée). Le service la calcule une fois ; chaque
 * rapport l'applique à sa table.
 */
export type ScopedQuery = ReportQuery & { branchIds: string[] | null };

/** `colonne = ANY(agences)` — rien quand l'utilisateur voit toutes les agences. */
export function branchScope(column: Prisma.Sql, query: ScopedQuery): Prisma.Sql[] {
  return query.branchIds === null ? [] : [Prisma.sql`${column} = ANY(${query.branchIds}::uuid[])`];
}

/** La même borne pour une table qui ne porte qu'un entrepôt : celui-ci doit appartenir à une agence permise. */
export function warehouseScope(column: Prisma.Sql, query: ScopedQuery): Prisma.Sql[] {
  return query.branchIds === null ? [] : [Prisma.sql`${column} IN (SELECT wh.id FROM warehouses wh WHERE wh.branch_id = ANY(${query.branchIds}::uuid[]))`];
}

/**
 * Le socle d'un rapport de ventes : les ventes conclues (non annulées) de la
 * période, dans les agences permises. Une vente vaut chiffre d'affaires dès
 * l'encaissement au comptoir ; un retour approuvé vient en déduction.
 */
export function completedSaleFilters(tenantId: string, query: ScopedQuery, alias = "s"): Prisma.Sql[] {
  const s = Prisma.raw(alias);
  return [
    Prisma.sql`${s}.tenant_id = ${tenantId}::uuid`,
    Prisma.sql`${s}.status = 'COMPLETED'`,
    Prisma.sql`${s}.sold_at >= ${dateOnly(query.from)}`,
    Prisma.sql`${s}.sold_at < ${endExclusive(query.to)}`,
    ...branchScope(Prisma.sql`${s}.branch_id`, query),
    ...uuidEq(Prisma.sql`${s}.customer_id`, query.customerId),
    ...uuidEq(Prisma.sql`${s}.sold_by`, query.cashierId),
    ...uuidEq(Prisma.sql`${s}.warehouse_id`, query.warehouseId),
  ];
}

/** La part hors taxe d'une ligne de retour, au prorata de la ligne vendue. */
export const returnLineHt = Prisma.sql`cri.line_total * CASE WHEN si.line_total > 0 THEN (si.line_total - si.tax_amount) / si.line_total ELSE 1 END`;

/** Produit vivant, éventuellement restreint à une catégorie ou à un produit. */
export function productFilters(query: ReportQuery, alias = "p"): Prisma.Sql[] {
  const p = Prisma.raw(alias);
  return [Prisma.sql`${p}.deleted_at IS NULL`, ...uuidEq(Prisma.sql`${p}.category_id`, query.categoryId), ...uuidEq(Prisma.sql`${p}.id`, query.productId)];
}
