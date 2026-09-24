import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeTestApp, hasDatabase, owner as prisma, seedTestCompany, testApp, tokenFor, type TestFixture } from "../fixtures/company.js";

const describeDb = hasDatabase ? describe : describe.skip;

/**
 * La politique de compte de la pharmacie : 2FA exigée pour ses administrateurs
 * (tout est refusé sauf ce qui permet de l'activer) et délai d'inactivité
 * transmis au client.
 */
describeDb("politique de compte : 2FA des administrateurs, inactivité", () => {
  let app: INestApplication;
  let fixture: TestFixture;
  let admin: string;
  let manager: string;
  const server = () => app.getHttpServer();
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    fixture = await seedTestCompany();
    app = await testApp();
    admin = await tokenFor(app, fixture.admin.email);
    manager = await tokenFor(app, fixture.manager.email);
  }, 120_000);

  afterAll(async () => {
    await closeTestApp();
  });

  it("par défaut, pas d'exigence, et le délai d'inactivité par défaut est transmis", async () => {
    const me = await request(server()).get("/api/v1/auth/me").set(as(admin));
    expect(me.body.data.mfaSetupRequired).toBe(false);
    expect(me.body.data.idleTimeoutMinutes).toBe(30);
  });

  it("2FA exigée : l'administrateur sans 2FA n'atteint que son identité et l'activation", async () => {
    const set = await request(server()).patch("/api/v1/settings").set(as(admin)).send({ values: { "security.mfaRequiredForAdmins": true, "security.sessionIdleMinutes": 10 } });
    expect(set.status).toBe(200);

    const blocked = await request(server()).get("/api/v1/produits").set(as(admin));
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe("MFA_REQUIRED");
    expect(blocked.body.error.messageKey).toBe("errors.mfaSetupRequired");

    const me = await request(server()).get("/api/v1/auth/me").set(as(admin));
    expect(me.status).toBe(200);
    expect(me.body.data.mfaSetupRequired).toBe(true);
    expect(me.body.data.idleTimeoutMinutes).toBe(10);

    const enrol = await request(server()).post("/api/v1/auth/mfa/enrol").set(as(admin));
    expect(enrol.status).toBe(200);
    expect(enrol.body.data.secret).toBeTruthy();
  });

  it("l'exigence ne vise que les administrateurs", async () => {
    const response = await request(server()).get("/api/v1/produits").set(as(manager));
    expect(response.status).toBe(200);
  });

  it("levée l'exigence, l'administrateur retrouve tout", async () => {
    await prisma.setting.deleteMany({ where: { tenantId: fixture.tenantId, key: "security.mfaRequiredForAdmins" } });
    const response = await request(server()).get("/api/v1/produits").set(as(admin));
    expect(response.status).toBe(200);
  });
});
