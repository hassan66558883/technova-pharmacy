import { BILLING_CYCLE_MONTHS, type BillingCycle, money } from "@technova/shared";
import type { DbClient } from "../../core/db.js";
import { BusinessRuleError, NotFoundError } from "../../core/errors.js";
import { invalidateEntitlements } from "../../core/license.js";
import { nextPlatformNumber } from "../../core/numbering.js";

/**
 * Abonnements et licences : les règles qui les lient.
 *
 * La souscription dit ce que la pharmacie a acheté (plan, cycle, prix, période
 * payée) ; la licence dit ce qu'elle peut utiliser maintenant (statut, date
 * d'expiration, limites, fonctionnalités). Chaque changement de souscription
 * resynchronise la licence, et vide le cache des droits de la pharmacie : la
 * garde d'authentification en tient compte à la requête suivante.
 */

export function addMonths(date: Date, months: number): Date {
  const result = new Date(date.getTime());
  const day = result.getUTCDate();
  result.setUTCMonth(result.getUTCMonth() + months);
  // 31 janvier + 1 mois = 28/29 février, pas 3 mars.
  if (result.getUTCDate() < day) result.setUTCDate(0);
  return result;
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86_400_000);
}

/** Fin d'une période de `periods` cycles à partir de `start`. */
export function periodEnd(start: Date, cycle: BillingCycle, periods = 1): Date {
  return addMonths(start, BILLING_CYCLE_MONTHS[cycle] * periods);
}

/** Le tarif d'un plan pour un cycle ; null = cycle non proposé. */
export function planPriceFor(plan: { priceMonthly: unknown; priceQuarterly: unknown; priceAnnual: unknown }, cycle: BillingCycle): string | null {
  const value = cycle === "MONTHLY" ? plan.priceMonthly : cycle === "QUARTERLY" ? plan.priceQuarterly : plan.priceAnnual;
  return value === null || value === undefined ? null : money.normalize(String(value));
}

/** Le statut de licence qui découle d'un statut de souscription. */
export function licenseStatusFor(subscriptionStatus: string): string {
  switch (subscriptionStatus) {
    case "TRIAL":
      return "TRIAL";
    case "ACTIVE":
    case "PAST_DUE":
      return "ACTIVE";
    case "SUSPENDED":
      return "SUSPENDED";
    case "EXPIRED":
      return "EXPIRED";
    default:
      return "CANCELLED";
  }
}

export async function loadPlan(db: DbClient, planId: string) {
  const plan = await db.plan.findUnique({ where: { id: planId } });
  if (!plan) throw new NotFoundError("Plan");
  if (plan.status !== "ACTIVE") throw new BusinessRuleError(`Le plan ${plan.name} n'est plus proposé`, "BUSINESS_RULE", { messageKey: "platform.errors.planInactive" });
  return plan;
}

/**
 * Crée la souscription vivante d'une pharmacie (après avoir clos la précédente)
 * et resynchronise sa licence. Appelé à la création d'une pharmacie et à chaque
 * changement de plan.
 */
export async function startSubscription(
  db: DbClient,
  input: {
    tenantId: string;
    planId: string;
    billingCycle: BillingCycle;
    trial: boolean;
    price?: string;
    startsAt?: Date;
    autoRenew?: boolean;
    notes?: string | null;
    createdById?: string | null;
  },
) {
  const plan = await loadPlan(db, input.planId);
  const start = input.startsAt ?? new Date();
  const listPrice = planPriceFor(plan, input.billingCycle);
  if (listPrice === null && input.price === undefined) {
    throw new BusinessRuleError(`Le plan ${plan.name} n'est pas proposé en cycle ${input.billingCycle}`, "BUSINESS_RULE", { messageKey: "platform.errors.cycleNotOffered" });
  }
  const trial = input.trial && plan.trialDays > 0;
  const end = trial ? addDays(start, plan.trialDays) : periodEnd(start, input.billingCycle);

  // Une seule souscription vivante : l'ancienne est close (l'index partiel le garantit aussi).
  await db.subscription.updateMany({
    where: { tenantId: input.tenantId, status: { in: ["TRIAL", "ACTIVE", "PAST_DUE", "SUSPENDED"] } },
    data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: "Remplacée par une nouvelle souscription" },
  });

  const subscription = await db.subscription.create({
    data: {
      tenantId: input.tenantId,
      planId: plan.id,
      number: await nextPlatformNumber(db, "SUBSCRIPTION"),
      billingCycle: input.billingCycle,
      status: trial ? "TRIAL" : "ACTIVE",
      startedAt: start,
      trialEndsAt: trial ? end : null,
      currentPeriodStart: start,
      currentPeriodEnd: end,
      price: input.price ?? listPrice ?? "0.00",
      currency: plan.currency,
      autoRenew: input.autoRenew ?? true,
      notes: input.notes ?? null,
      createdById: input.createdById ?? null,
    },
  });
  await syncLicense(db, subscription.id);
  return subscription;
}

/**
 * Aligne la licence sur la souscription : plan, statut, date d'expiration. Les
 * surcharges propres à la licence (limites, fonctionnalités ajoutées ou
 * retirées, grâce) sont conservées.
 */
export async function syncLicense(db: DbClient, subscriptionId: string) {
  const subscription = await db.subscription.findUnique({ where: { id: subscriptionId } });
  if (!subscription) throw new NotFoundError("Abonnement");
  const status = licenseStatusFor(subscription.status);
  const existing = await db.license.findUnique({ where: { tenantId: subscription.tenantId } });
  const license = existing
    ? await db.license.update({
        where: { id: existing.id },
        data: {
          planId: subscription.planId,
          subscriptionId: subscription.id,
          // Une suspension décidée à la main ne se lève pas par un simple règlement.
          status: existing.status === "SUSPENDED" && status !== "CANCELLED" ? "SUSPENDED" : status,
          expiresAt: subscription.currentPeriodEnd,
        },
      })
    : await db.license.create({
        data: {
          tenantId: subscription.tenantId,
          planId: subscription.planId,
          subscriptionId: subscription.id,
          number: await nextPlatformNumber(db, "LICENSE"),
          status,
          startsAt: subscription.startedAt,
          expiresAt: subscription.currentPeriodEnd,
        },
      });
  invalidateEntitlements(subscription.tenantId);
  return license;
}
