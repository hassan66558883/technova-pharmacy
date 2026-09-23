import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import { prisma } from "../../src/core/db.js";
import { RegulatoryService } from "../../src/modules/regulatory/regulatory.service.js";
import { closeTestApp, hasDatabase, seedTestCompany, testApp, tokenFor, type TestFixture } from "../fixtures/company.js";
import { dateIn, seedBatchWithStock, seedStockFixture, type StockFixture } from "../fixtures/stock.js";

const describeDb = hasDatabase ? describe : describe.skip;

describeDb("réglementation : documents, expiration, rappels, conformité", () => {
  let app: INestApplication;
  let fixture: TestFixture;
  let stock: StockFixture;
  let admin: string;
  let compliance: string;
  let keeper: string;
  let customerId: string;
  let deliveredBatchId: string;
  const server = () => app.getHttpServer();
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    app = await testApp();
    fixture = await seedTestCompany();
    stock = await seedStockFixture(fixture.companyId);
    admin = await tokenFor(app, fixture.admin.email);
    compliance = await tokenFor(app, fixture.compliance.email);
    keeper = await tokenFor(app, fixture.storekeeper.email);

    // Un lot du produit A, livré à un client : le rappel doit le retrouver.
    deliveredBatchId = await seedBatchWithStock({
      companyId: fixture.companyId,
      productId: stock.productA.id,
      warehouseId: stock.warehouseA.id,
      batchNumber: "RAPPEL-1",
      expiresAt: dateIn(200),
      quantity: "80",
    });
    // Le lot vient d'un fournisseur : la conformité doit exiger sa licence.
    await prisma.inventoryBatch.update({ where: { id: deliveredBatchId }, data: { supplierId: stock.supplierId } });

    const customer = await prisma.customer.create({
      data: { companyId: fixture.companyId, code: "MED-CLI-2026-000001", name: "Pharmacie du Fleuve", customerType: "PHARMACY" },
      select: { id: true },
    });
    customerId = customer.id;

    const order = await prisma.salesOrder.create({
      data: {
        companyId: fixture.companyId, customerId, warehouseId: stock.warehouseA.id,
        number: "MED-CMD-2026-000001", status: "DELIVERED", total: "20000.00", subtotal: "20000.00",
        items: { create: [{ productId: stock.productA.id, quantity: "20", deliveredQuantity: "20", unitPrice: "1000.00", lineTotal: "20000.00" }] },
      },
      select: { id: true, items: { select: { id: true } } },
    });
    await prisma.delivery.create({
      data: {
        companyId: fixture.companyId, salesOrderId: order.id, customerId, warehouseId: stock.warehouseA.id,
        number: "MED-BL-2026-000001", status: "DELIVERED", deliveredAt: new Date(), podRecipientName: "Madame Djimet", podAt: new Date(),
        items: { create: [{ salesOrderItemId: order.items[0]!.id, productId: stock.productA.id, batchId: deliveredBatchId, quantity: "20", pickedQuantity: "20", deliveredQuantity: "20" }] },
      },
    });
  });
  afterAll(closeTestApp);

  // ---------------------------------------------------------------------------
  // Documents réglementaires
  // ---------------------------------------------------------------------------

  const documents: Record<string, string> = {};

  it("refuse un document réglementaire à qui n'a pas la permission", async () => {
    const response = await request(server())
      .post("/api/v1/reglementation/documents")
      .set(as(keeper))
      .field("docType", "AUTHORIZATION")
      .field("title", "Autorisation d'exercer");
    expect(response.status).toBe(403);
  });

  it("enregistre une autorisation de société et l'audite", async () => {
    const response = await request(server())
      .post("/api/v1/reglementation/documents")
      .set(as(compliance))
      .field("docType", "AUTHORIZATION")
      .field("title", "Autorisation d'ouverture")
      .field("reference", "AUT-2026-01")
      .field("entityType", "COMPANY")
      .field("issuedBy", "Ministère de la Santé publique")
      .field("issuedAt", dateIn(-30))
      .field("expiresAt", dateIn(400));
    expect(response.status).toBe(201);
    expect(response.body.data).toMatchObject({ docType: "AUTHORIZATION", entityType: "COMPANY", status: "VALID" });
    documents.authorization = response.body.data.id;

    const audit = await prisma.auditLog.findFirst({ where: { module: "regulatory", entityId: documents.authorization, action: "CREATE" } });
    expect(audit).not.toBeNull();
  });

  it("refuse un document d'entité sans identifiant", async () => {
    const response = await request(server())
      .post("/api/v1/reglementation/documents")
      .set(as(compliance))
      .field("docType", "PRODUCT_REGISTRATION")
      .field("title", "Sans produit")
      .field("entityType", "PRODUCT");
    expect(response.status).toBe(409);
  });

  it("refuse une expiration antérieure à la délivrance", async () => {
    const response = await request(server())
      .post("/api/v1/reglementation/documents")
      .set(as(compliance))
      .field("docType", "LICENSE")
      .field("title", "Licence incohérente")
      .field("issuedAt", dateIn(10))
      .field("expiresAt", dateIn(5));
    expect(response.status).toBe(400);
  });

  it("un enregistrement produit VALID fait passer le produit en REGISTERED", async () => {
    const response = await request(server())
      .post("/api/v1/reglementation/documents")
      .set(as(compliance))
      .field("docType", "PRODUCT_REGISTRATION")
      .field("title", "Enregistrement Amoxicilline 500 mg")
      .field("reference", "AMM-TD-2026-014")
      .field("entityType", "PRODUCT")
      .field("entityId", stock.productA.id)
      .field("expiresAt", dateIn(20));
    expect(response.status).toBe(201);
    expect(response.body.data.entityLabel).toBe("Amoxicilline 500 mg");
    documents.registrationA = response.body.data.id;

    const product = await prisma.product.findUniqueOrThrow({ where: { id: stock.productA.id }, select: { regulatoryStatus: true, registrationNumber: true } });
    expect(product.regulatoryStatus).toBe("REGISTERED");
    expect(product.registrationNumber).toBe("AMM-TD-2026-014");
  });

  it("liste et filtre les documents, et les retrouve par entité", async () => {
    const list = await request(server()).get("/api/v1/reglementation/documents").set(as(compliance)).query({ docType: "PRODUCT_REGISTRATION" });
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(1);

    const byEntity = await request(server()).get(`/api/v1/reglementation/documents/entite/PRODUCT/${stock.productA.id}`).set(as(compliance));
    expect(byEntity.status).toBe(200);
    expect(byEntity.body.data).toHaveLength(1);
    expect(byEntity.body.data[0].reference).toBe("AMM-TD-2026-014");
  });

  it("le tableau de bord compte par statut et signale les produits non enregistrés", async () => {
    const response = await request(server()).get("/api/v1/reglementation/tableau-de-bord").set(as(compliance));
    expect(response.status).toBe(200);
    expect(response.body.data.counters.total).toBe(2);
    // Produit A enregistré ; B et C ne le sont pas.
    expect(response.body.data.unregisteredCount).toBe(2);
    expect(response.body.data.byType.map((b: { docType: string }) => b.docType).sort()).toEqual(["AUTHORIZATION", "PRODUCT_REGISTRATION"]);
  });

  // ---------------------------------------------------------------------------
  // Passe d'expiration
  // ---------------------------------------------------------------------------

  it("la passe marque EXPIRING sous l'horizon et notifie une seule fois par jour", async () => {
    const first = await request(server()).post("/api/v1/reglementation/documents/rafraichir").set(as(compliance));
    expect(first.status).toBe(200);
    // L'enregistrement produit expire dans 20 jours : sous l'horizon de 60 jours.
    expect(first.body.data.expiring).toBe(1);
    expect(first.body.data.notifications).toBeGreaterThan(0);

    const document = await prisma.regulatoryDocument.findUniqueOrThrow({ where: { id: documents.registrationA! }, select: { status: true } });
    expect(document.status).toBe("EXPIRING");
    // EXPIRING reste « en règle » : le produit garde REGISTERED.
    const product = await prisma.product.findUniqueOrThrow({ where: { id: stock.productA.id }, select: { regulatoryStatus: true } });
    expect(product.regulatoryStatus).toBe("REGISTERED");

    const after = await prisma.notification.count({ where: { companyId: fixture.companyId, type: "REGULATORY_EXPIRING" } });
    const second = await request(server()).post("/api/v1/reglementation/documents/rafraichir").set(as(compliance));
    expect(second.status).toBe(200);
    expect(second.body.data.notifications).toBe(0);
    expect(await prisma.notification.count({ where: { companyId: fixture.companyId, type: "REGULATORY_EXPIRING" } })).toBe(after);
  });

  it("la passe marque EXPIRED après la date et suspend le produit", async () => {
    await prisma.regulatoryDocument.update({ where: { id: documents.registrationA! }, data: { expiresAt: new Date(`${dateIn(-1)}T00:00:00.000Z`) } });
    const response = await request(server()).post("/api/v1/reglementation/documents/rafraichir").set(as(compliance));
    expect(response.status).toBe(200);
    expect(response.body.data.expired).toBe(1);

    const document = await prisma.regulatoryDocument.findUniqueOrThrow({ where: { id: documents.registrationA! }, select: { status: true } });
    expect(document.status).toBe("EXPIRED");
    const product = await prisma.product.findUniqueOrThrow({ where: { id: stock.productA.id }, select: { regulatoryStatus: true } });
    expect(product.regulatoryStatus).toBe("EXPIRED");
  });

  it("une révocation suspend le produit", async () => {
    const response = await request(server())
      .patch(`/api/v1/reglementation/documents/${documents.registrationA}`)
      .set(as(compliance))
      .field("status", "SUSPENDED");
    expect(response.status).toBe(200);
    const product = await prisma.product.findUniqueOrThrow({ where: { id: stock.productA.id }, select: { regulatoryStatus: true } });
    expect(product.regulatoryStatus).toBe("SUSPENDED");

    // Remise en règle pour la suite : le rappel et la conformité repartent d'un produit enregistré.
    const back = await request(server())
      .patch(`/api/v1/reglementation/documents/${documents.registrationA}`)
      .set(as(compliance))
      .field("status", "VALID")
      .field("expiresAt", dateIn(300));
    expect(back.status).toBe(200);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: stock.productA.id }, select: { regulatoryStatus: true } })).regulatoryStatus).toBe("REGISTERED");
  });

  it("n'exécute la passe que pour la société de l'acteur", async () => {
    const service = app.get(RegulatoryService);
    const other = await prisma.company.create({ data: { slug: `autre-${Date.now()}`, name: "Autre société", code: "AUT" } });
    const result = await service.runPass(other.id, { id: null, label: "Test", companyId: other.id, branchId: null });
    expect(result).toEqual({ expired: 0, expiring: 0, notifications: 0 });
    await prisma.company.delete({ where: { id: other.id } });
  });

  // ---------------------------------------------------------------------------
  // Rappels
  // ---------------------------------------------------------------------------

  let recallId = "";

  it("ouvre un rappel : lots RECALLED motivés, clients retrouvés, notification critique", async () => {
    const response = await request(server())
      .post("/api/v1/reglementation/rappels")
      .set(as(compliance))
      .send({
        productId: stock.productA.id,
        batchIds: [deliveredBatchId],
        reason: "Défaut de stérilité signalé par le fabricant",
        severity: "CRITICAL",
        initiatedBy: "MANUFACTURER",
        reference: "FAB-2026-77",
      });
    expect(response.status).toBe(201);
    recallId = response.body.data.id;
    expect(response.body.data.number).toMatch(/^MED-RAP-\d{4}-\d{6}$/);
    expect(response.body.data.status).toBe("OPEN");
    expect(response.body.data.items).toHaveLength(1);
    expect(response.body.data.items[0]).toMatchObject({ quantityInStock: "80.000", quantitySold: "20.000" });
    expect(response.body.data.totals).toMatchObject({ quantityAffected: "100.000", recoveryRate: "0.00" });

    const batch = await prisma.inventoryBatch.findUniqueOrThrow({ where: { id: deliveredBatchId }, select: { status: true, statusReason: true } });
    expect(batch.status).toBe("RECALLED");
    expect(batch.statusReason).toContain("Rappel MED-RAP-");

    const notifications = await prisma.notification.findMany({ where: { companyId: fixture.companyId, entityType: "product_recall", severity: "critical" }, select: { userId: true } });
    expect(notifications.length).toBeGreaterThan(0);

    const audit = await prisma.auditLog.findFirst({ where: { module: "regulatory", entityType: "product_recall", entityId: recallId, action: "CREATE" } });
    expect(audit?.summary).toContain("1 client(s) concerné(s)");
  });

  it("retrouve les clients concernés depuis la livraison", async () => {
    const response = await request(server()).get(`/api/v1/reglementation/rappels/${recallId}/clients-concernes`).set(as(compliance));
    expect(response.status).toBe(200);
    expect(response.body.data).toHaveLength(1);
    expect(response.body.data[0]).toMatchObject({
      customerId,
      customerName: "Pharmacie du Fleuve",
      quantity: "20.000",
      documentNumber: "MED-BL-2026-000001",
      source: "DELIVERY",
    });
  });

  it("refuse un lot qui n'appartient pas au produit rappelé", async () => {
    const otherBatch = await seedBatchWithStock({
      companyId: fixture.companyId, productId: stock.productB.id, warehouseId: stock.warehouseB.id,
      batchNumber: "AUTRE-1", expiresAt: dateIn(120), quantity: "10",
    });
    const response = await request(server())
      .post("/api/v1/reglementation/rappels")
      .set(as(compliance))
      .send({ productId: stock.productA.id, batchIds: [otherBatch], reason: "Lot étranger" });
    expect(response.status).toBe(409);
  });

  it("enregistre la récupération puis refuse d'en récupérer plus que rappelé", async () => {
    const tooMuch = await request(server())
      .post(`/api/v1/reglementation/rappels/${recallId}/enregistrer-recuperation`)
      .set(as(compliance))
      .send({ items: [{ batchId: deliveredBatchId, quantityRecovered: "150" }] });
    expect(tooMuch.status).toBe(409);

    const response = await request(server())
      .post(`/api/v1/reglementation/rappels/${recallId}/enregistrer-recuperation`)
      .set(as(compliance))
      .send({ items: [{ batchId: deliveredBatchId, quantityRecovered: "90", customersNotified: 1 }] });
    expect(response.status).toBe(200);
    expect(response.body.data.status).toBe("IN_PROGRESS");
    expect(response.body.data.totals).toMatchObject({ quantityRecovered: "90.000", customersNotified: 1, recoveryRate: "90.00" });
  });

  it("clôture le rappel avec son taux de récupération, et refuse une seconde clôture", async () => {
    const forbidden = await request(server()).post(`/api/v1/reglementation/rappels/${recallId}/cloturer`).set(as(keeper)).send({});
    expect(forbidden.status).toBe(403);

    const response = await request(server()).post(`/api/v1/reglementation/rappels/${recallId}/cloturer`).set(as(compliance)).send({ actions: "Lots détruits sur procès-verbal" });
    expect(response.status).toBe(200);
    expect(response.body.data.status).toBe("CLOSED");
    expect(response.body.data.totals.recoveryRate).toBe("90.00");

    const again = await request(server()).post(`/api/v1/reglementation/rappels/${recallId}/cloturer`).set(as(compliance)).send({});
    expect(again.status).toBe(409);

    const audit = await prisma.auditLog.findFirst({ where: { module: "regulatory", entityId: recallId, action: "APPROVE" } });
    expect(audit?.summary).toContain("90.00");
  });

  it("produit le rapport imprimable du rappel et l'audite", async () => {
    const response = await request(server()).get(`/api/v1/reglementation/rappels/${recallId}/rapport`).set(as(compliance));
    expect(response.status).toBe(200);
    expect(response.body.data.recall.number).toMatch(/^MED-RAP-/);
    expect(response.body.data.customerCount).toBe(1);
    expect(response.body.data.company.name).toBe("Afrique Pharma Test");

    const audit = await prisma.auditLog.findFirst({ where: { module: "regulatory", entityId: recallId, action: "PRINT" } });
    expect(audit).not.toBeNull();
  });

  // ---------------------------------------------------------------------------
  // Conformité
  // ---------------------------------------------------------------------------

  it("classe les produits conformes et non conformes avec leurs raisons", async () => {
    const response = await request(server()).get("/api/v1/reglementation/conformite").set(as(compliance));
    expect(response.status).toBe(200);
    const rows = response.body.data as Array<{ productId: string; compliant: boolean; reasons: string[] }>;
    const productA = rows.find((row) => row.productId === stock.productA.id);
    const productB = rows.find((row) => row.productId === stock.productB.id);
    // Le produit A est enregistré mais son fournisseur n'a pas de licence.
    expect(productA?.reasons).toContain("SUPPLIER_LICENSE_MISSING");
    expect(productB?.compliant).toBe(false);
    expect(productB?.reasons).toContain("REGISTRATION_MISSING");

    const filtered = await request(server()).get("/api/v1/reglementation/conformite").set(as(compliance)).query({ nonCompliantOnly: true });
    expect(filtered.body.data.every((row: { compliant: boolean }) => !row.compliant)).toBe(true);
  });

  it("une licence fournisseur valide lève la raison correspondante", async () => {
    const created = await request(server())
      .post("/api/v1/reglementation/documents")
      .set(as(compliance))
      .field("docType", "LICENSE")
      .field("title", "Licence d'importation Fournisseur Test")
      .field("entityType", "SUPPLIER")
      .field("entityId", stock.supplierId)
      .field("expiresAt", dateIn(300));
    expect(created.status).toBe(201);

    const response = await request(server()).get("/api/v1/reglementation/conformite").set(as(compliance));
    const productA = (response.body.data as Array<{ productId: string; compliant: boolean; reasons: string[] }>).find((row) => row.productId === stock.productA.id);
    expect(productA?.reasons).not.toContain("SUPPLIER_LICENSE_MISSING");
    expect(productA?.compliant).toBe(true);
  });

  it("supprime un document et laisse sa trace d'audit", async () => {
    const response = await request(server()).delete(`/api/v1/reglementation/documents/${documents.authorization}`).set(as(admin));
    expect(response.status).toBe(200);
    expect(await prisma.regulatoryDocument.findUnique({ where: { id: documents.authorization! } })).toBeNull();
    const audit = await prisma.auditLog.findFirst({ where: { module: "regulatory", entityId: documents.authorization, action: "DELETE" } });
    expect(audit).not.toBeNull();
  });
});
