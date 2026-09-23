import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import { prisma } from "../../src/core/db.js";
import { closeTestApp, hasDatabase, seedTestCompany, testApp, tokenFor, type TestFixture } from "../fixtures/company.js";

const describeDb = hasDatabase ? describe : describe.skip;

/**
 * Représentants commerciaux : périmètre, visites, prospects, objectifs,
 * tableau de bord et commissions. Les commandes, factures et paiements sont
 * insérés directement (les modules ventes et finance sont lus, pas appelés),
 * en respectant les contraintes SQL de leur migration.
 */
describeDb("commerciaux : espace, visites, prospects, objectifs, commissions", () => {
  let app: INestApplication;
  let fixture: TestFixture;
  let manager: string;
  let rep: string;
  let driver: string;
  const server = () => app.getHttpServer();
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const month = today.slice(0, 7);
  const monthStart = `${month}-01`;
  const monthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);

  let repCustomerA: string;
  let repCustomerB: string;
  let managerCustomer: string;
  let paymentMethodId: string;
  let sequence = 0;

  async function customer(name: string, salesRepId: string): Promise<string> {
    sequence += 1;
    const row = await prisma.customer.create({ data: { companyId: fixture.companyId, code: `FIX-CLI-${String(sequence).padStart(6, "0")}`, name, salesRepId, customerType: "PHARMACY" } });
    return row.id;
  }

  /** Facture émise et signée ; `balance` cohérent avec la contrainte `invoices_balance_consistent`. */
  async function invoice(customerId: string, salesRepId: string, total: string, amountPaid = "0.00", issueDate = today): Promise<string> {
    sequence += 1;
    const row = await prisma.invoice.create({
      data: {
        companyId: fixture.companyId, customerId, salesRepId, number: `MED-FAC-2026-${String(sequence).padStart(6, "0")}`, status: amountPaid === total ? "PAID" : Number(amountPaid) > 0 ? "PARTIALLY_PAID" : "ISSUED",
        issueDate: new Date(issueDate), dueDate: new Date(issueDate), subtotal: total, total, amountPaid, balance: (Number(total) - Number(amountPaid)).toFixed(2),
        issuedById: fixture.admin.id, issuedAt: new Date(`${issueDate}T10:00:00.000Z`),
      },
    });
    return row.id;
  }

  async function confirmedPayment(customerId: string, amount: string, allocations: Array<{ invoiceId: string; amount: string }>): Promise<string> {
    sequence += 1;
    const allocated = allocations.reduce((s, a) => s + Number(a.amount), 0);
    const row = await prisma.payment.create({
      data: {
        companyId: fixture.companyId, customerId, paymentMethodId, number: `MED-PAY-2026-${String(sequence).padStart(6, "0")}`, direction: "IN", partyType: "CUSTOMER", status: "CONFIRMED",
        paidAt: now, amount, amountBase: amount, unallocatedAmount: (Number(amount) - allocated).toFixed(2), createdById: fixture.admin.id,
        allocations: { create: allocations.map((a) => ({ invoiceId: a.invoiceId, amount: a.amount })) },
      },
    });
    return row.id;
  }

  beforeAll(async () => {
    app = await testApp();
    fixture = await seedTestCompany();
    manager = await tokenFor(app, fixture.salesManager.email);
    rep = await tokenFor(app, fixture.salesRep.email);
    driver = await tokenFor(app, fixture.driver.email);

    repCustomerA = await customer("Pharmacie Alpha", fixture.salesRep.id);
    repCustomerB = await customer("Pharmacie Bêta", fixture.salesRep.id);
    managerCustomer = await customer("Clinique Gamma", fixture.salesManager.id);
    const method = await prisma.paymentMethod.create({ data: { companyId: fixture.companyId, code: "CASH", name: "Espèces", kind: "CASH" } });
    paymentMethodId = method.id;

    // Chiffre du commercial ce mois : 300 000 + 200 000 chez Alpha, 100 000 chez Bêta ; une facture annulée ignorée.
    const a1 = await invoice(repCustomerA, fixture.salesRep.id, "300000.00", "300000.00");
    const a2 = await invoice(repCustomerA, fixture.salesRep.id, "200000.00");
    await invoice(repCustomerB, fixture.salesRep.id, "100000.00");
    sequence += 1;
    await prisma.invoice.create({
      data: { companyId: fixture.companyId, customerId: repCustomerB, salesRepId: fixture.salesRep.id, number: `MED-FAC-2026-${String(sequence).padStart(6, "0")}`, status: "CANCELLED", issueDate: now, dueDate: now, total: "999999.00", balance: "999999.00", cancelledAt: now },
    });
    // Le responsable a sa propre facture : elle ne doit jamais apparaître chez le commercial.
    await invoice(managerCustomer, fixture.salesManager.id, "50000.00");

    // Encaissements : 300 000 imputés sur a1, 50 000 sur a2 (même paiement), plus une avance de 25 000 sans imputation.
    await confirmedPayment(repCustomerA, "350000.00", [{ invoiceId: a1, amount: "300000.00" }, { invoiceId: a2, amount: "50000.00" }]);
    await confirmedPayment(repCustomerB, "25000.00", []);

    // Commande du jour, non annulée.
    const warehouse = await prisma.warehouse.create({ data: { companyId: fixture.companyId, code: "WH-T", name: "Entrepôt test", isMain: true } });
    await prisma.salesOrder.create({
      data: { companyId: fixture.companyId, customerId: repCustomerA, warehouseId: warehouse.id, salesRepId: fixture.salesRep.id, number: "MED-CMD-2026-000001", status: "CONFIRMED", orderDate: now, total: "80000.00", subtotal: "80000.00" },
    });
  });
  afterAll(closeTestApp);

  // --- Permissions -------------------------------------------------------------

  it("refuse tout à un chauffeur, et l'équipe à un commercial sans « manage »", async () => {
    expect((await request(server()).get("/api/v1/commerciaux/moi/tableau-de-bord").set(as(driver))).status).toBe(403);
    expect((await request(server()).get("/api/v1/commerciaux/visites").set(as(driver))).status).toBe(403);
    expect((await request(server()).get("/api/v1/commerciaux").set(as(rep))).status).toBe(403);
    expect((await request(server()).post("/api/v1/commerciaux/objectifs").set(as(rep)).send({ salesRepId: fixture.salesRep.id, periodStart: monthStart, periodEnd: monthEnd, targetAmount: "1.00" })).status).toBe(403);
    expect((await request(server()).post("/api/v1/commerciaux/commissions/calculer").set(as(rep)).send({ month })).status).toBe(403);
  });

  // --- Visites ---------------------------------------------------------------

  it("refuse une visite sans client ni prospect, et une visite portant les deux", async () => {
    const none = await request(server()).post("/api/v1/commerciaux/visites").set(as(rep)).send({ plannedAt: now.toISOString(), purpose: "ORDER" });
    expect(none.status).toBe(400);
    expect(none.body.error.code).toBe("VALIDATION_ERROR");

    // La contrainte SQL `customer_visits_has_target` tient même sans l'API.
    await expect(
      prisma.customerVisit.create({ data: { companyId: fixture.companyId, salesRepId: fixture.salesRep.id, number: "MED-VIS-0000-000000", plannedAt: now } }),
    ).rejects.toThrow(/customer_visits_has_target/);
  });

  it("planifie, liste (périmètre) et termine une visite avec position GPS et visite suivante", async () => {
    const created = await request(server()).post("/api/v1/commerciaux/visites").set(as(rep)).send({ customerId: repCustomerA, plannedAt: now.toISOString(), purpose: "ORDER", notes: "Présenter la nouvelle gamme" });
    expect(created.status).toBe(201);
    expect(created.body.data.number).toMatch(/^MED-VIS-\d{4}-\d{6}$/);
    expect(created.body.data.salesRepId).toBe(fixture.salesRep.id);
    expect(created.body.data.status).toBe("PLANNED");
    const visitId = created.body.data.id as string;

    // Un commercial ne planifie pas pour un autre ; le responsable, si.
    const forOther = await request(server()).post("/api/v1/commerciaux/visites").set(as(rep)).send({ salesRepId: fixture.salesManager.id, customerId: managerCustomer, plannedAt: now.toISOString() });
    expect(forOther.status).toBe(403);
    const byManager = await request(server()).post("/api/v1/commerciaux/visites").set(as(manager)).send({ salesRepId: fixture.salesManager.id, customerId: managerCustomer, plannedAt: now.toISOString(), purpose: "COLLECTION" });
    expect(byManager.status).toBe(201);

    const mine = await request(server()).get("/api/v1/commerciaux/visites").set(as(rep));
    expect(mine.body.meta.total).toBe(1);
    const all = await request(server()).get("/api/v1/commerciaux/visites").set(as(manager));
    expect(all.body.meta.total).toBe(2);
    expect((await request(server()).get(`/api/v1/commerciaux/visites/${byManager.body.data.id}`).set(as(rep))).status).toBe(404);

    const todayList = await request(server()).get("/api/v1/commerciaux/visites/aujourd-hui").set(as(rep)).query({ date: today });
    expect(todayList.body.data.visits.map((v: { id: string }) => v.id)).toEqual([visitId]);

    const nextVisitAt = new Date(now.getTime() + 7 * 86_400_000).toISOString().slice(0, 10);
    const done = await request(server())
      .post(`/api/v1/commerciaux/visites/${visitId}/terminer`)
      .set(as(rep))
      .send({ outcome: "Commande prise", notes: "Réassort demandé", latitude: 12.1348, longitude: 15.0557, nextVisitAt });
    expect(done.status).toBe(200);
    expect(done.body.data.status).toBe("DONE");
    expect(done.body.data.visitedAt).toBeTruthy();
    expect(done.body.data.latitude).toBe("12.1348");
    expect(done.body.data.nextVisitAt).toBe(nextVisitAt);
    expect(done.body.data.nextVisit.status).toBe("PLANNED");
    expect(done.body.data.nextVisit.customerId).toBe(repCustomerA);

    const again = await request(server()).post(`/api/v1/commerciaux/visites/${visitId}/terminer`).set(as(rep)).send({ outcome: "Encore" });
    expect(again.status).toBe(409);
    expect(again.body.error.messageKey).toBe("salesReps.errors.visitNotPlanned");

    const cancelled = await request(server()).post(`/api/v1/commerciaux/visites/${done.body.data.nextVisit.id}/annuler`).set(as(rep)).send({ reason: "Client fermé" });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.status).toBe("CANCELLED");

    const audits = await prisma.auditLog.findMany({ where: { module: "sales_reps", entityType: "customer_visit" }, select: { action: true } });
    expect(audits.map((a) => a.action).sort()).toEqual(["CANCEL", "CREATE", "CREATE", "CREATE", "STATUS_CHANGE"]);
  });

  // --- Prospects -------------------------------------------------------------

  it("gère les prospects dans le périmètre du commercial et les convertit en client MED-CLI-… rattaché", async () => {
    const created = await request(server()).post("/api/v1/commerciaux/prospects").set(as(rep)).send({ name: "Pharmacie Nouvelle", customerType: "CLINIC", city: "Moundou", phone: "+235 66 11 22 33" });
    expect(created.status).toBe(201);
    expect(created.body.data.salesRepId).toBe(fixture.salesRep.id);
    expect(created.body.data.status).toBe("NEW");
    expect(created.body.data.customerType).toBe("CLINIC");
    const prospectId = created.body.data.id as string;

    const other = await request(server()).post("/api/v1/commerciaux/prospects").set(as(manager)).send({ name: "Hôpital du Responsable", salesRepId: fixture.salesManager.id });
    expect(other.status).toBe(201);
    expect((await request(server()).get("/api/v1/commerciaux/prospects").set(as(rep))).body.meta.total).toBe(1);
    expect((await request(server()).get("/api/v1/commerciaux/prospects").set(as(manager))).body.meta.total).toBe(2);
    expect((await request(server()).get(`/api/v1/commerciaux/prospects/${other.body.data.id}`).set(as(rep))).status).toBe(404);

    const qualified = await request(server()).patch(`/api/v1/commerciaux/prospects/${prospectId}`).set(as(rep)).send({ status: "QUALIFIED", contactName: "Dr Abakar" });
    expect(qualified.status).toBe(200);
    expect(qualified.body.data.status).toBe("QUALIFIED");

    // Une visite peut porter un prospect.
    const visit = await request(server()).post("/api/v1/commerciaux/visites").set(as(rep)).send({ prospectId, plannedAt: now.toISOString(), purpose: "PROSPECTING" });
    expect(visit.status).toBe(201);

    const converted = await request(server()).post(`/api/v1/commerciaux/prospects/${prospectId}/convertir`).set(as(rep)).send({ creditLimit: "150000.00", paymentTermDays: 15, allowCredit: true });
    expect(converted.status).toBe(201);
    expect(converted.body.data.status).toBe("CONVERTED");
    expect(converted.body.data.customer.code).toMatch(/^MED-CLI-\d{4}-\d{6}$/);
    expect(converted.body.data.convertedCustomerId).toBe(converted.body.data.customer.id);

    const newCustomer = await prisma.customer.findUnique({ where: { id: converted.body.data.customer.id } });
    expect(newCustomer?.salesRepId).toBe(fixture.salesRep.id);
    expect(newCustomer?.customerType).toBe("CLINIC");
    expect(newCustomer?.contactName).toBe("Dr Abakar");
    expect(newCustomer?.creditLimit.toString()).toBe("150000");
    expect(newCustomer?.allowCredit).toBe(true);

    // Le client créé est visible dans le portefeuille du commercial, via le module clients.
    const portfolio = await request(server()).get("/api/v1/clients").set(as(rep)).query({ q: "Nouvelle" });
    expect(portfolio.body.meta.total).toBe(1);

    const twice = await request(server()).post(`/api/v1/commerciaux/prospects/${prospectId}/convertir`).set(as(rep)).send({});
    expect(twice.status).toBe(409);
    expect(twice.body.error.messageKey).toBe("salesReps.errors.prospectClosed");

    const customerAudit = await prisma.auditLog.findFirst({ where: { module: "customers", action: "CREATE", entityId: converted.body.data.customer.id } });
    expect(customerAudit?.summary).toContain("conversion");
    const prospectAudit = await prisma.auditLog.findFirst({ where: { module: "sales_reps", entityType: "prospect", entityId: prospectId, action: "STATUS_CHANGE", summary: { contains: "converti" } } });
    expect(prospectAudit).not.toBeNull();
  });

  // --- Objectifs -------------------------------------------------------------

  it("fixe les objectifs (responsable), les montre au commercial concerné seulement, et suit la réalisation", async () => {
    const target = await request(server()).post("/api/v1/commerciaux/objectifs").set(as(manager)).send({ salesRepId: fixture.salesRep.id, periodStart: monthStart, periodEnd: monthEnd, targetAmount: "1200000.00", targetVisits: 10, targetNewCustomers: 2 });
    expect(target.status).toBe(201);
    expect(target.body.data.targetAmount).toBe("1200000.00");
    expect(target.body.data.periodStart).toBe(monthStart);

    const duplicate = await request(server()).post("/api/v1/commerciaux/objectifs").set(as(manager)).send({ salesRepId: fixture.salesRep.id, periodStart: monthStart, periodEnd: monthEnd, targetAmount: "1.00" });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.messageKey).toBe("salesReps.errors.targetExists");

    const managerTarget = await request(server()).post("/api/v1/commerciaux/objectifs").set(as(manager)).send({ salesRepId: fixture.salesManager.id, periodStart: monthStart, periodEnd: monthEnd, targetAmount: "100000.00" });
    expect(managerTarget.status).toBe(201);

    const mine = await request(server()).get("/api/v1/commerciaux/objectifs").set(as(rep));
    expect(mine.body.meta.total).toBe(1);
    expect(mine.body.data[0].salesRepId).toBe(fixture.salesRep.id);
    expect((await request(server()).get("/api/v1/commerciaux/objectifs").set(as(manager)).query({ month })).body.meta.total).toBe(2);

    const patched = await request(server()).patch(`/api/v1/commerciaux/objectifs/${target.body.data.id}`).set(as(manager)).send({ targetVisits: 12 });
    expect(patched.status).toBe(200);
    expect(patched.body.data.targetVisits).toBe(12);

    const followUp = await request(server()).get("/api/v1/commerciaux/objectifs/suivi").set(as(manager)).query({ month });
    expect(followUp.status).toBe(200);
    const row = followUp.body.data.rows.find((r: { salesRep: { id: string } }) => r.salesRep.id === fixture.salesRep.id);
    expect(row.target.amount).toBe("1200000.00");
    expect(row.realized.invoiced).toBe("600000.00");
    expect(row.realized.visitsDone).toBe(1);
    expect(row.realized.newCustomers).toBe(3); // Alpha, Bêta et le prospect converti
    expect(row.achievement.amountPercent).toBe("50.0");
    expect(followUp.body.data.totals.invoiced).toBe("650000.00");

    const audit = await prisma.auditLog.count({ where: { module: "sales_reps", entityType: "sales_target" } });
    expect(audit).toBe(3);
  });

  // --- Tableau de bord ---------------------------------------------------------

  it("calcule le tableau de bord du commercial : ventes, objectif, encaissements, meilleurs clients, tendance", async () => {
    const response = await request(server()).get("/api/v1/commerciaux/moi/tableau-de-bord").set(as(rep)).query({ date: today });
    expect(response.status).toBe(200);
    const d = response.body.data;
    expect(d.salesRep.id).toBe(fixture.salesRep.id);
    expect(d.salesMonth).toEqual({ total: "600000.00", count: 3 });
    expect(d.ordersToday).toEqual({ total: "80000.00", count: 1 });
    expect(d.target.targetAmount).toBe("1200000.00");
    expect(d.target.achievementPercent).toBe("50.0");
    expect(d.collectionsMonth).toBe("375000.00"); // 350 000 imputés + 25 000 d'avance d'un client du portefeuille
    expect(d.topCustomers.map((c: { name: string; invoiced: string }) => [c.name, c.invoiced])).toEqual([
      ["Pharmacie Alpha", "500000.00"],
      ["Pharmacie Bêta", "100000.00"],
    ]);
    expect(d.trend30).toHaveLength(30);
    expect(d.trend30[29]).toEqual({ date: today, value: "600000.00" });
    expect(d.visitsToday).toEqual({ planned: 1, done: 1 }); // la visite prospect reste planifiée, la première est faite
    expect(d.openProspects).toBe(0);
    expect(d.customers).toBe(3);

    // Le responsable lit le même tableau de bord par identifiant ; le commercial ne peut pas lire celui d'un autre.
    const byManager = await request(server()).get(`/api/v1/commerciaux/${fixture.salesRep.id}/tableau-de-bord`).set(as(manager)).query({ date: today });
    expect(byManager.body.data.salesMonth.total).toBe("600000.00");
    expect((await request(server()).get(`/api/v1/commerciaux/${fixture.salesManager.id}/tableau-de-bord`).set(as(rep))).status).toBe(403);

    const team = await request(server()).get("/api/v1/commerciaux").set(as(manager)).query({ month });
    expect(team.status).toBe(200);
    const member = team.body.data.members.find((m: { id: string }) => m.id === fixture.salesRep.id);
    expect(member).toMatchObject({ customers: 3, invoiced: "600000.00", targetAmount: "1200000.00", achievementPercent: "50.0", visitsDone: 1 });

    const customers = await request(server()).get(`/api/v1/commerciaux/${fixture.salesRep.id}/clients`).set(as(manager));
    expect(customers.body.data).toHaveLength(3);
  });

  // --- Commissions -----------------------------------------------------------

  it("calcule les commissions INVOICED et COLLECTED, de façon idempotente, puis les approuve et les paie", async () => {
    const general = await request(server()).post("/api/v1/commerciaux/commissions/regles").set(as(manager)).send({ name: "Règle générale", ratePercent: "2.00", basis: "INVOICED", startsAt: "2020-01-01" });
    expect(general.status).toBe(201);
    expect(general.body.data.salesRepId).toBeNull();
    const specific = await request(server()).post("/api/v1/commerciaux/commissions/regles").set(as(manager)).send({ name: "Règle du commercial", salesRepId: fixture.salesRep.id, ratePercent: "5.00", basis: "COLLECTED", startsAt: "2020-01-01" });
    expect(specific.status).toBe(201);
    expect((await request(server()).get("/api/v1/commerciaux/commissions/regles").set(as(rep))).status).toBe(403);

    const first = await request(server()).post("/api/v1/commerciaux/commissions/calculer").set(as(manager)).send({ month });
    expect(first.status).toBe(200);
    const byRep = (rows: Array<{ salesRepId: string }>) => Object.fromEntries(rows.map((r) => [r.salesRepId, r]));
    const created = byRep(first.body.data.created);
    // Commercial : règle spécifique COLLECTED 5 % sur 350 000 imputés (l'avance non imputée ne compte pas).
    expect(created[fixture.salesRep.id]).toMatchObject({ baseAmount: "350000.00", ratePercent: "5.00", amount: "17500.00", status: "PENDING" });
    // Responsable : règle générale INVOICED 2 % sur 50 000.
    expect(created[fixture.salesManager.id]).toMatchObject({ baseAmount: "50000.00", ratePercent: "2.00", amount: "1000.00" });

    const second = await request(server()).post("/api/v1/commerciaux/commissions/calculer").set(as(manager)).send({ month });
    expect(second.status).toBe(200);
    expect(await prisma.commission.count({ where: { companyId: fixture.companyId, periodMonth: month } })).toBe(2);
    expect(byRep(second.body.data.created)[fixture.salesRep.id].amount).toBe("17500.00");

    const mine = await request(server()).get("/api/v1/commerciaux/commissions/moi").set(as(rep)).query({ month });
    expect(mine.body.meta.total).toBe(1);
    expect(mine.body.meta.totals.pending).toBe("17500.00");
    expect((await request(server()).get("/api/v1/commerciaux/commissions").set(as(rep))).body.meta.total).toBe(1);
    expect((await request(server()).get("/api/v1/commerciaux/commissions").set(as(manager)).query({ month })).body.meta.total).toBe(2);

    const repCommissionId = mine.body.data[0].id as string;
    expect((await request(server()).post(`/api/v1/commerciaux/commissions/${repCommissionId}/approuver`).set(as(rep))).status).toBe(403);
    const paidTooEarly = await request(server()).post(`/api/v1/commerciaux/commissions/${repCommissionId}/payer`).set(as(manager)).send({});
    expect(paidTooEarly.status).toBe(409);
    expect(paidTooEarly.body.error.messageKey).toBe("salesReps.errors.commissionNotApproved");

    const approved = await request(server()).post(`/api/v1/commerciaux/commissions/${repCommissionId}/approuver`).set(as(manager));
    expect(approved.status).toBe(200);
    expect(approved.body.data.status).toBe("APPROVED");
    expect(approved.body.data.approvedById).toBe(fixture.salesManager.id);

    // Un recalcul ne touche pas une commission approuvée.
    const third = await request(server()).post("/api/v1/commerciaux/commissions/calculer").set(as(manager)).send({ month });
    expect(third.body.data.skipped).toContainEqual({ salesRepId: fixture.salesRep.id, reason: "LOCKED" });
    expect((await prisma.commission.findUnique({ where: { id: repCommissionId } }))?.status).toBe("APPROVED");

    const paid = await request(server()).post(`/api/v1/commerciaux/commissions/${repCommissionId}/payer`).set(as(manager)).send({ paidAt: today, reference: "DEP-2026-000012" });
    expect(paid.status).toBe(200);
    expect(paid.body.data.status).toBe("PAID");
    expect(paid.body.data.paidAt).toContain(today);

    const dashboard = await request(server()).get("/api/v1/commerciaux/moi/tableau-de-bord").set(as(rep)).query({ date: today });
    expect(dashboard.body.data.commissionsMonth).toEqual({ pending: "0.00", approved: "0.00", paid: "17500.00" });

    const audits = await prisma.auditLog.findMany({ where: { module: "sales_reps", entityType: "commission" }, select: { action: true } });
    expect(audits.filter((a) => a.action === "CREATE")).toHaveLength(3);
    expect(audits.map((a) => a.action)).toContain("APPROVE");
    expect(audits.map((a) => a.action)).toContain("PAYMENT");
  });
});
