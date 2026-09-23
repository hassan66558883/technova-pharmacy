import { z } from "zod";
import { paginationSchema } from "./common.js";

/**
 * Importation de données (§45).
 *
 * Trois temps, jamais deux : un modèle à remplir, une analyse qui ne touche
 * rien et rend une prévisualisation ligne par ligne, puis une confirmation qui
 * écrit — en une transaction — ce que l'utilisateur a vu. Le cahier des charges
 * est catégorique : ne jamais importer silencieusement des données invalides,
 * d'où le refus de confirmer tant qu'il reste une ligne en erreur et que
 * `skipInvalid` n'a pas été coché explicitement.
 */

export const IMPORT_TYPES = ["products", "customers", "suppliers", "prices", "opening-stock"] as const;
export type ImportType = (typeof IMPORT_TYPES)[number];

export const importTypeParamSchema = z.object({ type: z.enum(IMPORT_TYPES) });
export type ImportTypeParam = z.infer<typeof importTypeParamSchema>;

/** Le statut d'une ligne de la prévisualisation. */
export const IMPORT_ROW_STATUSES = ["ok", "error", "duplicate", "update"] as const;
export type ImportRowStatus = (typeof IMPORT_ROW_STATUSES)[number];

export const IMPORT_MODES = ["create-only", "upsert"] as const;
export type ImportMode = (typeof IMPORT_MODES)[number];

/** Limites d'un fichier importé : 5 Mo, 5 000 lignes de données. */
export const IMPORT_MAX_BYTES = 5 * 1024 * 1024;
export const IMPORT_MAX_ROWS = 5000;
/** Durée de vie d'une analyse en cache, en millisecondes. */
export const IMPORT_TOKEN_TTL_MS = 30 * 60 * 1000;

export const confirmImportSchema = z.object({
  token: z.string().trim().min(16, "Jeton d'analyse requis").max(128),
  mode: z.enum(IMPORT_MODES).default("create-only"),
  /** Cocher pour importer les lignes valides et ignorer les invalides. */
  skipInvalid: z.boolean().default(false),
});
export type ConfirmImportInput = z.infer<typeof confirmImportSchema>;

export const listImportHistorySchema = paginationSchema.extend({
  type: z.enum(IMPORT_TYPES).optional(),
});
export type ListImportHistoryQuery = z.infer<typeof listImportHistorySchema>;

// --- Contrats de réponse -------------------------------------------------------

export interface ImportFieldError {
  field: string;
  message: string;
}

export interface ImportPreviewRow {
  /** Numéro de ligne dans le fichier, en-tête comprise (la première donnée est 2). */
  line: number;
  status: ImportRowStatus;
  /** La ligne telle que lue et mappée, avant écriture. */
  data: Record<string, unknown>;
  errors: ImportFieldError[];
}

export interface ImportPreview {
  /** Jeton de l'analyse mise en cache, à renvoyer à la confirmation. */
  token: string;
  type: ImportType;
  total: number;
  valid: number;
  invalid: number;
  duplicates: number;
  /** Les en-têtes reconnues, dans l'ordre du fichier. */
  columns: string[];
  rows: ImportPreviewRow[];
}

export interface ImportResult {
  type: ImportType;
  created: number;
  updated: number;
  skipped: number;
  errors: ImportFieldError[];
}
