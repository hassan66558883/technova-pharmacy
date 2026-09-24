/**
 * Crée une base de test supplémentaire sur le cluster de développement et y
 * applique les migrations : `node scripts/create-test-db.mjs technova_pharmacy_test_products`.
 *
 * Utile pour lancer plusieurs suites d'intégration en parallèle sans qu'elles
 * se vident la base l'une l'autre. Imprime l'URL à mettre dans TEST_DATABASE_URL.
 */
import { execSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { Client } from "pg";

const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "..", "..", "..", ".env"), quiet: true });

const name = process.argv[2];
if (!name || !/^[a-z0-9_]+$/.test(name)) {
  console.error("Usage : node scripts/create-test-db.mjs <nom_en_minuscules>");
  process.exit(1);
}

const base = new URL(process.env.DATABASE_URL);
const admin = new Client({ connectionString: base.toString() });
await admin.connect();
const exists = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [name]);
if (exists.rowCount === 0) await admin.query(`CREATE DATABASE "${name}"`);
await admin.end();

const url = new URL(base.toString());
url.pathname = `/${name}`;
execSync("npx prisma migrate deploy", { stdio: "inherit", cwd: path.resolve(here, ".."), env: { ...process.env, DATABASE_URL: url.toString() } });
console.log(`\nTEST_DATABASE_URL=${url.toString()}`);
