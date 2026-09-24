import type { ReportDefinition, ReportFilterKey, ReportGroup, ReportPayload } from "@technova/shared";
import { REPORT_CATALOGUE } from "@technova/shared";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/services/api";

/**
 * Ce que partagent l'accueil des rapports et les cinq pages de groupe : le
 * catalogue servi par l'API, l'état des filtres et la construction de la
 * requête. Un rapport ne se décrit pas côté client — il est décrit une fois,
 * dans `@technova/shared`, et l'API le confirme.
 */

export type { ReportDefinition, ReportFilterKey, ReportGroup, ReportPayload };

export const REPORT_GROUP_PATHS: Record<ReportGroup, string> = {
  ventes: "/rapports/ventes",
  stocks: "/rapports/stocks",
  finance: "/rapports/finance",
  achats: "/rapports/achats",
};

export interface ReportCatalogue {
  groups: Array<{ group: ReportGroup; reports: ReportDefinition[] }>;
  reports: ReportDefinition[];
}

const FALLBACK: ReportCatalogue = {
  groups: (["ventes", "stocks", "finance", "achats"] as ReportGroup[]).map((group) => ({ group, reports: REPORT_CATALOGUE.filter((r) => r.group === group) })),
  reports: REPORT_CATALOGUE,
};

/** `GET /rapports/catalogue` ; le catalogue compilé sert de première réponse. */
export function useReportCatalogue() {
  return useQuery({
    queryKey: ["reports", "catalogue"],
    queryFn: () => api<ReportCatalogue>("/rapports/catalogue"),
    placeholderData: FALLBACK,
    staleTime: 600_000,
  });
}

export interface ReportFilters {
  from: string;
  to: string;
  warehouseId?: string;
  customerId?: string;
  supplierId?: string;
  productId?: string;
  categoryId?: string;
  branchId?: string;
  cashierId?: string;
  groupBy?: string;
  days?: string;
}

/** Ne garde que les filtres que ce rapport accepte : envoyer les autres n'aurait aucun effet et brouillerait l'en-tête. */
export function queryFor(definition: ReportDefinition | undefined, filters: ReportFilters): Record<string, string> {
  const accepted = new Set<string>(definition?.filters ?? []);
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(filters)) {
    if (!value || !accepted.has(key)) continue;
    out[key] = value;
  }
  return out;
}

const iso = (date: Date) => date.toISOString().slice(0, 10);

/** Les quatre raccourcis de période, calculés en temps universel comme le serveur. */
export function periodShortcut(kind: "today" | "week" | "month" | "year"): { from: string; to: string } {
  const now = new Date();
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  if (kind === "today") return { from: iso(today), to: iso(today) };
  if (kind === "week") {
    const monday = new Date(today.getTime() - ((today.getUTCDay() + 6) % 7) * 86_400_000);
    return { from: iso(monday), to: iso(new Date(monday.getTime() + 6 * 86_400_000)) };
  }
  if (kind === "month") {
    return { from: iso(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))), to: iso(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0))) };
  }
  return { from: iso(new Date(Date.UTC(now.getUTCFullYear(), 0, 1))), to: iso(new Date(Date.UTC(now.getUTCFullYear(), 11, 31))) };
}

/** Le nom du fichier téléchargé : le slug, la période, l'extension. */
export function reportFileName(slug: string, filters: ReportFilters, format: "csv" | "xlsx" | "pdf"): string {
  return `${slug.replace(/\//g, "-")}-${filters.from}_${filters.to}.${format}`;
}
