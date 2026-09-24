import { effectiveFeatures, licenseAccess, type LicenseAccess, type LicenseSummary } from "@technova/shared";
import { asSystem, prisma, type DbClient } from "./db.js";
import { BusinessRuleError } from "./errors.js";

/**
 * Ce qu'une pharmacie a le droit d'utiliser : sa licence, son plan, ses
 * fonctionnalités effectives et ses limites. Lu à chaque requête par la garde
 * d'authentification, gardé 30 secondes en mémoire ; l'administration TECHNOVA
 * vide ce cache quand elle modifie une licence, un plan ou une fonctionnalité.
 */

export interface TenantLimits {
  maxUsers: number | null;
  maxBranches: number | null;
  maxWarehouses: number | null;
  maxProducts: number | null;
}

export interface TenantEntitlements {
  tenantId: string;
  tenantStatus: string;
  access: LicenseAccess;
  features: string[];
  limits: TenantLimits;
  license: LicenseSummary | null;
}

const TTL_MS = 30_000;
const cache = new Map<string, { at: number; value: TenantEntitlements }>();

export function invalidateEntitlements(tenantId?: string): void {
  if (tenantId) cache.delete(tenantId);
  else cache.clear();
}

export async function loadEntitlements(tenantId: string, options: { fresh?: boolean } = {}): Promise<TenantEntitlements> {
  const cached = cache.get(tenantId);
  if (!options.fresh && cached && Date.now() - cached.at < TTL_MS) return cached.value;
  const value = await asSystem(() => computeEntitlements(tenantId));
  cache.set(tenantId, { at: Date.now(), value });
  return value;
}

async function computeEntitlements(tenantId: string): Promise<TenantEntitlements> {
  const tenant = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: {
      status: true,
      license: {
        select: {
          status: true, expiresAt: true, graceDays: true,
          maxUsers: true, maxBranches: true, maxWarehouses: true, maxProducts: true,
          extraFeatures: true, disabledFeatures: true,
          plan: {
            select: {
              code: true, name: true, maxUsers: true, maxBranches: true, maxWarehouses: true, maxProducts: true,
              features: { select: { feature: { select: { code: true, status: true } } } },
            },
          },
        },
      },
    },
  });
  const noLimits: TenantLimits = { maxUsers: 0, maxBranches: 0, maxWarehouses: 0, maxProducts: 0 };
  if (!tenant) return { tenantId, tenantStatus: "CANCELLED", access: "BLOCKED", features: [], limits: noLimits, license: null };

  const license = tenant.license;
  if (!license) return { tenantId, tenantStatus: tenant.status, access: "BLOCKED", features: [], limits: noLimits, license: null };

  const activeCodes = await prisma.feature.findMany({ where: { status: "ACTIVE" }, select: { code: true } });
  const active = new Set(activeCodes.map((f) => f.code));
  const planFeatures = license.plan.features.filter((pf) => pf.feature.status === "ACTIVE").map((pf) => pf.feature.code);
  const features = effectiveFeatures(planFeatures, license.extraFeatures, license.disabledFeatures).filter((code) => active.has(code));

  const limits: TenantLimits = {
    maxUsers: license.maxUsers ?? license.plan.maxUsers,
    maxBranches: license.maxBranches ?? license.plan.maxBranches,
    maxWarehouses: license.maxWarehouses ?? license.plan.maxWarehouses,
    maxProducts: license.maxProducts ?? license.plan.maxProducts,
  };

  let access = licenseAccess(license);
  if (tenant.status === "SUSPENDED" || tenant.status === "CANCELLED") access = "BLOCKED";

  const daysLeft = Math.ceil((license.expiresAt.getTime() - Date.now()) / 86_400_000);
  return {
    tenantId,
    tenantStatus: tenant.status,
    access,
    features,
    limits,
    license: {
      status: license.status,
      access,
      planCode: license.plan.code,
      planName: license.plan.name,
      expiresAt: license.expiresAt.toISOString(),
      daysLeft,
      limits,
    },
  };
}

export type LimitedResource = "users" | "branches" | "warehouses" | "products";

const LIMIT_KEY: Record<LimitedResource, keyof TenantLimits> = {
  users: "maxUsers",
  branches: "maxBranches",
  warehouses: "maxWarehouses",
  products: "maxProducts",
};

const LIMIT_LABEL: Record<LimitedResource, string> = {
  users: "utilisateurs",
  branches: "agences",
  warehouses: "entrepôts",
  products: "produits",
};

/**
 * Refuse la création d'un utilisateur, d'une agence, d'un entrepôt ou d'un
 * produit au-delà de la limite de la licence. Compté dans la transaction de
 * l'appelant : deux créations simultanées ne franchissent pas la limite à deux.
 */
export async function assertWithinLimit(db: DbClient, tenantId: string, resource: LimitedResource, adding = 1): Promise<void> {
  const entitlements = await loadEntitlements(tenantId);
  const limit = entitlements.limits[LIMIT_KEY[resource]];
  if (limit == null) return;

  // Verrou consultatif par (pharmacie, ressource) : les créations concurrentes se sérialisent.
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`limit:${tenantId}:${resource}`}))`;
  let current: number;
  switch (resource) {
    case "users":
      current = await db.user.count({ where: { tenantId, deletedAt: null, status: { not: "INACTIVE" } } });
      break;
    case "branches":
      current = await db.branch.count({ where: { tenantId, deletedAt: null } });
      break;
    case "warehouses":
      current = await db.warehouse.count({ where: { tenantId, deletedAt: null } });
      break;
    case "products":
      current = await db.product.count({ where: { tenantId, deletedAt: null } });
      break;
  }
  if (current + adding > limit) {
    throw new BusinessRuleError(
      `Votre abonnement est limité à ${limit} ${LIMIT_LABEL[resource]}. Passez à un plan supérieur pour en ajouter.`,
      "PLAN_LIMIT_REACHED",
      { messageKey: `errors.planLimit.${resource}`, messageParams: { limit } },
    );
  }
}
