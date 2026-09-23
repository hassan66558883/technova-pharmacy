import { generate as generateTotp } from "otplib";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import { prisma } from "../../src/core/db.js";
import { closeTestApp, hasDatabase, seedTestCompany, testApp, tokenFor, type TestFixture } from "../fixtures/company.js";

const describeDb = hasDatabase ? describe : describe.skip;
if (!hasDatabase) console.warn("\n  TEST_DATABASE_URL non défini — tests d'intégration ignorés.\n");

describeDb("authentification", () => {
  let app: INestApplication;
  let fixture: TestFixture;

  beforeAll(async () => {
    app = await testApp();
    fixture = await seedTestCompany();
  });
  afterAll(closeTestApp);

  const server = () => app.getHttpServer();

  it("connecte un utilisateur et renvoie ses permissions effectives", async () => {
    const response = await request(server()).post("/api/v1/auth/login").send({ email: fixture.salesRep.email, password: fixture.password });
    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.data.accessToken).toBeTruthy();
    expect(response.body.data.user.permissions).toContain("customers.create");
    expect(response.body.data.user.permissions).not.toContain("users.create");
    expect(response.body.data.user.language).toBe("fr");
    expect(JSON.stringify(response.body)).not.toContain("refreshToken");
    expect(response.headers["set-cookie"]?.[0]).toMatch(/medpharma_rt=/);
    expect(response.headers["set-cookie"]?.[0]).toMatch(/HttpOnly/i);
  });

  it("répond de façon identique pour un mauvais mot de passe et un compte inconnu", async () => {
    const wrong = await request(server()).post("/api/v1/auth/login").send({ email: fixture.salesRep.email, password: "Wrong@Password1" });
    const unknown = await request(server()).post("/api/v1/auth/login").send({ email: "personne@medpharma.local", password: "Wrong@Password1" });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(unknown.body.error.message).toBe(wrong.body.error.message);
    expect(unknown.body.error.code).toBe("INVALID_CREDENTIALS");
    expect(unknown.body.error.messageKey).toBe("errors.invalidCredentials");
  });

  it("verrouille un compte après le nombre configuré d'échecs", async () => {
    const email = fixture.lockable.email;
    for (let i = 0; i < 4; i++) await request(server()).post("/api/v1/auth/login").send({ email, password: "Wrong@Password1" });
    const fifth = await request(server()).post("/api/v1/auth/login").send({ email, password: "Wrong@Password1" });
    expect(fifth.status).toBe(401);
    expect(fifth.body.error.code).toBe("ACCOUNT_LOCKED");
    const correct = await request(server()).post("/api/v1/auth/login").send({ email, password: fixture.password });
    expect(correct.body.error.code).toBe("ACCOUNT_LOCKED");
    const locked = await prisma.user.findUnique({ where: { email } });
    expect(locked?.lockedUntil).toBeTruthy();
    const audit = await prisma.auditLog.findFirst({ where: { action: "ACCOUNT_LOCKED", entityId: fixture.lockable.id } });
    expect(audit).toBeTruthy();
  });

  it("tourne le jeton de rafraîchissement à chaque usage", async () => {
    const agent = request.agent(server());
    const login = await agent.post("/api/v1/auth/login").send({ email: fixture.driver.email, password: fixture.password });
    expect(login.headers["set-cookie"]).toBeTruthy();
    const rotated = await agent.post("/api/v1/auth/refresh").send({});
    expect(rotated.status).toBe(200);
    expect(rotated.body.data.accessToken).toBeTruthy();
    expect(rotated.headers["set-cookie"]?.[0]).not.toBe(login.headers["set-cookie"]?.[0]);
  });

  it("révoque toute la famille quand un jeton est rejoué hors de la fenêtre de grâce", async () => {
    const agent = request.agent(server());
    const login = await agent.post("/api/v1/auth/login").send({ email: fixture.accountant.email, password: fixture.password });
    const firstCookie = login.headers["set-cookie"] as string[];
    await agent.post("/api/v1/auth/refresh").send({});
    // Force la rotation dans le passé, au-delà de la grâce.
    await prisma.refreshToken.updateMany({
      where: { userId: fixture.accountant.id, revokedReason: "rotated" },
      data: { revokedAt: new Date(Date.now() - 60_000) },
    });
    const replay = await request(server()).post("/api/v1/auth/refresh").set("Cookie", firstCookie).send({});
    expect(replay.status).toBe(401);
    const legit = await agent.post("/api/v1/auth/refresh").send({});
    expect(legit.status).toBe(401);
    const audit = await prisma.auditLog.findFirst({ where: { action: "TOKEN_REUSE_DETECTED", userId: fixture.accountant.id } });
    expect(audit).toBeTruthy();
  });

  it("refuse les routes protégées sans jeton et avec un jeton invalide", async () => {
    const none = await request(server()).get("/api/v1/auth/me");
    expect(none.status).toBe(401);
    const bad = await request(server()).get("/api/v1/auth/me").set("Authorization", "Bearer not-a-token");
    expect(bad.status).toBe(401);
    expect(bad.body.error.code).toBe("TOKEN_INVALID");
  });

  it("change le mot de passe, révoque les autres sessions, puis refuse l'ancien", async () => {
    const token = await tokenFor(app, fixture.logistics.email);
    const change = await request(server())
      .post("/api/v1/auth/change-password")
      .set("Authorization", `Bearer ${token}`)
      .send({ currentPassword: fixture.password, newPassword: "Nouveau@Passe123" });
    expect(change.status).toBe(200);
    const old = await request(server()).post("/api/v1/auth/login").send({ email: fixture.logistics.email, password: fixture.password });
    expect(old.status).toBe(401);
    const fresh = await request(server()).post("/api/v1/auth/login").send({ email: fixture.logistics.email, password: "Nouveau@Passe123" });
    expect(fresh.status).toBe(200);
  });

  it("enregistre la langue dans le profil et la renvoie sur /me", async () => {
    const token = await tokenFor(app, fixture.compliance.email);
    const set = await request(server()).post("/api/v1/auth/preferences").set("Authorization", `Bearer ${token}`).send({ language: "ar" });
    expect(set.status).toBe(200);
    const me = await request(server()).get("/api/v1/auth/me").set("Authorization", `Bearer ${token}`);
    expect(me.body.data.language).toBe("ar");
    const bad = await request(server()).post("/api/v1/auth/preferences").set("Authorization", `Bearer ${token}`).send({ language: "en" });
    expect(bad.status).toBe(400);
  });

  it("réinitialise un mot de passe oublié par jeton, une seule fois", async () => {
    const forgot = await request(server()).post("/api/v1/auth/forgot-password").send({ email: fixture.warehouse.email });
    expect(forgot.status).toBe(200);
    const token = forgot.body.data?.token as string;
    expect(token).toBeTruthy();
    const unknown = await request(server()).post("/api/v1/auth/forgot-password").send({ email: "inconnu@medpharma.local" });
    expect(unknown.body.message).toBe(forgot.body.message);
    const reset = await request(server()).post("/api/v1/auth/reset-password").send({ token, newPassword: "Reinit@Passe123" });
    expect(reset.status).toBe(200);
    const again = await request(server()).post("/api/v1/auth/reset-password").send({ token, newPassword: "Autre@Passe123" });
    expect(again.status).toBe(401);
    const login = await request(server()).post("/api/v1/auth/login").send({ email: fixture.warehouse.email, password: "Reinit@Passe123" });
    expect(login.status).toBe(200);
  });

  describe("authentification à deux facteurs", () => {
    it("enrôle, exige puis vérifie un code TOTP, et accepte un code de secours une seule fois", async () => {
      const token = await tokenFor(app, fixture.procurement.email);
      const enrol = await request(server()).post("/api/v1/auth/mfa/enrol").set("Authorization", `Bearer ${token}`);
      expect(enrol.status).toBe(200);
      expect(enrol.body.data.qrDataUrl).toMatch(/^data:image\/png/);
      const secret = enrol.body.data.secret as string;

      const wrong = await request(server()).post("/api/v1/auth/mfa/enable").set("Authorization", `Bearer ${token}`).send({ code: "000000" });
      expect(wrong.status).toBe(401);

      const enable = await request(server()).post("/api/v1/auth/mfa/enable").set("Authorization", `Bearer ${token}`).send({ code: await generateTotp({ secret }) });
      expect(enable.status).toBe(200);
      const backupCodes = enable.body.data.backupCodes as string[];
      expect(backupCodes).toHaveLength(10);

      // Le mot de passe seul ne suffit plus.
      const login = await request(server()).post("/api/v1/auth/login").send({ email: fixture.procurement.email, password: fixture.password });
      expect(login.status).toBe(200);
      expect(login.body.data.mfaRequired).toBe(true);
      expect(login.body.data.accessToken).toBeUndefined();
      const challengeToken = login.body.data.challengeToken as string;

      const badCode = await request(server()).post("/api/v1/auth/mfa/verify").send({ challengeToken, code: "123456" });
      expect(badCode.status).toBe(401);
      expect(badCode.body.error.code).toBe("MFA_INVALID");

      // Le code TOTP courant a déjà servi à l'activation : on utilise un code de secours.
      const backup = await request(server()).post("/api/v1/auth/mfa/verify").send({ challengeToken, code: backupCodes[0] });
      expect(backup.status).toBe(200);
      expect(backup.body.data.user.mfaEnabled).toBe(true);

      const login2 = await request(server()).post("/api/v1/auth/login").send({ email: fixture.procurement.email, password: fixture.password });
      const reuse = await request(server()).post("/api/v1/auth/mfa/verify").send({ challengeToken: login2.body.data.challengeToken, code: backupCodes[0] });
      expect(reuse.status).toBe(401);

      const audit = await prisma.auditLog.findFirst({ where: { action: "MFA_ENABLED", entityId: fixture.procurement.id } });
      expect(audit).toBeTruthy();
    });

    it("permet à un administrateur de réinitialiser le second facteur d'un collaborateur", async () => {
      const admin = await tokenFor(app, fixture.admin.email);
      const reset = await request(server()).post(`/api/v1/users/${fixture.procurement.id}/reset-mfa`).set("Authorization", `Bearer ${admin}`);
      expect(reset.status).toBe(200);
      const login = await request(server()).post("/api/v1/auth/login").send({ email: fixture.procurement.email, password: fixture.password });
      expect(login.body.data.accessToken).toBeTruthy();
    });
  });
});
