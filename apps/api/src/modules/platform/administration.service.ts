import { Injectable } from "@nestjs/common";
import {
  PLATFORM_SETTING_DEFAULTS,
  licenseAccess,
  type CreatePlatformUserInput,
  type PlatformSettingKey,
  type UpdatePlatformSettingsInput,
  type UpdatePlatformUserInput,
} from "@technova/shared";
import { diffFields, recordAudit, verifyChain, type AuditActor } from "../../core/audit.js";
import type { PlatformActor } from "../../core/context.js";
import { prisma, transaction } from "../../core/db.js";
import { BusinessRuleError, NotFoundError, ValidationError } from "../../core/errors.js";
import { hashPassword } from "../../core/password.js";
import { generateResetToken } from "../../core/tokens.js";

/**
 * Administration de la plateforme elle-même : comptes TECHNOTCHAD, paramètres,
 * surveillance et journal d'audit de la plateforme.
 */

const userSelect = {
  id: true, email: true, fullName: true, phone: true, role: true, status: true, language: true, mfaEnabledAt: true,
  mustChangePassword: true, lastLoginAt: true, createdAt: true,
} as const;

@Injectable()
export class PlatformAdministrationService {
  // --- Comptes TECHNOTCHAD ----------------------------------------------------

  async users() {
    const rows = await prisma.platformUser.findMany({ select: userSelect, orderBy: { fullName: "asc" } });
    return rows.map((u) => ({ ...u, mfaEnabled: Boolean(u.mfaEnabledAt), lastLoginAt: u.lastLoginAt?.toISOString() ?? null, createdAt: u.createdAt.toISOString() }));
  }

  async createUser(input: CreatePlatformUserInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      if (await tx.platformUser.findUnique({ where: { email: input.email }, select: { id: true } })) {
        throw new BusinessRuleError("Cette adresse a déjà un compte TECHNOVA", "DUPLICATE", { messageKey: "errors.duplicate" });
      }
      const created = await tx.platformUser.create({
        data: { email: input.email, fullName: input.fullName, phone: input.phone ?? null, role: input.role, language: input.language, passwordHash: await hashPassword(input.password), mustChangePassword: true },
        select: userSelect,
      });
      await recordAudit(tx, auditor, { action: "CREATE", module: "platform", entityType: "platform_user", entityId: created.id, summary: `Compte TECHNOVA créé : ${created.fullName} <${created.email}> (${created.role})` });
      return created;
    });
  }

  async updateUser(actor: PlatformActor, id: string, input: UpdatePlatformUserInput, auditor: AuditActor) {
    if (id === actor.id && (input.role !== undefined || input.status !== undefined)) {
      throw new BusinessRuleError("Vous ne pouvez pas changer votre propre rôle ni votre statut", "BUSINESS_RULE", { messageKey: "errors.ownAccountStatus" });
    }
    return transaction(async (tx) => {
      const before = await tx.platformUser.findUnique({ where: { id }, select: userSelect });
      if (!before) throw new NotFoundError("Compte");
      if (before.role === "PLATFORM_OWNER" && input.role && input.role !== "PLATFORM_OWNER") {
        const owners = await tx.platformUser.count({ where: { role: "PLATFORM_OWNER", status: "ACTIVE" } });
        if (owners <= 1) throw new BusinessRuleError("Il doit rester au moins un propriétaire de la plateforme", "BUSINESS_RULE", { messageKey: "platform.errors.lastOwner" });
      }
      const after = await tx.platformUser.update({ where: { id }, data: input, select: userSelect });
      if (input.status === "INACTIVE") await tx.platformSession.updateMany({ where: { platformUserId: id, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: "deactivated" } });
      await recordAudit(tx, auditor, { action: "UPDATE", module: "platform", entityType: "platform_user", entityId: id, summary: `Compte TECHNOVA modifié : ${after.fullName}`, ...diffFields(before as Record<string, unknown>, after as Record<string, unknown>) });
      return after;
    });
  }

  /** Réinitialisation par un propriétaire : un mot de passe temporaire, à changer à la connexion. */
  async resetUserPassword(id: string, auditor: AuditActor): Promise<{ temporaryPassword: string }> {
    const temporaryPassword = `Tv-${generateResetToken().token.slice(0, 10)}9a`;
    await transaction(async (tx) => {
      const user = await tx.platformUser.findUnique({ where: { id }, select: { fullName: true } });
      if (!user) throw new NotFoundError("Compte");
      await tx.platformUser.update({ where: { id }, data: { passwordHash: await hashPassword(temporaryPassword), mustChangePassword: true, failedLoginCount: 0, lockedUntil: null } });
      await tx.platformSession.updateMany({ where: { platformUserId: id, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: "admin_reset" } });
      await recordAudit(tx, auditor, { action: "PASSWORD_RESET", module: "platform", entityType: "platform_user", entityId: id, summary: `Mot de passe TECHNOVA réinitialisé pour ${user.fullName}` });
    });
    return { temporaryPassword };
  }

  // --- Paramètres -----------------------------------------------------------------

  async settings(): Promise<Record<string, unknown>> {
    const rows = await prisma.platformSetting.findMany();
    const overrides = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    return { ...PLATFORM_SETTING_DEFAULTS, ...overrides };
  }

  async setting<K extends PlatformSettingKey>(key: K): Promise<(typeof PLATFORM_SETTING_DEFAULTS)[K]> {
    const row = await prisma.platformSetting.findUnique({ where: { key } });
    return (row?.value as (typeof PLATFORM_SETTING_DEFAULTS)[K] | undefined) ?? PLATFORM_SETTING_DEFAULTS[key];
  }

  async updateSettings(actor: PlatformActor, input: UpdatePlatformSettingsInput, auditor: AuditActor) {
    const unknown = Object.keys(input.values).filter((key) => !(key in PLATFORM_SETTING_DEFAULTS));
    if (unknown.length) throw new ValidationError("Paramètres inconnus", unknown.map((k) => ({ path: `body.values.${k}`, message: "Inconnu" })));
    await transaction(async (tx) => {
      const before = await this.settings();
      for (const [key, value] of Object.entries(input.values)) {
        const expected = typeof PLATFORM_SETTING_DEFAULTS[key as PlatformSettingKey];
        if (typeof value !== expected) throw new ValidationError("Type de paramètre invalide", [{ path: `body.values.${key}`, message: `${expected} attendu` }]);
        await tx.platformSetting.upsert({ where: { key }, update: { value, updatedById: actor.id }, create: { key, value, updatedById: actor.id } });
      }
      await recordAudit(tx, auditor, { action: "CONFIG_CHANGE", module: "platform", entityType: "platform_setting", summary: `Paramètres de la plateforme : ${Object.keys(input.values).join(", ")}`, before: Object.fromEntries(Object.keys(input.values).map((k) => [k, before[k]])), after: input.values });
    });
    return this.settings();
  }

  // --- Surveillance ---------------------------------------------------------------

  /**
   * La vue d'ensemble de la console. Chaque chiffre vient de la base ou du
   * processus de l'API, jamais d'une valeur fixe :
   *
   * - les licences sont classées selon l'accès réellement appliqué par l'API
   *   (`licenseAccess`, plus la suspension de la pharmacie) — une licence encore
   *   « ACTIVE » mais échue compte en délai de grâce, pas en service ;
   * - la disponibilité est la durée depuis le démarrage du processus de l'API ;
   * - la mémoire est la mémoire résidente (RSS) de ce processus ;
   * - les connexions sont celles ouvertes sur la base de l'application, dont
   *   celles qui exécutent une requête à cet instant.
   */
  async monitoring() {
    const now = new Date();
    const in15 = new Date(now.getTime() + 15 * 86_400_000);
    const since24h = new Date(now.getTime() - 86_400_000);
    const [byStatus, licenses, expiring, openTickets, lastBackup, lastAttempt, failedLogins, db, tenantsCreated30] = await Promise.all([
      prisma.tenant.groupBy({ by: ["status"], _count: true }),
      prisma.license.findMany({ select: { status: true, expiresAt: true, graceDays: true, tenant: { select: { status: true } } } }),
      prisma.license.findMany({
        where: { status: { in: ["TRIAL", "ACTIVE"] }, expiresAt: { lte: in15 }, tenant: { status: { notIn: ["SUSPENDED", "CANCELLED"] } } },
        orderBy: { expiresAt: "asc" },
        take: 20,
        select: { expiresAt: true, status: true, tenant: { select: { id: true, name: true } }, plan: { select: { name: true } } },
      }),
      prisma.supportTicket.count({ where: { status: { in: ["OPEN", "IN_PROGRESS"] } } }),
      prisma.backup.findFirst({ where: { status: "VERIFIED" }, orderBy: { startedAt: "desc" }, select: { startedAt: true, sizeBytes: true } }),
      prisma.backup.findFirst({ orderBy: { startedAt: "desc" }, select: { startedAt: true, status: true } }),
      prisma.loginAttempt.count({ where: { success: false, createdAt: { gte: since24h } } }),
      prisma.$queryRaw<Array<{ size: bigint; open: number; active: number; max: number }>>`
        SELECT pg_database_size(current_database()) AS size, c.open_connections AS open, c.active_connections AS active,
               current_setting('max_connections')::int AS max
        FROM database_connection_stats() c
      `,
      prisma.tenant.count({ where: { createdAt: { gte: new Date(now.getTime() - 30 * 86_400_000) } } }),
    ]);

    const licenseCounts = { inService: 0, trial: 0, grace: 0, blocked: 0 };
    for (const license of licenses) {
      const access = license.tenant.status === "SUSPENDED" || license.tenant.status === "CANCELLED" ? "BLOCKED" : licenseAccess(license, now);
      if (access === "FULL") {
        licenseCounts.inService += 1;
        if (license.status === "TRIAL") licenseCounts.trial += 1;
      } else if (access === "READ_ONLY") licenseCounts.grace += 1;
      else licenseCounts.blocked += 1;
    }

    const memory = process.memoryUsage();
    return {
      generatedAt: now.toISOString(),
      tenants: Object.fromEntries(byStatus.map((r) => [r.status, r._count])),
      tenantsCreatedLast30Days: tenantsCreated30,
      licenses: licenseCounts,
      expiringSoon: expiring.map((l) => ({ tenantId: l.tenant.id, tenantName: l.tenant.name, plan: l.plan.name, status: l.status, expiresAt: l.expiresAt.toISOString(), daysLeft: Math.ceil((l.expiresAt.getTime() - now.getTime()) / 86_400_000) })),
      openTickets,
      failedLoginsLast24h: failedLogins,
      lastVerifiedBackup: lastBackup ? { startedAt: lastBackup.startedAt.toISOString(), sizeBytes: String(lastBackup.sizeBytes ?? 0) } : null,
      lastBackupAttempt: lastAttempt ? { startedAt: lastAttempt.startedAt.toISOString(), status: lastAttempt.status } : null,
      database: { sizeBytes: String(db[0]?.size ?? 0), openConnections: db[0]?.open ?? 0, activeConnections: db[0]?.active ?? 0, maxConnections: db[0]?.max ?? 0 },
      service: { status: "OPERATIONAL" as const, startedAt: new Date(now.getTime() - process.uptime() * 1000).toISOString() },
      uptimeSeconds: Math.round(process.uptime()),
      memory: { rssBytes: String(memory.rss), heapUsedBytes: String(memory.heapUsed) },
      nodeVersion: process.version,
    };
  }

  /** Le journal d'audit de la plateforme (actions TECHNOTCHAD, tenant_id nul). */
  async audit(query: { page: number; pageSize: number; q?: string }) {
    const where = { tenantId: null, ...(query.q ? { OR: [{ summary: { contains: query.q, mode: "insensitive" as const } }, { actorLabel: { contains: query.q, mode: "insensitive" as const } }] } : {}) };
    const [rows, total, chain] = await Promise.all([
      prisma.auditLog.findMany({ where, orderBy: { createdAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize, select: { id: true, action: true, module: true, entityType: true, entityId: true, summary: true, actorLabel: true, ipAddress: true, createdAt: true, before: true, after: true } }),
      prisma.auditLog.count({ where }),
      query.page === 1 ? verifyChain(null, { limit: 5000 }) : Promise.resolve(null),
    ]);
    return { data: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })), total, chain };
  }
}
