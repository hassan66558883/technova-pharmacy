import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import { invalidateEntitlements } from "../../src/core/license.js";
import { owner as prisma } from "../fixtures/company.js";
import { closeTestApp, hasDatabase, seedTestCompany, testApp, tokenFor, type TestFixture } from "../fixtures/company.js";

const describeDb = hasDatabase ? describe : describe.skip;

describeDb("clients : patients, entreprises, données sensibles, crédit, contacts", () => {
  let app: INestApplication;
  let fixture: TestFixture;
  let admin: string;
  let pharmacist: string;
  let cashier: string;
  let patientId: string;
  let companyId: string;
  const server = () => app.getHttpServer();
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  const setLicense = async (data: { disabledFeatures?: string[] }) => {
    await prisma.license.updateMany({ where: { tenantId: fixture.tenantId }, data });
    invalidateEntitlements(fixture.tenantId);
  };

  beforeAll(async () => {
    app = await testApp();
    fixture = await seedTestCompany();
    admin = await tokenFor(app, fixture.admin.email);
    pharmacist = await tokenFor(app, fixture.pharmacist.email);
    cashier = await tokenFor(app, fixture.cashier.email);
  });
  afterAll(closeTestApp);

  it("crée un patient avec un numéro CLI-… et n'écrit pas ses données médicales dans l'audit", async () => {
    const response = await request(server()).post("/api/v1/clients").set(as(pharmacist)).send({
      name: "Fatimé Abakar", customerType: "INDIVIDUAL", phone: "+235 66 00 00 01", city: "N'Djamena",
      birthDate: "1988-04-12", gender: "F", insuranceNumber: "CNPS-778812", allergies: "Pénicilline",
    });
    expect(response.status).toBe(201);
    const patient = response.body.data;
    patientId = patient.id;
    expect(patient.code).toMatch(/^CLI-\d{4}-\d+$/);
    expect(patient.allergies).toBe("Pénicilline");
    expect(patient.status).toBe("ACTIVE");

    const audit = await prisma.auditLog.findFirst({ where: { module: "customers", action: "CREATE", entityId: patientId } });
    expect(audit?.summary).toContain(patient.code);
    const trace = JSON.stringify([audit?.summary, audit?.before, audit?.after]);
    expect(trace).not.toContain("Pénicilline");
    expect(trace).not.toContain("CNPS-778812");
  });

  it("crée une entreprise à crédit, et refuse un type inconnu ou une limite négative", async () => {
    const company = await request(server()).post("/api/v1/clients").set(as(admin)).send({
      name: "Société Sucrière du Tchad", customerType: "CORPORATE", contactName: "Service RH", allowCredit: true, creditLimit: "500000.00", paymentTermDays: 30, discountPercent: "2.50",
    });
    expect(company.status).toBe(201);
    expect(company.body.data.creditLimit).toBe("500000.00");
    expect(company.body.data.discountPercent).toBe("2.50");
    companyId = company.body.data.id;

    const badType = await request(server()).post("/api/v1/clients").set(as(admin)).send({ name: "Garage", customerType: "GARAGE" });
    expect(badType.status).toBe(400);
    expect(badType.body.error.details.some((d: { path: string }) => d.path === "body.customerType")).toBe(true);
    const negative = await request(server()).post("/api/v1/clients").set(as(admin)).send({ name: "Négatif", creditLimit: "-1" });
    expect(negative.status).toBe(400);
  });

  it("cache date de naissance, allergies et assurance au caissier, sans cacher le nom", async () => {
    const asCashier = await request(server()).get(`/api/v1/clients/${patientId}`).set(as(cashier));
    expect(asCashier.status).toBe(200);
    expect(asCashier.body.data.name).toBe("Fatimé Abakar");
    expect(asCashier.body.data).toMatchObject({ birthDate: null, allergies: null, insuranceNumber: null, sensitiveHidden: true });

    const asPharmacist = await request(server()).get(`/api/v1/clients/${patientId}`).set(as(pharmacist));
    expect(asPharmacist.body.data.allergies).toBe("Pénicilline");
    expect(asPharmacist.body.data.birthDate).toBe("1988-04-12");

    const list = await request(server()).get("/api/v1/clients").set(as(cashier)).query({ q: "fatimé" });
    expect(list.body.meta.total).toBe(1);
    expect(list.body.data[0].allergies).toBeNull();

    // Le caissier crée une fiche au comptoir, mais ne la modifie pas.
    expect((await request(server()).post("/api/v1/clients").set(as(cashier)).send({ name: "Client Comptoir" })).status).toBe(201);
    expect((await request(server()).patch(`/api/v1/clients/${patientId}`).set(as(cashier)).send({ city: "Moundou" })).status).toBe(403);
  });

  it("filtre par type et ville, et audite les modifications", async () => {
    const corporate = await request(server()).get("/api/v1/clients").set(as(admin)).query({ customerType: "CORPORATE" });
    expect(corporate.body.meta.total).toBe(1);
    expect(corporate.body.data[0].id).toBe(companyId);

    const updated = await request(server()).patch(`/api/v1/clients/${companyId}`).set(as(admin)).send({ paymentTermDays: 45 });
    expect(updated.status).toBe(200);
    expect(updated.body.data.paymentTermDays).toBe(45);
    const audit = await prisma.auditLog.findFirst({ where: { module: "customers", action: "UPDATE", entityId: companyId }, orderBy: { createdAt: "desc" } });
    expect(audit?.before).toMatchObject({ paymentTermDays: 30 });
    expect(audit?.after).toMatchObject({ paymentTermDays: 45 });
  });

  it("exige un motif pour bloquer ou débloquer un client", async () => {
    const noReason = await request(server()).post(`/api/v1/clients/${companyId}/statut`).set(as(admin)).send({ status: "BLOCKED" });
    expect(noReason.status).toBe(409);
    expect(noReason.body.error.messageKey).toBe("customers.errors.reasonRequired");
    const blocked = await request(server()).post(`/api/v1/clients/${companyId}/statut`).set(as(admin)).send({ status: "BLOCKED", reason: "Impayés" });
    expect(blocked.body.data.status).toBe("BLOCKED");
    expect((await request(server()).post(`/api/v1/clients/${companyId}/statut`).set(as(admin)).send({ status: "ACTIVE" })).status).toBe(409);
    const back = await request(server()).post(`/api/v1/clients/${companyId}/statut`).set(as(admin)).send({ status: "ACTIVE", reason: "Accord de règlement" });
    expect(back.body.data.status).toBe("ACTIVE");
    const audit = await prisma.auditLog.findFirst({ where: { module: "customers", action: "STATUS_CHANGE", entityId: companyId }, orderBy: { createdAt: "desc" } });
    expect(audit?.summary).toContain("BLOCKED → ACTIVE");
  });

  it("n'admet qu'un contact principal", async () => {
    const first = await request(server()).post(`/api/v1/clients/${companyId}/contacts`).set(as(admin)).send({ name: "Achille Ngarta", role: "RH", isPrimary: true });
    expect(first.status).toBe(201);
    const second = await request(server()).post(`/api/v1/clients/${companyId}/contacts`).set(as(admin)).send({ name: "Mariam Déby", isPrimary: true });
    expect(second.status).toBe(201);
    const contacts = await request(server()).get(`/api/v1/clients/${companyId}/contacts`).set(as(admin));
    expect(contacts.body.data.filter((c: { isPrimary: boolean }) => c.isPrimary).map((c: { name: string }) => c.name)).toEqual(["Mariam Déby"]);
  });

  it("renvoie un solde et un historique vides, sans ordonnances pour qui ne peut pas les voir", async () => {
    const balance = await request(server()).get(`/api/v1/clients/${companyId}/solde`).set(as(admin));
    expect(balance.status).toBe(200);
    const history = await request(server()).get(`/api/v1/clients/${patientId}/historique`).set(as(pharmacist));
    expect(history.status).toBe(200);
    expect(history.body.data).toMatchObject({ sales: [], returns: [], payments: [], prescriptions: [] });
  });

  it("refuse le crédit client si la licence ne l'inclut pas, et tout le module sans la fonctionnalité CUSTOMERS", async () => {
    await setLicense({ disabledFeatures: ["CUSTOMER_CREDIT"] });
    try {
      const token = await tokenFor(app, fixture.admin.email);
      const credit = await request(server()).post("/api/v1/clients").set(as(token)).send({ name: "Crédit refusé", allowCredit: true, creditLimit: "1000.00" });
      expect(credit.status).toBe(409);
      expect(credit.body.error.code).toBe("FEATURE_NOT_IN_PLAN");
      expect((await request(server()).post("/api/v1/clients").set(as(token)).send({ name: "Sans crédit" })).status).toBe(201);
    } finally {
      await setLicense({ disabledFeatures: [] });
    }

    await setLicense({ disabledFeatures: ["CUSTOMERS"] });
    try {
      const token = await tokenFor(app, fixture.admin.email);
      const denied = await request(server()).get("/api/v1/clients").set(as(token));
      expect(denied.status).toBe(403);
      expect(denied.body.error.code).toBe("FEATURE_NOT_IN_PLAN");
    } finally {
      await setLicense({ disabledFeatures: [] });
    }
  });

  it("exporte en CSV (audité) et archive un client sans solde", async () => {
    const csv = await request(server()).get("/api/v1/clients/export").set(as(admin)).query({ format: "csv" });
    expect(csv.status).toBe(200);
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.text).toContain("Société Sucrière du Tchad");
    expect(await prisma.auditLog.count({ where: { module: "customers", action: "EXPORT" } })).toBe(1);

    const removed = await request(server()).delete(`/api/v1/clients/${companyId}`).set(as(admin));
    expect(removed.status).toBe(200);
    expect((await request(server()).get(`/api/v1/clients/${companyId}`).set(as(admin))).status).toBe(404);
  });
});
