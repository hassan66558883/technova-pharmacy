import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import { owner as prisma } from "../fixtures/company.js";
import { closeTestApp, hasDatabase, seedTestCompany, testApp, tokenFor, type TestFixture } from "../fixtures/company.js";
import { dateIn, seedStockFixture, type StockFixture } from "../fixtures/stock.js";

const describeDb = hasDatabase ? describe : describe.skip;

/**
 * Achats d'une pharmacie : bon de commande (approbation au-delà d'un seuil),
 * réception partielle en lots de quarantaine, contrôle qualité par le
 * pharmacien, facture fournisseur, retour fournisseur.
 */
describeDb("achats : commandes, réceptions, contrôle qualité, retours", () => {
  let app: INestApplication;
  let fixture: TestFixture;
  let stock: StockFixture;
  let admin: string;
  let buyer: string;
  let buyerId: string;
  let manager: string;
  let pharmacist: string;
  let keeper: string;
  let cashier: string;
  const server = () => app.getHttpServer();
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const ids: Record<string, string> = {};

  const onHand = async (batchId: string) => {
    const rows = await prisma.stockLevel.findMany({ where: { batchId }, select: { quantityOnHand: true } });
    return rows.reduce((s, r) => s + Number(r.quantityOnHand), 0);
  };

  beforeAll(async () => {
    app = await testApp();
    fixture = await seedTestCompany();
    stock = await seedStockFixture(fixture.tenantId, fixture.branchId);
    admin = await tokenFor(app, fixture.admin.email);
    manager = await tokenFor(app, fixture.manager.email);
    pharmacist = await tokenFor(app, fixture.pharmacist.email);
    keeper = await tokenFor(app, fixture.storekeeper.email);
    cashier = await tokenFor(app, fixture.cashier.email);

    // Un acheteur : commande et approuve sous le seuil, sans la validation financière.
    const role = await request(server()).post("/api/v1/roles").set(as(admin)).send({
      code: "ACHETEUR", name: "Acheteur",
      permissionKeys: [
        "purchase_orders.view", "purchase_orders.create", "purchase_orders.update", "purchase_orders.approve", "purchase_orders.cancel", "purchase_orders.print",
        "goods_receipts.view", "purchase_returns.view", "purchase_returns.approve", "purchase_returns.update", "suppliers.view", "products.view",
      ],
    });
    if (role.status !== 201) throw new Error(JSON.stringify(role.body));
    const user = await request(server()).post("/api/v1/users").set(as(admin)).send({ fullName: "Acheteur Test", email: "acheteur@test.local", password: "Acheteur@Passe1", mustChangePassword: false, roleIds: [role.body.data.id], allBranches: true });
    if (user.status !== 201) throw new Error(JSON.stringify(user.body));
    buyerId = user.body.data.id;
    buyer = await tokenFor(app, "acheteur@test.local", "Acheteur@Passe1");

    // Par défaut une officine vend dès la réception ; cette pharmacie impose la quarantaine jusqu'au contrôle.
    const quarantine = await request(server()).patch("/api/v1/settings").set(as(admin)).send({ values: { "stock.receiptsToQuarantine": true } });
    if (quarantine.status !== 200) throw new Error(JSON.stringify(quarantine.body));
  });
  afterAll(closeTestApp);

  it("crée un bon de commande numéroté BCF, approuvé directement sous le seuil, puis envoyé", async () => {
    const created = await request(server()).post("/api/v1/achats/commandes").set(as(buyer)).send({
      supplierId: stock.supplierId, warehouseId: stock.warehouseA.id, expectedAt: dateIn(10), paymentTermDays: 30,
      items: [{ productId: stock.productA.id, quantity: "100", unitPrice: "90.00" }, { productId: stock.productB.id, quantity: "50", unitPrice: "48.00" }],
    });
    expect(created.status).toBe(201);
    expect(created.body.data.number).toMatch(/^BCF-\d{4}-\d+$/);
    expect(created.body.data).toMatchObject({ status: "DRAFT", currency: "XAF", total: "11400.00", totalBase: "11400.00" });
    ids.order = created.body.data.id;

    const submitted = await request(server()).post(`/api/v1/achats/commandes/${ids.order}/soumettre`).set(as(buyer));
    expect(submitted.status).toBe(200);
    expect(submitted.body.data.status).toBe("APPROVED");
    expect(submitted.body.data.approvedById).toBe(buyerId);

    const sent = await request(server()).post(`/api/v1/achats/commandes/${ids.order}/envoyer`).set(as(buyer));
    expect(sent.body.data.status).toBe("SENT");

    const document = await request(server()).get(`/api/v1/achats/commandes/${ids.order}/document`).set(as(buyer));
    expect(document.status).toBe(200);
    expect(document.body.data.order.number).toBe(created.body.data.number);
  });

  it("au-dessus du seuil : en attente, auto-approbation refusée, validation financière exigée", async () => {
    const created = await request(server()).post("/api/v1/achats/commandes").set(as(buyer)).send({
      supplierId: stock.supplierId, warehouseId: stock.warehouseA.id,
      items: [{ productId: stock.productA.id, quantity: "10000", unitPrice: "100.00", discountPercent: "5", taxRatePercent: "18" }],
    });
    expect(created.body.data).toMatchObject({ subtotal: "1000000.00", discountTotal: "50000.00", taxTotal: "171000.00", total: "1121000.00" });
    const submitted = await request(server()).post(`/api/v1/achats/commandes/${created.body.data.id}/soumettre`).set(as(buyer));
    expect(submitted.body.data.status).toBe("PENDING_APPROVAL");
    const notification = await prisma.notification.findFirst({ where: { tenantId: fixture.tenantId, type: "PURCHASE_PENDING", entityId: created.body.data.id, userId: fixture.manager.id } });
    expect(notification?.body).toContain("validation finance");

    const self = await request(server()).post(`/api/v1/achats/commandes/${created.body.data.id}/approuver`).set(as(buyer));
    expect(self.status).toBe(409);
    expect(self.body.error.messageKey).toBe("errors.selfApproval");

    // Commandé par l'administrateur : l'acheteur peut approuver, mais pas au-delà du seuil.
    const other = await request(server()).post("/api/v1/achats/commandes").set(as(admin)).send({ supplierId: stock.supplierId, warehouseId: stock.warehouseA.id, items: [{ productId: stock.productA.id, quantity: "10000", unitPrice: "100.00" }] });
    await request(server()).post(`/api/v1/achats/commandes/${other.body.data.id}/soumettre`).set(as(admin));
    const byBuyer = await request(server()).post(`/api/v1/achats/commandes/${other.body.data.id}/approuver`).set(as(buyer));
    expect(byBuyer.status).toBe(409);
    expect(byBuyer.body.error.messageKey).toBe("errors.financeApprovalRequired");

    const byManager = await request(server()).post(`/api/v1/achats/commandes/${created.body.data.id}/approuver`).set(as(manager));
    expect(byManager.status).toBe(200);
    expect(byManager.body.data).toMatchObject({ status: "APPROVED", approvedById: fixture.manager.id, financeApprovedById: fixture.manager.id });
    const cancelled = await request(server()).post(`/api/v1/achats/commandes/${created.body.data.id}/annuler`).set(as(buyer)).send({ reason: "Doublon de test" });
    expect(cancelled.body.data.status).toBe("CANCELLED");
  });

  it("réceptionne partiellement : lots en quarantaine, mouvements PURCHASE_RECEIPT, commande PARTIALLY_RECEIVED", async () => {
    const draft = await request(server()).post("/api/v1/achats/receptions").set(as(keeper)).send({
      purchaseOrderId: ids.order, deliveryNoteRef: "BL-7781", invoiceRef: "FAC-2026-0042",
      items: [
        { productId: stock.productA.id, batchNumber: "RA1", expiresAt: dateIn(365), manufacturedAt: dateIn(-30), quantityReceived: "60", locationId: stock.locationA1.id },
        { productId: stock.productB.id, batchNumber: "RB1", expiresAt: dateIn(400), quantityReceived: "50" },
      ],
    });
    expect(draft.status).toBe(201);
    expect(draft.body.data.number).toMatch(/^REC-/);
    expect(draft.body.data.totalValue).toBe("7800.00");
    ids.receipt = draft.body.data.id;

    const received = await request(server()).post(`/api/v1/achats/receptions/${ids.receipt}/receptionner`).set(as(keeper)).send({});
    expect(received.status).toBe(200);
    expect(received.body.data.status).toBe("RECEIVED");
    expect(received.body.data.purchaseOrder.status).toBe("PARTIALLY_RECEIVED");
    const batches = await prisma.inventoryBatch.findMany({ where: { tenantId: fixture.tenantId, batchNumber: { in: ["RA1", "RB1"] } }, orderBy: { batchNumber: "asc" } });
    expect(batches.map((b) => b.status)).toEqual(["QUARANTINE", "QUARANTINE"]);
    ids.batchRA1 = batches[0]!.id;
    expect(await prisma.inventoryTransaction.count({ where: { tenantId: fixture.tenantId, transactionType: "PURCHASE_RECEIPT", referenceId: ids.receipt } })).toBe(2);
    expect(await onHand(ids.batchRA1)).toBe(60);

    // Un lot en quarantaine ne se vend pas : le FEFO ne le propose pas.
    const fefo = await request(server()).post("/api/v1/stocks/fefo/simuler").set(as(pharmacist)).send({ warehouseId: stock.warehouseA.id, productId: stock.productA.id, quantity: "1" });
    expect(fefo.body.data.allocations).toEqual([]);

    const over = await request(server()).post("/api/v1/achats/receptions").set(as(keeper)).send({ purchaseOrderId: ids.order, items: [{ productId: stock.productA.id, batchNumber: "RA2", expiresAt: dateIn(365), quantityReceived: "50" }] });
    const overReceive = await request(server()).post(`/api/v1/achats/receptions/${over.body.data.id}/receptionner`).set(as(keeper)).send({});
    expect(overReceive.status).toBe(409);
    expect(overReceive.body.error.messageKey).toBe("errors.receiptExceedsOrder");
    expect(await prisma.inventoryBatch.count({ where: { batchNumber: "RA2" } })).toBe(0);
  });

  it("contrôle qualité par le pharmacien : rejet motivé, lot libéré, facture fournisseur émise", async () => {
    const receipt = (await request(server()).get(`/api/v1/achats/receptions/${ids.receipt}`).set(as(pharmacist))).body.data;
    const itemA = receipt.items.find((i: { productId: string }) => i.productId === stock.productA.id);
    const itemB = receipt.items.find((i: { productId: string }) => i.productId === stock.productB.id);

    expect((await request(server()).post(`/api/v1/achats/receptions/${ids.receipt}/controle-qualite`).set(as(cashier)).send({ items: [] })).status).toBe(403);
    const noReason = await request(server()).post(`/api/v1/achats/receptions/${ids.receipt}/controle-qualite`).set(as(pharmacist)).send({ items: [{ itemId: itemA.id, quantityAccepted: "55", quantityRejected: "5" }, { itemId: itemB.id, quantityAccepted: "50" }] });
    expect(noReason.status).toBe(409);
    expect(noReason.body.error.messageKey).toBe("errors.rejectReasonRequired");
    await expect(prisma.$executeRawUnsafe(`UPDATE goods_receipt_items SET quantity_rejected = 1, reject_reason = NULL WHERE id = '${itemA.id}'`)).rejects.toThrow(/goods_receipt_items_rejection_reasoned/);

    const qc = await request(server()).post(`/api/v1/achats/receptions/${ids.receipt}/controle-qualite`).set(as(pharmacist)).send({
      items: [{ itemId: itemA.id, quantityAccepted: "55", quantityRejected: "5", rejectReason: "Cartons écrasés" }, { itemId: itemB.id, quantityAccepted: "50", quantityRejected: "0" }],
    });
    expect(qc.status).toBe(200);
    expect(qc.body.data).toMatchObject({ status: "COMPLETED", qcStatus: "PARTIAL" });
    expect(await onHand(ids.batchRA1)).toBe(55);
    const batch = await prisma.inventoryBatch.findUniqueOrThrow({ where: { id: ids.batchRA1 } });
    expect(batch.status).toBe("RELEASED");
    expect(batch.releasedById).toBe(fixture.pharmacist.id);

    const invoices = qc.body.data.supplierInvoices as Array<{ id: string; status: string; total: string }>;
    expect(invoices).toHaveLength(1);
    expect(invoices[0]).toMatchObject({ status: "ISSUED", total: "7350.00" });
    const invoice = await prisma.supplierInvoice.findUniqueOrThrow({ where: { id: invoices[0]!.id } });
    expect(invoice.supplierInvoiceNumber).toBe("FAC-2026-0042");
    expect(invoice.dueDate.toISOString().slice(0, 10)).toBe(dateIn(30));
  });

  it("retour fournisseur : demande, approbation par un autre, expédition qui sort le stock, clôture avec avoir", async () => {
    const created = await request(server()).post("/api/v1/achats/retours").set(as(keeper)).send({
      supplierId: stock.supplierId, warehouseId: stock.warehouseA.id, goodsReceiptId: ids.receipt, reason: "Emballages non conformes",
      items: [{ productId: stock.productA.id, batchId: ids.batchRA1, quantity: "5", reason: "Blister percé" }],
    });
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ status: "REQUESTED", totalValue: "450.00" });
    const id = created.body.data.id as string;
    expect((await request(server()).post(`/api/v1/achats/retours/${id}/approuver`).set(as(keeper))).status).toBe(403);
    expect((await request(server()).post(`/api/v1/achats/retours/${id}/expedier`).set(as(buyer))).status).toBe(409);
    expect((await request(server()).post(`/api/v1/achats/retours/${id}/approuver`).set(as(buyer))).body.data.status).toBe("APPROVED");
    const shipped = await request(server()).post(`/api/v1/achats/retours/${id}/expedier`).set(as(buyer));
    expect(shipped.status).toBe(200);
    const movement = await prisma.inventoryTransaction.findFirst({ where: { tenantId: fixture.tenantId, transactionType: "SUPPLIER_RETURN", referenceId: id } });
    expect(movement?.quantity.toString()).toBe("-5");
    expect(await onHand(ids.batchRA1)).toBe(50);
    const closed = await request(server()).post(`/api/v1/achats/retours/${id}/cloturer`).set(as(buyer)).send({ creditNoteRef: "AV-2026-12" });
    expect(closed.body.data).toMatchObject({ status: "CLOSED", creditNoteRef: "AV-2026-12" });
  });

  it("refuse les achats au caissier, consigne chaque étape et alimente la performance du fournisseur", async () => {
    expect((await request(server()).get("/api/v1/achats/commandes").set(as(cashier))).status).toBe(403);
    expect((await request(server()).post("/api/v1/achats/commandes").set(as(pharmacist)).send({ supplierId: stock.supplierId, warehouseId: stock.warehouseA.id, items: [{ productId: stock.productA.id, quantity: "1", unitPrice: "1" }] })).status).toBe(403);

    const entries = await prisma.auditLog.findMany({ where: { tenantId: fixture.tenantId, module: "procurement" }, select: { action: true, entityType: true } });
    const has = (action: string, entityType: string) => entries.some((e) => e.action === action && e.entityType === entityType);
    expect(has("CREATE", "purchase_order")).toBe(true);
    expect(has("APPROVE", "purchase_order")).toBe(true);
    expect(has("STOCK_MOVE", "goods_receipt")).toBe(true);
    expect(has("CREATE", "supplier_invoice")).toBe(true);
    expect(has("STOCK_MOVE", "purchase_return")).toBe(true);
    expect(has("PRINT", "purchase_order")).toBe(true);

    const performance = await request(server()).get(`/api/v1/fournisseurs/${stock.supplierId}/performance`).set(as(manager));
    expect(performance.status).toBe(200);
    expect(performance.body.data).toMatchObject({ qcLines: 2, rejectedLines: 1, returns: 1 });
    const history = await request(server()).get(`/api/v1/fournisseurs/${stock.supplierId}/historique`).set(as(manager));
    expect(history.body.data.purchases.length).toBeGreaterThanOrEqual(1);
  });
});
