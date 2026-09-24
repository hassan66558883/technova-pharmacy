import { z } from "zod";
import { dateOnlySchema, uuidSchema } from "./common.js";

/**
 * Rapports (§33, §34). Un seul jeu de filtres pour tous les rapports : la
 * période, puis les dimensions (agence, entrepôt, client, fournisseur,
 * produit, catégorie, caissier). Le catalogue dit, pour chaque rapport, lesquels de
 * ces filtres ont un sens — le client n'affiche que ceux-là.
 *
 * La période par défaut est le mois courant : un rapport ouvert sans rien
 * saisir répond quelque chose d'utile.
 */

export const REPORT_GROUPS = ["ventes", "stocks", "finance", "achats"] as const;
export type ReportGroup = (typeof REPORT_GROUPS)[number];

export const REPORT_FILTER_KEYS = ["from", "to", "branchId", "warehouseId", "customerId", "supplierId", "productId", "categoryId", "cashierId", "groupBy", "days"] as const;
export type ReportFilterKey = (typeof REPORT_FILTER_KEYS)[number];

export const REPORT_GROUP_BY = ["day", "week", "month"] as const;
export type ReportGroupBy = (typeof REPORT_GROUP_BY)[number];

export const REPORT_FORMATS = ["json", "csv", "xlsx", "pdf"] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];

/** Le type d'une colonne : il décide de l'alignement, du format et de la largeur à l'export. */
export const REPORT_COLUMN_TYPES = ["text", "number", "quantity", "money", "percent", "date", "status"] as const;
export type ReportColumnType = (typeof REPORT_COLUMN_TYPES)[number];

export interface ReportColumn {
  key: string;
  /** En-tête en français : ce que porte le fichier exporté. */
  label: string;
  type: ReportColumnType;
  /** Largeur de colonne du classeur. */
  width?: number;
  /** La colonne participe à la ligne de totaux. */
  total?: boolean;
}

export type ReportChartKind = "line" | "bar" | "donut" | "none";

export interface ReportChart {
  kind: ReportChartKind;
  /** Colonne portant l'étiquette d'un point. */
  labelKey: string;
  /** Colonne portant la valeur d'un point. */
  valueKey: string;
  /** Nombre de points au maximum (classements). */
  limit?: number;
}

export interface ReportDefinition {
  /** `ventes/journalieres` — deux segments : le groupe puis le nom. */
  slug: string;
  group: ReportGroup;
  /** Clé de traduction du titre (`reports.reports.<clé>.title`). */
  titleKey: string;
  filters: ReportFilterKey[];
  chart: ReportChartKind;
}

function def(slug: string, titleKey: string, filters: ReportFilterKey[], chart: ReportChartKind): ReportDefinition {
  return { slug, group: slug.split("/")[0] as ReportGroup, titleKey, filters, chart };
}

const PERIOD: ReportFilterKey[] = ["from", "to"];

export const REPORT_CATALOGUE: ReportDefinition[] = [
  def("ventes/journalieres", "salesDaily", [...PERIOD, "groupBy", "branchId", "customerId", "cashierId"], "line"),
  def("ventes/mensuelles", "salesMonthly", [...PERIOD, "branchId", "customerId", "cashierId"], "line"),
  def("ventes/par-produit", "salesByProduct", [...PERIOD, "branchId", "customerId", "categoryId", "productId", "cashierId"], "bar"),
  def("ventes/par-client", "salesByCustomer", [...PERIOD, "branchId", "customerId"], "bar"),
  def("ventes/par-caissier", "salesByCashier", [...PERIOD, "branchId", "cashierId"], "bar"),
  def("ventes/par-categorie", "salesByCategory", [...PERIOD, "branchId", "customerId", "categoryId"], "donut"),
  def("ventes/par-agence", "salesByBranch", [...PERIOD, "branchId"], "donut"),
  def("ventes/par-mode-paiement", "salesByPaymentMethod", [...PERIOD, "branchId", "cashierId"], "donut"),
  def("ventes/retours", "customerReturns", [...PERIOD, "branchId", "customerId", "productId"], "none"),

  def("stocks/etat", "stockStatus", ["branchId", "warehouseId", "categoryId", "productId"], "none"),
  def("stocks/valorisation", "stockValuation", ["branchId", "warehouseId", "categoryId"], "donut"),
  def("stocks/mouvements", "stockMovements", [...PERIOD, "branchId", "warehouseId", "productId", "categoryId"], "none"),
  def("stocks/lots", "stockBatches", ["branchId", "warehouseId", "productId", "categoryId", "supplierId"], "none"),
  def("stocks/expiration", "stockExpiry", ["branchId", "warehouseId", "categoryId", "productId"], "bar"),
  def("stocks/faible", "stockLow", ["branchId", "warehouseId", "categoryId"], "bar"),
  def("stocks/rotation-lente", "stockSlowMoving", ["branchId", "warehouseId", "categoryId"], "none"),
  def("stocks/dormant", "stockDormant", ["branchId", "warehouseId", "categoryId", "days"], "none"),
  def("stocks/rotation", "stockTurnover", [...PERIOD, "branchId", "warehouseId", "categoryId", "productId"], "bar"),

  def("finance/creances", "receivables", ["branchId", "customerId"], "bar"),
  def("finance/dettes", "payables", ["supplierId"], "bar"),
  def("finance/encaissements", "collections", [...PERIOD, "groupBy", "customerId"], "line"),
  def("finance/depenses", "expenses", [...PERIOD, "branchId", "supplierId"], "bar"),
  def("finance/resultat", "profitAndLoss", [...PERIOD, "branchId"], "line"),
  def("finance/tresorerie", "treasury", [...PERIOD], "line"),
  def("finance/marge", "margin", [...PERIOD, "branchId", "customerId", "categoryId", "cashierId"], "bar"),

  def("achats/commandes", "purchaseOrders", [...PERIOD, "branchId", "supplierId", "warehouseId"], "none"),
  def("achats/par-fournisseur", "purchasesBySupplier", [...PERIOD, "branchId", "supplierId"], "bar"),
  def("achats/produits-achetes", "purchasedProducts", [...PERIOD, "branchId", "supplierId", "categoryId", "productId"], "bar"),
  def("achats/performance-fournisseurs", "supplierPerformance", [...PERIOD, "supplierId"], "bar"),
];

export const REPORT_SLUGS = REPORT_CATALOGUE.map((r) => r.slug);

export function findReport(slug: string): ReportDefinition | undefined {
  return REPORT_CATALOGUE.find((r) => r.slug === slug);
}

export function reportsOfGroup(group: ReportGroup): ReportDefinition[] {
  return REPORT_CATALOGUE.filter((r) => r.group === group);
}

/** Premier jour du mois courant (UTC), AAAA-MM-JJ. */
export function currentMonthStart(now = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10);
}

/** Dernier jour du mois courant (UTC), AAAA-MM-JJ. */
export function currentMonthEnd(now = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
}

const baseReportQuery = z.object({
  from: dateOnlySchema.default(() => currentMonthStart()),
  to: dateOnlySchema.default(() => currentMonthEnd()),
  branchId: uuidSchema.optional(),
  warehouseId: uuidSchema.optional(),
  customerId: uuidSchema.optional(),
  supplierId: uuidSchema.optional(),
  productId: uuidSchema.optional(),
  categoryId: uuidSchema.optional(),
  /** Le caissier (vendeur) d'une vente. */
  cashierId: uuidSchema.optional(),
  groupBy: z.enum(REPORT_GROUP_BY).default("day"),
  /** Horizon du rapport « dormant » : nombre de jours sans aucun mouvement. */
  days: z.coerce.number().int().min(1).max(3650).default(180),
  format: z.enum(REPORT_FORMATS).default("json"),
  /** Plafond de lignes rendues (les exports en acceptent davantage). */
  limit: z.coerce.number().int().min(1).max(20_000).default(1000),
});

export const reportQuerySchema = baseReportQuery.refine((v) => v.from <= v.to, {
  message: "La date de début doit précéder la date de fin",
  path: ["from"],
});
export type ReportQuery = z.infer<typeof reportQuerySchema>;

export const reportSlugParamsSchema = z.object({
  group: z.enum(REPORT_GROUPS),
  name: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9-]+$/, "Nom de rapport invalide"),
});
export type ReportSlugParams = z.infer<typeof reportSlugParamsSchema>;

/** Une ligne de rapport : des chaînes décimales pour l'argent, jamais de flottant. */
export type ReportRow = Record<string, string | number | null>;

export interface ReportPayload {
  slug: string;
  group: ReportGroup;
  titleKey: string;
  /** Titre français, porté par le fichier exporté et la feuille du classeur. */
  title: string;
  period: { from: string; to: string };
  /** Les filtres réellement appliqués, déjà résolus en libellés lisibles. */
  appliedFilters: Array<{ key: ReportFilterKey; label: string }>;
  columns: ReportColumn[];
  rows: ReportRow[];
  totals: ReportRow | null;
  chart: ReportChart | null;
  currency: string;
  rowCount: number;
  generatedAt: string;
}
