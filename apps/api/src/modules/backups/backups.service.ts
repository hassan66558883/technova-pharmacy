import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readdir, stat, unlink } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import { Injectable } from "@nestjs/common";
import { env } from "../../config/env.js";
import { recordAudit, verifyChain, type AuditActor } from "../../core/audit.js";
import { prisma, transaction } from "../../core/db.js";
import { BusinessRuleError, NotFoundError } from "../../core/errors.js";
import { logger } from "../../core/logger.js";

/**
 * Sauvegardes de la base : une opération de la PLATEFORME. Un fichier de
 * sauvegarde contient toutes les pharmacies ; aucune pharmacie ne le déclenche
 * ni ne le télécharge, seule l'administration TECHNOVA.
 *
 * Une sauvegarde n'est déclarée VERIFIED qu'une fois le fichier relu sur le
 * disque et son empreinte confirmée. Un pg_dump qui sort avec le code 0 en
 * n'ayant rien écrit est exactement la panne contre laquelle ceci protège.
 *
 * La restauration n'est pas automatisée : elle écrase une base vivante, se fait
 * une fois en crise par quelqu'un qui regarde ce qu'il fait, et la commande est
 * documentée dans docs/BACKUP.md.
 */

const BACKUP_DIR = path.resolve(env.BACKUP_DIR);

function stamp(): string {
  return new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
}

async function checksumOf(file: string): Promise<{ checksum: string; size: number }> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  const info = await stat(file);
  return { checksum: hash.digest("hex"), size: info.size };
}

/** pg_dump vers un fichier gzip. Le mot de passe passe par PGPASSWORD, jamais par la ligne de commande. */
function runPgDump(target: string, databaseUrl: string): Promise<void> {
  const url = new URL(databaseUrl);
  const dump = spawn(
    env.PG_DUMP_PATH,
    ["--host", url.hostname, "--port", url.port || "5432", "--username", decodeURIComponent(url.username), "--dbname", url.pathname.slice(1), "--no-owner", "--no-privileges", "--no-password", "--format=plain"],
    { shell: false, env: { ...process.env, PGPASSWORD: decodeURIComponent(url.password) } },
  );

  let stderr = "";
  dump.stderr.on("data", (chunk: Buffer) => {
    stderr += chunk.toString();
  });

  const exited = new Promise<number>((resolve, reject) => {
    dump.once("error", (error) =>
      reject(
        new Error(
          error.message.includes("ENOENT")
            ? `pg_dump introuvable à « ${env.PG_DUMP_PATH} ». Renseignez PG_DUMP_PATH avec le chemin complet de l'exécutable.`
            : `pg_dump n'a pas pu démarrer : ${error.message}`,
        ),
      ),
    );
    dump.once("close", resolve);
  });

  const written = pipeline(dump.stdout, createGzip(), createWriteStream(target));
  return Promise.all([written, exited]).then(([, code]) => {
    if (code !== 0) throw new Error(`pg_dump a terminé avec le code ${code} : ${stderr.trim().slice(0, 500)}`);
  });
}

const backupSelect = {
  id: true, status: true, trigger: true, fileName: true, sizeBytes: true, checksum: true, verifiedAt: true, error: true,
  startedAt: true, finishedAt: true, durationMs: true,
} as const;

@Injectable()
export class BackupsService {
  async list(limit = 30) {
    return prisma.backup.findMany({ select: backupSelect, orderBy: { startedAt: "desc" }, take: limit });
  }

  async status() {
    const [lastVerified, lastAttempt, failures, chain] = await Promise.all([
      prisma.backup.findFirst({ where: { status: "VERIFIED" }, select: backupSelect, orderBy: { startedAt: "desc" } }),
      prisma.backup.findFirst({ select: backupSelect, orderBy: { startedAt: "desc" } }),
      prisma.backup.count({ where: { status: "FAILED", startedAt: { gte: new Date(Date.now() - 7 * 86_400_000) } } }),
      verifyChain(null, { limit: 5000 }),
    ]);
    const hoursSince = lastVerified ? Math.floor((Date.now() - lastVerified.startedAt.getTime()) / 3_600_000) : null;
    return {
      directory: BACKUP_DIR,
      retentionDays: env.BACKUP_RETENTION_DAYS,
      lastVerified,
      lastAttempt,
      hoursSinceVerified: hoursSince,
      isStale: hoursSince == null ? null : hoursSince > 24,
      failuresThisWeek: failures,
      /** La chaîne d'audit de la plateforme (actions TECHNOTCHAD). */
      auditChain: chain,
    };
  }

  async run(startedById: string | null, auditor: AuditActor, trigger: "MANUAL" | "SCHEDULED" = "MANUAL") {
    const fileName = `technova-pharmacy-${stamp()}.sql.gz`;
    const target = path.join(BACKUP_DIR, fileName);
    const startedAt = Date.now();
    await mkdir(BACKUP_DIR, { recursive: true });

    const record = await prisma.backup.create({ data: { status: "RUNNING", trigger, fileName, startedById }, select: { id: true } });

    const fail = async (message: string) => {
      await prisma.backup.update({
        where: { id: record.id },
        data: { status: "FAILED", error: message.slice(0, 1000), finishedAt: new Date(), durationMs: Date.now() - startedAt },
      });
      await unlink(target).catch(() => undefined);
      logger.error({ backupId: record.id, error: message }, "sauvegarde échouée");
      throw new BusinessRuleError(`La sauvegarde a échoué : ${message}`, "BUSINESS_RULE", { messageKey: "errors.backupFailed" });
    };

    try {
      await runPgDump(target, env.databaseUrl);
    } catch (error) {
      await fail((error as Error).message);
    }

    const { checksum, size } = await checksumOf(target);
    if (size < 200) await fail("le fichier produit est vide");

    const verified = await transaction(async (tx) => {
      const row = await tx.backup.update({
        where: { id: record.id },
        data: { status: "VERIFIED", checksum, sizeBytes: BigInt(size), verifiedAt: new Date(), finishedAt: new Date(), durationMs: Date.now() - startedAt },
        select: backupSelect,
      });
      await recordAudit(tx, auditor, { action: "BACKUP", module: "backups", entityType: "backup", entityId: record.id, summary: `Sauvegarde vérifiée : ${fileName} (${size} octets)` });
      return row;
    });

    await this.applyRetention();
    return verified;
  }

  /** Supprime les fichiers plus vieux que la rétention, sans toucher aux enregistrements : l'historique reste. */
  private async applyRetention(): Promise<void> {
    const cutoff = Date.now() - env.BACKUP_RETENTION_DAYS * 86_400_000;
    let files: string[] = [];
    try {
      files = await readdir(BACKUP_DIR);
    } catch {
      return;
    }
    for (const file of files) {
      if (!file.startsWith("technova-pharmacy-") || !file.endsWith(".sql.gz")) continue;
      const full = path.join(BACKUP_DIR, file);
      const info = await stat(full).catch(() => null);
      if (info && info.mtimeMs < cutoff) await unlink(full).catch(() => undefined);
    }
  }

  async filePath(id: string): Promise<{ path: string; fileName: string }> {
    const row = await prisma.backup.findFirst({ where: { id, status: "VERIFIED" }, select: { fileName: true } });
    if (!row) throw new NotFoundError("Sauvegarde");
    const full = path.join(BACKUP_DIR, row.fileName);
    await stat(full).catch(() => {
      throw new NotFoundError("Fichier de sauvegarde");
    });
    return { path: full, fileName: row.fileName };
  }
}
