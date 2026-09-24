import { Injectable } from "@nestjs/common";
import { licenseAccess, type CreateTenantInput, type ListTenantsQuery, type SetTenantStatusInput, type UpdateTenantPlatformInput } from "@technova/shared";
import { diffFields, recordAudit, type AuditActor } from "../../core/audit.js";
import type { PlatformActor } from "../../core/context.js";
import { prisma, transaction, type DbClient } from "../../core/db.js";
import { BusinessRuleError, NotFoundError } from "../../core/errors.js";
import { invalidateEntitlements, loadEntitlements } from "../../core/license.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { provisionTenant } from "./provisioning.js";

/**
 * Les pharmacies clientes, vues depuis l'administration TECHNOVA.
 *
 * TECHNOTCHAD voit l'identité, l'état de l'abonnement et de la licence, et
 * l'usage (utilisateurs, agences, produits) au regard des limites. Il ne lit ni
 * les ventes, ni les clients, ni le stock d'une pharmacie : ce ne sont pas ses
 * données.
 */

const tenantSelect = {
  id: true, slug: true, name: true, legalName: true, status: true, onboardedAt: true, currency: true, timezone: true, locale: true,
  country: true, city: true, phone: true, email: true, platformNotes: true, createdAt: true, updatedAt: true,
  license: {
    select: {
      id: true, number: true, status: true, startsAt: true, expiresAt: true, graceDays: true,
      maxUsers: true, maxBranches: true, maxWarehouses: true, maxProducts: true, extraFeatures: true, disabledFeatures: true,
      suspendedAt: true, suspendedReason: true, notes: true,
      plan: { select: { id: true, code: true, name: true } },
    },
  },
  subscriptions: {
    where: { status: { in: ["TRIAL", "ACTIVE", "PAST_DUE", "SUSPENDED"] } },
    take: 1,
    select: { id: true, number: true, status: true, billingCycle: true, price: true, currency: true, currentPeriodEnd: true, trialEndsAt: true, autoRenew: true, plan: { select: { id: true, code: true, name: true } } },
  },
  _count: { select: { users: { where: { deletedAt: null } }, branches: { where: { deletedAt: null } }, products: { where: { deletedAt: null } }, warehouses: { where: { deletedAt: null } } } },
} satisfies Prisma.TenantSelect;

type TenantRow = Prisma.TenantGetPayload<{ select: typeof tenantSelect }>;

function shape(row: TenantRow) {
  const license = row.license;
  const subscription = row.subscriptions[0] ?? null;
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    legalName: row.legalName,
    status: row.status,
    onboardedAt: row.onboardedAt?.toISOString() ?? null,
    currency: row.currency,
    timezone: row.timezone,
    locale: row.locale,
    country: row.country,
    city: row.city,
    phone: row.phone,
    email: row.email,
    platformNotes: row.platformNotes,
    createdAt: row.createdAt.toISOString(),
    usage: { users: row._count.users, branches: row._count.branches, products: row._count.products, warehouses: row._count.warehouses },
    license: license
      ? {
          ...license,
          access: licenseAccess(license),
          startsAt: license.startsAt.toISOString(),
          expiresAt: license.expiresAt.toISOString(),
          suspendedAt: license.suspendedAt?.toISOString() ?? null,
          daysLeft: Math.ceil((license.expiresAt.getTime() - Date.now()) / 86_400_000),
        }
      : null,
    subscription: subscription
      ? { ...subscription, price: subscription.price.toFixed(2), currentPeriodEnd: subscription.currentPeriodEnd.toISOString(), trialEndsAt: subscription.trialEndsAt?.toISOString() ?? null }
      : null,
  };
}

@Injectable()
export class PlatformTenantsService {
  private async load(db: DbClient, id: string): Promise<TenantRow> {
    const row = await db.tenant.findUnique({ where: { id }, select: tenantSelect });
    if (!row) throw new NotFoundError("Pharmacie");
    return row;
  }

  async list(query: ListTenantsQuery) {
    const soon = query.expiringWithinDays ? new Date(Date.now() + query.expiringWithinDays * 86_400_000) : null;
    const where: Prisma.TenantWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.planId || query.licenseStatus || soon
        ? {
            license: {
              ...(query.planId ? { planId: query.planId } : {}),
              ...(query.licenseStatus ? { status: query.licenseStatus } : {}),
              ...(soon ? { expiresAt: { lte: soon } } : {}),
            },
          }
        : {}),
      ...(query.q
        ? { OR: [{ name: { contains: query.q, mode: "insensitive" } }, { slug: { contains: query.q, mode: "insensitive" } }, { city: { contains: query.q, mode: "insensitive" } }, { email: { contains: query.q, mode: "insensitive" } }] }
        : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.tenant.findMany({ where, select: tenantSelect, orderBy: { createdAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.tenant.count({ where }),
    ]);
    return { data: rows.map(shape), total };
  }

  async get(id: string) {
    const row = await this.load(prisma, id);
    const [entitlements, admins, branches, subscriptions, payments] = await Promise.all([
      loadEntitlements(id, { fresh: true }),
      prisma.user.findMany({
        where: { tenantId: id, deletedAt: null, roles: { some: { role: { code: "TENANT_ADMIN" } } } },
        select: { id: true, fullName: true, email: true, phone: true, status: true, lastLoginAt: true },
      }),
      prisma.branch.findMany({ where: { tenantId: id, deletedAt: null }, select: { id: true, code: true, name: true, city: true, status: true, isMain: true }, orderBy: { name: "asc" } }),
      prisma.subscription.findMany({
        where: { tenantId: id },
        orderBy: { createdAt: "desc" },
        take: 20,
        select: { id: true, number: true, status: true, billingCycle: true, price: true, currency: true, startedAt: true, currentPeriodStart: true, currentPeriodEnd: true, cancelledAt: true, cancelReason: true, plan: { select: { code: true, name: true } } },
      }),
      prisma.subscriptionPayment.findMany({
        where: { tenantId: id },
        orderBy: { paidAt: "desc" },
        take: 20,
        select: { id: true, number: true, amount: true, currency: true, method: true, reference: true, paidAt: true, periodStart: true, periodEnd: true },
      }),
    ]);
    return {
      ...shape(row),
      features: entitlements.features,
      limits: entitlements.limits,
      admins: admins.map((a) => ({ ...a, lastLoginAt: a.lastLoginAt?.toISOString() ?? null })),
      branches,
      subscriptions: subscriptions.map((s) => ({ ...s, price: s.price.toFixed(2), startedAt: s.startedAt.toISOString(), currentPeriodStart: s.currentPeriodStart.toISOString(), currentPeriodEnd: s.currentPeriodEnd.toISOString(), cancelledAt: s.cancelledAt?.toISOString() ?? null })),
      payments: payments.map((p) => ({ ...p, amount: p.amount.toFixed(2), paidAt: p.paidAt.toISOString(), periodStart: p.periodStart.toISOString(), periodEnd: p.periodEnd.toISOString() })),
    };
  }

  async create(actor: PlatformActor, input: CreateTenantInput, auditor: AuditActor) {
    const created = await transaction(
      (tx) =>
        provisionTenant(
          tx,
          {
            name: input.name, slug: input.slug, legalName: input.legalName, country: input.country, city: input.city, phone: input.phone, email: input.email,
            currency: input.currency, timezone: input.timezone, locale: input.locale, planId: input.planId, billingCycle: input.billingCycle,
            startWithTrial: input.startWithTrial, admin: input.admin, platformNotes: input.platformNotes, createdByPlatformUserId: actor.id,
          },
          auditor,
        ),
      { timeout: 60_000 },
    );
    return this.get(created.tenantId);
  }

  async update(id: string, input: UpdateTenantPlatformInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await this.load(tx, id);
      await tx.tenant.update({ where: { id }, data: input });
      const after = await this.load(tx, id);
      const flat = (t: TenantRow) => ({ name: t.name, legalName: t.legalName, country: t.country, city: t.city, phone: t.phone, email: t.email, platformNotes: t.platformNotes });
      await recordAudit(tx, auditor, { action: "UPDATE", module: "platform", entityType: "tenant", entityId: id, summary: `Pharmacie modifiée : ${after.name}`, ...diffFields(flat(before), flat(after)) });
      return shape(after);
    });
  }

  /**
   * Suspendre, réactiver ou fermer une pharmacie. Une pharmacie suspendue ou
   * fermée ne peut plus rien faire (la garde de licence la bloque) ; fermer
   * révoque aussi toutes les sessions de ses utilisateurs. Rien n'est effacé.
   */
  async setStatus(id: string, input: SetTenantStatusInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await this.load(tx, id);
      if (before.status === input.status) throw new BusinessRuleError("La pharmacie est déjà dans ce statut", "BUSINESS_RULE", { messageKey: "platform.errors.sameStatus" });
      if (before.status === "CANCELLED") throw new BusinessRuleError("Une pharmacie fermée ne se rouvre pas : créez un nouvel abonnement", "BUSINESS_RULE", { messageKey: "platform.errors.tenantCancelled" });
      if (input.status === "ONBOARDING") throw new BusinessRuleError("Une pharmacie ne revient pas à l'ouverture", "BUSINESS_RULE", { messageKey: "platform.errors.invalidTransition" });
      await tx.tenant.update({ where: { id }, data: { status: input.status, ...(input.status === "ACTIVE" && !before.onboardedAt ? { onboardedAt: new Date() } : {}) } });
      if (input.status === "CANCELLED") {
        await tx.refreshToken.updateMany({ where: { tenantId: id, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: "tenant_cancelled" } });
        await tx.subscription.updateMany({ where: { tenantId: id, status: { in: ["TRIAL", "ACTIVE", "PAST_DUE", "SUSPENDED"] } }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: input.reason } });
        await tx.license.updateMany({ where: { tenantId: id }, data: { status: "CANCELLED" } });
        await tx.apiKey.updateMany({ where: { tenantId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      }
      invalidateEntitlements(id);
      await recordAudit(tx, auditor, {
        action: "STATUS_CHANGE", module: "platform", entityType: "tenant", entityId: id,
        summary: `Pharmacie ${before.name} : ${before.status} → ${input.status} (${input.reason})`,
        before: { status: before.status }, after: { status: input.status, reason: input.reason },
      });
      return shape(await this.load(tx, id));
    });
  }
}
