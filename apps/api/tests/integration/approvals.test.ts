import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import { prisma, transaction } from "../../src/core/db.js";
import { ApprovalsService } from "../../src/modules/approvals/approvals.service.js";
import { countPendingApprovals } from "../../src/modules/approvals/pending.js";
import { closeTestApp, hasDatabase, seedTestCompany, testApp, tokenFor, type TestFixture } from "../fixtures/company.js";
import { dateIn, seedBatchWithStock, seedStockFixture, type StockFixture } from "../fixtures/stock.js";

const describeDb = hasDatabase ? describe : describe.skip;

describeDb("approbations : workflows, moteur, boîte unifiée", () => {
  let app: INestApplication;
  let fixture: TestFixture;
  let stock: StockFixture;
  let admin: string;
  let procurement: string;
  let finance: string;
  let warehouse: string;
  let keeper: string;
  let salesRep: string;
  let workflowId = "";
  const server = () => app.getHttpServer();
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  /** Ouvre une demande par le moteur, comme le ferait un module appelant. */
  const openRequest = async (input: { amount: string; entityNumber: string; requestedById: string | null }) => {
    const service = app.get(ApprovalsService);
    return transaction((tx) =>
      service.open(
        tx,
        {
          companyId: fixture.companyId,
          entityType: "PURCHASE_ORDER",
          entityId: crypto.randomUUID(),
          entityNumber: input.entityNumber,
          amount: input.amount,
          requestedById: input.requestedById,
          summary: `Bon de commande ${input.entityNumber}`,
        },
        { id: input.requestedById, label: "Test", companyId: fixture.companyId, branchId: null },
      ),
    );
  };

  beforeAll(async () => {
    app = await testApp();
    fixture = await seedTestCompany();
    stock = await seedStockFixture(fixture.companyId);
    admin = await tokenFor(app, fixture.admin.email);
    procurement = await tokenFor(app, fixture.procurement.email);
    finance = await tokenFor(app, fixture.finance.email);
    warehouse = await tokenFor(app, fixture.warehouse.email);
    keeper = await tokenFor(app, fixture.storekeeper.email);
    salesRep = await tokenFor(app, fixture.salesRep.email);
  });
  afterAll(closeTestApp);

  // ---------------------------------------------------------------------------
  // Workflows
  // ---------------------------------------------------------------------------

  it("réserve la configuration des workflows à `approvals.manage`", async () => {
    const response = await request(server()).get("/api/v1/approbations/workflows").set(as(procurement));
    expect(response.status).toBe(403);
  });

  it("crée un workflow à deux étapes et l'audite", async () => {
    const response = await request(server())
      .post("/api/v1/approbations/workflows")
      .set(as(admin))
      .send({
        code: "BCF-TEST",
        name: "Bon de commande (test)",
        entityType: "PURCHASE_ORDER",
        description: "Approvisionnement, puis finance au-delà du seuil.",
        steps: [
          { stepOrder: 1, name: "Responsable approvisionnement", roleCode: "PROCUREMENT_MANAGER" },
          { stepOrder: 2, name: "Responsable finance", roleCode: "FINANCE_MANAGER", minAmount: "500000.00" },
        ],
      });
    expect(response.status).toBe(201);
    workflowId = response.body.data.id;
    expect(response.body.data.steps).toHaveLength(2);
    expect(response.body.data.steps[1]).toMatchObject({ stepOrder: 2, minAmount: "500000.00" });

    const audit = await prisma.auditLog.findFirst({ where: { module: "approvals", entityType: "approval_workflow", entityId: workflowId, action: "CREATE" } });
    expect(audit).not.toBeNull();
  });

  it("refuse une étape sans rôle ni permission, et deux étapes de même rang", async () => {
    const noApprover = await request(server())
      .post("/api/v1/approbations/workflows")
      .set(as(admin))
      .send({ code: "SANS-APPROBATEUR", name: "Sans approbateur", entityType: "EXPENSE", steps: [{ stepOrder: 1, name: "Étape vide" }] });
    expect(noApprover.status).toBe(400);

    const duplicate = await request(server())
      .post("/api/v1/approbations/workflows")
      .set(as(admin))
      .send({
        code: "RANGS-DOUBLES",
        name: "Rangs doubles",
        entityType: "EXPENSE",
        steps: [
          { stepOrder: 1, name: "A", roleCode: "FINANCE_MANAGER" },
          { stepOrder: 1, name: "B", roleCode: "FINANCE_MANAGER" },
        ],
      });
    expect(duplicate.status).toBe(400);
  });

  it("refuse un code de workflow déjà pris", async () => {
    const response = await request(server())
      .post("/api/v1/approbations/workflows")
      .set(as(admin))
      .send({ code: "BCF-TEST", name: "Doublon", entityType: "PURCHASE_ORDER", steps: [{ stepOrder: 1, name: "Étape", roleCode: "FINANCE_MANAGER" }] });
    expect(response.status).toBe(409);
  });

  // ---------------------------------------------------------------------------
  // Moteur : deux étapes
  // ---------------------------------------------------------------------------

  let requestId = "";

  it("ouvre une demande sur l'étape 1 et notifie les approbateurs", async () => {
    const opened = await openRequest({ amount: "800000.00", entityNumber: "MED-BCF-2026-000001", requestedById: fixture.storekeeper.id });
    expect(opened).not.toBeNull();
    requestId = opened!.id;
    expect(opened!.number).toMatch(/^MED-APP-\d{4}-\d{6}$/);
    expect(opened!.status).toBe("PENDING");
    expect(opened!.currentStep).toBe(1);
    expect(opened!.link).toContain("/approvisionnement/commandes?id=");

    const notified = await prisma.notification.findMany({ where: { companyId: fixture.companyId, type: "APPROVAL_PENDING", entityId: requestId }, select: { userId: true } });
    expect(notified.map((n) => n.userId)).toContain(fixture.procurement.id);
    // Le demandeur n'est jamais son propre approbateur.
    expect(notified.map((n) => n.userId)).not.toContain(fixture.storekeeper.id);
  });

  it("montre la demande dans la boîte de l'approbateur de l'étape, pas dans celle des autres", async () => {
    const inbox = await request(server()).get("/api/v1/approbations").set(as(procurement)).query({ scope: "inbox" });
    expect(inbox.status).toBe(200);
    expect(inbox.body.data.map((row: { id: string }) => row.id)).toContain(requestId);

    // L'étape 1 revient à l'approvisionnement : la finance ne la voit pas encore.
    const financeInbox = await request(server()).get("/api/v1/approbations").set(as(finance)).query({ scope: "inbox" });
    expect(financeInbox.body.data.map((row: { id: string }) => row.id)).not.toContain(requestId);
  });

  it("refuse un acteur qui ne détient pas le rôle de l'étape courante (403)", async () => {
    const response = await request(server()).post(`/api/v1/approbations/${requestId}/approuver`).set(as(finance)).send({});
    expect(response.status).toBe(403);
  });

  it("refuse l'approbation par le demandeur", async () => {
    const owned = await openRequest({ amount: "100000.00", entityNumber: "MED-BCF-2026-000009", requestedById: fixture.procurement.id });
    const response = await request(server()).post(`/api/v1/approbations/${owned!.id}/approuver`).set(as(procurement)).send({});
    expect(response.status).toBe(409);
    expect(response.body.error.messageKey).toBe("errors.selfApproval");
    await request(server()).post(`/api/v1/approbations/${owned!.id}/annuler`).set(as(procurement)).send({ comment: "Doublon" });
  });

  it("avance à l'étape 2 après l'étape 1, puis termine en APPROVED", async () => {
    const step1 = await request(server()).post(`/api/v1/approbations/${requestId}/approuver`).set(as(procurement)).send({ comment: "Besoin confirmé" });
    expect(step1.status).toBe(200);
    expect(step1.body.data.status).toBe("PENDING");
    expect(step1.body.data.currentStep).toBe(2);

    const financeInbox = await request(server()).get("/api/v1/approbations").set(as(finance)).query({ scope: "inbox" });
    expect(financeInbox.body.data.map((row: { id: string }) => row.id)).toContain(requestId);

    const step2 = await request(server()).post(`/api/v1/approbations/${requestId}/approuver`).set(as(finance)).send({ comment: "Budget disponible" });
    expect(step2.status).toBe(200);
    expect(step2.body.data.status).toBe("APPROVED");
    expect(step2.body.data.completedAt).not.toBeNull();
    expect(step2.body.data.actions).toHaveLength(2);

    const again = await request(server()).post(`/api/v1/approbations/${requestId}/approuver`).set(as(finance)).send({});
    expect(again.status).toBe(409);

    const audits = await prisma.auditLog.findMany({ where: { module: "approvals", entityId: requestId, action: "APPROVE" } });
    expect(audits).toHaveLength(2);
  });

  it("n'ouvre qu'une seule étape quand le montant n'atteint pas le minimum de la seconde", async () => {
    const small = await openRequest({ amount: "100000.00", entityNumber: "MED-BCF-2026-000002", requestedById: fixture.storekeeper.id });
    const approved = await request(server()).post(`/api/v1/approbations/${small!.id}/approuver`).set(as(procurement)).send({});
    expect(approved.status).toBe(200);
    expect(approved.body.data.status).toBe("APPROVED");
  });

  it("rejette une demande et la clôt", async () => {
    const opened = await openRequest({ amount: "900000.00", entityNumber: "MED-BCF-2026-000003", requestedById: fixture.storekeeper.id });
    const missingComment = await request(server()).post(`/api/v1/approbations/${opened!.id}/rejeter`).set(as(procurement)).send({});
    expect(missingComment.status).toBe(400);

    const response = await request(server()).post(`/api/v1/approbations/${opened!.id}/rejeter`).set(as(procurement)).send({ comment: "Fournisseur non agréé" });
    expect(response.status).toBe(200);
    expect(response.body.data.status).toBe("REJECTED");

    const history = await request(server()).get("/api/v1/approbations/historique").set(as(procurement)).query({ status: "REJECTED" });
    expect(history.body.data.map((row: { id: string }) => row.id)).toContain(opened!.id);
  });

  it("refuse une mise à jour d'`approval_actions` : la table est append-only", async () => {
    await expect(
      prisma.$executeRawUnsafe(`UPDATE approval_actions SET comment = 'réécrit' WHERE request_id = '${requestId}'`),
    ).rejects.toThrow(/append-only/);
    await expect(prisma.$executeRawUnsafe(`DELETE FROM approval_actions WHERE request_id = '${requestId}'`)).rejects.toThrow(/append-only/);
  });

  it("annule une demande à la main du demandeur", async () => {
    const opened = await openRequest({ amount: "700000.00", entityNumber: "MED-BCF-2026-000004", requestedById: fixture.warehouse.id });
    // La finance voit les approbations mais n'est ni demandeuse ni gestionnaire.
    const stranger = await request(server()).post(`/api/v1/approbations/${opened!.id}/annuler`).set(as(finance)).send({ comment: "Pas à moi" });
    expect(stranger.status).toBe(403);
    // Et un compte sans `approvals.view` n'atteint même pas la route.
    const outsider = await request(server()).post(`/api/v1/approbations/${opened!.id}/annuler`).set(as(salesRep)).send({ comment: "Pas à moi" });
    expect(outsider.status).toBe(403);

    const response = await request(server()).post(`/api/v1/approbations/${opened!.id}/annuler`).set(as(warehouse)).send({ comment: "Commande abandonnée" });
    expect(response.status).toBe(200);
    expect(response.body.data.status).toBe("CANCELLED");
  });

  it("n'ouvre rien quand aucun workflow actif ne couvre le type", async () => {
    await request(server()).patch(`/api/v1/approbations/workflows/${workflowId}`).set(as(admin)).send({ isActive: false });
    const opened = await openRequest({ amount: "800000.00", entityNumber: "MED-BCF-2026-000005", requestedById: fixture.storekeeper.id });
    expect(opened).toBeNull();
    await request(server()).patch(`/api/v1/approbations/workflows/${workflowId}`).set(as(admin)).send({ isActive: true });
  });

  it("refuse de supprimer un workflow qui porte des demandes", async () => {
    const response = await request(server()).delete(`/api/v1/approbations/workflows/${workflowId}`).set(as(admin));
    expect(response.status).toBe(409);
  });

  // ---------------------------------------------------------------------------
  // Boîte unifiée
  // ---------------------------------------------------------------------------

  it("agrège les approbations en ligne des autres modules, avec `canAct` par permission", async () => {
    const batchId = await seedBatchWithStock({
      companyId: fixture.companyId, productId: stock.productA.id, warehouseId: stock.warehouseA.id,
      batchNumber: "AJU-1", expiresAt: dateIn(300), quantity: "2000", unitCost: "100.00",
    });
    // Un ajustement au-delà du seuil (100 000) reste PENDING_APPROVAL.
    const adjustment = await request(server())
      .post("/api/v1/stocks/ajustements")
      .set(as(keeper))
      .send({
        warehouseId: stock.warehouseA.id,
        reasonCode: "DAMAGE",
        reason: "Palette endommagée par une fuite d'eau",
        items: [{ productId: stock.productA.id, batchId, quantityAfter: "0" }],
      });
    expect(adjustment.status).toBe(201);
    expect(adjustment.body.data.status).toBe("PENDING_APPROVAL");

    const pending = await request(server()).get("/api/v1/approbations/en-attente").set(as(warehouse));
    expect(pending.status).toBe(200);
    const rows = pending.body.data as Array<{ kind: string; id: string; number: string; amount: string; requestedBy: string | null; link: string; canAct: boolean }>;
    const row = rows.find((r) => r.kind === "STOCK_ADJUSTMENT" && r.id === adjustment.body.data.id);
    expect(row).toBeDefined();
    expect(row).toMatchObject({ number: adjustment.body.data.number, amount: "200000.00", requestedBy: "Magasinier Test", canAct: true });
    expect(row!.link).toBe(`/stocks/ajustements?id=${adjustment.body.data.id}`);

    // Le magasinier n'a pas `stock.approve` : il voit la ligne mais ne peut pas trancher.
    const keeperView = await request(server()).get("/api/v1/approbations/en-attente").set(as(keeper));
    expect(keeperView.status).toBe(403);

    const financeView = await request(server()).get("/api/v1/approbations/en-attente").set(as(finance));
    const financeRow = (financeView.body.data as Array<{ kind: string; id: string; canAct: boolean }>).find((r) => r.id === adjustment.body.data.id);
    expect(financeRow?.canAct).toBe(false);
  });

  it("alimente `operations.pendingApprovals` du tableau de bord", async () => {
    const count = await countPendingApprovals(fixture.companyId);
    expect(count).toBeGreaterThan(0);
    const dashboard = await request(server()).get("/api/v1/dashboard").set(as(admin));
    expect(dashboard.status).toBe(200);
    expect(dashboard.body.data.operations.pendingApprovals).toBe(count);
  });
});
