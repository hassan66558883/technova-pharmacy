import { PERMISSION_CATALOGUE, ROLE_SEEDS, WILDCARD_PERMISSION } from "@medpharma/shared";
import type { INestApplication } from "@nestjs/common";
import bcrypt from "bcryptjs";
import request from "supertest";
import { createApp } from "../../src/app.js";
import { prisma } from "../../src/core/db.js";

/**
 * Fixture : une société, une agence, les treize rôles et un compte par rôle.
 * Reconstruite pour chaque fichier de test.
 */

export interface TestUser {
  id: string;
  email: string;
  roleCode: string;
}

export interface TestFixture {
  companyId: string;
  branchId: string;
  password: string;
  admin: TestUser;
  manager: TestUser;
  finance: TestUser;
  accountant: TestUser;
  salesManager: TestUser;
  salesRep: TestUser;
  procurement: TestUser;
  warehouse: TestUser;
  storekeeper: TestUser;
  logistics: TestUser;
  driver: TestUser;
  compliance: TestUser;
  lockable: TestUser;
  roleIdByCode: Map<string, string>;
}

export const TEST_PASSWORD = "Test@Password1";

/** Vide toutes les tables applicatives, enfants d'abord. Étendu par chaque phase. */
export async function resetDatabase(): Promise<void> {
  const tables = await prisma.$queryRaw<Array<{ tablename: string }>>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename NOT IN ('_prisma_migrations', 'permissions')
  `;
  if (tables.length === 0) return;
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${tables.map((t) => `"${t.tablename}"`).join(", ")} RESTART IDENTITY CASCADE`);
}

export async function seedTestCompany(): Promise<TestFixture> {
  await resetDatabase();

  await prisma.permission.upsert({
    where: { key: WILDCARD_PERMISSION },
    update: {},
    create: { key: WILDCARD_PERMISSION, module: "system", action: "manage", label: "Toutes" },
  });
  for (const permission of PERMISSION_CATALOGUE) {
    await prisma.permission.upsert({ where: { key: permission.key }, update: {}, create: permission });
  }

  const company = await prisma.company.create({ data: { slug: `test-${Date.now()}`, name: "Afrique Pharma Test", code: "MED" } });
  const branch = await prisma.branch.create({ data: { companyId: company.id, code: "SIEGE", name: "Siège", isMain: true } });

  const roleIdByCode = new Map<string, string>();
  for (const seed of ROLE_SEEDS) {
    const role = await prisma.role.create({
      data: { companyId: company.id, code: seed.code, name: seed.name, nameAr: seed.nameAr, description: seed.description, isSystem: seed.isSystem },
    });
    roleIdByCode.set(seed.code, role.id);
    const permissions = await prisma.permission.findMany({ where: { key: { in: seed.permissions } }, select: { id: true } });
    await prisma.rolePermission.createMany({ data: permissions.map((p) => ({ roleId: role.id, permissionId: p.id })), skipDuplicates: true });
  }

  const passwordHash = await bcrypt.hash(TEST_PASSWORD, 10);
  async function createUser(roleCode: string, email: string, fullName: string): Promise<TestUser> {
    const roleId = roleIdByCode.get(roleCode);
    if (!roleId) throw new Error(`Rôle manquant ${roleCode}`);
    const user = await prisma.user.create({
      data: { companyId: company.id, branchId: branch.id, fullName, email, passwordHash, status: "ACTIVE", roles: { create: { roleId } } },
    });
    return { id: user.id, email: user.email, roleCode };
  }

  return {
    companyId: company.id,
    branchId: branch.id,
    password: TEST_PASSWORD,
    roleIdByCode,
    admin: await createUser("SUPER_ADMIN", "super@test.local", "Super Admin"),
    manager: await createUser("GENERAL_MANAGER", "dg@test.local", "Directeur Test"),
    finance: await createUser("FINANCE_MANAGER", "finance@test.local", "Finance Test"),
    accountant: await createUser("ACCOUNTANT", "comptable@test.local", "Comptable Test"),
    salesManager: await createUser("SALES_MANAGER", "resp.commercial@test.local", "Resp Commercial Test"),
    salesRep: await createUser("SALES_REP", "commercial@test.local", "Commercial Test"),
    procurement: await createUser("PROCUREMENT_MANAGER", "achats@test.local", "Achats Test"),
    warehouse: await createUser("WAREHOUSE_MANAGER", "entrepot@test.local", "Entrepôt Test"),
    storekeeper: await createUser("STOREKEEPER", "magasinier@test.local", "Magasinier Test"),
    logistics: await createUser("LOGISTICS_MANAGER", "logistique@test.local", "Logistique Test"),
    driver: await createUser("DRIVER", "chauffeur@test.local", "Chauffeur Test"),
    compliance: await createUser("COMPLIANCE_MANAGER", "conformite@test.local", "Conformité Test"),
    lockable: await createUser("SALES_REP", "lockable@test.local", "Verrouillable Test"),
  };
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

/** Connecte un utilisateur de la fixture et renvoie son jeton porteur. */
export async function tokenFor(app: INestApplication, email: string, password = TEST_PASSWORD): Promise<string> {
  const response = await request(app.getHttpServer()).post("/api/v1/auth/login").send({ email, password });
  if (response.status !== 200 || !response.body.data?.accessToken) {
    throw new Error(`Connexion impossible pour ${email} : ${JSON.stringify(response.body)}`);
  }
  return response.body.data.accessToken as string;
}

export const hasDatabase = Boolean(process.env.TEST_DATABASE_URL);
