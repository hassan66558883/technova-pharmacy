import { createHash } from "node:crypto";
import type { AuditAction } from "@technova/shared";
import type { DbClient } from "./db.js";
import { prisma, transaction } from "./db.js";
import { logger } from "./logger.js";

/**
 * L'enregistreur d'audit.
 *
 * Chaque écriture passe ici, dans la même transaction que l'action qu'elle
 * décrit — une action ne peut exister sans sa ligne d'audit, et une action
 * annulée ne laisse pas de fantôme. Les lignes ne sont jamais modifiées.
 *
 * Chaque entrée porte un hachage de son contenu et de celui de l'entrée
 * précédente : une chaîne par pharmacie, une pour la plateforme. Le déclencheur append-only arrête le cas
 * ordinaire ; la chaîne couvre le cas qu'il ne peut pas — quelqu'un avec assez
 * de privilèges pour retirer le déclencheur d'abord. `verifyChain` désigne la
 * rupture.
 */

export interface AuditActor {
  id: string | null;
  /** Compte TECHNOTCHAD auteur de l'action (administration TECHNOVA). */
  platformUserId?: string | null;
  label: string | null;
  tenantId: string | null;
  branchId: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  requestId?: string | null;
  sessionId?: string | null;
}

export interface AuditEntry {
  action: AuditAction;
  module: string;
  entityType?: string;
  entityId?: string;
  summary?: string;
  before?: unknown;
  after?: unknown;
}

const REDACTED_KEYS = new Set([
  "password",
  "passwordhash",
  "password_hash",
  "currentpassword",
  "newpassword",
  "token",
  "tokenhash",
  "token_hash",
  "accesstoken",
  "refreshtoken",
  "challengetoken",
  "secret",
  "secretencrypted",
  "backupcodehashes",
  "apikey",
]);

function redact(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (depth > 6) return "[tronqué]";
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1));
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      out[key] = REDACTED_KEYS.has(key.toLowerCase()) ? "[masqué]" : redact(val, depth + 1);
    }
    return out;
  }
  return value;
}

/** Ne garde que les champs qui ont changé — une entrée d'audit se lit comme un diff. */
export function diffFields<T extends Record<string, unknown>>(
  before: T | null | undefined,
  after: T | null | undefined,
): { before: Record<string, unknown>; after: Record<string, unknown> } | undefined {
  if (!before || !after) return undefined;
  const changedBefore: Record<string, unknown> = {};
  const changedAfter: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const a = before[key];
    const b = after[key];
    if (JSON.stringify(a, bigintReplacer) !== JSON.stringify(b, bigintReplacer)) {
      changedBefore[key] = a;
      changedAfter[key] = b;
    }
  }
  if (Object.keys(changedAfter).length === 0) return undefined;
  return { before: changedBefore, after: changedAfter };
}

function bigintReplacer(_key: string, value: unknown): unknown {
  return typeof value === "bigint" ? value.toString() : value;
}

/** JSON avec les clés d'objet dans un ordre fixe : jsonb ne conserve pas l'ordre. */
function canonicalJson(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(canonicalJson);
  return Object.fromEntries(
    Object.keys(value as Record<string, unknown>)
      .sort()
      .map((key) => [key, canonicalJson((value as Record<string, unknown>)[key])]),
  );
}

export function hashEntry(input: {
  previousHash: string | null;
  sequence: bigint;
  tenantId: string | null;
  userId: string | null;
  actorLabel: string | null;
  action: string;
  module: string;
  entityType: string | null;
  entityId: string | null;
  summary: string | null;
  before: unknown;
  after: unknown;
  createdAt: Date;
}): string {
  const canonical = JSON.stringify([
    input.previousHash ?? "",
    input.sequence.toString(),
    input.tenantId ?? "",
    input.userId ?? "",
    input.actorLabel ?? "",
    input.action,
    input.module,
    input.entityType ?? "",
    input.entityId ?? "",
    input.summary ?? "",
    canonicalJson(input.before ?? null),
    canonicalJson(input.after ?? null),
    input.createdAt.toISOString(),
  ]);
  return createHash("sha256").update(canonical).digest("hex");
}

export async function recordAudit(db: DbClient, actor: AuditActor, entry: AuditEntry): Promise<void> {
  const before = entry.before === undefined ? null : redact(entry.before);
  const after = entry.after === undefined ? null : redact(entry.after);

  // Un seul écrivain à la fois par chaîne : deux entrées ne peuvent réclamer
  // la même position ni s'enchaîner sur le même prédécesseur.
  const chainKey = `audit:${actor.tenantId ?? "system"}`;
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${chainKey}))`;

  const previous = await db.auditLog.findFirst({
    where: { tenantId: actor.tenantId, sequence: { not: null } },
    orderBy: { sequence: "desc" },
    select: { sequence: true, entryHash: true },
  });

  const sequence = (previous?.sequence ?? 0n) + 1n;
  const createdAt = new Date();
  const entryHash = hashEntry({
    previousHash: previous?.entryHash ?? null,
    sequence,
    tenantId: actor.tenantId,
    userId: actor.id,
    actorLabel: actor.label,
    action: entry.action,
    module: entry.module,
    entityType: entry.entityType ?? null,
    entityId: entry.entityId ?? null,
    summary: entry.summary ?? null,
    before,
    after,
    createdAt,
  });

  await db.auditLog.create({
    data: {
      createdAt,
      sequence,
      previousHash: previous?.entryHash ?? null,
      entryHash,
      tenantId: actor.tenantId,
      branchId: actor.branchId,
      userId: actor.id,
      platformUserId: actor.platformUserId ?? null,
      actorLabel: actor.label,
      action: entry.action,
      module: entry.module,
      entityType: entry.entityType ?? null,
      entityId: entry.entityId ?? null,
      summary: entry.summary ?? null,
      before: before === null ? undefined : (before as object),
      after: after === null ? undefined : (after as object),
      ipAddress: actor.ipAddress ?? null,
      userAgent: actor.userAgent ?? null,
      requestId: actor.requestId ?? null,
      sessionId: actor.sessionId ?? null,
    },
  });
}

/** Pour les événements à consigner même quand l'opération a échoué (connexion refusée, permission refusée). */
export async function recordAuditSafe(actor: AuditActor, entry: AuditEntry): Promise<void> {
  try {
    await transaction((tx) => recordAudit(tx, actor, entry));
  } catch (error) {
    logger.error({ err: error, action: entry.action }, "échec d'écriture d'une entrée d'audit");
  }
}

export interface ChainReport {
  checked: number;
  unchained: number;
  intact: boolean;
  brokenAt: { id: string; sequence: string; createdAt: string; reason: "HASH_MISMATCH" | "BROKEN_LINK" | "MISSING_SEQUENCE" } | null;
}

export async function verifyChain(tenantId: string | null, options: { limit?: number } = {}): Promise<ChainReport> {
  const entries = await prisma.auditLog.findMany({
    where: { tenantId },
    orderBy: [{ sequence: { sort: "asc", nulls: "first" } }, { createdAt: "asc" }],
    take: options.limit ?? 20_000,
    select: {
      id: true, sequence: true, entryHash: true, previousHash: true, userId: true, actorLabel: true,
      action: true, module: true, entityType: true, entityId: true, summary: true, before: true, after: true, createdAt: true,
    },
  });

  let checked = 0;
  let unchained = 0;
  let expectedSequence: bigint | null = null;
  let previousHash: string | null = null;

  for (const entry of entries) {
    if (entry.sequence == null || entry.entryHash == null) {
      unchained += 1;
      continue;
    }
    const broken = (reason: "HASH_MISMATCH" | "BROKEN_LINK" | "MISSING_SEQUENCE"): ChainReport => ({
      checked,
      unchained,
      intact: false,
      brokenAt: { id: entry.id, sequence: entry.sequence!.toString(), createdAt: entry.createdAt.toISOString(), reason },
    });
    if (expectedSequence != null && entry.sequence !== expectedSequence) return broken("MISSING_SEQUENCE");
    if (entry.previousHash !== previousHash) return broken("BROKEN_LINK");

    const recomputed = hashEntry({
      previousHash: entry.previousHash,
      sequence: entry.sequence,
      tenantId,
      userId: entry.userId,
      actorLabel: entry.actorLabel,
      action: entry.action,
      module: entry.module,
      entityType: entry.entityType,
      entityId: entry.entityId,
      summary: entry.summary,
      before: entry.before ?? null,
      after: entry.after ?? null,
      createdAt: entry.createdAt,
    });
    if (recomputed !== entry.entryHash) return broken("HASH_MISMATCH");

    checked += 1;
    previousHash = entry.entryHash;
    expectedSequence = entry.sequence + 1n;
  }

  return { checked, unchained, intact: true, brokenAt: null };
}
