import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import { verifyChain } from "../../src/core/audit.js";
import { asSystem } from "../../src/core/db.js";
import { owner as prisma } from "../fixtures/company.js";
import { closeTestApp, hasDatabase, seedTestCompany, testApp, tokenFor, type TestFixture } from "../fixtures/company.js";

const describeDb = hasDatabase ? describe : describe.skip;

describeDb("permissions, rôles, utilisateurs et audit", () => {
  let app: INestApplication;
  let fixture: TestFixture;
  const server = () => app.getHttpServer();
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    app = await testApp();
    fixture = await seedTestCompany();
  });
  afterAll(closeTestApp);

  it("refuse et audite un accès sans la permission requise", async () => {
    const driver = await tokenFor(app, fixture.storekeeper.email);
    const response = await request(server()).get("/api/v1/users").set(as(driver));
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe("FORBIDDEN");
    // L'entrée de refus est écrite hors de la requête : on lui laisse le temps d'arriver.
    let denied = null;
    for (let i = 0; i < 20 && !denied; i += 1) {
      denied = await prisma.auditLog.findFirst({ where: { action: "PERMISSION_DENIED", userId: fixture.storekeeper.id } });
      if (!denied) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(denied?.summary).toContain("users.view");
  });

  it("laisse le super administrateur tout faire, et un rôle système suivre ses permissions", async () => {
    const admin = await tokenFor(app, fixture.admin.email);
    const users = await request(server()).get("/api/v1/users").set(as(admin));
    expect(users.status).toBe(200);
    expect(users.body.meta.total).toBe(9);
    const manager = await tokenFor(app, fixture.manager.email);
    const roles = await request(server()).get("/api/v1/roles").set(as(manager));
    expect(roles.status).toBe(200);
    expect(roles.body.data).toHaveLength(6);
    const createUser = await request(server()).post("/api/v1/users").set(as(manager)).send({});
    expect(createUser.status).toBe(403);
  });

  it("crée un utilisateur, l'audite, et applique la modification de rôle à la requête suivante", async () => {
    const admin = await tokenFor(app, fixture.admin.email);
    const created = await request(server())
      .post("/api/v1/users")
      .set(as(admin))
      .send({
        fullName: "Nouveau Magasinier",
        email: "nouveau@test.local",
        password: "Nouveau@Passe123",
        mustChangePassword: false,
        roleIds: [fixture.roleIdByCode.get("STOREKEEPER")],
      });
    expect(created.status).toBe(201);
    expect(created.body.data.roles[0].code).toBe("STOREKEEPER");
    const audit = await prisma.auditLog.findFirst({ where: { action: "CREATE", module: "users", entityId: created.body.data.id } });
    expect(audit).toBeTruthy();
    expect(JSON.stringify(audit?.after)).not.toContain("Nouveau@Passe123");

    const token = await tokenFor(app, "nouveau@test.local", "Nouveau@Passe123");
    const before = await request(server()).get("/api/v1/roles").set(as(token));
    expect(before.status).toBe(403);

    await request(server())
      .patch(`/api/v1/users/${created.body.data.id}`)
      .set(as(admin))
      .send({ roleIds: [fixture.roleIdByCode.get("MANAGER")] });
    const after = await request(server()).get("/api/v1/roles").set(as(token));
    expect(after.status).toBe(200);
  });

  it("refuse la modification du rôle administrateur de la pharmacie et la suppression d'un rôle système", async () => {
    const admin = await tokenFor(app, fixture.admin.email);
    const superId = fixture.roleIdByCode.get("TENANT_ADMIN");
    const edit = await request(server()).patch(`/api/v1/roles/${superId}`).set(as(admin)).send({ name: "Autre" });
    expect(edit.status).toBe(409);
    expect(edit.body.error.code).toBe("IMMUTABLE_RECORD");
    const del = await request(server()).delete(`/api/v1/roles/${fixture.roleIdByCode.get("CASHIER")}`).set(as(admin));
    expect(del.status).toBe(409);
  });

  it("crée un rôle personnalisé avec des permissions du catalogue et refuse le joker", async () => {
    const admin = await tokenFor(app, fixture.admin.email);
    const bad = await request(server()).post("/api/v1/roles").set(as(admin)).send({ code: "AUDITEUR", name: "Auditeur", permissionKeys: ["*"] });
    expect(bad.status).toBe(400);
    const unknown = await request(server()).post("/api/v1/roles").set(as(admin)).send({ code: "AUDITEUR", name: "Auditeur", permissionKeys: ["nope.view"] });
    expect(unknown.status).toBe(400);
    const ok = await request(server()).post("/api/v1/roles").set(as(admin)).send({ code: "auditeur", name: "Auditeur", permissionKeys: ["audit.view", "reports.view"] });
    expect(ok.status).toBe(201);
    expect(ok.body.data.code).toBe("AUDITEUR");
    expect(ok.body.data.permissionKeys).toEqual(["audit.view", "reports.view"]);
  });

  it("désactive un compte et ferme ses sessions immédiatement", async () => {
    const admin = await tokenFor(app, fixture.admin.email);
    const victim = await tokenFor(app, fixture.pharmacist.email);
    expect((await request(server()).get("/api/v1/auth/me").set(as(victim))).status).toBe(200);
    const off = await request(server()).post(`/api/v1/users/${fixture.pharmacist.id}/status`).set(as(admin)).send({ status: "INACTIVE", reason: "départ" });
    expect(off.status).toBe(201);
    const me = await request(server()).get("/api/v1/auth/me").set(as(victim));
    expect(me.status).toBe(401);
    expect(me.body.error.code).toBe("ACCOUNT_INACTIVE");
    const self = await request(server()).post(`/api/v1/users/${fixture.admin.id}/status`).set(as(admin)).send({ status: "INACTIVE" });
    expect(self.status).toBe(409);
  });

  it("valide les entrées à la frontière et nomme le champ fautif", async () => {
    const admin = await tokenFor(app, fixture.admin.email);
    const response = await request(server()).post("/api/v1/users").set(as(admin)).send({ fullName: "X", email: "pas-un-courriel", password: "court", roleIds: [] });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    const paths = response.body.error.details.map((d: { path: string }) => d.path);
    expect(paths).toContain("body.email");
    expect(paths).toContain("body.password");
    expect(paths).toContain("body.roleIds");
  });

  it("expose le journal d'audit en lecture seule, avec une chaîne intacte, et détecte une altération", async () => {
    const admin = await tokenFor(app, fixture.admin.email);
    const list = await request(server()).get("/api/v1/audit-logs").set(as(admin)).query({ module: "users" });
    expect(list.status).toBe(200);
    expect(list.body.meta.total).toBeGreaterThan(0);
    const verify = await request(server()).get("/api/v1/audit-logs/verify").set(as(admin));
    expect(verify.body.data.intact).toBe(true);
    expect(verify.body.data.checked).toBeGreaterThan(5);

    // Le déclencheur refuse la modification directe…
    await expect(prisma.$executeRawUnsafe(`UPDATE audit_logs SET summary = 'falsifié' WHERE tenant_id = '${fixture.tenantId}'`)).rejects.toThrow();
    await expect(prisma.$executeRawUnsafe(`DELETE FROM audit_logs WHERE tenant_id = '${fixture.tenantId}'`)).rejects.toThrow();

    // …et si quelqu'un le retire, la chaîne le voit.
    await prisma.$executeRawUnsafe(`ALTER TABLE audit_logs DISABLE TRIGGER audit_logs_append_only`);
    try {
      await prisma.$executeRawUnsafe(`UPDATE audit_logs SET summary = 'falsifié' WHERE id = (SELECT id FROM audit_logs WHERE tenant_id = '${fixture.tenantId}' ORDER BY sequence LIMIT 1)`);
      const report = await asSystem(() => verifyChain(fixture.tenantId));
      expect(report.intact).toBe(false);
      expect(report.brokenAt?.reason).toBe("HASH_MISMATCH");
    } finally {
      await prisma.$executeRawUnsafe(`ALTER TABLE audit_logs ENABLE TRIGGER audit_logs_append_only`);
    }
  });

  it("enregistre et relit les paramètres, en refusant une clé inconnue", async () => {
    const admin = await tokenFor(app, fixture.admin.email);
    const before = await request(server()).get("/api/v1/settings").set(as(admin));
    expect(before.body.data.values["stock.expiryWarningDays"]).toBe(90);
    const set = await request(server()).patch("/api/v1/settings").set(as(admin)).send({ values: { "stock.expiryWarningDays": 120, "pos.taxLabel": "TVA 19,25 %" } });
    expect(set.status).toBe(200);
    expect(set.body.data.values["stock.expiryWarningDays"]).toBe(120);
    const bad = await request(server()).patch("/api/v1/settings").set(as(admin)).send({ values: { "nope.key": 1 } });
    expect(bad.status).toBe(400);
    const range = await request(server()).patch("/api/v1/settings").set(as(admin)).send({ values: { "stock.expiryWarningDays": 9999 } });
    expect(range.status).toBe(400);
    const audit = await prisma.auditLog.findFirst({ where: { action: "CONFIG_CHANGE", tenantId: fixture.tenantId } });
    expect(audit?.summary).toContain("stock.expiryWarningDays");
  });

  it("gère la société et ses agences", async () => {
    const admin = await tokenFor(app, fixture.admin.email);
    const company = await request(server()).patch("/api/v1/company").set(as(admin)).send({ name: "Pharmacie Test SARL", city: "N'Djamena", currency: "XAF" });
    expect(company.status).toBe(200);
    expect(company.body.data.name).toBe("Pharmacie Test SARL");
    const branch = await request(server()).post("/api/v1/branches").set(as(admin)).send({ code: "moundou", name: "Agence de Moundou", city: "Moundou" });
    expect(branch.status).toBe(201);
    expect(branch.body.data.code).toBe("MOUNDOU");
    const dup = await request(server()).post("/api/v1/branches").set(as(admin)).send({ code: "MOUNDOU", name: "Doublon" });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe("DUPLICATE");
    const main = await request(server()).patch(`/api/v1/branches/${fixture.branchId}`).set(as(admin)).send({ status: "INACTIVE" });
    expect(main.status).toBe(409);
  });

  it("livre des notifications internes à l'utilisateur et les marque lues", async () => {
    const { NotificationsService } = await import("../../src/modules/notifications/notifications.service.js");
    const service = app.get(NotificationsService);
    const created = await service.notify(prisma, {
      tenantId: fixture.tenantId,
      permission: "stock.view",
      type: "LOW_STOCK",
      severity: "warning",
      title: "Stock faible : Paracétamol 500 mg",
      dedupKey: "low-stock:test:2026-09-16",
    });
    expect(created).toBeGreaterThan(0);
    const again = await service.notify(prisma, { tenantId: fixture.tenantId, permission: "stock.view", type: "LOW_STOCK", title: "doublon", dedupKey: "low-stock:test:2026-09-16" });
    expect(again).toBe(0);
    const token = await tokenFor(app, fixture.storekeeper.email);
    const list = await request(server()).get("/api/v1/notifications").set(as(token));
    expect(list.body.meta.total).toBe(1);
    const unread = await request(server()).get("/api/v1/notifications/unread-count").set(as(token));
    expect(unread.body.data.unread).toBe(1);
    await request(server()).post("/api/v1/notifications/read-all").set(as(token));
    const after = await request(server()).get("/api/v1/notifications/unread-count").set(as(token));
    expect(after.body.data.unread).toBe(0);
  });

  it("répond aux sondes de santé et de disponibilité", async () => {
    const health = await request(server()).get("/api/v1/health");
    expect(health.status).toBe(200);
    const ready = await request(server()).get("/api/v1/ready");
    expect(ready.status).toBe(200);
    expect(ready.body.data.extensions.missing).toEqual([]);
  });
});
