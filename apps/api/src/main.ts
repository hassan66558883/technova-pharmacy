import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { assertDatabaseReachable, disconnectDb, missingExtensions, rlsEnforced } from "./core/db.js";
import { logger } from "./core/logger.js";

/**
 * Point d'entrée. L'API refuse de servir avant d'avoir prouvé qu'elle atteint
 * sa base : un écran de connexion adossé à rien vaut moins qu'un échec net.
 */
async function main(): Promise<void> {
  try {
    await assertDatabaseReachable();
    logger.info("connexion à la base vérifiée");
    const missing = await missingExtensions();
    if (missing.length > 0) {
      logger.fatal({ missing }, `extension(s) PostgreSQL manquante(s) : ${missing.join(", ")}. Exécuter une fois en superutilisateur : ${missing.map((n) => `CREATE EXTENSION IF NOT EXISTS ${n};`).join(" ")}`);
      process.exit(1);
    }
    // L'isolation entre pharmacies repose sur la RLS : un rôle qui la contourne
    // (superutilisateur, BYPASSRLS, DB_APP_ROLE vide sur un compte propriétaire)
    // verrait toutes les pharmacies. En production, on refuse de servir.
    if (!(await rlsEnforced())) {
      const message = "le rôle de connexion de l'API contourne la RLS : définir DB_APP_ROLE (technova_app) ou utiliser un compte sans BYPASSRLS";
      if (env.isProduction) {
        logger.fatal(message);
        process.exit(1);
      }
      logger.warn(message);
    }
  } catch (error) {
    logger.fatal({ err: error }, "base de données injoignable — vérifier DATABASE_URL");
    process.exit(1);
  }

  const app = await createApp();
  await app.listen(env.PORT);
  logger.info({ port: env.PORT, env: env.NODE_ENV }, `API à l'écoute sur http://localhost:${env.PORT}/api/v1`);

  const shutdown = (signal: string) => {
    logger.info({ signal }, "arrêt en cours");
    void app
      .close()
      .then(() => disconnectDb())
      .finally(() => process.exit(0));
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("unhandledRejection", (reason) => logger.error({ err: reason }, "promesse rejetée non gérée"));
}

void main();
