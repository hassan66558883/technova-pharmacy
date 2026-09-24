import { AsyncLocalStorage } from "node:async_hooks";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { env } from "../config/env.js";
import { PrismaClient } from "../generated/prisma/client.js";
import { logger } from "./logger.js";

/**
 * Accès à la base, avec l'isolation des pharmacies.
 *
 * Chaque connexion du pool passe sur le rôle applicatif (SET ROLE technova_app),
 * soumis à la sécurité au niveau des lignes. Chaque requête SQL part ensuite dans
 * une transaction qui pose le contexte de l'appelant :
 *   · app.tenant_id  — la pharmacie de l'utilisateur authentifié ;
 *   · app.bypass_rls — seulement pour le code plateforme et système, explicitement.
 * Sans contexte, la base ne renvoie rien et refuse toute écriture : un oubli
 * échoue fermé, il ne fuit pas.
 */

export interface DbScope {
  tenantId: string | null;
  bypass: boolean;
}

const scopes = new AsyncLocalStorage<DbScope>();

/** Le contexte courant (mutable : la garde d'authentification y pose le locataire). */
export function currentScope(): DbScope | undefined {
  return scopes.getStore();
}

/**
 * Exécute `fn` dans un contexte donné. Une requête Prisma est paresseuse : elle
 * ne part qu'au premier `then`. Renvoyée telle quelle (`asSystem(() =>
 * prisma.x.findMany())`), elle partirait après la sortie du contexte, sans lui.
 * On la déclenche donc ici, dans le contexte.
 */
export function runInScope<T>(scope: DbScope, fn: () => T): T {
  return scopes.run(scope, () => {
    const result = fn();
    if (result !== null && typeof result === "object" && typeof (result as { then?: unknown }).then === "function") {
      return (async () => await result)() as T;
    }
    return result;
  });
}

/** Exécute `fn` pour le compte d'une pharmacie (tâches planifiées, tests). */
export function asTenant<T>(tenantId: string, fn: () => T): T {
  return runInScope({ tenantId, bypass: false }, fn);
}

/** Exécute `fn` en contexte plateforme : voit toutes les pharmacies. À réserver
 *  à l'administration TECHNOVA, à l'authentification et aux tâches système. */
export function asSystem<T>(fn: () => T): T {
  return runInScope({ tenantId: null, bypass: true }, fn);
}

// Chaque connexion démarre directement sur le rôle soumis à la RLS (paramètre
// de démarrage `role`, l'équivalent d'un SET ROLE posé avant toute requête).
const appRole = env.DB_APP_ROLE.replace(/[^A-Za-z0-9_]/g, "");
const pool = new Pool({
  connectionString: env.databaseUrl,
  max: env.isTest ? 5 : 20,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
  ...(appRole ? { options: `-c role=${appRole}` } : {}),
});

pool.on("error", (error) => {
  logger.error({ err: error }, "erreur d'un client postgres inactif (connexion recyclée)");
});

const base = new PrismaClient({ adapter: new PrismaPg(pool) });

function scopeValues(): [string, string] {
  const scope = scopes.getStore();
  return [scope?.tenantId ?? "", scope?.bypass ? "on" : ""];
}

/**
 * Le client partagé. Toute opération isolée (hors `transaction()`) est enveloppée
 * dans une transaction courte qui pose d'abord le contexte. Le type exposé reste
 * celui d'un PrismaClient ordinaire : l'extension ne change que le transport.
 */
export const prisma = base.$extends({
  query: {
    async $allOperations({ args, query }) {
      const [tenantId, bypass] = scopeValues();
      const [, result] = await base.$transaction([
        base.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true), set_config('app.bypass_rls', ${bypass}, true)`,
        query(args),
      ]);
      return result;
    },
  },
}) as unknown as PrismaClient;

/** Le client reçu par un service à l'intérieur d'une transaction. */
export type TxClient = Omit<PrismaClient, "$connect" | "$disconnect" | "$on" | "$transaction" | "$extends">;

/** Le client partagé ou une transaction ouverte — les services acceptent les deux. */
export type DbClient = PrismaClient | TxClient;

/**
 * Exécute un travail dans une transaction PostgreSQL. Toute opération critique
 * passe ici ; l'écriture d'audit va dans le même rappel, donc l'action et sa
 * trace sont validées ou annulées ensemble. Le contexte (pharmacie ou
 * plateforme) est posé en première instruction.
 */
export async function transaction<T>(
  fn: (tx: TxClient) => Promise<T>,
  options?: { timeout?: number; maxWait?: number; isolationLevel?: "Serializable" | "RepeatableRead" | "ReadCommitted" },
): Promise<T> {
  const [tenantId, bypass] = scopeValues();
  return base.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true), set_config('app.bypass_rls', ${bypass}, true)`;
      return fn(tx as TxClient);
    },
    {
      timeout: options?.timeout ?? 20_000,
      maxWait: options?.maxWait ?? 5_000,
      ...(options?.isolationLevel ? { isolationLevel: options.isolationLevel } : {}),
    },
  );
}

let shutdown: Promise<void> | null = null;

export async function disconnectDb(): Promise<void> {
  shutdown ??= (async () => {
    await base.$disconnect();
    await pool.end();
  })();
  return shutdown;
}

export async function assertDatabaseReachable(): Promise<void> {
  await base.$queryRaw`SELECT 1`;
}

/** pg_trgm porte chaque recherche ; btree_gist les contraintes d'exclusion. */
const REQUIRED_EXTENSIONS = ["pg_trgm", "btree_gist"] as const;

export async function missingExtensions(): Promise<string[]> {
  const rows = await base.$queryRaw<Array<{ extname: string }>>`
    SELECT extname FROM pg_extension WHERE extname = ANY(${[...REQUIRED_EXTENSIONS]}::text[])
  `;
  const installed = new Set(rows.map((row) => row.extname));
  return REQUIRED_EXTENSIONS.filter((name) => !installed.has(name));
}

/** Vrai si la connexion applicative est bien soumise à la RLS (contrôle de démarrage). */
export async function rlsEnforced(): Promise<boolean> {
  const rows = await base.$queryRaw<Array<{ bypass: boolean }>>`
    SELECT (r.rolsuper OR r.rolbypassrls) AS bypass FROM pg_roles r WHERE r.rolname = current_user
  `;
  return rows[0]?.bypass === false;
}
