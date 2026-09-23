import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { env } from "../config/env.js";
import { PrismaClient } from "../generated/prisma/client.js";
import { logger } from "./logger.js";

/**
 * Un client Prisma pour le processus, sur un pool pg que nous possédons pour
 * que les erreurs de pool soient traitées au lieu de faire tomber l'API.
 */
const pool = new Pool({
  connectionString: env.databaseUrl,
  max: env.isTest ? 5 : 20,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
});

pool.on("error", (error) => {
  logger.error({ err: error }, "erreur d'un client postgres inactif (connexion recyclée)");
});

export const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

/** Le client reçu par un service à l'intérieur d'une transaction. */
export type TxClient = Omit<PrismaClient, "$connect" | "$disconnect" | "$on" | "$transaction" | "$extends">;

/** Le client partagé ou une transaction ouverte — les services acceptent les deux. */
export type DbClient = PrismaClient | TxClient;

/**
 * Exécute un travail dans une transaction PostgreSQL (§37). Toute opération
 * critique passe ici ; l'écriture d'audit va dans le même rappel, donc l'action
 * et sa trace sont validées ou annulées ensemble.
 */
export async function transaction<T>(
  fn: (tx: TxClient) => Promise<T>,
  options?: { timeout?: number; maxWait?: number; isolationLevel?: "Serializable" | "RepeatableRead" | "ReadCommitted" },
): Promise<T> {
  return prisma.$transaction(fn, {
    timeout: options?.timeout ?? 20_000,
    maxWait: options?.maxWait ?? 5_000,
    ...(options?.isolationLevel ? { isolationLevel: options.isolationLevel } : {}),
  });
}

let shutdown: Promise<void> | null = null;

export async function disconnectDb(): Promise<void> {
  shutdown ??= (async () => {
    await prisma.$disconnect();
    await pool.end();
  })();
  return shutdown;
}

export async function assertDatabaseReachable(): Promise<void> {
  await prisma.$queryRaw`SELECT 1`;
}

/** pg_trgm porte chaque recherche ; btree_gist les contraintes d'exclusion. */
const REQUIRED_EXTENSIONS = ["pg_trgm", "btree_gist"] as const;

export async function missingExtensions(): Promise<string[]> {
  const rows = await prisma.$queryRaw<Array<{ extname: string }>>`
    SELECT extname FROM pg_extension WHERE extname = ANY(${[...REQUIRED_EXTENSIONS]}::text[])
  `;
  const installed = new Set(rows.map((row) => row.extname));
  return REQUIRED_EXTENSIONS.filter((name) => !installed.has(name));
}
