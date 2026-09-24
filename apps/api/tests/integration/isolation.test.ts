import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import { asSystem, asTenant, prisma as app_db, rlsEnforced } from "../../src/core/db.js";
import { owner, provisionTestTenant } from "../fixtures/company.js";
import { closeTestApp, hasDatabase, seedTestCompany, testApp, tokenFor, TEST_PASSWORD, type TestFixture } from "../fixtures/company.js";

const describeDb = hasDatabase ? describe : describe.skip;

/**
 * Isolation des pharmacies : la pharmacie B ne lit, n'écrit ni ne référence
 * jamais une ligne de la pharmacie A — ni par l'API, ni en SQL brut sur la
 * connexion applicative (RLS), ni par une clé étrangère (clés composites).
 */
describeDb("isolation des pharmacies : A contre B", () => {
  let app: INestApplication;
  let a: TestFixture;
  let tenantB: string;
  let adminA: string;
  let adminB: string;
  const ids: Record<string, string> = {};
  const server = () => app.getHttpServer();
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    app = await testApp();
    a = await seedTestCompany({ name: "Pharmacie A" });
    const b = await provisionTestTenant({ name: "Pharmacie B", adminEmail: "admin-b@test.local", plan: "PROFESSIONAL" });
    tenantB = b.tenantId;
    adminA = await tokenFor(app, a.admin.email);
    adminB = await tokenFor(app, "admin-b@test.local");

    const product = await request(server()).post("/api/v1/produits").set(as(adminA)).send({ name: "Doliprane A", internalCode: "DOL-1", salePrice: "1500.00" });
    expect(product.status).toBe(201);
    ids.productA = product.body.data.id;
    const customer = await request(server()).post("/api/v1/clients").set(as(adminA)).send({ name: "Patient de A", allergies: "Pénicilline" });
    expect(customer.status).toBe(201);
    ids.customerA = customer.body.data.id;
    ids.categoryA = (await owner.productCategory.findFirstOrThrow({ where: { tenantId: a.tenantId, code: "ANTIBIO" }, select: { id: true } })).id;
  });
  afterAll(closeTestApp);

  // ---------------------------------------------------------------------------
  // Par l'API
  // ---------------------------------------------------------------------------

  it("B ne voit pas les produits, clients, agences et utilisateurs de A (404, listes vides)", async () => {
    expect((await request(server()).get(`/api/v1/produits/${ids.productA}`).set(as(adminB))).status).toBe(404);
    expect((await request(server()).get(`/api/v1/clients/${ids.customerA}`).set(as(adminB))).status).toBe(404);
    expect((await request(server()).get(`/api/v1/branches/${a.branchId}`).set(as(adminB))).status).toBe(404);
    expect((await request(server()).get(`/api/v1/users/${a.pharmacist.id}`).set(as(adminB))).status).toBe(404);

    const products = await request(server()).get("/api/v1/produits").set(as(adminB));
    expect(products.body.meta.total).toBe(0);
    const search = await request(server()).get("/api/v1/produits/code-barres/DOL-1").set(as(adminB));
    expect(search.status).toBe(404);
    const users = await request(server()).get("/api/v1/users").set(as(adminB));
    expect(users.body.data.map((u: { email: string }) => u.email)).toEqual(["admin-b@test.local"]);
  });

  it("B ne modifie, ne supprime ni ne référence une ligne de A", async () => {
    expect((await request(server()).patch(`/api/v1/produits/${ids.productA}`).set(as(adminB)).send({ salePrice: "1.00" })).status).toBe(404);
    expect((await request(server()).delete(`/api/v1/produits/${ids.productA}`).set(as(adminB))).status).toBe(404);
    expect((await request(server()).post(`/api/v1/clients/${ids.customerA}/statut`).set(as(adminB)).send({ status: "BLOCKED", reason: "attaque" })).status).toBe(404);

    // Une catégorie de A passée à un produit de B : refusée, pas rattachée.
    const cross = await request(server()).post("/api/v1/produits").set(as(adminB)).send({ name: "Produit croisé", categoryId: ids.categoryA });
    expect([400, 404, 409]).toContain(cross.status);
    expect(await owner.product.count({ where: { tenantId: tenantB, categoryId: ids.categoryA } })).toBe(0);

    const untouched = await owner.product.findUniqueOrThrow({ where: { id: ids.productA }, select: { salePrice: true, deletedAt: true } });
    expect(untouched.salePrice.toString()).toBe("1500");
    expect(untouched.deletedAt).toBeNull();
  });

  it("les codes sont propres à chaque pharmacie ; le courriel de connexion est unique sur toute la plateforme", async () => {
    const same = await request(server()).post("/api/v1/produits").set(as(adminB)).send({ name: "Doliprane B", internalCode: "DOL-1" });
    expect(same.status).toBe(201);
    // La numérotation est séparée : chacune commence à 1.
    expect(same.body.data.code).toMatch(/0+1$/);

    const roleB = await owner.role.findFirstOrThrow({ where: { tenantId: tenantB, code: "CASHIER" }, select: { id: true } });
    const taken = await request(server()).post("/api/v1/users").set(as(adminB)).send({ fullName: "Usurpateur", email: a.pharmacist.email, password: TEST_PASSWORD, mustChangePassword: false, roleIds: [roleB.id] });
    expect(taken.status).toBe(409);
  });

  it("le journal d'audit, les paramètres et le tableau de bord restent propres à chaque pharmacie", async () => {
    const auditB = await request(server()).get("/api/v1/audit-logs").set(as(adminB)).query({ pageSize: 100 });
    expect(auditB.status).toBe(200);
    expect(auditB.body.data.every((row: { summary: string }) => !row.summary.includes("Doliprane A"))).toBe(true);

    await request(server()).patch("/api/v1/settings").set(as(adminA)).send({ values: { "stock.expiryWarningDays": 120 } });
    const settingsB = await request(server()).get("/api/v1/settings").set(as(adminB));
    expect(settingsB.body.data.values["stock.expiryWarningDays"]).toBe(90);

    const verifyA = await request(server()).get("/api/v1/audit-logs/verify").set(as(adminA));
    const verifyB = await request(server()).get("/api/v1/audit-logs/verify").set(as(adminB));
    expect(verifyA.body.data.intact).toBe(true);
    expect(verifyB.body.data.intact).toBe(true);
  });

  // ---------------------------------------------------------------------------
  // En SQL brut, sur la connexion applicative (rôle soumis à la RLS)
  // ---------------------------------------------------------------------------

  it("la connexion applicative est soumise à la RLS", async () => {
    expect(await rlsEnforced()).toBe(true);
  });

  it("sans contexte, la base ne renvoie rien et refuse d'écrire : l'oubli échoue fermé", async () => {
    expect(await app_db.product.count()).toBe(0);
    expect(await app_db.$queryRawUnsafe<unknown[]>("SELECT id FROM products")).toEqual([]);
    await expect(app_db.$executeRawUnsafe(`INSERT INTO units (id, tenant_id, code, name) VALUES (gen_random_uuid(), '${a.tenantId}', 'X1', 'Sans contexte')`)).rejects.toThrow();
  });

  it("dans le contexte de B, les lignes de A sont invisibles, inaltérables et non insérables", async () => {
    await asTenant(tenantB, async () => {
      const visible = await app_db.product.findMany({ select: { tenantId: true } });
      expect(visible.length).toBeGreaterThan(0);
      expect(visible.every((p) => p.tenantId === tenantB)).toBe(true);
      expect(await app_db.product.findUnique({ where: { id: ids.productA } })).toBeNull();

      // Un WHERE qui vise A ne touche rien.
      expect(await app_db.$executeRawUnsafe(`UPDATE products SET sale_price = 1 WHERE id = '${ids.productA}'`)).toBe(0);
      expect(await app_db.$executeRawUnsafe(`UPDATE customers SET allergies = NULL WHERE tenant_id = '${a.tenantId}'`)).toBe(0);
      expect(await app_db.$executeRawUnsafe(`DELETE FROM units WHERE tenant_id = '${a.tenantId}'`)).toBe(0);

      // Écrire une ligne au nom de A : refusé par la politique (WITH CHECK).
      await expect(app_db.$executeRawUnsafe(`INSERT INTO units (id, tenant_id, code, name) VALUES (gen_random_uuid(), '${a.tenantId}', 'PIRATE', 'Pirate')`)).rejects.toThrow();
      // Déplacer une ligne de B vers A : refusé aussi.
      await expect(app_db.$executeRawUnsafe(`UPDATE units SET tenant_id = '${a.tenantId}' WHERE tenant_id = '${tenantB}'`)).rejects.toThrow();
    });
    expect(await owner.unit.count({ where: { tenantId: a.tenantId, code: "PIRATE" } })).toBe(0);
    expect((await owner.customer.findUniqueOrThrow({ where: { id: ids.customerA }, select: { allergies: true } })).allergies).toBe("Pénicilline");
  });

  it("une clé étrangère composite interdit à B de référencer une ligne de A, même hors RLS", async () => {
    // Connexion propriétaire, sans RLS : seule la contrainte (tenant_id, category_id) → (tenant_id, id) protège.
    await expect(
      owner.product.create({ data: { tenantId: tenantB, code: "PRD-FK-1", name: "Croisé", categoryId: ids.categoryA } }),
    ).rejects.toThrow();
    const unitB = await owner.unit.findFirstOrThrow({ where: { tenantId: tenantB }, select: { id: true } });
    await expect(owner.$executeRawUnsafe(`UPDATE products SET unit_id = '${unitB.id}' WHERE id = '${ids.productA}'`)).rejects.toThrow();
  });

  it("le contexte plateforme voit les deux pharmacies, et seulement lui", async () => {
    const tenants = await asSystem(() => app_db.tenant.findMany({ where: { id: { in: [a.tenantId, tenantB] } }, select: { id: true } }));
    expect(tenants).toHaveLength(2);
    const fromB = await asTenant(tenantB, () => app_db.tenant.findMany({ select: { id: true } }));
    expect(fromB.map((t) => t.id)).toEqual([tenantB]);
    // Les tables de la plateforme ne s'ouvrent pas à une pharmacie.
    expect(await asTenant(tenantB, () => app_db.platformUser.count())).toBe(0);
    expect(await asTenant(tenantB, () => app_db.plan.count())).toBe(0);
  });

  it("une pharmacie lit sa licence mais ne peut pas se l'accorder", async () => {
    await asTenant(tenantB, async () => {
      const licenses = await app_db.license.findMany({ select: { tenantId: true } });
      expect(licenses.map((l) => l.tenantId)).toEqual([tenantB]);
      // Aucune politique d'écriture pour elle : la ligne lui est invisible en écriture.
      expect(await app_db.$executeRawUnsafe(`UPDATE licenses SET max_users = 9999 WHERE tenant_id = '${tenantB}'`)).toBe(0);
      // Son statut de plateforme est protégé : elle ne se réactive pas elle-même.
      await expect(app_db.$executeRawUnsafe(`UPDATE tenants SET status = 'ACTIVE', platform_notes = 'moi' WHERE id = '${tenantB}'`)).rejects.toThrow();
    });
    expect((await owner.license.findFirstOrThrow({ where: { tenantId: tenantB }, select: { maxUsers: true } })).maxUsers).not.toBe(9999);
  });
});
