import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

/**
 * Configuration d'environnement.
 *
 * Analysée une fois, au démarrage, avec zod. Si quelque chose manque ou est
 * dangereux, le processus s'arrête aussitôt avec la liste lisible des problèmes
 * — un serveur ne doit jamais démarrer à moitié configuré.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
// dist/config -> dist -> apps/api -> apps -> racine du dépôt
const repoRoot = path.resolve(here, "..", "..", "..", "..");
for (const candidate of [path.join(process.cwd(), ".env"), path.join(repoRoot, ".env")]) {
  if (existsSync(candidate)) dotenv.config({ path: candidate, override: false, quiet: true });
}

const DEV_SECRET_MARKER = "dev-only";

const schema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().min(1).max(65535).default(4300),
    API_URL: z.string().default("http://localhost:4300"),
    FRONTEND_URL: z.string().default("http://localhost:5190"),
    CORS_EXTRA_ORIGINS: z.string().default(""),

    DATABASE_URL: z.string().min(1, "DATABASE_URL est requis"),
    // Rôle PostgreSQL soumis à la RLS sur lequel chaque connexion bascule. Vide = pas de SET ROLE
    // (la connexion est déjà ce rôle, cas d'un compte de connexion dédié en production).
    DB_APP_ROLE: z.string().default("technova_app"),
    TEST_DATABASE_URL: z.string().optional(),

    JWT_SECRET: z.string().min(32, "JWT_SECRET doit faire au moins 32 caractères"),
    JWT_REFRESH_SECRET: z.string().min(32, "JWT_REFRESH_SECRET doit faire au moins 32 caractères"),
    APP_ENCRYPTION_KEY: z.string().min(32, "APP_ENCRYPTION_KEY doit être une clé de 32 octets en base64"),
    ACCESS_TOKEN_TTL: z.string().default("15m"),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(30),
    REFRESH_REUSE_GRACE_SECONDS: z.coerce.number().int().min(0).max(120).default(10),
    BCRYPT_ROUNDS: z.coerce.number().int().min(10).max(15).default(12),
    MAX_LOGIN_ATTEMPTS: z.coerce.number().int().min(3).max(20).default(5),
    LOGIN_LOCKOUT_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),

    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),

    UPLOAD_DIR: z.string().default("./uploads"),
    BACKUP_DIR: z.string().default("./backups"),
    BACKUP_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(30),
    PG_DUMP_PATH: z.string().default("pg_dump"),

    SMTP_HOST: z.string().default(""),
    SMTP_PORT: z.coerce.number().int().default(587),
    SMTP_USER: z.string().default(""),
    SMTP_PASS: z.string().default(""),
    MAIL_FROM: z.string().default(""),

    SMS_PROVIDER: z.string().default(""),
    SMS_API_URL: z.string().default(""),
    SMS_API_KEY: z.string().default(""),

    SEED_DEMO_USERS: z.string().default("true"),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== "production") return;
    for (const key of ["JWT_SECRET", "JWT_REFRESH_SECRET", "APP_ENCRYPTION_KEY"] as const) {
      if (env[key].includes(DEV_SECRET_MARKER)) {
        ctx.addIssue({ code: "custom", path: [key], message: `${key} garde encore la valeur de développement` });
      }
    }
    if (env.JWT_SECRET === env.JWT_REFRESH_SECRET) {
      ctx.addIssue({ code: "custom", path: ["JWT_REFRESH_SECRET"], message: "JWT_REFRESH_SECRET doit différer de JWT_SECRET" });
    }
  });

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  const problems = parsed.error.issues
    .map((issue) => `  - ${issue.path.join(".") || "(racine)"}: ${issue.message}`)
    .join("\n");
  console.error(`\nConfiguration d'environnement invalide :\n${problems}\n\nVoir .env.example.\n`);
  process.exit(1);
}

const raw = parsed.data;

export const env = {
  ...raw,
  isProduction: raw.NODE_ENV === "production",
  isTest: raw.NODE_ENV === "test",
  isDevelopment: raw.NODE_ENV === "development",
  databaseUrl: raw.NODE_ENV === "test" ? (raw.TEST_DATABASE_URL ?? raw.DATABASE_URL) : raw.DATABASE_URL,
  corsOrigins: [
    raw.FRONTEND_URL,
    ...raw.CORS_EXTRA_ORIGINS.split(",")
      .map((o) => o.trim())
      .filter(Boolean),
  ],
  mailEnabled: raw.SMTP_HOST !== "" && raw.MAIL_FROM !== "",
  smsEnabled: raw.SMS_PROVIDER !== "" && raw.SMS_API_URL !== "",
} as const;

export type Env = typeof env;
