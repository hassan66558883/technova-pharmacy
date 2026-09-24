/**
 * Base de données de développement.
 *
 * Démarre un cluster PostgreSQL embarqué dans ./.pgdata (ignoré par git) sur le
 * port lu dans DATABASE_URL (5450 par défaut), avec deux bases : la base de
 * travail et la base jetable des tests d'intégration. La production utilise un
 * serveur PostgreSQL ordinaire — voir docs/DEPLOYMENT.md.
 *
 * Usage : npm run db:dev   (laisser tourner pendant le développement)
 */
import "dotenv/config";
import { existsSync } from "node:fs";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";

const DATA_DIR = path.resolve(process.cwd(), ".pgdata");

function parse(url: string | undefined) {
  if (!url) return null;
  try {
    const u = new URL(url);
    return {
      user: decodeURIComponent(u.username),
      password: decodeURIComponent(u.password),
      port: Number(u.port || 5432),
      database: u.pathname.replace(/^\//, ""),
    };
  } catch {
    return null;
  }
}

async function main() {
  const main = parse(process.env.DATABASE_URL);
  const test = parse(process.env.TEST_DATABASE_URL);
  const user = main?.user || "technova_owner";
  const password = main?.password || "technova_dev_password";
  const port = main?.port || 5450;
  const databases = [main?.database || "technova_pharmacy", test?.database || "technova_pharmacy_test"];

  const pg = new EmbeddedPostgres({
    databaseDir: DATA_DIR,
    user,
    password,
    port,
    persistent: true,
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
    onLog: (m) => process.stdout.write(`[pg] ${String(m).trimEnd()}\n`),
    onError: (m) => process.stderr.write(`[pg] ${String(m).trimEnd()}\n`),
  });

  const initialised = existsSync(path.join(DATA_DIR, "PG_VERSION"));
  if (!initialised) {
    console.log(`[dev-db] initialisation du cluster dans ${DATA_DIR}`);
    await pg.initialise();
  }

  await pg.start();
  console.log(`[dev-db] PostgreSQL écoute sur 127.0.0.1:${port} (utilisateur ${user})`);

  if (!initialised) {
    for (const name of databases) {
      await pg.createDatabase(name);
      console.log(`[dev-db] base « ${name} » créée`);
    }
  }

  console.log("[dev-db] prêt. Ctrl+C pour arrêter.");

  const shutdown = async () => {
    console.log("\n[dev-db] arrêt…");
    await pg.stop();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((error) => {
  console.error("[dev-db] échec :", error);
  process.exit(1);
});
