/**
 * Refuse de laisser démarrer un système mal configuré.
 *
 * À exécuter avant le démarrage en production. Chaque contrôle correspond à une
 * panne réelle : un secret par défaut laissé en place, une base injoignable,
 * des migrations jamais appliquées, des extensions absentes, un dossier de
 * sauvegarde non inscriptible. Chaque échec nomme la correction.
 *
 * Code 0 : démarrage sûr. Code 1 : ne pas démarrer.
 */
import { access, constants, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { Pool } from "pg";

const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "..", "..", "..", ".env"), quiet: true });

const problems = [];
const warnings = [];
const passed = [];
const fail = (what, fix) => problems.push({ what, fix });
const warn = (what, fix) => warnings.push({ what, fix });
const pass = (what) => passed.push(what);
const production = process.env.NODE_ENV === "production";

const WEAK = ["change-me", "changeme", "secret", "dev-only", "dev-secret", "test-secret", "please-change"];
for (const name of ["JWT_SECRET", "JWT_REFRESH_SECRET", "APP_ENCRYPTION_KEY"]) {
  const value = process.env[name] ?? "";
  if (!value) fail(`${name} n'est pas défini`, "Générer : openssl rand -base64 48");
  else if (value.length < 32) fail(`${name} fait moins de 32 caractères`, "Générer : openssl rand -base64 48");
  else if (WEAK.some((w) => value.toLowerCase().includes(w))) fail(`${name} ressemble encore à une valeur par défaut`, "Générer : openssl rand -base64 48");
  else pass(`${name} est défini et semble généré`);
}
if (process.env.JWT_SECRET && process.env.JWT_SECRET === process.env.JWT_REFRESH_SECRET) {
  fail("JWT_SECRET et JWT_REFRESH_SECRET sont identiques", "Ils doivent différer.");
}
if (production && process.env.SEED_DEMO_USERS !== "false") {
  fail("Les comptes de démonstration seraient créés en production", "Mettre SEED_DEMO_USERS=false avant l'amorçage.");
}
if (production && (process.env.FRONTEND_URL ?? "").includes("localhost")) {
  fail("FRONTEND_URL pointe encore vers localhost", "Indiquer l'adresse que le personnel ouvrira, sinon CORS refusera.");
}
if (production && !(process.env.FRONTEND_URL ?? "").startsWith("https://")) {
  fail("FRONTEND_URL n'est pas en https", "Le cookie de session est marqué Secure en production.");
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  fail("DATABASE_URL n'est pas défini", "Copier .env.example vers .env et le compléter.");
} else {
  const pool = new Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 5000 });
  try {
    const client = await pool.connect();
    try {
      pass("la base répond");
      const { rows: ext } = await client.query(`SELECT extname FROM pg_extension WHERE extname IN ('btree_gist','pg_trgm')`);
      const installed = ext.map((r) => r.extname);
      for (const needed of ["btree_gist", "pg_trgm"]) {
        if (installed.includes(needed)) pass(`${needed} est installée`);
        else fail(`l'extension ${needed} manque`, `En superutilisateur : CREATE EXTENSION IF NOT EXISTS ${needed};`);
      }
      const { rows: mig } = await client.query(`SELECT count(*)::int AS unfinished FROM _prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL`);
      if (mig[0].unfinished > 0) fail(`${mig[0].unfinished} migration(s) non terminée(s)`, "Exécuter : npx prisma migrate deploy");
      else pass("toutes les migrations sont appliquées");
      const { rows: users } = await client.query(`SELECT count(*)::int AS n FROM users`);
      if (users[0].n === 0) warn("aucun utilisateur en base", "Exécuter : npm run db:seed");
      else pass(`${users[0].n} utilisateur(s) en base`);
    } finally {
      client.release();
    }
  } catch (error) {
    fail(`la base est injoignable : ${error.message}`, "Vérifier DATABASE_URL et que PostgreSQL tourne.");
  } finally {
    await pool.end();
  }
}

for (const [name, fallback] of [["BACKUP_DIR", "./backups"], ["UPLOAD_DIR", "./uploads"]]) {
  const dir = path.resolve(process.env[name] ?? fallback);
  try {
    await mkdir(dir, { recursive: true });
    await access(dir, constants.W_OK);
    pass(`${name} (${dir}) est inscriptible`);
  } catch {
    fail(`${name} (${dir}) n'est pas inscriptible`, "Créer le dossier et donner les droits au compte de service.");
  }
}

console.log("\nContrôle préalable Afrique Pharma ERP\n");
for (const p of passed) console.log(`  ✓ ${p}`);
for (const w of warnings) console.log(`  ! ${w.what}\n      → ${w.fix}`);
for (const p of problems) console.log(`  ✗ ${p.what}\n      → ${p.fix}`);
console.log("");
if (problems.length > 0) {
  console.log(`${problems.length} problème(s). Ne pas démarrer.\n`);
  process.exit(1);
}
console.log("Démarrage sûr.\n");
