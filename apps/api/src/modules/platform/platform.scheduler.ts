import { Injectable } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { env } from "../../config/env.js";
import { asSystem, asTenant, prisma, transaction } from "../../core/db.js";
import { invalidateEntitlements } from "../../core/license.js";
import { logger } from "../../core/logger.js";
import { PlatformAdministrationService } from "./administration.service.js";

/**
 * La tenue quotidienne des abonnements :
 *   · une période dépassée fait passer l'abonnement en PAST_DUE (la licence
 *     reste lisible pendant sa grâce), puis en EXPIRED une fois la grâce écoulée ;
 *   · chaque pharmacie dont la licence expire bientôt est prévenue (une alerte
 *     par jour, à ses administrateurs).
 */
@Injectable()
export class PlatformScheduler {
  constructor(private readonly administration: PlatformAdministrationService) {}

  @Cron("15 1 * * *")
  async daily(): Promise<void> {
    if (env.isTest) return;
    await this.run();
  }

  /** Exposé pour les tests : la même passe, sur demande. */
  async run(now: Date = new Date()): Promise<{ pastDue: number; expired: number; notified: number }> {
    return asSystem(async () => {
      let pastDue = 0;
      let expired = 0;
      const overdue = await prisma.subscription.findMany({
        where: { status: { in: ["TRIAL", "ACTIVE", "PAST_DUE"] }, currentPeriodEnd: { lt: now } },
        select: { id: true, tenantId: true, status: true, currentPeriodEnd: true, tenant: { select: { license: { select: { graceDays: true } } } } },
      });
      for (const subscription of overdue) {
        const grace = subscription.tenant.license?.graceDays ?? 0;
        const graceEnd = new Date(subscription.currentPeriodEnd.getTime() + grace * 86_400_000);
        const next = now > graceEnd ? "EXPIRED" : "PAST_DUE";
        if (next === subscription.status) continue;
        await transaction(async (tx) => {
          await tx.subscription.update({ where: { id: subscription.id }, data: { status: next } });
          if (next === "EXPIRED") await tx.license.updateMany({ where: { tenantId: subscription.tenantId, status: { in: ["TRIAL", "ACTIVE"] } }, data: { status: "EXPIRED" } });
        });
        invalidateEntitlements(subscription.tenantId);
        if (next === "EXPIRED") expired += 1;
        else pastDue += 1;
      }

      const warningDays = Number(await this.administration.setting("license.expiryWarningDays")) || 15;
      const horizon = new Date(now.getTime() + warningDays * 86_400_000);
      const expiring = await prisma.license.findMany({
        where: { status: { in: ["TRIAL", "ACTIVE"] }, expiresAt: { gte: now, lte: horizon } },
        select: { tenantId: true, status: true, expiresAt: true },
      });
      let notified = 0;
      const day = now.toISOString().slice(0, 10);
      for (const license of expiring) {
        const days = Math.ceil((license.expiresAt.getTime() - now.getTime()) / 86_400_000);
        try {
          notified += await asTenant(license.tenantId, async () => {
            const admins = await prisma.user.findMany({
              where: { tenantId: license.tenantId, deletedAt: null, status: "ACTIVE", roles: { some: { role: { code: "TENANT_ADMIN" } } } },
              select: { id: true },
            });
            let count = 0;
            for (const admin of admins) {
              const dedupKey = `LICENSE_EXPIRING:${day}:${admin.id}`;
              const exists = await prisma.notification.findFirst({ where: { tenantId: license.tenantId, dedupKey }, select: { id: true } });
              if (exists) continue;
              await prisma.notification.create({
                data: {
                  tenantId: license.tenantId,
                  userId: admin.id,
                  type: license.status === "TRIAL" ? "SUBSCRIPTION_EXPIRING" : "LICENSE_EXPIRING",
                  severity: days <= 3 ? "critical" : "warning",
                  title: license.status === "TRIAL" ? `Votre période d'essai se termine dans ${days} jour(s)` : `Votre abonnement expire dans ${days} jour(s)`,
                  body: "Contactez TECHNOTCHAD pour renouveler et éviter le passage en lecture seule.",
                  link: "/compte/abonnement",
                  dedupKey,
                },
              });
              count += 1;
            }
            return count;
          });
        } catch (error) {
          logger.error({ err: error, tenantId: license.tenantId }, "alerte d'expiration de licence non envoyée");
        }
      }
      if (pastDue || expired || notified) logger.info({ pastDue, expired, notified }, "tenue des abonnements");
      return { pastDue, expired, notified };
    });
  }
}
