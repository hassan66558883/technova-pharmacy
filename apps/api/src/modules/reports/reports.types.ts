import type { ReportChart, ReportColumn, ReportRow } from "@medpharma/shared";

/**
 * Ce qu'une fonction de rapport produit : ses colonnes, ses lignes et le
 * graphique qui lui va. Le reste de l'enveloppe (titre, période, filtres
 * appliqués, totaux, devise) est ajouté une seule fois par `ReportsService`.
 */
export interface ReportBody {
  columns: ReportColumn[];
  rows: ReportRow[];
  chart?: ReportChart;
  /** Totaux calculés par le rapport lui-même quand une simple somme serait fausse. */
  totals?: ReportRow;
}
