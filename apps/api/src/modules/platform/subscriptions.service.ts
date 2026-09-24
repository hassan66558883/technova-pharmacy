import { Injectable } from "@nestjs/common";
import {
  FEATURE_CODES,
  money,
  type CancelSubscriptionInput,
  type ChangeSubscriptionInput,
  type ListSubscriptionsQuery,
  type RecordSubscriptionPaymentInput,
  type SuspendLicenseInput,
  type UpdateLicenseInput,
} from "@technova/shared";
import { diffFields, recordAudit, type AuditActor } from "../../core/audit.js";
import type { PlatformActor } from "../../core/context.js";
import { prisma, transaction } from "../../core/db.js";
import { BusinessRuleError, NotFoundError, ValidationError } from "../../core/errors.js";
import { invalidateEntitlements } from "../../core/license.js";
import { nextPlatformNumber } from "../../core/numbering.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { periodEnd, startSubscription, syncLicense } from "./billing.js";

/**
 * Abonnements (ce que la pharmacie a acheté) et licences (ce qu'elle peut
 * utiliser). Un règlement prolonge la période ; un changement de plan remplace
 * la souscription vivante ; la licence suit, avec ses surcharges propres.
 */

const dayStart = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

@Injectable()
export class PlatformSubscriptionsService {
  async list(query: ListSubscriptionsQuery) {
    const where: Prisma.SubscriptionWhereInput = {
      ...(query.tenantId ? { tenantId: query.tenantId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.q ? { OR: [{ number: { contains: query.q, mode: "insensitive" } }, { tenant: { name: { contains: query.q, mode: "insensitive" } } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.subscription.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: { tenant: { select: { id: true, name: true, slug: true, status: true } }, plan: { select: { id: true, code: true, name: true } } },
      }),
      prisma.subscription.count({ where }),
    ]);
    return {
      data: rows.map((s) => ({
        ...s,
        price: s.price.toFixed(2),
        startedAt: s.startedAt.toISOString(),
        trialEndsAt: s.trialEndsAt?.toISOString() ?? null,
        currentPeriodStart: s.currentPeriodStart.toISOString(),
        currentPeriodEnd: s.currentPeriodEnd.toISOString(),
        cancelledAt: s.cancelledAt?.toISOString() ?? null,
      })),
      total,
    };
  }

  private async live(tenantId: string) {
    const subscription = await prisma.subscription.findFirst({ where: { tenantId, status: { in: ["TRIAL", "ACTIVE", "PAST_DUE", "SUSPENDED"] } }, include: { plan: true } });
    if (!subscription) throw new BusinessRuleError("Cette pharmacie n'a pas d'abonnement en cours", "BUSINESS_RULE", { messageKey: "platform.errors.noLiveSubscription" });
    return subscription;
  }

  /** Changer de plan ou de cycle : une nouvelle souscription remplace la vivante. */
  async change(actor: PlatformActor, tenantId: string, input: ChangeSubscriptionInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const tenant = await tx.tenant.findUnique({ where: { id: tenantId }, select: { name: true, status: true } });
      if (!tenant) throw new NotFoundError("Pharmacie");
      if (tenant.status === "CANCELLED") throw new BusinessRuleError("Cette pharmacie est fermée", "BUSINESS_RULE", { messageKey: "platform.errors.tenantCancelled" });
      const previous = await tx.subscription.findFirst({ where: { tenantId, status: { in: ["TRIAL", "ACTIVE", "PAST_DUE", "SUSPENDED"] } }, select: { number: true, planId: true, billingCycle: true } });
      const subscription = await startSubscription(tx, {
        tenantId,
        planId: input.planId,
        billingCycle: input.billingCycle,
        trial: false,
        price: input.price,
        startsAt: input.startsAt ? dayStart(input.startsAt) : undefined,
        autoRenew: input.autoRenew,
        notes: input.notes,
        createdById: actor.id,
      });
      await recordAudit(tx, auditor, {
        action: "UPDATE", module: "platform", entityType: "subscription", entityId: subscription.id,
        summary: `Abonnement de ${tenant.name} : ${previous?.number ?? "aucun"} → ${subscription.number} (${input.billingCycle}, ${subscription.price.toFixed(2)} ${subscription.currency})`,
        before: previous ?? undefined, after: { planId: input.planId, billingCycle: input.billingCycle, price: subscription.price.toFixed(2) },
      });
      return subscription;
    });
  }

  /**
   * Un règlement reçu : la période payée est prolongée d'autant de cycles, à
   * partir de sa fin actuelle (ou d'aujourd'hui si elle est déjà dépassée). Un
   * essai payé devient un abonnement actif.
   */
  async recordPayment(actor: PlatformActor, tenantId: string, input: RecordSubscriptionPaymentInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const subscription = await this.live(tenantId);
      const now = new Date();
      const from = subscription.status === "TRIAL" || subscription.currentPeriodEnd < now ? now : subscription.currentPeriodEnd;
      const cycle = subscription.billingCycle as "MONTHLY" | "QUARTERLY" | "ANNUAL";
      const to = periodEnd(from, cycle, input.periods);
      const payment = await tx.subscriptionPayment.create({
        data: {
          tenantId, subscriptionId: subscription.id, number: await nextPlatformNumber(tx, "SUBSCRIPTION_PAYMENT"),
          amount: money.normalize(input.amount), currency: subscription.currency, method: input.method, reference: input.reference ?? null,
          paidAt: input.paidAt ? dayStart(input.paidAt) : now, periodStart: from, periodEnd: to, notes: input.notes ?? null, recordedById: actor.id,
        },
      });
      await tx.subscription.update({
        where: { id: subscription.id },
        data: { status: subscription.status === "SUSPENDED" ? "SUSPENDED" : "ACTIVE", currentPeriodStart: from, currentPeriodEnd: to, trialEndsAt: subscription.status === "TRIAL" ? now : subscription.trialEndsAt },
      });
      await syncLicense(tx, subscription.id);
      await recordAudit(tx, auditor, {
        action: "PAYMENT", module: "platform", entityType: "subscription_payment", entityId: payment.id,
        summary: `Règlement ${payment.number} : ${payment.amount.toFixed(2)} ${payment.currency} (${input.method}), période prolongée jusqu'au ${to.toISOString().slice(0, 10)}`,
        after: { subscription: subscription.number, amount: payment.amount.toFixed(2), periods: input.periods, periodEnd: to.toISOString() },
      });
      return { ...payment, amount: payment.amount.toFixed(2) };
    });
  }

  async cancel(tenantId: string, input: CancelSubscriptionInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const subscription = await this.live(tenantId);
      await tx.subscription.update({ where: { id: subscription.id }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: input.reason, autoRenew: false } });
      await syncLicense(tx, subscription.id);
      await recordAudit(tx, auditor, { action: "CANCEL", module: "platform", entityType: "subscription", entityId: subscription.id, summary: `Abonnement ${subscription.number} résilié : ${input.reason}` });
      return { cancelled: subscription.number };
    });
  }

  // --- Licences -----------------------------------------------------------------

  async license(tenantId: string) {
    const license = await prisma.license.findUnique({ where: { tenantId }, include: { plan: { select: { id: true, code: true, name: true } } } });
    if (!license) throw new NotFoundError("Licence");
    return license;
  }

  async updateLicense(tenantId: string, input: UpdateLicenseInput, auditor: AuditActor) {
    for (const code of [...(input.extraFeatures ?? []), ...(input.disabledFeatures ?? [])]) {
      if (!FEATURE_CODES.includes(code)) throw new ValidationError("Fonctionnalité inconnue", [{ path: "body.features", message: `Inconnue : ${code}` }]);
    }
    return transaction(async (tx) => {
      const before = await tx.license.findUnique({ where: { tenantId } });
      if (!before) throw new NotFoundError("Licence");
      const { expiresAt, ...rest } = input;
      const after = await tx.license.update({ where: { tenantId }, data: { ...rest, ...(expiresAt ? { expiresAt: new Date(`${expiresAt}T23:59:59.000Z`) } : {}) } });
      invalidateEntitlements(tenantId);
      const flat = (l: typeof before) => ({
        expiresAt: l.expiresAt.toISOString(), graceDays: l.graceDays, maxUsers: l.maxUsers, maxBranches: l.maxBranches, maxWarehouses: l.maxWarehouses, maxProducts: l.maxProducts,
        extraFeatures: [...l.extraFeatures].sort(), disabledFeatures: [...l.disabledFeatures].sort(), notes: l.notes,
      });
      await recordAudit(tx, auditor, { action: "CONFIG_CHANGE", module: "platform", entityType: "license", entityId: after.id, summary: `Licence ${after.number} ajustée`, ...diffFields(flat(before), flat(after)) });
      return after;
    });
  }

  /** Suspendre une licence (impayé, fraude…) : la pharmacie est bloquée jusqu'à la levée. */
  async suspend(tenantId: string, input: SuspendLicenseInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const license = await tx.license.findUnique({ where: { tenantId } });
      if (!license) throw new NotFoundError("Licence");
      if (license.status === "SUSPENDED") throw new BusinessRuleError("La licence est déjà suspendue", "BUSINESS_RULE", { messageKey: "platform.errors.sameStatus" });
      await tx.license.update({ where: { tenantId }, data: { status: "SUSPENDED", suspendedAt: new Date(), suspendedReason: input.reason } });
      await tx.subscription.updateMany({ where: { tenantId, status: { in: ["TRIAL", "ACTIVE", "PAST_DUE"] } }, data: { status: "SUSPENDED" } });
      invalidateEntitlements(tenantId);
      await recordAudit(tx, auditor, { action: "STATUS_CHANGE", module: "platform", entityType: "license", entityId: license.id, summary: `Licence ${license.number} suspendue : ${input.reason}`, before: { status: license.status }, after: { status: "SUSPENDED", reason: input.reason } });
      return { status: "SUSPENDED" };
    });
  }

  async reactivate(tenantId: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const license = await tx.license.findUnique({ where: { tenantId } });
      if (!license) throw new NotFoundError("Licence");
      if (license.status !== "SUSPENDED") throw new BusinessRuleError("La licence n'est pas suspendue", "BUSINESS_RULE", { messageKey: "platform.errors.notSuspended" });
      const subscription = await tx.subscription.findFirst({ where: { tenantId, status: "SUSPENDED" }, orderBy: { createdAt: "desc" } });
      if (subscription) {
        await tx.subscription.update({ where: { id: subscription.id }, data: { status: subscription.trialEndsAt && subscription.trialEndsAt > new Date() ? "TRIAL" : "ACTIVE" } });
      }
      await tx.license.update({ where: { tenantId }, data: { status: "ACTIVE", suspendedAt: null, suspendedReason: null } });
      if (subscription) await syncLicense(tx, subscription.id);
      invalidateEntitlements(tenantId);
      await recordAudit(tx, auditor, { action: "STATUS_CHANGE", module: "platform", entityType: "license", entityId: license.id, summary: `Licence ${license.number} réactivée`, before: { status: "SUSPENDED" }, after: { status: "ACTIVE" } });
      return { status: "ACTIVE" };
    });
  }
}
