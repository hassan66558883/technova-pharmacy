import { FEATURE_CATALOGUE, PERMISSION_CATALOGUE, PLAN_SEEDS, WILDCARD_PERMISSION, seedFeaturesForPlan } from "@technova/shared";
import type { INestApplication } from "@nestjs/common";
import { PrismaPg } from "@prisma/adapter-pg";
import bcrypt from "bcryptjs";
import { Pool } from "pg";
import request from "supertest";
import { createApp } from "../../src/app.js";
import { env } from "../../src/config/env.js";
import { asSystem, prisma, transaction } from "../../src/core/db.js";
import { invalidateEntitlements } from "../../src/core/license.js";
import { PrismaClient } from "../../src/generated/prisma/client.js";
import { startSubscription } from "../../src/modules/platform/billing.js";
import { provisionTenant } from "../../src/modules/platform/provisioning.js";

/**
 * Fixtures : une pharmacie provisionnée exactement comme la plateforme le fait
 * (rôles, référentiels, agence, entrepôt, caisse, licence), plus un compte par
 * rôle. Reconstruite pour chaque fichier de test.
 *
 * `owner` est une connexion propriétaire, hors RLS : elle vide les tables et
 * permet aux tests d'attaquer les règles en SQL brut, comme le ferait quelqu'un
 * qui contournerait l'API.
 */

// Toujours la base de TEST (env.databaseUrl en NODE_ENV=test), jamais celle de développement.
if (!env.isTest) throw new Error("Les fixtures ne tournent qu'en NODE_ENV=test");
const ownerPool = new Pool({ connectionString: env.databaseUrl, max: 2 });
export const owner = new PrismaClient({ adapter: new PrismaPg(ownerPool) });

export async function closeOwner(): Promise<void> {
  await owner.$disconnect();
  await ownerPool.end();
}

export interface TestUser {
  id: string;
  email: string;
  roleCode: string;
}

export interface TestFixture {
  tenantId: string;
  branchId: string;
  warehouseId: string;
  registerId: string;
  cashAccountId: string;
  password: string;
  admin: TestUser;
  manager: TestUser;
  pharmacist: TestUser;
  cashier: TestUser;
  storekeeper: TestUser;
  accountant: TestUser;
  lockable: TestUser;
  /** Comptes à part pour les tests qui changent l'état du compte (MFA, mot de passe). */
  mfaUser: TestUser;
  resetUser: TestUser;
  roleIdByCode: Map<string, string>;
}

export const TEST_PASSWORD = "Test@Password1";

/** Vide toutes les tables applicatives (connexion propriétaire, hors RLS et hors déclencheurs de ligne). */
export async function resetDatabase(): Promise<void> {
  const tables = await owner.$queryRaw<Array<{ tablename: string }>>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename NOT IN ('_prisma_migrations', 'permissions')
  `;
  if (tables.length === 0) return;
  await owner.$executeRawUnsafe(`TRUNCATE TABLE ${tables.map((t) => `"${t.tablename}"`).join(", ")} RESTART IDENTITY CASCADE`);
  invalidateEntitlements();
}

/** Le catalogue de la plateforme : permissions, fonctionnalités, plans de départ. */
export async function seedPlatformCatalogue(): Promise<Map<string, string>> {
  await owner.permission.upsert({ where: { key: WILDCARD_PERMISSION }, update: {}, create: { key: WILDCARD_PERMISSION, module: "system", action: "manage", label: "Toutes" } });
  for (const permission of PERMISSION_CATALOGUE) {
    await owner.permission.upsert({ where: { key: permission.key }, update: {}, create: permission });
  }
  await owner.permission.deleteMany({ where: { key: { notIn: [WILDCARD_PERMISSION, ...PERMISSION_CATALOGUE.map((p) => p.key)] } } });
  for (const [index, feature] of FEATURE_CATALOGUE.entries()) {
    await owner.feature.upsert({ where: { code: feature.code }, update: {}, create: { code: feature.code, name: feature.name, category: feature.category, sortOrder: index } });
  }
  const planIds = new Map<string, string>();
  for (const seed of PLAN_SEEDS) {
    const features = await owner.feature.findMany({ where: { code: { in: seedFeaturesForPlan(seed.code) } }, select: { id: true } });
    const plan = await owner.plan.upsert({
      where: { code: seed.code },
      update: {},
      create: { ...seed, features: { create: features.map((f) => ({ featureId: f.id })) } },
      select: { id: true },
    });
    planIds.set(seed.code, plan.id);
  }
  return planIds;
}

const SYSTEM = { id: null, label: "Tests", tenantId: null, branchId: null } as const;

export interface ProvisionOptions {
  name?: string;
  plan?: "BASIC" | "PROFESSIONAL" | "ENTERPRISE";
  adminEmail?: string;
  /** Laisser la pharmacie en ONBOARDING (assistant non terminé). */
  onboarding?: boolean;
}

/** Une pharmacie complète, provisionnée par le vrai service. */
export async function provisionTestTenant(options: ProvisionOptions = {}) {
  const planIds = await seedPlatformCatalogue();
  const planId = planIds.get(options.plan ?? "ENTERPRISE")!;
  return asSystem(() =>
    transaction(
      async (tx) => {
        const created = await provisionTenant(
          tx,
          {
            name: options.name ?? "Pharmacie Test",
            currency: "XAF", timezone: "Africa/Ndjamena", locale: "fr", planId, billingCycle: "ANNUAL", startWithTrial: false,
            admin: { fullName: "Administrateur Test", email: options.adminEmail ?? "admin@test.local", password: TEST_PASSWORD },
          },
          SYSTEM,
        );
        if (!options.onboarding) await tx.tenant.update({ where: { id: created.tenantId }, data: { status: "ACTIVE", onboardedAt: new Date() } });
        await startSubscription(tx, { tenantId: created.tenantId, planId, billingCycle: "ANNUAL", trial: false });
        const register = await tx.cashRegister.findUniqueOrThrow({ where: { id: created.registerId }, select: { cashAccountId: true } });
        return { ...created, cashAccountId: register.cashAccountId! };
      },
      { timeout: 60_000 },
    ),
  );
}

export async function seedTestCompany(options: ProvisionOptions = {}): Promise<TestFixture> {
  await resetDatabase();
  const created = await provisionTestTenant(options);

  const roles = await owner.role.findMany({ where: { tenantId: created.tenantId }, select: { id: true, code: true } });
  const roleIdByCode = new Map(roles.map((r) => [r.code, r.id]));
  const passwordHash = await bcrypt.hash(TEST_PASSWORD, 10);

  async function createUser(roleCode: string, email: string, fullName: string, extra: { allBranches?: boolean } = {}): Promise<TestUser> {
    const roleId = roleIdByCode.get(roleCode);
    if (!roleId) throw new Error(`Rôle manquant ${roleCode}`);
    const user = await owner.user.create({
      data: {
        tenantId: created.tenantId, branchId: created.branchId, warehouseId: created.warehouseId, fullName, email, passwordHash, status: "ACTIVE",
        allBranches: extra.allBranches ?? false,
        roles: { create: { tenantId: created.tenantId, roleId } },
      },
    });
    return { id: user.id, email: user.email, roleCode };
  }

  return {
    tenantId: created.tenantId,
    branchId: created.branchId,
    warehouseId: created.warehouseId,
    registerId: created.registerId,
    cashAccountId: created.cashAccountId,
    password: TEST_PASSWORD,
    roleIdByCode,
    admin: { id: created.adminUserId, email: options.adminEmail ?? "admin@test.local", roleCode: "TENANT_ADMIN" },
    manager: await createUser("MANAGER", "gerant@test.local", "Gérant Test", { allBranches: true }),
    pharmacist: await createUser("PHARMACIST", "pharmacien@test.local", "Pharmacien Test"),
    cashier: await createUser("CASHIER", "caisse@test.local", "Caissier Test"),
    storekeeper: await createUser("STOREKEEPER", "magasinier@test.local", "Magasinier Test"),
    accountant: await createUser("ACCOUNTANT", "comptable@test.local", "Comptable Test"),
    lockable: await createUser("CASHIER", "lockable@test.local", "Verrouillable Test"),
    mfaUser: await createUser("PHARMACIST", "mfa@test.local", "MFA Test"),
    resetUser: await createUser("STOREKEEPER", "reset@test.local", "Reset Test"),
  };
}

/** Un compte TECHNOTCHAD pour les tests de l'administration. */
export async function seedPlatformUser(role = "PLATFORM_OWNER", email = "owner@technova.test"): Promise<{ id: string; email: string }> {
  const user = await owner.platformUser.create({ data: { email, fullName: "TECHNOTCHAD Test", role, passwordHash: await bcrypt.hash(TEST_PASSWORD, 10) } });
  return { id: user.id, email: user.email };
}

let sharedApp: INestApplication | null = null;

/** Une application Nest par processus de test, initialisée une fois. */
export async function testApp(): Promise<INestApplication> {
  if (!sharedApp) {
    sharedApp = await createApp();
    await sharedApp.init();
  }
  return sharedApp;
}

export async function closeTestApp(): Promise<void> {
  if (sharedApp) {
    await sharedApp.close();
    sharedApp = null;
  }
}

/** Connecte un utilisateur de pharmacie et renvoie son jeton porteur. */
export async function tokenFor(app: INestApplication, email: string, password = TEST_PASSWORD): Promise<string> {
  const response = await request(app.getHttpServer()).post("/api/v1/auth/login").send({ email, password });
  if (response.status !== 200 || !response.body.data?.accessToken) {
    throw new Error(`Connexion impossible pour ${email} : ${JSON.stringify(response.body)}`);
  }
  return response.body.data.accessToken as string;
}

/** Connecte un compte TECHNOTCHAD et renvoie son jeton de plateforme. */
export async function platformTokenFor(app: INestApplication, email: string, password = TEST_PASSWORD): Promise<string> {
  const response = await request(app.getHttpServer()).post("/api/v1/platform/auth/login").send({ email, password });
  if (response.status !== 200 || !response.body.data?.accessToken) {
    throw new Error(`Connexion plateforme impossible pour ${email} : ${JSON.stringify(response.body)}`);
  }
  return response.body.data.accessToken as string;
}

/** Exécute `fn` dans le contexte d'une pharmacie (RLS appliquée), comme le ferait une requête. */
export { asTenant } from "../../src/core/db.js";
export { prisma };

export const hasDatabase = Boolean(process.env.TEST_DATABASE_URL);
