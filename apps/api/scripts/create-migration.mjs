/**
 * Crée une migration : `npm run db:migrate -- nom_de_la_migration`.
 * Passe par prisma migrate dev avec le .env du dépôt.
 */
import { execSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";

const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "..", "..", "..", ".env"), quiet: true });

const name = process.argv[2];
if (!name) {
  console.error("Usage : npm run db:migrate -- <nom>");
  process.exit(1);
}
execSync(`npx prisma migrate dev --name ${JSON.stringify(name)}`, { stdio: "inherit", env: process.env });
