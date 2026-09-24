import { randomUUID } from "node:crypto";
import { DOCUMENT_TYPES, PLATFORM_DOCUMENT_TYPES, type DocumentType, type PlatformDocumentType } from "@technova/shared";
import type { DbClient } from "./db.js";

/**
 * Numéros de documents lisibles — TCK-2026-000001.
 *
 * Chaque pharmacie a ses propres séquences. L'allocation est un seul
 * INSERT … ON CONFLICT DO UPDATE qui verrouille la ligne de séquence : deux
 * appelants concurrents se sérialisent au lieu de se heurter, et comme elle
 * tourne dans la transaction de l'appelant, une opération annulée rend le
 * numéro au lieu de laisser un trou.
 */
export async function nextDocumentNumber(
  db: DbClient,
  tenantId: string,
  docType: DocumentType,
  options: { year?: number; padding?: number; prefix?: string } = {},
): Promise<string> {
  // Préfixe configurable par la pharmacie (tickets, factures) ; sinon celui du type.
  const prefix = options.prefix?.trim() || DOCUMENT_TYPES[docType];
  const year = options.year ?? new Date().getFullYear();
  const padding = options.padding ?? 6;

  const rows = await db.$queryRaw<Array<{ last_value: number; prefix: string; padding: number }>>`
    INSERT INTO document_sequences (id, tenant_id, doc_type, year, last_value, prefix, padding, created_at, updated_at)
    VALUES (${randomUUID()}::uuid, ${tenantId}::uuid, ${docType}, ${year}, 1, ${prefix}, ${padding}, now(), now())
    ON CONFLICT (tenant_id, doc_type, year)
    DO UPDATE SET last_value = document_sequences.last_value + 1, prefix = EXCLUDED.prefix, updated_at = now()
    RETURNING last_value, prefix, padding
  `;

  const row = rows[0];
  if (!row) throw new Error(`Impossible d'allouer un numéro ${docType}`);
  return formatDocumentNumber(row.prefix, year, row.last_value, row.padding);
}

/** Numéros de la plateforme (abonnements, licences, tickets) : une séquence commune. */
export async function nextPlatformNumber(db: DbClient, docType: PlatformDocumentType, options: { year?: number } = {}): Promise<string> {
  const year = options.year ?? new Date().getFullYear();
  const rows = await db.$queryRaw<Array<{ last_value: number }>>`
    INSERT INTO platform_sequences (doc_type, year, last_value, updated_at)
    VALUES (${docType}, ${year}, 1, now())
    ON CONFLICT (doc_type, year)
    DO UPDATE SET last_value = platform_sequences.last_value + 1, updated_at = now()
    RETURNING last_value
  `;
  const row = rows[0];
  if (!row) throw new Error(`Impossible d'allouer un numéro ${docType}`);
  return formatDocumentNumber(PLATFORM_DOCUMENT_TYPES[docType], year, row.last_value);
}

export function formatDocumentNumber(prefix: string, year: number, value: number, padding = 6): string {
  return `${prefix}-${year}-${String(value).padStart(padding, "0")}`;
}
