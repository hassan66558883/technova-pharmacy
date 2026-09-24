import { FEATURE_CATALOGUE, PERMISSION_CATALOGUE, PLAN_SEEDS, WILDCARD_PERMISSION, passwordSchema, seedFeaturesForPlan } from "@technova/shared";
import { asSystem, disconnectDb, prisma, transaction } from "../src/core/db.js";
import { hashPassword } from "../src/core/password.js";
import { startSubscription } from "../src/modules/platform/billing.js";
import { seedDemoActivity } from "./demo-activity.js";
import { provisionTenant, seedTenantRoles } from "../src/modules/platform/provisioning.js";

/**
 * Amorçage d'une installation TECHNOVA PHARMACY.
 *
 * Idempotent : relancé après une migration, il complète le catalogue (permissions,
 * fonctionnalités, plans) et resynchronise les rôles livrés de chaque pharmacie,
 * sans dupliquer ni écraser ce qu'un administrateur a modifié.
 *
 *   · plateforme : permissions, fonctionnalités, plans BASIC / PROFESSIONAL /
 *     ENTERPRISE (données de départ, modifiables ensuite), propriétaire TECHNOTCHAD ;
 *   · démonstration (SEED_DEMO_TENANTS, faux en production) : deux pharmacies,
 *     un compte par rôle — de quoi vérifier l'isolation entre elles.
 */

const PRODUCTION = process.env.NODE_ENV === "production";
const PLATFORM_EMAIL = (process.env.SEED_PLATFORM_EMAIL || "owner@technova.local").toLowerCase();
// En production, jamais de mot de passe par défaut : il faut le fournir, et il sera changé à la première connexion.
const PLATFORM_PASSWORD = process.env.SEED_PLATFORM_PASSWORD || (PRODUCTION ? "" : "Admin@12345");
const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD || "Admin@12345";
const SEED_DEMO = (process.env.SEED_DEMO_TENANTS ?? process.env.SEED_DEMO_USERS ?? (PRODUCTION ? "false" : "true")) !== "false";

if (PRODUCTION && !passwordSchema.safeParse(PLATFORM_PASSWORD).success) {
  console.error("SEED_PLATFORM_PASSWORD est requis en production : 10 caractères au moins, avec une majuscule, une minuscule et un chiffre.");
  process.exit(1);
}

const SYSTEM = { id: null, label: "Amorçage", tenantId: null, branchId: null } as const;

interface DemoTenant {
  slug: string;
  name: string;
  city: string;
  plan: string;
  admin: { fullName: string; email: string };
  staff: Array<{ role: string; fullName: string; email: string }>;
}

const DEMO_TENANTS: DemoTenant[] = [
  {
    slug: "pharmacie-de-la-paix",
    name: "Pharmacie de la Paix",
    city: "N'Djamena",
    plan: "PROFESSIONAL",
    admin: { fullName: "Dr Amina Hassan", email: "admin@paix.demo.local" },
    staff: [
      { role: "MANAGER", fullName: "Gérant — Paix", email: "gerant@paix.demo.local" },
      { role: "PHARMACIST", fullName: "Pharmacien — Paix", email: "pharmacien@paix.demo.local" },
      { role: "CASHIER", fullName: "Caissier — Paix", email: "caisse@paix.demo.local" },
      { role: "STOREKEEPER", fullName: "Magasinier — Paix", email: "magasin@paix.demo.local" },
      { role: "ACCOUNTANT", fullName: "Comptable — Paix", email: "compta@paix.demo.local" },
    ],
  },
  {
    slug: "pharmacie-du-lac",
    name: "Pharmacie du Lac",
    city: "Bol",
    plan: "BASIC",
    admin: { fullName: "Dr Idriss Mahamat", email: "admin@lac.demo.local" },
    staff: [{ role: "CASHIER", fullName: "Caissier — Lac", email: "caisse@lac.demo.local" }],
  },
];

async function seedPlatform(): Promise<void> {
  await prisma.permission.upsert({
    where: { key: WILDCARD_PERMISSION },
    update: {},
    create: { key: WILDCARD_PERMISSION, module: "system", action: "manage", label: "Toutes les permissions (administrateur de la pharmacie)" },
  });
  for (const permission of PERMISSION_CATALOGUE) {
    await prisma.permission.upsert({ where: { key: permission.key }, update: { module: permission.module, action: permission.action, label: permission.label }, create: permission });
  }
  const pruned = await prisma.permission.deleteMany({ where: { key: { notIn: [WILDCARD_PERMISSION, ...PERMISSION_CATALOGUE.map((p) => p.key)] } } });
  console.log(`  permissions : ${PERMISSION_CATALOGUE.length + 1}${pruned.count ? ` (${pruned.count} obsolète(s) retirée(s))` : ""}`);

  for (const [index, feature] of FEATURE_CATALOGUE.entries()) {
    await prisma.feature.upsert({
      where: { code: feature.code },
      update: { category: feature.category },
      create: { code: feature.code, name: feature.name, description: feature.description, category: feature.category, sortOrder: index },
    });
  }
  console.log(`  fonctionnalités : ${FEATURE_CATALOGUE.length}`);

  for (const seed of PLAN_SEEDS) {
    const existing = await prisma.plan.findUnique({ where: { code: seed.code }, select: { id: true } });
    if (existing) continue;
    const features = await prisma.feature.findMany({ where: { code: { in: seedFeaturesForPlan(seed.code) } }, select: { id: true } });
    await prisma.plan.create({ data: { ...seed, features: { create: features.map((f) => ({ featureId: f.id })) } } });
  }
  console.log(`  plans : ${PLAN_SEEDS.map((p) => p.code).join(", ")}`);

  const owner = await prisma.platformUser.findUnique({ where: { email: PLATFORM_EMAIL }, select: { id: true } });
  if (!owner) {
    await prisma.platformUser.create({
      data: {
        email: PLATFORM_EMAIL,
        fullName: "Propriétaire TECHNOTCHAD",
        role: "PLATFORM_OWNER",
        passwordHash: await hashPassword(PLATFORM_PASSWORD),
        mustChangePassword: process.env.NODE_ENV === "production",
      },
    });
  }
  console.log(`  propriétaire de la plateforme : ${PLATFORM_EMAIL}`);
}

/** Les rôles livrés suivent le catalogue : une permission ajoutée est accordée au prochain amorçage. */
async function resyncTenantRoles(): Promise<void> {
  const tenants = await prisma.tenant.findMany({ select: { id: true } });
  for (const tenant of tenants) {
    await transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenant.id}, true)`;
      await seedTenantRoles(tx, tenant.id);
    });
  }
  if (tenants.length) console.log(`  rôles livrés resynchronisés : ${tenants.length} pharmacie(s)`);
}

async function seedDemoTenant(demo: DemoTenant): Promise<void> {
  if (await prisma.tenant.findUnique({ where: { slug: demo.slug }, select: { id: true } })) {
    console.log(`  démonstration : ${demo.name} existe déjà`);
    return;
  }
  const plan = await prisma.plan.findUniqueOrThrow({ where: { code: demo.plan }, select: { id: true } });
  await transaction(
    async (tx) => {
      const created = await provisionTenant(
        tx,
        {
          name: demo.name, slug: demo.slug, city: demo.city, country: "Tchad", phone: "+235 66 00 00 00",
          currency: "XAF", timezone: "Africa/Ndjamena", locale: "fr", planId: plan.id, billingCycle: "ANNUAL", startWithTrial: false,
          admin: { fullName: demo.admin.fullName, email: demo.admin.email, password: DEMO_PASSWORD },
          platformNotes: "Pharmacie de démonstration créée par l'amorçage.",
        },
        SYSTEM,
      );
      // La démonstration saute l'assistant d'ouverture : la pharmacie est prête.
      await tx.tenant.update({ where: { id: created.tenantId }, data: { status: "ACTIVE", onboardedAt: new Date(), address: "Avenue Charles de Gaulle", receiptFooter: "Merci de votre visite — prompt rétablissement." } });
      const roles = await tx.role.findMany({ where: { tenantId: created.tenantId }, select: { id: true, code: true } });
      const roleId = new Map(roles.map((r) => [r.code, r.id]));
      const passwordHash = await hashPassword(DEMO_PASSWORD);
      for (const member of demo.staff) {
        await tx.user.create({
          data: {
            tenantId: created.tenantId, branchId: created.branchId, warehouseId: created.warehouseId, fullName: member.fullName, email: member.email,
            passwordHash, status: "ACTIVE", language: "fr", allBranches: member.role === "MANAGER",
            roles: { create: [{ tenantId: created.tenantId, roleId: roleId.get(member.role)! }] },
          },
        });
      }
      // Un an d'abonnement payé d'avance : la démonstration ne tombe pas en lecture seule.
      await startSubscription(tx, { tenantId: created.tenantId, planId: plan.id, billingCycle: "ANNUAL", trial: false });
    },
    { timeout: 120_000 },
  );
  console.log(`  démonstration : ${demo.name} (${demo.plan}) — ${demo.admin.email} + ${demo.staff.length} compte(s), mot de passe ${DEMO_PASSWORD}`);
}

async function main(): Promise<void> {
  console.log("Amorçage TECHNOVA PHARMACY…");
  await asSystem(async () => {
    await seedPlatform();
    await resyncTenantRoles();
    if (SEED_DEMO) {
      for (const demo of DEMO_TENANTS) await seedDemoTenant(demo);
      // Une pharmacie de démonstration vivante : catalogue, stock, clients, une journée de caisse.
      const paix = await prisma.tenant.findUnique({ where: { slug: DEMO_TENANTS[0]!.slug }, select: { id: true } });
      if (paix && (await seedDemoActivity(paix.id, DEMO_TENANTS[0]!.admin.email))) console.log("  démonstration : activité de la Pharmacie de la Paix (12 produits, stock, 5 ventes, session close)");
    }
  });
  console.log("Amorçage terminé.");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => disconnectDb());
