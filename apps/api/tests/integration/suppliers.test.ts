import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import { verifyChain } from "../../src/core/audit.js";
import { asSystem } from "../../src/core/db.js";
import { owner as prisma } from "../fixtures/company.js";
import { closeTestApp, hasDatabase, seedTestCompany, testApp, tokenFor, type TestFixture } from "../fixtures/company.js";

const describeDb = hasDatabase ? describe : describe.skip;

describeDb("fournisseurs (§13)", () => {
  let app: INestApplication;
  let fixture: TestFixture;
  let procurement: string;
  let storekeeper: string;
  let cashier: string;
  let supplierId: string;
  const server = () => app.getHttpServer();
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    app = await testApp();
    fixture = await seedTestCompany();
    procurement = await tokenFor(app, fixture.manager.email);
    storekeeper = await tokenFor(app, fixture.storekeeper.email);
    cashier = await tokenFor(app, fixture.cashier.email);
  });
  afterAll(closeTestApp);

  it("refuse la création au magasinier et l'accorde au gérant, avec un numéro généré", async () => {
    const body = { name: "Pharma Import SARL", country: "Cameroun", city: "Douala", currency: "XAF", paymentTermDays: 45, email: "contact@pharma-import.cm", rating: 4 };
    const denied = await request(server()).post("/api/v1/fournisseurs").set(as(storekeeper)).send(body);
    expect(denied.status).toBe(403);

    const created = await request(server()).post("/api/v1/fournisseurs").set(as(procurement)).send(body);
    expect(created.status).toBe(201);
    expect(created.body.data.code).toMatch(/^FRN-\d{4}-0+1$/);
    expect(created.body.data.status).toBe("ACTIVE");
    expect(created.body.data.paymentTermDays).toBe(45);
    supplierId = created.body.data.id;

    const audit = await prisma.auditLog.findFirst({ where: { action: "CREATE", module: "suppliers", entityId: supplierId } });
    expect(audit?.summary).toContain("Pharma Import SARL");

    const second = await request(server()).post("/api/v1/fournisseurs").set(as(procurement)).send({ name: "Second Fournisseur" });
    expect(second.body.data.code).toMatch(/0+2$/);
  });

  it("rejette une devise inconnue et un contrat dont la fin précède le début", async () => {
    const currency = await request(server()).post("/api/v1/fournisseurs").set(as(procurement)).send({ name: "Devise Inconnue", currency: "GBP" });
    expect(currency.status).toBe(400);
    expect(currency.body.error.code).toBe("VALIDATION_ERROR");
    expect(currency.body.error.details.some((d: { path: string }) => d.path === "body.currency")).toBe(true);

    const dates = await request(server()).post("/api/v1/fournisseurs").set(as(procurement)).send({ name: "Dates Inversées", contractStart: "2026-06-01", contractEnd: "2026-01-01" });
    expect(dates.status).toBe(400);
  });

  it("liste, recherche et filtre ; modifie en auditant le diff", async () => {
    const list = await request(server()).get("/api/v1/fournisseurs").set(as(procurement)).query({ q: "pharma", country: "cameroun", currency: "XAF" });
    expect(list.status).toBe(200);
    expect(list.body.meta.total).toBe(1);
    expect(list.body.data[0].id).toBe(supplierId);

    const none = await request(server()).get("/api/v1/fournisseurs").set(as(procurement)).query({ status: "BLOCKED" });
    expect(none.body.meta.total).toBe(0);

    const updated = await request(server()).patch(`/api/v1/fournisseurs/${supplierId}`).set(as(procurement)).send({ paymentTermDays: 60, contractStart: "2026-01-01", contractEnd: "2026-12-31" });
    expect(updated.status).toBe(200);
    expect(updated.body.data.paymentTermDays).toBe(60);
    expect(updated.body.data.contractStart).toBe("2026-01-01");
    const audit = await prisma.auditLog.findFirst({ where: { action: "UPDATE", module: "suppliers", entityId: supplierId }, orderBy: { createdAt: "desc" } });
    expect(audit?.before).toMatchObject({ paymentTermDays: 45 });
    expect(audit?.after).toMatchObject({ paymentTermDays: 60, contractEnd: "2026-12-31" });
  });

  it("n'admet qu'un seul contact principal", async () => {
    const first = await request(server()).post(`/api/v1/fournisseurs/${supplierId}/contacts`).set(as(procurement)).send({ name: "Alice Ndong", role: "Commerciale", isPrimary: true });
    expect(first.status).toBe(201);
    expect(first.body.data.isPrimary).toBe(true);

    const second = await request(server()).post(`/api/v1/fournisseurs/${supplierId}/contacts`).set(as(procurement)).send({ name: "Bruno Mbala", email: "bruno@pharma-import.cm", isPrimary: true });
    expect(second.status).toBe(201);

    const contacts = await request(server()).get(`/api/v1/fournisseurs/${supplierId}/contacts`).set(as(procurement));
    expect(contacts.body.data.filter((c: { isPrimary: boolean }) => c.isPrimary)).toHaveLength(1);
    expect(contacts.body.data[0].name).toBe("Bruno Mbala");

    const promote = await request(server()).patch(`/api/v1/fournisseurs/${supplierId}/contacts/${first.body.data.id}`).set(as(procurement)).send({ isPrimary: true });
    expect(promote.status).toBe(200);
    const after = await prisma.supplierContact.findMany({ where: { supplierId, isPrimary: true } });
    expect(after).toHaveLength(1);
    expect(after[0]?.id).toBe(first.body.data.id);

    const removed = await request(server()).delete(`/api/v1/fournisseurs/${supplierId}/contacts/${second.body.data.id}`).set(as(procurement));
    expect(removed.status).toBe(200);
    expect(await prisma.auditLog.count({ where: { module: "suppliers", entityType: "supplier_contact" } })).toBe(4);
  });

  it("ajoute un document avec fichier PDF et signale celui qui est expiré", async () => {
    const pdf = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF");
    const expired = await request(server())
      .post(`/api/v1/fournisseurs/${supplierId}/documents`)
      .set(as(procurement))
      .field("type", "LICENSE")
      .field("title", "Licence d'importation 2024")
      .field("issuedAt", "2024-01-01")
      .field("expiresAt", "2024-12-31")
      .field("reference", "")
      .attach("file", pdf, "licence.pdf");
    expect(expired.status).toBe(201);
    expect(expired.body.data.expired).toBe(true);
    expect(expired.body.data.fileUrl).toMatch(/^\/api\/v1\/files\/suppliers\/[a-f0-9-]{36}\.pdf$/);
    expect(expired.body.data.reference).toBeNull();

    // Un document fournisseur n'a pas de lien public : seule la route authentifiée le sert.
    const fileUrl: string = expired.body.data.fileUrl;
    expect((await request(server()).get(fileUrl)).status).toBe(404);
    const filePath = `/api/v1/fournisseurs/${supplierId}/documents/${expired.body.data.id}/fichier`;
    expect((await request(server()).get(filePath)).status).toBe(401);
    const served = await request(server()).get(filePath).set(as(procurement));
    expect(served.status).toBe(200);
    expect(served.headers["content-type"]).toContain("application/pdf");
    expect(served.headers["x-content-type-options"]).toBe("nosniff");
    expect(served.headers["content-security-policy"]).toContain("sandbox");
    expect((await request(server()).get(`/api/v1/fournisseurs/${supplierId}/documents/00000000-0000-7000-8000-000000000000/fichier`).set(as(procurement))).status).toBe(404);

    const nextYear = new Date(Date.now() + 400 * 86_400_000).toISOString().slice(0, 10);
    const valid = await request(server()).post(`/api/v1/fournisseurs/${supplierId}/documents`).set(as(procurement)).send({ type: "CONTRACT", title: "Contrat cadre", expiresAt: nextYear });
    expect(valid.status).toBe(201);
    expect(valid.body.data.expired).toBe(false);
    expect(valid.body.data.fileUrl).toBeNull();

    const badType = await request(server()).post(`/api/v1/fournisseurs/${supplierId}/documents`).set(as(procurement)).field("type", "OTHER").field("title", "Script").attach("file", Buffer.from("<html><script>alert(1)</script></html>"), "x.html");
    expect(badType.status).toBe(400);

    const list = await request(server()).get(`/api/v1/fournisseurs/${supplierId}/documents`).set(as(procurement));
    expect(list.body.data).toHaveLength(2);
    expect(list.body.data.map((d: { expired: boolean }) => d.expired)).toEqual([true, false]);

    const detail = await request(server()).get(`/api/v1/fournisseurs/${supplierId}`).set(as(procurement));
    expect(detail.body.data.documents).toHaveLength(2);
    expect(detail.body.data.contacts).toHaveLength(1);
  });

  it("exige un motif pour réactiver un fournisseur bloqué, et l'audite", async () => {
    const blocked = await request(server()).post(`/api/v1/fournisseurs/${supplierId}/statut`).set(as(procurement)).send({ status: "BLOCKED", reason: "Litige qualité" });
    expect(blocked.status).toBe(200);
    expect(blocked.body.data.status).toBe("BLOCKED");

    const refused = await request(server()).post(`/api/v1/fournisseurs/${supplierId}/statut`).set(as(procurement)).send({ status: "ACTIVE" });
    expect(refused.status).toBe(409);
    expect(refused.body.error.messageKey).toBe("suppliers.errors.unblockReasonRequired");
    expect((await prisma.supplier.findUniqueOrThrow({ where: { id: supplierId } })).status).toBe("BLOCKED");

    const reactivated = await request(server()).post(`/api/v1/fournisseurs/${supplierId}/statut`).set(as(procurement)).send({ status: "ACTIVE", reason: "Litige résolu, audit fournisseur conforme" });
    expect(reactivated.status).toBe(200);
    expect(reactivated.body.data.status).toBe("ACTIVE");
    const audit = await prisma.auditLog.findFirst({ where: { action: "STATUS_CHANGE", module: "suppliers", entityId: supplierId }, orderBy: { createdAt: "desc" } });
    expect(audit?.summary).toContain("BLOCKED → ACTIVE");
    expect(audit?.summary).toContain("Litige résolu");
  });

  it("renvoie l'historique : lots reçus, sans achat ni paiement", async () => {
    const product = await prisma.product.create({ data: { tenantId: fixture.tenantId, code: "PRD-2026-000001", name: "Paracétamol 500 mg" } });
    await prisma.inventoryBatch.create({
      data: { tenantId: fixture.tenantId, productId: product.id, supplierId, batchNumber: "LOT-2026-A", expiresAt: new Date("2028-03-31"), receivedQuantity: "1500.000", unitCost: "125.50", status: "QUARANTINE" },
    });
    const history = await request(server()).get(`/api/v1/fournisseurs/${supplierId}/historique`).set(as(procurement));
    expect(history.status).toBe(200);
    expect(history.body.data.purchases).toEqual([]);
    expect(history.body.data.payments).toEqual([]);
    expect(history.body.data.batches).toHaveLength(1);
    expect(history.body.data.batches[0]).toMatchObject({ batchNumber: "LOT-2026-A", expiresAt: "2028-03-31", receivedQuantity: "1500", unitCost: "125.5", status: "QUARANTINE", product: { name: "Paracétamol 500 mg" } });
  });

  it("exporte en CSV et en XLSX, en auditant", async () => {
    const csv = await request(server()).get("/api/v1/fournisseurs/export").set(as(procurement)).query({ format: "csv" });
    expect(csv.status).toBe(200);
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.headers["content-disposition"]).toContain("fournisseurs-");
    expect(csv.text).toContain("Pharma Import SARL");
    expect(csv.text).toContain("Second Fournisseur");

    const xlsx = await request(server()).get("/api/v1/fournisseurs/export").set(as(procurement)).query({ format: "xlsx", q: "second" }).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => cb(null, Buffer.concat(chunks)));
    });
    expect(xlsx.status).toBe(200);
    expect(xlsx.headers["content-type"]).toContain("spreadsheetml");
    expect((xlsx.body as Buffer).subarray(0, 2).toString("latin1")).toBe("PK");

    const denied = await request(server()).get("/api/v1/fournisseurs/export").set(as(cashier));
    expect(denied.status).toBe(403);
    expect(await prisma.auditLog.count({ where: { action: "EXPORT", module: "suppliers" } })).toBe(2);
  });

  it("archive un fournisseur : il disparaît des listes et la chaîne d'audit reste intacte", async () => {
    const removed = await request(server()).delete(`/api/v1/fournisseurs/${supplierId}`).set(as(procurement));
    expect(removed.status).toBe(200);
    const gone = await request(server()).get(`/api/v1/fournisseurs/${supplierId}`).set(as(procurement));
    expect(gone.status).toBe(404);
    const list = await request(server()).get("/api/v1/fournisseurs").set(as(procurement));
    expect(list.body.meta.total).toBe(1);
    const row = await prisma.supplier.findUniqueOrThrow({ where: { id: supplierId } });
    expect(row.deletedAt).not.toBeNull();

    const chain = await asSystem(() => verifyChain(fixture.tenantId));
    expect(chain.intact).toBe(true);
    expect(chain.checked).toBeGreaterThan(10);
  });
});
