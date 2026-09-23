import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import { prisma } from "../../src/core/db.js";
import { closeTestApp, hasDatabase, seedTestCompany, testApp, tokenFor, type TestFixture } from "../fixtures/company.js";

const describeDb = hasDatabase ? describe : describe.skip;

describeDb("clients : fiche, conditions, contacts, adresses, portail", () => {
  let app: INestApplication;
  let fixture: TestFixture;
  let admin: string;
  let salesManager: string;
  let salesRep: string;
  const server = () => app.getHttpServer();
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  const pharmacy = (overrides: Record<string, unknown> = {}) => ({
    name: "Pharmacie du Centre",
    customerType: "PHARMACY",
    phone: "+235 66 00 00 01",
    city: "N'Djamena",
    creditLimit: "500000.00",
    paymentTermDays: 30,
    discountPercent: "2.50",
    allowCredit: true,
    ...overrides,
  });

  beforeAll(async () => {
    app = await testApp();
    fixture = await seedTestCompany();
    admin = await tokenFor(app, fixture.admin.email);
    salesManager = await tokenFor(app, fixture.salesManager.email);
    salesRep = await tokenFor(app, fixture.salesRep.email);
  });
  afterAll(closeTestApp);

  it("crée un client avec un numéro généré MED-CLI-… et l'audite", async () => {
    const response = await request(server()).post("/api/v1/clients").set(as(admin)).send(pharmacy());
    expect(response.status).toBe(201);
    const customer = response.body.data;
    expect(customer.code).toMatch(/^MED-CLI-\d{4}-\d{6}$/);
    expect(customer.creditLimit).toBe("500000.00");
    expect(customer.discountPercent).toBe("2.50");
    expect(customer.status).toBe("ACTIVE");

    const audit = await prisma.auditLog.findFirst({ where: { module: "customers", action: "CREATE", entityId: customer.id } });
    expect(audit?.summary).toContain(customer.code);

    const second = await request(server()).post("/api/v1/clients").set(as(admin)).send(pharmacy({ name: "Clinique Espoir", customerType: "CLINIC" }));
    expect(second.body.data.code).not.toBe(customer.code);
  });

  it("refuse un type de client inconnu et une limite de crédit négative", async () => {
    const badType = await request(server()).post("/api/v1/clients").set(as(admin)).send(pharmacy({ customerType: "GARAGE" }));
    expect(badType.status).toBe(400);
    expect(badType.body.error.code).toBe("VALIDATION_ERROR");
    expect(badType.body.error.details.some((d: { path: string }) => d.path === "body.customerType")).toBe(true);

    const negative = await request(server()).post("/api/v1/clients").set(as(admin)).send(pharmacy({ creditLimit: "-10.00" }));
    expect(negative.status).toBe(400);
    expect(negative.body.error.details.some((d: { path: string }) => d.path === "body.creditLimit")).toBe(true);
  });

  it("liste avec recherche et filtres, renvoie solde et historique", async () => {
    const list = await request(server()).get("/api/v1/clients").set(as(admin)).query({ q: "centre", customerType: "PHARMACY" });
    expect(list.status).toBe(200);
    expect(list.body.meta.total).toBe(1);
    const id = list.body.data[0].id as string;

    const balance = await request(server()).get(`/api/v1/clients/${id}/solde`).set(as(admin));
    expect(balance.status).toBe(200);
    expect(balance.body.data).toMatchObject({ creditLimit: "500000.00", balance: "0.00", overdue: "0.00", available: "500000.00" });

    const history = await request(server()).get(`/api/v1/clients/${id}/historique`).set(as(admin));
    expect(history.body.data).toEqual({ orders: [], invoices: [], creditNotes: [], returns: [], payments: [] });

    const patched = await request(server()).patch(`/api/v1/clients/${id}`).set(as(admin)).send({ creditLimit: "750000.00", legalName: "SARL Pharmacie du Centre" });
    expect(patched.status).toBe(200);
    expect(patched.body.data.creditLimit).toBe("750000.00");
    const audit = await prisma.auditLog.findFirst({ where: { module: "customers", action: "UPDATE", entityId: id } });
    expect(JSON.stringify(audit?.after)).toContain("750000.00");
  });

  it("n'admet qu'une seule adresse de livraison par défaut", async () => {
    const created = await request(server()).post("/api/v1/clients").set(as(admin)).send(pharmacy({ name: "Hôpital Général", customerType: "HOSPITAL" }));
    const id = created.body.data.id as string;

    const first = await request(server()).post(`/api/v1/clients/${id}/adresses`).set(as(admin)).send({ label: "Siège", address: "Avenue Charles de Gaulle", city: "N'Djamena" });
    expect(first.status).toBe(201);
    expect(first.body.data.isDefault).toBe(true); // la première adresse est par défaut d'office

    const second = await request(server())
      .post(`/api/v1/clients/${id}/adresses`)
      .set(as(admin))
      .send({ label: "Annexe", address: "Rue 3000", city: "Moundou", isDefault: true, latitude: 8.5667, longitude: 16.0833 });
    expect(second.status).toBe(201);
    expect(second.body.data.isDefault).toBe(true);
    expect(second.body.data.latitude).toBe("8.5667");

    const addresses = await request(server()).get(`/api/v1/clients/${id}/adresses`).set(as(admin));
    expect(addresses.body.data.filter((a: { isDefault: boolean }) => a.isDefault)).toHaveLength(1);
    expect(addresses.body.data[0].label).toBe("Annexe");

    const back = await request(server()).patch(`/api/v1/clients/${id}/adresses/${first.body.data.id}`).set(as(admin)).send({ isDefault: true });
    expect(back.status).toBe(200);
    const defaults = await prisma.customerAddress.count({ where: { customerId: id, isDefault: true } });
    expect(defaults).toBe(1);

    const contact = await request(server()).post(`/api/v1/clients/${id}/contacts`).set(as(admin)).send({ name: "Dr Mahamat", role: "Pharmacien", isPrimary: true });
    expect(contact.status).toBe(201);
    const removed = await request(server()).delete(`/api/v1/clients/${id}/contacts/${contact.body.data.id}`).set(as(admin));
    expect(removed.status).toBe(200);
    const contactAudit = await prisma.auditLog.count({ where: { module: "customers", entityType: "customer_contact", entityId: contact.body.data.id } });
    expect(contactAudit).toBe(2);
  });

  it("exige un motif pour bloquer, et la permission d'approbation pour débloquer", async () => {
    const created = await request(server()).post("/api/v1/clients").set(as(admin)).send(pharmacy({ name: "Dépôt Bloqué" }));
    const id = created.body.data.id as string;

    const noReason = await request(server()).post(`/api/v1/clients/${id}/statut`).set(as(admin)).send({ status: "BLOCKED" });
    expect(noReason.status).toBe(409);
    expect(noReason.body.error.messageKey).toBe("customers.errors.reasonRequired");

    const blocked = await request(server()).post(`/api/v1/clients/${id}/statut`).set(as(admin)).send({ status: "BLOCKED", reason: "Impayés supérieurs à 90 jours" });
    expect(blocked.status).toBe(200);
    expect(blocked.body.data.status).toBe("BLOCKED");

    // Le commercial n'a pas customers.approve : il ne peut pas lever le blocage.
    const repUnblock = await request(server()).post(`/api/v1/clients/${id}/statut`).set(as(salesRep)).send({ status: "ACTIVE", reason: "Régularisé" });
    expect([403, 404]).toContain(repUnblock.status);

    const unblockNoReason = await request(server()).post(`/api/v1/clients/${id}/statut`).set(as(salesManager)).send({ status: "ACTIVE" });
    expect(unblockNoReason.status).toBe(409);

    const unblocked = await request(server()).post(`/api/v1/clients/${id}/statut`).set(as(salesManager)).send({ status: "ACTIVE", reason: "Régularisé" });
    expect(unblocked.status).toBe(200);
    const audits = await prisma.auditLog.findMany({ where: { module: "customers", action: "STATUS_CHANGE", entityId: id }, orderBy: { sequence: "asc" } });
    expect(audits).toHaveLength(2);
    expect(audits[1]?.summary).toContain("Régularisé");
  });

  it("ne montre à un commercial que les clients de son portefeuille", async () => {
    const mine = await request(server()).post("/api/v1/clients").set(as(salesRep)).send(pharmacy({ name: "Pharmacie du Commercial" }));
    expect(mine.status).toBe(201);
    expect(mine.body.data.salesRepId).toBe(fixture.salesRep.id); // affecté à lui-même d'office

    const other = await request(server()).post("/api/v1/clients").set(as(salesRep)).send(pharmacy({ name: "Autre", salesRepId: fixture.salesManager.id }));
    expect(other.status).toBe(403);

    const seen = await request(server()).get("/api/v1/clients").set(as(salesRep));
    expect(seen.status).toBe(200);
    expect(seen.body.data.map((c: { name: string }) => c.name)).toEqual(["Pharmacie du Commercial"]);

    const all = await request(server()).get("/api/v1/clients").set(as(salesManager));
    expect(all.body.meta.total).toBeGreaterThan(1);

    const foreign = all.body.data.find((c: { name: string }) => c.name === "Pharmacie du Centre");
    const hidden = await request(server()).get(`/api/v1/clients/${foreign.id}`).set(as(salesRep));
    expect(hidden.status).toBe(404);

    const filtered = await request(server()).get("/api/v1/clients").set(as(salesManager)).query({ salesRepId: fixture.salesRep.id });
    expect(filtered.body.meta.total).toBe(1);
  });

  it("crée un compte portail qui se connecte, porte customerId et n'a aucune permission interne", async () => {
    const list = await request(server()).get("/api/v1/clients").set(as(admin)).query({ q: "Clinique" });
    const id = list.body.data[0].id as string;

    const forbidden = await request(server()).post(`/api/v1/clients/${id}/utilisateur-portail`).set(as(salesRep)).send({ fullName: "Portail", email: "portail@clinique.td", password: "Portail@Passe1" });
    expect(forbidden.status).toBe(403);

    const created = await request(server())
      .post(`/api/v1/clients/${id}/utilisateur-portail`)
      .set(as(salesManager))
      .send({ fullName: "Compte Clinique", email: "portail@clinique.td", password: "Portail@Passe1" });
    expect(created.status).toBe(201);
    expect(created.body.data.customerId).toBe(id);
    expect(created.body.data.mustChangePassword).toBe(true);
    expect(created.body.data.roles[0].code).toBe("CUSTOMER_USER");
    const audit = await prisma.auditLog.findFirst({ where: { module: "customers", action: "CREATE", entityId: created.body.data.id } });
    expect(JSON.stringify(audit?.after)).not.toContain("Portail@Passe1");

    const token = await tokenFor(app, "portail@clinique.td", "Portail@Passe1");
    const me = await request(server()).get("/api/v1/auth/me").set(as(token));
    expect(me.status).toBe(200);
    expect(me.body.data.customerId).toBe(id);
    expect(me.body.data.permissions).not.toContain("customers.create");

    const denied = await request(server()).post("/api/v1/clients").set(as(token)).send(pharmacy());
    expect(denied.status).toBe(403);

    const portalUsers = await request(server()).get(`/api/v1/clients/${id}/utilisateur-portail`).set(as(admin));
    expect(portalUsers.body.data).toHaveLength(1);
  });

  it("exporte la liste en CSV et en XLSX, avec une ligne d'audit", async () => {
    const csv = await request(server()).get("/api/v1/clients/export").set(as(admin)).query({ format: "csv" });
    expect(csv.status).toBe(200);
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.text).toContain("Pharmacie du Centre");
    expect(csv.text.split("\r\n")[0]).toContain("Limite de crédit");

    const xlsx = await request(server()).get("/api/v1/clients/export").set(as(admin)).query({ format: "xlsx" }).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => cb(null, Buffer.concat(chunks)));
    });
    expect(xlsx.status).toBe(200);
    expect(xlsx.headers["content-type"]).toContain("spreadsheetml");
    expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe("PK");

    const noPermission = await request(server()).get("/api/v1/clients/export").set(as(salesRep));
    expect(noPermission.status).toBe(403);

    const audits = await prisma.auditLog.count({ where: { module: "customers", action: "EXPORT" } });
    expect(audits).toBe(2);
  });

  it("archive un client : il disparaît des listes et l'archivage est audité", async () => {
    const created = await request(server()).post("/api/v1/clients").set(as(admin)).send(pharmacy({ name: "À archiver" }));
    const id = created.body.data.id as string;

    const removed = await request(server()).delete(`/api/v1/clients/${id}`).set(as(admin));
    expect(removed.status).toBe(200);

    const gone = await request(server()).get(`/api/v1/clients/${id}`).set(as(admin));
    expect(gone.status).toBe(404);
    const row = await prisma.customer.findUnique({ where: { id }, select: { deletedAt: true, status: true } });
    expect(row?.deletedAt).not.toBeNull();
    const audit = await prisma.auditLog.findFirst({ where: { module: "customers", action: "DELETE", entityId: id } });
    expect(audit?.summary).toContain("archivé");
  });
});
