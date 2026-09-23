import { randomUUID } from "node:crypto";
import { DOCUMENT_TYPES, type DocumentType } from "@medpharma/shared";
import type { DbClient } from "./db.js";

/**
 * Numéros de documents lisibles — MED-FAC-2026-000001 (§35).
 *
 * L'allocation est un seul INSERT … ON CONFLICT DO UPDATE qui verrouille la
 * ligne de séquence : deux appelants concurrents se sérialisent au lieu de se
 * heurter, et comme elle tourne dans la transaction de l'appelant, une
 * opération annulée rend le numéro au lieu de laisser un trou.
 */
export async function nextDocumentNumber(
  db: DbClient,
  companyId: string,
  docType: DocumentType,
  options: { year?: number; padding?: number; companyCode?: string } = {},
): Promise<string> {
  const prefix = DOCUMENT_TYPES[docType];
  const year = options.year ?? new Date().getFullYear();
  const padding = options.padding ?? 6;

  const rows = await db.$queryRaw<Array<{ last_value: number; prefix: string; padding: number }>>`
    INSERT INTO document_sequences (id, company_id, doc_type, year, last_value, prefix, padding, created_at, updated_at)
    VALUES (${randomUUID()}::uuid, ${companyId}::uuid, ${docType}, ${year}, 1, ${prefix}, ${padding}, now(), now())
    ON CONFLICT (company_id, doc_type, year)
    DO UPDATE SET last_value = document_sequences.last_value + 1, updated_at = now()
    RETURNING last_value, prefix, padding
  `;

  const row = rows[0];
  if (!row) throw new Error(`Impossible d'allouer un numéro ${docType}`);

  let companyCode = options.companyCode;
  if (!companyCode) {
    const company = await db.company.findUnique({ where: { id: companyId }, select: { code: true } });
    companyCode = company?.code ?? "MED";
  }
  return formatDocumentNumber(companyCode, row.prefix, year, row.last_value, row.padding);
}

export function formatDocumentNumber(
  companyCode: string,
  prefix: string,
  year: number,
  value: number,
  padding = 6,
): string {
  return `${companyCode}-${prefix}-${year}-${String(value).padStart(padding, "0")}`;
}
