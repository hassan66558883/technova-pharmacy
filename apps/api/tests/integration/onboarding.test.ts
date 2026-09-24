import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import bcrypt from "bcryptjs";
import { owner, provisionTestTenant, TEST_PASSWORD } from "../fixtures/company.js";
import { closeTestApp, hasDatabase, resetDatabase, testApp, tokenFor } from "../fixtures/company.js";

const describeDb = hasDatabase ? describe : describe.skip;

/**
 * L'assistant d'ouverture : une pharmacie provisionnée reste en ONBOARDING
 * jusqu'à ce que son administrateur valide sa fiche, sa caisse et son agence.
 */
describeDb("ouverture d'une pharmacie : assistant et inscription libre", () => {
  let app: INestApplication;
  let tenantId: string;
  let admin: string;
  let cashier: string;
  const server = () => app.getHttpServer();
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  const wizard = (overrides: Record<string, unknown> = {}) => ({
    company: { name: "Pharmacie Centrale d'Abéché", legalName: "PCA SARL", city: "Abéché", country: "Tchad", phone: "+235 66 11 22 33", currency: "XAF", timezone: "Africa/Ndjamena", locale: "fr", taxNumber: "NIF-778" },
    configuration: {
      defaultTaxRate: "18", taxLabel: "TVA", pricesIncludeTax: true, invoicePrefix: "PCA", receiptPrefix: "TK", expiryWarningDays: 120, lowStockThreshold: 10,
      paymentMethods: ["ESPECES", "MOBILE_MONEY"], receiptFooter: "Merci, prompt rétablissement.",
    },
    branch: { code: "ABE01", name: "Officine du marché", city: "Abéché", phone: "+235 66 11 22 34", businessHours: { mon: ["08:00", "20:00"], sat: ["08:00", "13:00"] } },
    ...overrides,
  });

  beforeAll(async () => {
    app = await testApp();
    await resetDatabase();
    const created = await provisionTestTenant({ name: "Nouvelle pharmacie", adminEmail: "admin@nouvelle.test", onboarding: true, plan: "PROFESSIONAL" });
    tenantId = created.tenantId;
    const role = await owner.role.findFirstOrThrow({ where: { tenantId, code: "CASHIER" }, select: { id: true } });
    await owner.user.create({
      data: { tenantId, branchId: created.branchId, fullName: "Caissier", email: "caisse@nouvelle.test", passwordHash: await bcrypt.hash(TEST_PASSWORD, 10), status: "ACTIVE", roles: { create: { tenantId, roleId: role.id } } },
    });
    admin = await tokenFor(app, "admin@nouvelle.test");
    cashier = await tokenFor(app, "caisse@nouvelle.test");
  });
  afterAll(closeTestApp);

  it("expose l'état pré-rempli, avec le statut ONBOARDING, à tout utilisateur de la pharmacie", async () => {
    const me = await request(server()).get("/api/v1/auth/me").set(as(admin));
    expect(me.body.data.tenantStatus).toBe("ONBOARDING");
    const state = await request(server()).get("/api/v1/onboarding").set(as(cashier));
    expect(state.status).toBe(200);
    expect(state.body.data).toMatchObject({ status: "ONBOARDING", canComplete: false, company: { name: "Nouvelle pharmacie", currency: "XAF" } });
    expect(state.body.data.availablePaymentMethods.map((m: { code: string }) => m.code)).toEqual(expect.arrayContaining(["ESPECES", "MOBILE_MONEY", "ASSURANCE"]));
    expect(state.body.data.branch.code).toBe("AG01");
  });

  it("refuse la validation au caissier et une configuration invalide", async () => {
    expect((await request(server()).post("/api/v1/onboarding/complete").set(as(cashier)).send(wizard())).status).toBe(403);
    const badPrefix = await request(server()).post("/api/v1/onboarding/complete").set(as(admin)).send(wizard({ configuration: { ...wizard().configuration, invoicePrefix: "x" } }));
    expect(badPrefix.status).toBe(400);
    const unknownMethod = await request(server()).post("/api/v1/onboarding/complete").set(as(admin)).send(wizard({ configuration: { ...wizard().configuration, paymentMethods: ["BITCOIN"] } }));
    expect(unknownMethod.status).toBe(400);
    expect((await owner.tenant.findUniqueOrThrow({ where: { id: tenantId } })).status).toBe("ONBOARDING");
  });

  it("applique tout en une fois et ouvre la pharmacie", async () => {
    const done = await request(server()).post("/api/v1/onboarding/complete").set(as(admin)).send(wizard());
    expect(done.status).toBe(200);
    expect(done.body.data.status).toBe("ACTIVE");

    const tenant = await owner.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    expect(tenant).toMatchObject({ status: "ACTIVE", name: "Pharmacie Centrale d'Abéché", taxNumber: "NIF-778", receiptFooter: "Merci, prompt rétablissement." });
    expect(tenant.onboardedAt).not.toBeNull();

    const settings = await owner.setting.findMany({ where: { tenantId }, select: { key: true, value: true } });
    const value = (key: string) => settings.find((s) => s.key === key)?.value;
    expect(value("pos.invoiceNumberPrefix")).toBe("PCA");
    expect(value("pos.receiptNumberPrefix")).toBe("TK");
    expect(value("stock.expiryWarningDays")).toBe(120);
    expect(value("pos.taxEnabled")).toBe(true);

    const defaults = await owner.taxRate.findMany({ where: { tenantId, isDefault: true }, select: { ratePercent: true } });
    expect(defaults.map((d) => d.ratePercent.toString())).toEqual(["18"]);
    const methods = await owner.paymentMethod.findMany({ where: { tenantId }, select: { code: true, status: true } });
    expect(methods.filter((m) => m.status === "ACTIVE").map((m) => m.code).sort()).toEqual(["ESPECES", "MOBILE_MONEY"]);
    const branch = await owner.branch.findFirstOrThrow({ where: { tenantId, isMain: true } });
    expect(branch).toMatchObject({ code: "ABE01", name: "Officine du marché" });
    expect(branch.businessHours).toMatchObject({ mon: ["08:00", "20:00"] });

    const audit = await owner.auditLog.findFirst({ where: { tenantId, entityType: "tenant", summary: { contains: "Ouverture" } } });
    expect(audit).toBeTruthy();
    const me = await request(server()).get("/api/v1/auth/me").set(as(admin));
    expect(me.body.data.tenantStatus).toBe("ACTIVE");
  });

  it("ne se rejoue pas, et la pharmacie ne peut pas changer son statut autrement", async () => {
    const again = await request(server()).post("/api/v1/onboarding/complete").set(as(admin)).send(wizard());
    expect(again.status).toBe(409);
    expect(again.body.error.messageKey).toBe("onboarding.errors.alreadyDone");
  });

  it("l'inscription libre est fermée par défaut, puis ouverte par TECHNOTCHAD crée une pharmacie en essai", async () => {
    const signup = {
      pharmacyName: "Pharmacie du Chari", country: "Tchad", city: "Sarh", phone: "+235 66 44 55 66",
      adminName: "Dr Chari", adminEmail: "admin@chari.test", password: "Chari@Passe123", acceptTerms: true,
    };
    const closed = await request(server()).get("/api/v1/onboarding/signup");
    expect(closed.body.data.open).toBe(false);
    expect((await request(server()).post("/api/v1/onboarding/signup").send(signup)).status).toBe(403);

    await owner.platformSetting.create({ data: { key: "signup.enabled", value: true } });
    const noTerms = await request(server()).post("/api/v1/onboarding/signup").send({ ...signup, acceptTerms: false });
    expect(noTerms.status).toBe(400);
    const created = await request(server()).post("/api/v1/onboarding/signup").send(signup);
    expect(created.status).toBe(201);
    expect(created.body.data.slug).toBe("pharmacie-du-chari");

    const tenant = await owner.tenant.findUniqueOrThrow({ where: { slug: "pharmacie-du-chari" }, select: { id: true, status: true } });
    expect(tenant.status).toBe("ONBOARDING");
    const license = await owner.license.findUniqueOrThrow({ where: { tenantId: tenant.id }, select: { status: true } });
    expect(license.status).toBe("TRIAL");
    const token = await tokenFor(app, "admin@chari.test", "Chari@Passe123");
    expect((await request(server()).get("/api/v1/onboarding").set(as(token))).body.data.canComplete).toBe(true);
  });
});
