import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import { invalidateEntitlements } from "../../src/core/license.js";
import { owner } from "../fixtures/company.js";
import { closeTestApp, hasDatabase, platformTokenFor, seedPlatformUser, seedTestCompany, testApp, tokenFor, TEST_PASSWORD, type TestFixture } from "../fixtures/company.js";

const describeDb = hasDatabase ? describe : describe.skip;

/**
 * L'administration TECHNOVA : un espace à part (autre jeton, autre table
 * d'utilisateurs), qui crée les pharmacies, vend les abonnements et tient les
 * licences — et dont les décisions s'appliquent aussitôt côté pharmacie.
 */
describeDb("plateforme TECHNOVA : pharmacies, abonnements, licences, annonces, support", () => {
  let app: INestApplication;
  let fixture: TestFixture;
  let ownerToken: string;
  let supportToken: string;
  let tenantAdmin: string;
  let createdTenantId: string;
  let planIds: Record<string, string>;
  const server = () => app.getHttpServer();
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    app = await testApp();
    fixture = await seedTestCompany();
    await seedPlatformUser("PLATFORM_OWNER", "owner@technova.test");
    await seedPlatformUser("SUPPORT", "support@technova.test");
    ownerToken = await platformTokenFor(app, "owner@technova.test");
    supportToken = await platformTokenFor(app, "support@technova.test");
    tenantAdmin = await tokenFor(app, fixture.admin.email);
    planIds = Object.fromEntries((await owner.plan.findMany({ select: { id: true, code: true } })).map((p) => [p.code, p.id]));
  });
  afterAll(closeTestApp);

  it("sépare les deux espaces : jeton de pharmacie refusé sur la plateforme, et l'inverse", async () => {
    expect((await request(server()).get("/api/v1/platform/tenants").set(as(tenantAdmin))).status).toBe(401);
    expect((await request(server()).get("/api/v1/produits").set(as(ownerToken))).status).toBe(401);
    // Un compte de pharmacie ne se connecte pas à la plateforme, ni l'inverse.
    expect((await request(server()).post("/api/v1/platform/auth/login").send({ email: fixture.admin.email, password: TEST_PASSWORD })).status).toBe(401);
    expect((await request(server()).post("/api/v1/auth/login").send({ email: "owner@technova.test", password: TEST_PASSWORD })).status).toBe(401);
    const me = await request(server()).get("/api/v1/platform/auth/me").set(as(ownerToken));
    expect(me.status).toBe(200);
    expect(me.body.data.role).toBe("PLATFORM_OWNER");
  });

  it("applique les rôles de la plateforme : le support lit mais ne crée pas de pharmacie", async () => {
    expect((await request(server()).get("/api/v1/platform/tenants").set(as(supportToken))).status).toBe(200);
    const denied = await request(server()).post("/api/v1/platform/tenants").set(as(supportToken)).send({});
    expect(denied.status).toBe(403);
    expect((await request(server()).get("/api/v1/platform/users").set(as(supportToken))).status).toBe(403);
  });

  it("crée une pharmacie complète : administrateur, agence, entrepôt, caisse, référentiels, licence d'essai", async () => {
    const created = await request(server()).post("/api/v1/platform/tenants").set(as(ownerToken)).send({
      name: "Pharmacie de l'Espoir", city: "Abéché", planId: planIds.BASIC, billingCycle: "MONTHLY", startWithTrial: true,
      admin: { fullName: "Dr Espoir", email: "admin@espoir.test", password: "Espoir@Passe123" },
    });
    expect(created.status).toBe(201);
    createdTenantId = created.body.data.id;
    expect(created.body.data).toMatchObject({ slug: "pharmacie-de-l-espoir", status: "ONBOARDING" });
    expect(created.body.data.usage).toMatchObject({ users: 1, branches: 1, warehouses: 1 });
    expect(await owner.role.count({ where: { tenantId: createdTenantId } })).toBe(6);
    expect(await owner.paymentMethod.count({ where: { tenantId: createdTenantId } })).toBeGreaterThanOrEqual(5);
    const license = await owner.license.findUniqueOrThrow({ where: { tenantId: createdTenantId }, select: { status: true, number: true } });
    expect(license.status).toBe("TRIAL");
    expect(license.number).toMatch(/^LIC-\d{4}-\d+$/);

    // L'administrateur de la pharmacie se connecte aussitôt et voit son plan.
    const token = await tokenFor(app, "admin@espoir.test", "Espoir@Passe123");
    const account = await request(server()).get("/api/v1/account/subscription").set(as(token));
    expect(account.status).toBe(200);
    expect(account.body.data.license.planCode).toBe("BASIC");
    expect(account.body.data.catalogue.length).toBeGreaterThan(0);
    expect(account.body.data.catalogue.find((f: { code: string }) => f.code === "CUSTOMERS").enabled).toBe(false);

    // Même courriel une seconde fois : refusé.
    const again = await request(server()).post("/api/v1/platform/tenants").set(as(ownerToken)).send({
      name: "Doublon", planId: planIds.BASIC, admin: { fullName: "Xavier Doublon", email: "admin@espoir.test", password: "Espoir@Passe123" },
    });
    expect(again.status).toBe(409);

    const audit = await owner.auditLog.findFirst({ where: { tenantId: null, module: "platform", action: "CREATE", entityId: createdTenantId } });
    expect(audit?.summary).toContain("Pharmacie de l'Espoir");
  });

  it("change de plan : les fonctionnalités suivent immédiatement côté pharmacie", async () => {
    const token = await tokenFor(app, "admin@espoir.test", "Espoir@Passe123");
    const before = await request(server()).get("/api/v1/clients").set(as(token));
    expect(before.status).toBe(403);
    expect(before.body.error.code).toBe("FEATURE_NOT_IN_PLAN");

    const changed = await request(server()).post(`/api/v1/platform/tenants/${createdTenantId}/subscription`).set(as(ownerToken)).send({ planId: planIds.PROFESSIONAL, billingCycle: "ANNUAL" });
    expect([200, 201]).toContain(changed.status);
    const after = await request(server()).get("/api/v1/clients").set(as(token));
    expect(after.status).toBe(200);

    const paid = await request(server()).post(`/api/v1/platform/tenants/${createdTenantId}/subscription/payments`).set(as(ownerToken)).send({ amount: "250000.00", method: "MOBILE_MONEY", reference: "MM-778" });
    expect([200, 201]).toContain(paid.status);
    expect(await owner.subscriptionPayment.count({ where: { tenantId: createdTenantId } })).toBe(1);
  });

  it("suspend une licence : la pharmacie est bloquée (402), puis réactivée", async () => {
    const suspended = await request(server()).post(`/api/v1/platform/tenants/${fixture.tenantId}/license/suspend`).set(as(ownerToken)).send({ reason: "Impayé" });
    expect([200, 201]).toContain(suspended.status);
    const blocked = await request(server()).get("/api/v1/produits").set(as(tenantAdmin));
    expect(blocked.status).toBe(402);
    expect(blocked.body.error.code).toBe("LICENSE_INACTIVE");
    // La page d'abonnement reste ouverte : la pharmacie doit pouvoir voir pourquoi.
    expect((await request(server()).get("/api/v1/account/subscription").set(as(tenantAdmin))).status).toBe(200);

    const reactivated = await request(server()).post(`/api/v1/platform/tenants/${fixture.tenantId}/license/reactivate`).set(as(ownerToken)).send({});
    expect([200, 201]).toContain(reactivated.status);
    expect((await request(server()).get("/api/v1/produits").set(as(tenantAdmin))).status).toBe(200);
  });

  it("une licence expirée dans son délai de grâce passe en lecture seule, puis bloque après", async () => {
    const past = new Date(Date.now() - 3 * 86_400_000);
    await owner.license.update({ where: { tenantId: fixture.tenantId }, data: { startsAt: new Date(Date.now() - 30 * 86_400_000), expiresAt: past, graceDays: 7 } });
    invalidateEntitlements(fixture.tenantId);
    expect((await request(server()).get("/api/v1/produits").set(as(tenantAdmin))).status).toBe(200);
    const write = await request(server()).post("/api/v1/produits").set(as(tenantAdmin)).send({ name: "Interdit en lecture seule" });
    expect(write.status).toBe(402);
    expect(write.body.error.code).toBe("LICENSE_READ_ONLY");

    await owner.license.update({ where: { tenantId: fixture.tenantId }, data: { graceDays: 1 } });
    invalidateEntitlements(fixture.tenantId);
    expect((await request(server()).get("/api/v1/produits").set(as(tenantAdmin))).status).toBe(402);

    await owner.license.update({ where: { tenantId: fixture.tenantId }, data: { expiresAt: new Date(Date.now() + 365 * 86_400_000), graceDays: 7 } });
    invalidateEntitlements(fixture.tenantId);
  });

  it("ajuste une licence (limites, fonctionnalités retirées) et la pharmacie le voit aussitôt", async () => {
    const updated = await request(server()).patch(`/api/v1/platform/tenants/${fixture.tenantId}/license`).set(as(ownerToken)).send({ maxUsers: 3, disabledFeatures: ["CUSTOMERS"] });
    expect(updated.status).toBe(200);
    expect((await request(server()).get("/api/v1/clients").set(as(tenantAdmin))).body.error.code).toBe("FEATURE_NOT_IN_PLAN");
    const newUser = await request(server()).post("/api/v1/users").set(as(tenantAdmin)).send({ fullName: "Un de trop", email: "trop@test.local", password: TEST_PASSWORD, mustChangePassword: false, roleIds: [fixture.roleIdByCode.get("CASHIER")] });
    expect(newUser.status).toBe(409);
    expect(newUser.body.error.code).toBe("PLAN_LIMIT_REACHED");
    await request(server()).patch(`/api/v1/platform/tenants/${fixture.tenantId}/license`).set(as(ownerToken)).send({ maxUsers: null, disabledFeatures: [] });
  });

  it("publie une annonce que les pharmacies lisent, et traite un ticket de support de bout en bout", async () => {
    const announcement = await request(server()).post("/api/v1/platform/announcements").set(as(ownerToken)).send({ title: "Maintenance dimanche", body: "Coupure de 2 h à 3 h.", status: "PUBLISHED" });
    expect(announcement.status).toBe(201);
    const seen = await request(server()).get("/api/v1/account/announcements").set(as(tenantAdmin));
    expect(seen.body.data.map((a: { title: string }) => a.title)).toContain("Maintenance dimanche");

    const ticket = await request(server()).post("/api/v1/account/support/tickets").set(as(tenantAdmin)).send({ subject: "Imprimante de tickets", body: "Le ticket sort vide.", priority: "HIGH" });
    expect(ticket.status).toBe(201);
    expect(ticket.body.data.number).toMatch(/^TKT-\d{4}-\d+$/);
    const inbox = await request(server()).get("/api/v1/platform/support/tickets").set(as(supportToken));
    expect(inbox.body.data.some((t: { id: string }) => t.id === ticket.body.data.id)).toBe(true);
    const reply = await request(server()).post(`/api/v1/platform/support/tickets/${ticket.body.data.id}/messages`).set(as(supportToken)).send({ body: "Vérifiez le pilote ESC/POS." });
    expect(reply.status).toBe(201);
    const thread = await request(server()).get(`/api/v1/account/support/tickets/${ticket.body.data.id}`).set(as(tenantAdmin));
    expect(thread.body.data.messages.map((m: { body: string }) => m.body)).toContain("Vérifiez le pilote ESC/POS.");

    // Une pharmacie ne lit pas le ticket d'une autre.
    const other = await tokenFor(app, "admin@espoir.test", "Espoir@Passe123");
    expect((await request(server()).get(`/api/v1/account/support/tickets/${ticket.body.data.id}`).set(as(other))).status).toBe(404);
  });

  it("surveille la plateforme et tient son propre journal d'audit", async () => {
    const monitoring = await request(server()).get("/api/v1/platform/monitoring").set(as(ownerToken));
    expect(monitoring.status).toBe(200);
    expect(monitoring.body.data.tenants.ACTIVE).toBeGreaterThanOrEqual(1);
    expect(monitoring.body.data.tenants.ONBOARDING).toBeGreaterThanOrEqual(1);
    // Les licences sont comptées selon l'accès réellement appliqué, pas leur seul statut.
    const { licenses, database, service, memory } = monitoring.body.data;
    const licenseRows = await owner.license.count();
    expect(licenses.inService + licenses.grace + licenses.blocked).toBe(licenseRows);
    expect(licenses.trial).toBeLessThanOrEqual(licenses.inService);
    expect(service.status).toBe("OPERATIONAL");
    expect(Number(memory.rssBytes)).toBeGreaterThan(0);
    expect(Number(database.sizeBytes)).toBeGreaterThan(0);
    expect(database.activeConnections).toBeGreaterThanOrEqual(1);
    expect(database.openConnections).toBeGreaterThanOrEqual(database.activeConnections);
    const audit = await request(server()).get("/api/v1/platform/audit").set(as(ownerToken));
    expect(audit.status).toBe(200);
    expect(audit.body.data.items.length).toBeGreaterThan(0);
    expect(audit.body.data.chain.intact).toBe(true);
  });
});
