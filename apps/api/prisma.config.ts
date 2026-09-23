import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { defineConfig } from "prisma/config";

// Un seul .env pour tout le dépôt ; la CLI Prisma tourne depuis apps/api.
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "..", "..", ".env"), quiet: true });

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  datasource: {
    url: process.env["DATABASE_URL"],
  },
});
