import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeTestApp, hasDatabase, owner as prisma, seedTestCompany, testApp, tokenFor, type TestFixture } from "../fixtures/company.js";

const describeDb = hasDatabase ? describe : describe.skip;

/**
 * Clés d'API : montrées une fois, conservées hachées, en lecture seule, dans
 * les portées choisies, jamais sur la gestion des accès, révocables.
 */
describeDb("clés d'API : création, portées, lecture seule, révocation", () => {
  let app: INestApplication;
  let fixture: TestFixture;
  let admin: string;
  let manager: string;
  let key = "";
  let keyId = "";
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

  it("refuse les portées d'écriture et de gestion des accès", async () => {
    for (const scopes of [["products.create"], ["users.view"], ["api_keys.view"], ["inconnu.view"]]) {
      const response = await request(server()).post("/api/v1/cles-api").set(as(admin)).send({ name: "Boutique", scopes });
      expect([400, 409]).toContain(response.status);
    }
  });

  it("le gérant ne gère pas les clés", async () => {
    const response = await request(server()).post("/api/v1/cles-api").set(as(manager)).send({ name: "Boutique", scopes: ["products.view"] });
    expect(response.status).toBe(403);
  });

  it("crée une clé montrée une seule fois et conservée hachée", async () => {
    const response = await request(server()).post("/api/v1/cles-api").set(as(admin)).send({ name: "Boutique en ligne", scopes: ["products.view", "stock.view"] });
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    key = response.body.data.key;
    keyId = response.body.data.id;
    expect(key).toMatch(/^tvp_/);
    const stored = await prisma.apiKey.findUniqueOrThrow({ where: { id: keyId } });
    expect(stored.keyHash).not.toContain(key);
    const list = await request(server()).get("/api/v1/cles-api").set(as(admin));
    expect(list.body.data[0].prefix).toBe(key.slice(0, 12));
    expect(JSON.stringify(list.body)).not.toContain(key);
  });

  it("la clé lit dans ses portées, et seulement en lecture", async () => {
    expect((await request(server()).get("/api/v1/produits").set("X-API-Key", key)).status).toBe(200);
    expect((await request(server()).get("/api/v1/clients").set("X-API-Key", key)).status).toBe(403);
    expect((await request(server()).post("/api/v1/produits").set("X-API-Key", key).send({ name: "X" })).status).toBe(403);
    const used = await prisma.apiKey.findUniqueOrThrow({ where: { id: keyId } });
    expect(used.lastUsedAt).not.toBeNull();
  });

  it("révoquée, la clé n'ouvre plus rien", async () => {
    const revoked = await request(server()).delete(`/api/v1/cles-api/${keyId}`).set(as(admin));
    expect(revoked.status).toBe(200);
    expect(revoked.body.data.status).toBe("REVOKED");
    expect((await request(server()).get("/api/v1/produits").set("X-API-Key", key)).status).toBe(401);
  });
});
