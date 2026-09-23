import { money } from "@medpharma/shared";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import { prisma } from "../../src/core/db.js";
import { closeTestApp, hasDatabase, seedTestCompany, testApp, tokenFor, type TestFixture } from "../fixtures/company.js";
import { dateIn, seedStockFixture, type StockFixture } from "../fixtures/stock.js";

const describeDb = hasDatabase ? describe : describe.skip;

/**
 * Approvisionnement et importation (§14, §15, §22, §44) : la chaîne complète
 * demande → devis → commande → réception → contrôle qualité → facture, le
 * dossier d'importation et son coût rendu, le retour fournisseur, les taux.
 */
describeDb("approvisionnement : demandes, devis, commandes, réceptions, importations, retours, taux", () => {
  let app: INestApplication;
  let fixture: TestFixture;
  let stock: StockFixture;
  let admin: string;
  let buyer: string;
  let manager: string;
  let finance: string;
  let warehouse: string;
  let keeper: string;
  let rep: string;
  let usdSupplierId: string;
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
    stock = await seedStockFixture(fixture.companyId);
    const usd = await prisma.supplier.create({ data: { companyId: fixture.companyId, code: "MED-FRN-2026-000002", name: "Overseas Pharma Ltd", currency: "USD", paymentTermDays: 45, country: "Inde" } });
    usdSupplierId = usd.id;
    await prisma.exchangeRate.create({ data: { companyId: fixture.companyId, currency: "USD", rate: "600.000000", validFrom: new Date(`${dateIn(-10)}T00:00:00.000Z`), source: "test" } });
    admin = await tokenFor(app, fixture.admin.email);
    buyer = await tokenFor(app, fixture.procurement.email);
    manager = await tokenFor(app, fixture.manager.email);
    finance = await tokenFor(app, fixture.finance.email);
    warehouse = await tokenFor(app, fixture.warehouse.email);
    keeper = await tokenFor(app, fixture.storekeeper.email);
    rep = await tokenFor(app, fixture.salesRep.email);
  });
  afterAll(closeTestApp);

  // ---------------------------------------------------------------------------
  // Demande d'achat
  // ---------------------------------------------------------------------------

  it("crée une demande d'achat numérotée DA, la soumet et notifie les approbateurs", async () => {
    const created = await request(server())
      .post("/api/v1/achats/demandes")
      .set(as(buyer))
      .send({ priority: "HIGH", neededBy: dateIn(30), justification: "Rupture prévue sur les antibiotiques", warehouseId: stock.warehouseA.id, items: [{ productId: stock.productA.id, quantity: "100", estimatedUnitPrice: "100.00" }, { productId: stock.productB.id, quantity: "50", estimatedUnitPrice: "50.00" }] });
    expect(created.status).toBe(201);
    expect(created.body.data.number).toMatch(/^MED-DA-\d{4}-000001$/);
    expect(created.body.data.status).toBe("DRAFT");
    expect(created.body.data.estimatedTotal).toBe("12500.00");
    ids.request = created.body.data.id;

    const submitted = await request(server()).post(`/api/v1/achats/demandes/${ids.request}/soumettre`).set(as(buyer));
    expect(submitted.status).toBe(200);
    expect(submitted.body.data.status).toBe("SUBMITTED");
    const notification = await prisma.notification.findFirst({ where: { companyId: fixture.companyId, type: "APPROVAL_PENDING", entityType: "purchase_request", entityId: ids.request, userId: fixture.manager.id } });
    expect(notification?.title).toContain("MED-DA-");
  });

  it("refuse l'auto-approbation, puis un autre approbateur approuve", async () => {
    const self = await request(server()).post(`/api/v1/achats/demandes/${ids.request}/approuver`).set(as(buyer));
    expect(self.status).toBe(409);
    expect(self.body.error.messageKey).toBe("errors.selfApproval");
    const approved = await request(server()).post(`/api/v1/achats/demandes/${ids.request}/approuver`).set(as(manager));
    expect(approved.status).toBe(200);
    expect(approved.body.data.status).toBe("APPROVED");
    expect(approved.body.data.approvedById).toBe(fixture.manager.id);
    await expect(prisma.$executeRawUnsafe(`UPDATE purchase_requests SET approved_by = NULL WHERE id = '${ids.request}'`)).rejects.toThrow(/purchase_requests_approval_signed/);
  });

  // ---------------------------------------------------------------------------
  // Devis fournisseurs et comparaison
  // ---------------------------------------------------------------------------

  it("crée deux demandes de prix depuis la demande, enregistre les offres au taux du jour et les compare", async () => {
    const local = await request(server()).post("/api/v1/achats/devis").set(as(buyer)).send({ supplierId: stock.supplierId, purchaseRequestId: ids.request });
    expect(local.status).toBe(201);
    expect(local.body.data.number).toMatch(/^MED-DP-/);
    expect(local.body.data.items).toHaveLength(2);
    ids.quoteLocal = local.body.data.id;
    const overseas = await request(server()).post("/api/v1/achats/devis").set(as(buyer)).send({ supplierId: usdSupplierId, purchaseRequestId: ids.request });
    expect(overseas.status).toBe(201);
    expect(overseas.body.data.currency).toBe("USD");
    expect(overseas.body.data.exchangeRate).toBe("600.000000");
    ids.quoteOverseas = overseas.body.data.id;
    expect((await request(server()).get(`/api/v1/achats/demandes/${ids.request}`).set(as(buyer))).body.data.status).toBe("QUOTED");

    for (const id of [ids.quoteLocal, ids.quoteOverseas]) expect((await request(server()).post(`/api/v1/achats/devis/${id}/envoyer`).set(as(buyer))).body.data.status).toBe("SENT");

    const localItems = local.body.data.items as Array<{ id: string; productId: string }>;
    const offerLocal = await request(server()).post(`/api/v1/achats/devis/${ids.quoteLocal}/enregistrer-offre`).set(as(buyer)).send({
      currency: "XAF", leadTimeDays: 7, validUntil: dateIn(20),
      items: [{ itemId: localItems.find((i) => i.productId === stock.productA.id)!.id, unitPrice: "95.00" }, { itemId: localItems.find((i) => i.productId === stock.productB.id)!.id, unitPrice: "48.00" }],
    });
    expect(offerLocal.status).toBe(200);
    expect(offerLocal.body.data).toMatchObject({ status: "RECEIVED", totalAmount: "11900.00", totalBase: "11900.00", exchangeRate: "1.000000" });

    const overseasItems = overseas.body.data.items as Array<{ id: string; productId: string }>;
    const offerOverseas = await request(server()).post(`/api/v1/achats/devis/${ids.quoteOverseas}/enregistrer-offre`).set(as(buyer)).send({
      currency: "USD", leadTimeDays: 45,
      items: [{ itemId: overseasItems.find((i) => i.productId === stock.productA.id)!.id, unitPrice: "0.15" }, { itemId: overseasItems.find((i) => i.productId === stock.productB.id)!.id, unitPrice: "0.08" }],
    });
    expect(offerOverseas.status).toBe(200);
    expect(offerOverseas.body.data).toMatchObject({ status: "RECEIVED", totalAmount: "19.00", totalBase: "11400.00", exchangeRate: "600.000000" });

    const comparison = await request(server()).get("/api/v1/achats/devis/comparaison").set(as(buyer)).query({ purchaseRequestId: ids.request });
    expect(comparison.status).toBe(200);
    expect(comparison.body.data.baseCurrency).toBe("XAF");
    expect(comparison.body.data.receivedCount).toBe(2);
    const rowA = comparison.body.data.rows.find((r: { productId: string }) => r.productId === stock.productA.id);
    const offersA = rowA.offers as Array<{ quotationId: string; unitPriceBase: string; cheapest: boolean }>;
    expect(offersA.find((o) => o.quotationId === ids.quoteOverseas)).toMatchObject({ unitPriceBase: "90.00", cheapest: true });
    expect(offersA.find((o) => o.quotationId === ids.quoteLocal)).toMatchObject({ unitPriceBase: "95.00", cheapest: false });
    const rowB = comparison.body.data.rows.find((r: { productId: string }) => r.productId === stock.productB.id);
    expect((rowB.offers as Array<{ cheapest: boolean }>).every((o) => o.cheapest)).toBe(true);
    expect(comparison.body.data.quotations.find((qq: { id: string }) => qq.id === ids.quoteOverseas).cheapestTotal).toBe(true);
  });

  it("retient une offre : les autres devis de la demande sont rejetés", async () => {
    const selected = await request(server()).post(`/api/v1/achats/devis/${ids.quoteOverseas}/selectionner`).set(as(buyer));
    expect(selected.status).toBe(200);
    expect(selected.body.data.status).toBe("SELECTED");
    expect((await request(server()).get(`/api/v1/achats/devis/${ids.quoteLocal}`).set(as(buyer))).body.data.status).toBe("REJECTED");
    const again = await request(server()).post(`/api/v1/achats/devis/${ids.quoteLocal}/selectionner`).set(as(buyer));
    expect(again.status).toBe(409);
  });

  // ---------------------------------------------------------------------------
  // Bon de commande : devise, taux, seuil d'approbation
  // ---------------------------------------------------------------------------

  it("crée le bon de commande depuis le devis retenu : lignes et prix repris, taux conservé, total converti, approbation directe sous le seuil", async () => {
    const created = await request(server()).post("/api/v1/achats/commandes").set(as(buyer)).send({ supplierId: usdSupplierId, warehouseId: stock.warehouseA.id, supplierQuotationId: ids.quoteOverseas, expectedAt: dateIn(45), isImport: true });
    expect(created.status).toBe(201);
    expect(created.body.data.number).toMatch(/^MED-BCF-/);
    expect(created.body.data).toMatchObject({ status: "DRAFT", currency: "USD", exchangeRate: "600.000000", subtotal: "19.00", total: "19.00", totalBase: "11400.00", paymentTermDays: 45 });
    expect(created.body.data.purchaseRequest.id).toBe(ids.request);
    expect(created.body.data.items).toHaveLength(2);
    const lineA = created.body.data.items.find((i: { productId: string }) => i.productId === stock.productA.id);
    expect(lineA).toMatchObject({ quantity: "100.000", unitPrice: "0.15", lineTotal: "15.00", unitCostBase: "90.00" });
    ids.order = created.body.data.id;

    const submitted = await request(server()).post(`/api/v1/achats/commandes/${ids.order}/soumettre`).set(as(buyer));
    expect(submitted.status).toBe(200);
    expect(submitted.body.data.status).toBe("APPROVED");
    expect(submitted.body.data.approvedById).toBe(fixture.procurement.id);

    const sent = await request(server()).post(`/api/v1/achats/commandes/${ids.order}/envoyer`).set(as(buyer));
    expect(sent.status).toBe(200);
    expect(sent.body.data.status).toBe("SENT");
    expect((await request(server()).get(`/api/v1/achats/demandes/${ids.request}`).set(as(buyer))).body.data.status).toBe("ORDERED");

    const document = await request(server()).get(`/api/v1/achats/commandes/${ids.order}/document`).set(as(buyer));
    expect(document.status).toBe(200);
    expect(document.body.data.company.name).toBe("Afrique Pharma Test");
    expect(document.body.data.order.number).toBe(created.body.data.number);
  });

  it("au-dessus du seuil : en attente, notification, validation finance exigée", async () => {
    const created = await request(server()).post("/api/v1/achats/commandes").set(as(buyer)).send({
      supplierId: stock.supplierId, warehouseId: stock.warehouseA.id,
      items: [{ productId: stock.productA.id, quantity: "20000", unitPrice: "100.00", discountPercent: "5", taxRatePercent: "19.25" }],
    });
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ currency: "XAF", exchangeRate: "1.000000", subtotal: "2000000.00", discountTotal: "100000.00", taxTotal: "365750.00", total: "2265750.00", totalBase: "2265750.00" });
    ids.bigOrder = created.body.data.id;
    const submitted = await request(server()).post(`/api/v1/achats/commandes/${ids.bigOrder}/soumettre`).set(as(buyer));
    expect(submitted.body.data.status).toBe("PENDING_APPROVAL");
    const notification = await prisma.notification.findFirst({ where: { companyId: fixture.companyId, type: "APPROVAL_PENDING", entityType: "purchase_order", entityId: ids.bigOrder, userId: fixture.finance.id } });
    expect(notification?.body).toContain("validation finance");

    const byManager = await request(server()).post(`/api/v1/achats/commandes/${ids.bigOrder}/approuver`).set(as(manager));
    expect(byManager.status).toBe(200);
    expect(byManager.body.data.financeApprovedById).toBe(fixture.manager.id);
    // Un second bon au-dessus du seuil, approuvé par quelqu'un sans `payables.approve` : refusé.
    const other = await request(server()).post("/api/v1/achats/commandes").set(as(admin)).send({ supplierId: stock.supplierId, warehouseId: stock.warehouseA.id, items: [{ productId: stock.productA.id, quantity: "20000", unitPrice: "100.00" }] });
    await request(server()).post(`/api/v1/achats/commandes/${other.body.data.id}/soumettre`).set(as(admin));
    const byBuyer = await request(server()).post(`/api/v1/achats/commandes/${other.body.data.id}/approuver`).set(as(buyer));
    expect(byBuyer.status).toBe(409);
    expect(byBuyer.body.error.messageKey).toBe("errors.financeApprovalRequired");
    const byFinance = await request(server()).post(`/api/v1/achats/commandes/${other.body.data.id}/approuver`).set(as(finance));
    expect(byFinance.status).toBe(200);
    expect(byFinance.body.data).toMatchObject({ status: "APPROVED", approvedById: fixture.finance.id, financeApprovedById: fixture.finance.id });
    const cancelled = await request(server()).post(`/api/v1/achats/commandes/${other.body.data.id}/annuler`).set(as(buyer)).send({ reason: "Doublon de test" });
    expect(cancelled.body.data.status).toBe("CANCELLED");
  });

  // ---------------------------------------------------------------------------
  // Réception partielle et contrôle qualité
  // ---------------------------------------------------------------------------

  it("réceptionne partiellement : lots en quarantaine, mouvements PURCHASE_RECEIPT au coût converti, commande PARTIALLY_RECEIVED", async () => {
    const draft = await request(server()).post("/api/v1/achats/receptions").set(as(keeper)).send({
      purchaseOrderId: ids.order, deliveryNoteRef: "BL-IND-7781", invoiceRef: "INV-2026-0042",
      items: [
        { productId: stock.productA.id, batchNumber: "RA1", expiresAt: dateIn(365), manufacturedAt: dateIn(-30), quantityReceived: "60", locationId: stock.locationA1.id },
        { productId: stock.productB.id, batchNumber: "RB1", expiresAt: dateIn(400), quantityReceived: "50" },
      ],
    });
    expect(draft.status).toBe(201);
    expect(draft.body.data.number).toMatch(/^MED-REG-/);
    expect(draft.body.data.status).toBe("DRAFT");
    const lineA = draft.body.data.items.find((i: { productId: string }) => i.productId === stock.productA.id);
    expect(lineA).toMatchObject({ quantityExpected: "100.000", quantityReceived: "60.000", unitCost: "90.00" });
    expect(draft.body.data.totalValue).toBe("7800.00");
    ids.receipt = draft.body.data.id;

    const received = await request(server()).post(`/api/v1/achats/receptions/${ids.receipt}/receptionner`).set(as(keeper)).send({});
    expect(received.status).toBe(200);
    expect(received.body.data.status).toBe("RECEIVED");
    expect(received.body.data.purchaseOrder.status).toBe("PARTIALLY_RECEIVED");
    const batches = await prisma.inventoryBatch.findMany({ where: { companyId: fixture.companyId, batchNumber: { in: ["RA1", "RB1"] } }, orderBy: { batchNumber: "asc" } });
    expect(batches.map((b) => b.status)).toEqual(["QUARANTINE", "QUARANTINE"]);
    expect(batches.every((b) => b.sourceType === "GOODS_RECEIPT" && b.sourceId === ids.receipt && b.supplierId === usdSupplierId)).toBe(true);
    expect(batches.find((b) => b.batchNumber === "RA1")?.unitCost.toString()).toBe("90");
    ids.batchRA1 = batches.find((b) => b.batchNumber === "RA1")!.id;
    const movements = await prisma.inventoryTransaction.findMany({ where: { companyId: fixture.companyId, transactionType: "PURCHASE_RECEIPT", referenceId: ids.receipt } });
    expect(movements).toHaveLength(2);
    expect(movements.map((mv) => mv.unitCost.toString()).sort()).toEqual(["48", "90"]);
    expect(await onHand(ids.batchRA1)).toBe(60);
    const orderItems = await prisma.purchaseOrderItem.findMany({ where: { orderId: ids.order, productId: stock.productA.id } });
    expect(orderItems[0]?.receivedQuantity.toString()).toBe("60");

    const over = await request(server()).post("/api/v1/achats/receptions").set(as(keeper)).send({ purchaseOrderId: ids.order, items: [{ productId: stock.productA.id, batchNumber: "RA2", expiresAt: dateIn(365), quantityReceived: "50" }] });
    expect(over.status).toBe(201);
    const overReceive = await request(server()).post(`/api/v1/achats/receptions/${over.body.data.id}/receptionner`).set(as(keeper)).send({});
    expect(overReceive.status).toBe(409);
    expect(overReceive.body.error.messageKey).toBe("errors.receiptExceedsOrder");
    expect(await prisma.inventoryBatch.count({ where: { batchNumber: "RA2" } })).toBe(0);
    expect((await request(server()).post(`/api/v1/achats/receptions/${over.body.data.id}/annuler`).set(as(warehouse)).send({ reason: "Quantité erronée" })).body.data.status).toBe("CANCELLED");
  });

  it("contrôle qualité : rejet partiel → lot libéré, mouvement DAMAGE, motif obligatoire (API et SQL), facture fournisseur émise", async () => {
    const receipt = (await request(server()).get(`/api/v1/achats/receptions/${ids.receipt}`).set(as(warehouse))).body.data;
    const itemA = receipt.items.find((i: { productId: string }) => i.productId === stock.productA.id);
    const itemB = receipt.items.find((i: { productId: string }) => i.productId === stock.productB.id);

    const noReason = await request(server()).post(`/api/v1/achats/receptions/${ids.receipt}/controle-qualite`).set(as(warehouse)).send({ items: [{ itemId: itemA.id, quantityAccepted: "55", quantityRejected: "5" }, { itemId: itemB.id, quantityAccepted: "50" }] });
    expect(noReason.status).toBe(409);
    expect(noReason.body.error.messageKey).toBe("errors.rejectReasonRequired");
    await expect(prisma.$executeRawUnsafe(`UPDATE goods_receipt_items SET quantity_rejected = 1, reject_reason = NULL WHERE id = '${itemA.id}'`)).rejects.toThrow(/goods_receipt_items_rejection_reasoned/);

    const asKeeper = await request(server()).post(`/api/v1/achats/receptions/${ids.receipt}/controle-qualite`).set(as(keeper)).send({ items: [] });
    expect(asKeeper.status).toBe(403);

    const qc = await request(server()).post(`/api/v1/achats/receptions/${ids.receipt}/controle-qualite`).set(as(warehouse)).send({
      notes: "Contrôle visuel et documentaire",
      items: [{ itemId: itemA.id, quantityAccepted: "55", quantityRejected: "5", rejectReason: "Cartons écrasés" }, { itemId: itemB.id, quantityAccepted: "50", quantityRejected: "0" }],
    });
    expect(qc.status).toBe(200);
    expect(qc.body.data).toMatchObject({ status: "COMPLETED", qcStatus: "PARTIAL" });
    expect(qc.body.data.items.find((i: { id: string }) => i.id === itemA.id)).toMatchObject({ qcResult: "PARTIAL", quantityAccepted: "55.000", quantityRejected: "5.000", batchStatus: "RELEASED" });
    expect(qc.body.data.items.find((i: { id: string }) => i.id === itemB.id)).toMatchObject({ qcResult: "ACCEPTED", batchStatus: "RELEASED" });
    const damage = await prisma.inventoryTransaction.findFirst({ where: { companyId: fixture.companyId, transactionType: "DAMAGE", batchId: ids.batchRA1 } });
    expect(damage?.quantity.toString()).toBe("-5");
    expect(damage?.referenceId).toBe(ids.receipt);
    expect(await onHand(ids.batchRA1)).toBe(55);
    const batch = await prisma.inventoryBatch.findUnique({ where: { id: ids.batchRA1 } });
    expect(batch?.status).toBe("RELEASED");
    expect(batch?.releasedById).toBe(fixture.warehouse.id);

    const invoices = qc.body.data.supplierInvoices as Array<{ id: string; number: string; status: string; total: string; currency: string; dueDate: string }>;
    expect(invoices).toHaveLength(1);
    expect(invoices[0]).toMatchObject({ status: "ISSUED", currency: "USD", total: "12.25", number: expect.stringMatching(/^MED-FRF-/) });
    const invoice = await prisma.supplierInvoice.findUnique({ where: { id: invoices[0]!.id } });
    expect(invoice?.totalBase.toString()).toBe("7350");
    expect(invoice?.balance.toString()).toBe("12.25");
    expect(invoice?.supplierInvoiceNumber).toBe("INV-2026-0042");
    expect(invoice?.goodsReceiptId).toBe(ids.receipt);
    expect(invoice?.dueDate.toISOString().slice(0, 10)).toBe(dateIn(45));
  });

  // ---------------------------------------------------------------------------
  // Importation et coût rendu
  // ---------------------------------------------------------------------------

  it("ouvre un dossier d'importation en USD au taux 600,000000, ajoute trois frais et répartit à la valeur sans perdre un centime", async () => {
    const created = await request(server()).post("/api/v1/achats/importations").set(as(buyer)).send({
      supplierId: usdSupplierId, currency: "USD", transportMode: "SEA", departurePort: "Mumbai", arrivalPort: "Douala", containerNumber: "MSKU1234567", proformaInvoiceRef: "PI-778",
      items: [{ productId: stock.productA.id, quantity: "1000", unitPrice: "2.00", weightKg: "120.5" }, { productId: stock.productB.id, quantity: "333", unitPrice: "1.00" }],
    });
    expect(created.status).toBe(201);
    expect(created.body.data.number).toMatch(/^MED-IMP-/);
    expect(created.body.data).toMatchObject({ status: "DRAFT", currency: "USD", exchangeRate: "600.000000", goodsValue: "2333.00", goodsValueBase: "1399800.00", costsAllocated: false });
    ids.shipment = created.body.data.id;

    const freight = await request(server()).post(`/api/v1/achats/importations/${ids.shipment}/frais`).set(as(buyer)).send({ costType: "FREIGHT", currency: "USD", amountOriginal: "1000.00", supplierName: "Maersk", invoiceRef: "MSK-1" });
    expect(freight.status).toBe(201);
    expect(freight.body.data.freightCost).toBe("600000.00");
    const insurance = await request(server()).post(`/api/v1/achats/importations/${ids.shipment}/frais`).set(as(buyer)).send({ costType: "INSURANCE", currency: "XAF", amountOriginal: "12345.00" });
    expect(insurance.body.data.insuranceCost).toBe("12345.00");
    const customs = await request(server()).post(`/api/v1/achats/importations/${ids.shipment}/frais`).set(as(buyer)).send({ costType: "CUSTOMS", currency: "XAF", amountOriginal: "33333.00", description: "Droits de douane" });
    expect(customs.body.data).toMatchObject({ customsDuty: "33333.00", totalCosts: "645678.00", totalLandedCost: "2045478.00" });
    expect(customs.body.data.landedCosts).toHaveLength(3);

    const byWeight = await request(server()).post(`/api/v1/achats/importations/${ids.shipment}/repartir-frais`).set(as(buyer)).send({ allocationMethod: "WEIGHT" });
    expect(byWeight.status).toBe(409);
    expect(byWeight.body.error.messageKey).toBe("errors.weightMissing");

    const preview = await request(server()).get(`/api/v1/achats/importations/${ids.shipment}/cout-rendu`).set(as(buyer));
    expect(preview.status).toBe(200);
    expect(preview.body.data.allocatedSum).toBe("645678.00");

    const allocated = await request(server()).post(`/api/v1/achats/importations/${ids.shipment}/repartir-frais`).set(as(buyer)).send({ allocationMethod: "VALUE" });
    expect(allocated.status).toBe(200);
    expect(allocated.body.data.costsAllocated).toBe(true);
    const items = allocated.body.data.items as Array<{ productId: string; quantity: string; lineValueBase: string; allocatedCost: string; landedUnitCost: string }>;
    expect(money.sum(items.map((i) => i.allocatedCost))).toBe("645678.00");
    for (const item of items) expect(item.landedUnitCost).toBe(money.divide(money.add(item.lineValueBase, item.allocatedCost), item.quantity));
    const lineA = items.find((i) => i.productId === stock.productA.id)!;
    expect(lineA.lineValueBase).toBe("1200000.00");
    expect(money.greaterThan(lineA.allocatedCost, "553000.00") && money.lessThan(lineA.allocatedCost, "554000.00")).toBe(true);
    ids.landedA = lineA.landedUnitCost;
    ids.landedB = items.find((i) => i.productId === stock.productB.id)!.landedUnitCost;

    const locked = await request(server()).post(`/api/v1/achats/importations/${ids.shipment}/frais`).set(as(buyer)).send({ costType: "OTHER", currency: "XAF", amountOriginal: "1.00" });
    expect(locked.status).toBe(409);
    expect(locked.body.error.messageKey).toBe("errors.costsLocked");

    const detail = await request(server()).get(`/api/v1/achats/importations/${ids.shipment}/cout-rendu`).set(as(finance));
    expect(detail.body.data.totalLandedCost).toBe("2045478.00");
    expect(detail.body.data.lines.find((l: { product: { id: string } }) => l.product.id === stock.productA.id).landedUnitCost).toBe(ids.landedA);
  });

  it("avance le dossier jusqu'au dédouanement puis réceptionne au coût rendu", async () => {
    for (const status of ["ORDERED", "SHIPPED", "AT_PORT", "CUSTOMS", "CLEARED"]) {
      const step = await request(server()).post(`/api/v1/achats/importations/${ids.shipment}/avancer`).set(as(buyer)).send({ status, date: dateIn(0) });
      expect(step.status, status).toBe(200);
      expect(step.body.data.status).toBe(status);
    }
    const skip = await request(server()).post(`/api/v1/achats/importations/${ids.shipment}/avancer`).set(as(buyer)).send({ status: "CLOSED" });
    expect(skip.status).toBe(409);
    const shipment = (await request(server()).get(`/api/v1/achats/importations/${ids.shipment}`).set(as(buyer))).body.data;
    expect(shipment.clearedAt).toBe(dateIn(0));
    expect(shipment.shippedAt).toBe(dateIn(0));

    const draft = await request(server()).post("/api/v1/achats/receptions").set(as(keeper)).send({
      importShipmentId: ids.shipment, warehouseId: stock.warehouseB.id,
      items: [{ productId: stock.productA.id, batchNumber: "IA1", expiresAt: dateIn(700), quantityReceived: "1000" }, { productId: stock.productB.id, batchNumber: "IB1", expiresAt: dateIn(700), quantityReceived: "333" }],
    });
    expect(draft.status).toBe(201);
    expect(draft.body.data.importShipment.number).toBe(shipment.number);
    expect(draft.body.data.items.find((i: { productId: string }) => i.productId === stock.productA.id).unitCost).toBe(ids.landedA);
    const received = await request(server()).post(`/api/v1/achats/receptions/${draft.body.data.id}/receptionner`).set(as(keeper)).send({});
    expect(received.status).toBe(200);
    const batch = await prisma.inventoryBatch.findFirst({ where: { companyId: fixture.companyId, batchNumber: "IA1" } });
    expect(money.normalize(batch!.unitCost.toString())).toBe(ids.landedA);
    expect((await prisma.importShipment.findUnique({ where: { id: ids.shipment } }))?.status).toBe("RECEIVED");
    const unallocate = await request(server()).post(`/api/v1/achats/importations/${ids.shipment}/annuler-repartition`).set(as(buyer));
    expect(unallocate.status).toBe(409);
    expect(unallocate.body.error.messageKey).toBe("errors.allocationFinal");
  });

  // ---------------------------------------------------------------------------
  // Retour fournisseur
  // ---------------------------------------------------------------------------

  it("retour fournisseur : demande, approbation par un autre, expédition qui sort le stock, clôture avec avoir", async () => {
    const created = await request(server()).post("/api/v1/achats/retours").set(as(warehouse)).send({
      supplierId: usdSupplierId, warehouseId: stock.warehouseA.id, goodsReceiptId: ids.receipt, reason: "Emballages non conformes",
      items: [{ productId: stock.productA.id, batchId: ids.batchRA1, quantity: "5", reason: "Blister percé" }],
    });
    expect(created.status).toBe(201);
    expect(created.body.data.number).toMatch(/^MED-RTF-/);
    expect(created.body.data).toMatchObject({ status: "REQUESTED", totalValue: "450.00" });
    ids.return = created.body.data.id;
    const self = await request(server()).post(`/api/v1/achats/retours/${ids.return}/approuver`).set(as(warehouse));
    expect(self.status).toBe(403);
    const early = await request(server()).post(`/api/v1/achats/retours/${ids.return}/expedier`).set(as(buyer));
    expect(early.status).toBe(409);
    const approved = await request(server()).post(`/api/v1/achats/retours/${ids.return}/approuver`).set(as(buyer));
    expect(approved.body.data.status).toBe("APPROVED");
    const shipped = await request(server()).post(`/api/v1/achats/retours/${ids.return}/expedier`).set(as(buyer));
    expect(shipped.status).toBe(200);
    expect(shipped.body.data.status).toBe("RECEIVED");
    const movement = await prisma.inventoryTransaction.findFirst({ where: { companyId: fixture.companyId, transactionType: "SUPPLIER_RETURN", referenceId: ids.return } });
    expect(movement?.quantity.toString()).toBe("-5");
    expect(movement?.batchId).toBe(ids.batchRA1);
    expect(await onHand(ids.batchRA1)).toBe(50);
    const closed = await request(server()).post(`/api/v1/achats/retours/${ids.return}/cloturer`).set(as(buyer)).send({ creditNoteRef: "AV-OVS-2026-12" });
    expect(closed.body.data).toMatchObject({ status: "CLOSED", creditNoteRef: "AV-OVS-2026-12" });
  });

  // ---------------------------------------------------------------------------
  // Permissions, audit, historique, tableau de bord
  // ---------------------------------------------------------------------------

  it("refuse l'approvisionnement à un commercial", async () => {
    expect((await request(server()).get("/api/v1/achats/commandes").set(as(rep))).status).toBe(403);
    expect((await request(server()).post("/api/v1/achats/demandes").set(as(rep)).send({ items: [{ productId: stock.productA.id, quantity: "1" }] })).status).toBe(403);
    expect((await request(server()).get("/api/v1/achats/importations").set(as(rep))).status).toBe(403);
    expect((await request(server()).post("/api/v1/parametres/taux-de-change").set(as(buyer)).send({ currency: "EUR", rate: "655.957", validFrom: dateIn(0) })).status).toBe(403);
  });

  it("consigne chaque étape dans l'audit", async () => {
    const entries = await prisma.auditLog.findMany({ where: { companyId: fixture.companyId, module: "procurement" }, select: { action: true, entityType: true } });
    const has = (action: string, entityType: string) => entries.some((e) => e.action === action && e.entityType === entityType);
    expect(has("CREATE", "purchase_request")).toBe(true);
    expect(has("APPROVE", "purchase_request")).toBe(true);
    expect(has("APPROVE", "supplier_quotation")).toBe(true);
    expect(has("CREATE", "purchase_order")).toBe(true);
    expect(has("STOCK_MOVE", "goods_receipt")).toBe(true);
    expect(has("CREATE", "supplier_invoice")).toBe(true);
    expect(has("STOCK_ADJUST", "import_shipment")).toBe(true);
    expect(has("CREATE", "landed_cost")).toBe(true);
    expect(has("STOCK_MOVE", "purchase_return")).toBe(true);
    expect(has("PRINT", "purchase_order")).toBe(true);
  });

  it("alimente l'historique et la performance du fournisseur, et le tableau de bord", async () => {
    const history = await request(server()).get(`/api/v1/fournisseurs/${usdSupplierId}/historique`).set(as(buyer));
    expect(history.status).toBe(200);
    expect(history.body.data.purchases).toHaveLength(1);
    expect(history.body.data.purchases[0]).toMatchObject({ status: "PARTIALLY_RECEIVED", currency: "USD", total: "19" });
    const performance = await request(server()).get(`/api/v1/fournisseurs/${usdSupplierId}/performance`).set(as(buyer));
    expect(performance.status).toBe(200);
    expect(performance.body.data).toMatchObject({ orderCount: 1, openOrders: 1, totalAmountBase: "11400.00", qcLines: 2, rejectedLines: 1, rejectedLineRatePercent: 50, returns: 1 });
    expect(performance.body.data.averageLeadTimeDays).toBe(0);
    const dashboard = await request(server()).get("/api/v1/dashboard").set(as(manager));
    expect(dashboard.status).toBe(200);
    expect(dashboard.body.data.operations.pendingPurchaseOrders).toBe(2);
  });

  // ---------------------------------------------------------------------------
  // Taux de change historisés
  // ---------------------------------------------------------------------------

  it("historise les taux : un nouveau taux ne change pas celui d'une commande existante", async () => {
    const created = await request(server()).post("/api/v1/parametres/taux-de-change").set(as(admin)).send({ currency: "USD", rate: "650", validFrom: dateIn(0), source: "BEAC" });
    expect(created.status).toBe(201);
    expect(created.body.data.rate).toBe("650.000000");
    const duplicate = await request(server()).post("/api/v1/parametres/taux-de-change").set(as(admin)).send({ currency: "USD", rate: "651", validFrom: dateIn(0) });
    expect(duplicate.status).toBe(409);
    const base = await request(server()).post("/api/v1/parametres/taux-de-change").set(as(admin)).send({ currency: "XAF", rate: "1", validFrom: dateIn(0) });
    expect(base.status).toBe(409);

    const list = await request(server()).get("/api/v1/parametres/taux-de-change").set(as(manager)).query({ currency: "USD" });
    expect(list.status).toBe(200);
    expect(list.body.data.current.USD).toBe("650.000000");
    expect(list.body.data.rates.map((r: { rate: string }) => r.rate)).toEqual(["650.000000", "600.000000"]);

    const existing = await request(server()).get(`/api/v1/achats/commandes/${ids.order}`).set(as(buyer));
    expect(existing.body.data.exchangeRate).toBe("600.000000");
    expect(existing.body.data.totalBase).toBe("11400.00");
    const fresh = await request(server()).post("/api/v1/achats/commandes").set(as(buyer)).send({ supplierId: usdSupplierId, warehouseId: stock.warehouseA.id, items: [{ productId: stock.productA.id, quantity: "10", unitPrice: "1.00" }] });
    expect(fresh.body.data).toMatchObject({ exchangeRate: "650.000000", totalBase: "6500.00" });
    const audit = await prisma.auditLog.findFirst({ where: { companyId: fixture.companyId, entityType: "exchange_rate", action: "CONFIG_CHANGE" } });
    expect(audit?.summary).toContain("650.000000");
  });
});
