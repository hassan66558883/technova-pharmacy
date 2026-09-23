import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../../src/core/db.js";
import { seedChartOfAccounts } from "../../src/modules/accounting/chart-of-accounts.js";
import { closeTestApp, hasDatabase, seedTestCompany, testApp, tokenFor, type TestFixture } from "../fixtures/company.js";
import { dateIn, seedStockFixture, type StockFixture } from "../fixtures/stock.js";

const describeDb = hasDatabase ? describe : describe.skip;

/**
 * Parcours métier complet, de bout en bout et par l'API seule.
 *
 * Un seul fil : la demande d'achat devient un bon de commande, la réception
 * crée les lots, le contrôle qualité les libère et écrit au bilan, la commande
 * client réserve en FEFO, la livraison sort la marchandise, la facture ouvre la
 * créance, l'encaissement la solde, le retour repart en quarantaine — et à la
 * fin la chaîne d'audit doit être intacte et le tableau de bord cohérent.
 *
 * Chaque étape vérifie l'invariant qui la justifie : pas de quantité modifiée
 * sans transaction de stock, pas de document sans écriture comptable, pas de
 * numéro hors séquence, pas de solde qui dérive.
 */
describeDb("parcours complet : achat → stock → vente → livraison → facture → encaissement → retour", () => {
  let app: INestApplication;
  let fixture: TestFixture;
  let stock: StockFixture;
  let admin: string;
  let manager: string;
  let buyer: string;
  let keeper: string;
  let warehouse: string;
  let logistics: string;
  let driverToken: string;
  let rep: string;
  let salesManager: string;
  let accountant: string;
  let finance: string;
  const server = () => app.getHttpServer();
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  /** Tout ce que le parcours fabrique en chemin. */
  const ids: Record<string, string> = {};

  const levelOf = async (batchId: string) => {
    const rows = await prisma.stockLevel.findMany({ where: { batchId }, select: { quantityOnHand: true, quantityReserved: true } });
    return { onHand: rows.reduce((s, r) => s + Number(r.quantityOnHand), 0), reserved: rows.reduce((s, r) => s + Number(r.quantityReserved), 0) };
  };

  /** L'écriture comptabilisée d'un document, avec ses lignes par code de compte. */
  const entryOf = async (referenceType: string, referenceId: string, journalCode: string) => {
    const entry = await prisma.journalEntry.findFirst({
      where: { companyId: fixture.companyId, referenceType, referenceId, journal: { code: journalCode }, status: "POSTED" },
      select: { number: true, status: true, totalDebit: true, totalCredit: true, referenceNumber: true, journal: { select: { code: true } }, lines: { select: { debit: true, credit: true, account: { select: { code: true } } } } },
    });
    if (!entry) return null;
    return {
      number: entry.number,
      journal: entry.journal.code,
      referenceNumber: entry.referenceNumber,
      totalDebit: Number(entry.totalDebit),
      totalCredit: Number(entry.totalCredit),
      debits: Object.fromEntries(entry.lines.filter((l) => Number(l.debit) > 0).map((l) => [l.account.code, Number(l.debit)])),
      credits: Object.fromEntries(entry.lines.filter((l) => Number(l.credit) > 0).map((l) => [l.account.code, Number(l.credit)])),
    };
  };

  const setSetting = async (key: string, value: unknown) => {
    const response = await request(server()).patch("/api/v1/settings").set(as(admin)).send({ values: { [key]: value } });
    expect(response.status).toBe(200);
  };

  beforeAll(async () => {
    app = await testApp();
    fixture = await seedTestCompany();
    stock = await seedStockFixture(fixture.companyId);
    admin = await tokenFor(app, fixture.admin.email);
    manager = await tokenFor(app, fixture.manager.email);
    buyer = await tokenFor(app, fixture.procurement.email);
    keeper = await tokenFor(app, fixture.storekeeper.email);
    warehouse = await tokenFor(app, fixture.warehouse.email);
    logistics = await tokenFor(app, fixture.logistics.email);
    driverToken = await tokenFor(app, fixture.driver.email);
    rep = await tokenFor(app, fixture.salesRep.email);
    salesManager = await tokenFor(app, fixture.salesManager.email);
    accountant = await tokenFor(app, fixture.accountant.email);
    finance = await tokenFor(app, fixture.finance.email);

    // La comptabilité est ouverte : sans plan comptable, les écritures automatiques se taisent.
    await seedChartOfAccounts(prisma, fixture.companyId);
    await setSetting("sales.defaultTaxRate", "10.00");

    // Des prix de vente : la fixture ne sert que les coûts d'achat.
    await prisma.product.update({ where: { id: stock.productA.id }, data: { salePrice: "1000.00" } });
    await prisma.product.update({ where: { id: stock.productB.id }, data: { salePrice: "500.00" } });

    const cash = await request(server()).post("/api/v1/finance/caisses").set(as(admin)).send({ code: "CAISSE", name: "Caisse principale", currency: "XAF", openingBalance: "0.00" });
    expect(cash.status).toBe(201);
    ids.cashAccount = cash.body.data.id;
    const method = await request(server()).post("/api/v1/finance/modes-paiement").set(as(admin)).send({ code: "ESPECES", name: "Espèces", kind: "CASH", cashAccountId: ids.cashAccount });
    expect(method.status).toBe(201);
    ids.paymentMethod = method.body.data.id;
  });
  afterAll(closeTestApp);

  // ===========================================================================
  // 1. Demande d'achat → approbation → bon de commande fournisseur
  // ===========================================================================

  it("1. la demande d'achat est approuvée par un autre que son auteur, puis devient un bon de commande envoyé", async () => {
    const created = await request(server())
      .post("/api/v1/achats/demandes")
      .set(as(buyer))
      .send({
        priority: "HIGH",
        neededBy: dateIn(15),
        justification: "Réapprovisionnement du parcours complet",
        warehouseId: stock.warehouseA.id,
        items: [
          { productId: stock.productA.id, quantity: "200", estimatedUnitPrice: "100.00" },
          { productId: stock.productB.id, quantity: "100", estimatedUnitPrice: "50.00" },
        ],
      });
    expect(created.status).toBe(201);
    expect(created.body.data.number).toMatch(/^MED-DA-\d{4}-\d{6}$/);
    expect(created.body.data).toMatchObject({ status: "DRAFT", estimatedTotal: "25000.00" });
    ids.request = created.body.data.id;

    expect((await request(server()).post(`/api/v1/achats/demandes/${ids.request}/soumettre`).set(as(buyer))).body.data.status).toBe("SUBMITTED");
    const self = await request(server()).post(`/api/v1/achats/demandes/${ids.request}/approuver`).set(as(buyer));
    expect(self.status).toBe(409);
    expect(self.body.error.messageKey).toBe("errors.selfApproval");
    const approved = await request(server()).post(`/api/v1/achats/demandes/${ids.request}/approuver`).set(as(manager));
    expect(approved.status).toBe(200);
    expect(approved.body.data).toMatchObject({ status: "APPROVED", approvedById: fixture.manager.id });

    const order = await request(server())
      .post("/api/v1/achats/commandes")
      .set(as(buyer))
      .send({ supplierId: stock.supplierId, warehouseId: stock.warehouseA.id, purchaseRequestId: ids.request, expectedAt: dateIn(10) });
    expect(order.status).toBe(201);
    expect(order.body.data.number).toMatch(/^MED-BCF-\d{4}-\d{6}$/);
    expect(order.body.data).toMatchObject({ status: "DRAFT", currency: "XAF", subtotal: "25000.00", total: "25000.00", totalBase: "25000.00" });
    expect(order.body.data.items).toHaveLength(2);
    expect(order.body.data.purchaseRequest.id).toBe(ids.request);
    ids.purchaseOrder = order.body.data.id;
    ids.purchaseOrderNumber = order.body.data.number;

    // 25 000 reste sous le seuil d'approbation : soumettre suffit à approuver.
    const submitted = await request(server()).post(`/api/v1/achats/commandes/${ids.purchaseOrder}/soumettre`).set(as(buyer));
    expect(submitted.status).toBe(200);
    expect(submitted.body.data).toMatchObject({ status: "APPROVED", approvedById: fixture.procurement.id });
    const sent = await request(server()).post(`/api/v1/achats/commandes/${ids.purchaseOrder}/envoyer`).set(as(buyer));
    expect(sent.status).toBe(200);
    expect(sent.body.data.status).toBe("SENT");
    expect((await request(server()).get(`/api/v1/achats/demandes/${ids.request}`).set(as(buyer))).body.data.status).toBe("ORDERED");
  });

  // ===========================================================================
  // 2. Réception, lots datés, contrôle qualité et libération
  // ===========================================================================

  it("2. la réception crée trois lots en quarantaine, un mouvement d'entrée par lot, et solde la commande fournisseur", async () => {
    const draft = await request(server())
      .post("/api/v1/achats/receptions")
      .set(as(keeper))
      .send({
        purchaseOrderId: ids.purchaseOrder,
        deliveryNoteRef: "BL-FRN-001",
        invoiceRef: "FRN-2026-0001",
        items: [
          // Le même produit arrive en deux lots : celui qui expire en premier devra partir en premier.
          { productId: stock.productA.id, batchNumber: "LOT-A-PROCHE", expiresAt: dateIn(180), manufacturedAt: dateIn(-60), quantityReceived: "120", locationId: stock.locationA1.id },
          { productId: stock.productA.id, batchNumber: "LOT-A-LOIN", expiresAt: dateIn(400), quantityReceived: "80" },
          { productId: stock.productB.id, batchNumber: "LOT-B", expiresAt: dateIn(300), quantityReceived: "100" },
        ],
      });
    expect(draft.status).toBe(201);
    expect(draft.body.data.number).toMatch(/^MED-REG-\d{4}-\d{6}$/);
    expect(draft.body.data).toMatchObject({ status: "DRAFT", totalValue: "25000.00" });
    ids.receipt = draft.body.data.id;
    ids.receiptNumber = draft.body.data.number;

    const received = await request(server()).post(`/api/v1/achats/receptions/${ids.receipt}/receptionner`).set(as(keeper)).send({});
    expect(received.status).toBe(200);
    expect(received.body.data.status).toBe("RECEIVED");

    const batches = await prisma.inventoryBatch.findMany({ where: { companyId: fixture.companyId, sourceType: "GOODS_RECEIPT", sourceId: ids.receipt }, orderBy: { batchNumber: "asc" } });
    expect(batches.map((b) => [b.batchNumber, b.status])).toEqual([
      ["LOT-A-LOIN", "QUARANTINE"],
      ["LOT-A-PROCHE", "QUARANTINE"],
      ["LOT-B", "QUARANTINE"],
    ]);
    expect(batches.every((b) => b.supplierId === stock.supplierId)).toBe(true);
    ids.batchProche = batches.find((b) => b.batchNumber === "LOT-A-PROCHE")!.id;
    ids.batchLoin = batches.find((b) => b.batchNumber === "LOT-A-LOIN")!.id;
    ids.batchB = batches.find((b) => b.batchNumber === "LOT-B")!.id;

    // Toute quantité entrée a sa transaction : trois lots, trois mouvements de réception.
    const movements = await prisma.inventoryTransaction.findMany({ where: { companyId: fixture.companyId, transactionType: "PURCHASE_RECEIPT", referenceId: ids.receipt } });
    expect(movements).toHaveLength(3);
    expect(movements.every((m) => m.referenceType === "GOODS_RECEIPT" && m.referenceNumber === ids.receiptNumber && m.warehouseId === stock.warehouseA.id)).toBe(true);
    expect(movements.map((m) => Number(m.quantity)).sort((a, b) => a - b)).toEqual([80, 100, 120]);
    expect(await levelOf(ids.batchProche)).toEqual({ onHand: 120, reserved: 0 });
    expect(await levelOf(ids.batchLoin)).toEqual({ onHand: 80, reserved: 0 });

    // Les deux lots du même produit s'additionnent sur la ligne de commande : 200 sur 200, la commande est servie.
    const lineA = await prisma.purchaseOrderItem.findFirstOrThrow({ where: { orderId: ids.purchaseOrder, productId: stock.productA.id }, select: { receivedQuantity: true } });
    expect(Number(lineA.receivedQuantity)).toBe(200);
    expect(received.body.data.purchaseOrder.status).toBe("RECEIVED");

    // Le stock vu par l'API : deux produits servis dans l'entrepôt central.
    const levels = await request(server()).get("/api/v1/stocks").set(as(warehouse)).query({ warehouseId: stock.warehouseA.id, pageSize: 50 });
    expect(levels.status).toBe(200);
    const rowA = levels.body.data.find((r: { productId: string }) => r.productId === stock.productA.id);
    expect(rowA).toMatchObject({ quantityOnHand: "200.000", quantityReserved: "0.000", quantityAvailable: "200.000", batchCount: 2, value: "20000.00", level: "OK" });
    const rowB = levels.body.data.find((r: { productId: string }) => r.productId === stock.productB.id);
    expect(rowB).toMatchObject({ quantityOnHand: "100.000", batchCount: 1, value: "5000.00" });
  });

  it("2 bis. le contrôle qualité libère les trois lots et émet la facture fournisseur", async () => {
    const receipt = (await request(server()).get(`/api/v1/achats/receptions/${ids.receipt}`).set(as(warehouse))).body.data;
    const lines = (receipt.items as Array<{ id: string; quantityReceived: string }>).map((i) => ({ itemId: i.id, quantityAccepted: i.quantityReceived, quantityRejected: "0" }));

    const refused = await request(server()).post(`/api/v1/achats/receptions/${ids.receipt}/controle-qualite`).set(as(keeper)).send({ items: lines });
    expect(refused.status).toBe(403);

    const qc = await request(server()).post(`/api/v1/achats/receptions/${ids.receipt}/controle-qualite`).set(as(warehouse)).send({ notes: "Contrôle visuel et documentaire", items: lines });
    expect(qc.status).toBe(200);
    expect(qc.body.data).toMatchObject({ status: "COMPLETED", qcStatus: "PASSED" });
    expect((qc.body.data.items as Array<{ batchStatus: string }>).every((i) => i.batchStatus === "RELEASED")).toBe(true);
    const released = await prisma.inventoryBatch.findMany({ where: { sourceId: ids.receipt }, select: { status: true, releasedById: true } });
    expect(released.every((b) => b.status === "RELEASED" && b.releasedById === fixture.warehouse.id)).toBe(true);

    const invoices = qc.body.data.supplierInvoices as Array<{ id: string; number: string; status: string; total: string }>;
    expect(invoices).toHaveLength(1);
    expect(invoices[0]).toMatchObject({ status: "ISSUED", total: "25000.00", number: expect.stringMatching(/^MED-FRF-\d{4}-\d{6}$/) });
    ids.supplierInvoice = invoices[0]!.id;
  });

  // ===========================================================================
  // 3. L'entrée en stock au bilan
  // ===========================================================================

  it("3. la réception a produit son écriture : 31 au débit et 601 au crédit au journal STK, la dette fournisseur au journal ACH", async () => {
    const stockEntry = await entryOf("GOODS_RECEIPT", ids.receipt!, "STK");
    expect(stockEntry).not.toBeNull();
    expect(stockEntry).toMatchObject({ journal: "STK", referenceNumber: ids.receiptNumber, totalDebit: 25000, totalCredit: 25000 });
    expect(stockEntry!.debits).toEqual({ "31": 25000 });
    expect(stockEntry!.credits).toEqual({ "601": 25000 });
    expect(stockEntry!.number).toMatch(/^MED-ECR-\d{4}-\d{6}$/);

    const purchaseEntry = await entryOf("SUPPLIER_INVOICE", ids.supplierInvoice!, "ACH");
    expect(purchaseEntry).not.toBeNull();
    expect(purchaseEntry!.debits).toEqual({ "601": 25000 });
    expect(purchaseEntry!.credits).toEqual({ "401": 25000 });
  });

  // ===========================================================================
  // 4. Commande client : limite de crédit puis réservation FEFO
  // ===========================================================================

  it("4. la commande à crédit au-dessus de la limite attend une approbation, puis réserve en FEFO le lot qui expire en premier", async () => {
    const customer = await request(server())
      .post("/api/v1/clients")
      .set(as(salesManager))
      .send({
        name: "Pharmacie du Parcours", customerType: "PHARMACY", phone: "+235 66 00 00 10", address: "Avenue Charles de Gaulle", city: "N'Djamena", country: "Tchad",
        creditLimit: "5000.00", paymentTermDays: 30, allowCredit: true, currency: "XAF", salesRepId: fixture.salesRep.id,
      });
    expect(customer.status).toBe(201);
    expect(customer.body.data.code).toMatch(/^MED-CLI-\d{4}-\d{6}$/);
    ids.customer = customer.body.data.id;

    const address = await request(server())
      .post(`/api/v1/clients/${ids.customer}/adresses`)
      .set(as(salesManager))
      .send({ label: "Officine", address: "Rue 3020, quartier Moursal", city: "N'Djamena", country: "Tchad", contactName: "Dr Mahamat", phone: "+235 66 00 00 11", isDefault: true });
    expect(address.status).toBe(201);
    ids.address = address.body.data.id;

    const created = await request(server())
      .post("/api/v1/ventes/commandes")
      .set(as(rep))
      .send({
        customerId: ids.customer, warehouseId: stock.warehouseA.id, deliveryAddressId: ids.address, paymentMode: "CREDIT",
        items: [{ productId: stock.productA.id, quantity: "10" }, { productId: stock.productB.id, quantity: "4" }],
      });
    expect(created.status).toBe(201);
    expect(created.body.data.number).toMatch(/^MED-CMD-\d{4}-\d{6}$/);
    expect(created.body.data).toMatchObject({ status: "DRAFT", subtotal: "12000.00", taxTotal: "1200.00", total: "13200.00" });
    ids.order = created.body.data.id;
    ids.orderNumber = created.body.data.number;

    // 13 200 dépasse la limite de 5 000 : rien n'est réservé tant qu'un responsable n'a pas tranché.
    const pending = await request(server()).post(`/api/v1/ventes/commandes/${ids.order}/confirmer`).set(as(rep));
    expect(pending.status).toBe(200);
    expect(pending.body.data).toMatchObject({ status: "PENDING_CREDIT", creditCheckStatus: "PENDING" });
    expect(pending.body.data.items[0].allocations).toEqual([]);
    expect(await levelOf(ids.batchProche!)).toEqual({ onHand: 120, reserved: 0 });

    expect((await request(server()).post(`/api/v1/ventes/commandes/${ids.order}/approuver-credit`).set(as(rep)).send({})).status).toBe(403);
    const approved = await request(server()).post(`/api/v1/ventes/commandes/${ids.order}/approuver-credit`).set(as(salesManager)).send({ note: "client suivi" });
    expect(approved.status).toBe(200);
    expect(approved.body.data).toMatchObject({ status: "RESERVED", creditCheckStatus: "APPROVED", creditApprovedById: fixture.salesManager.id });

    // FEFO : LOT-A-PROCHE (180 jours) avant LOT-A-LOIN (400 jours).
    expect(approved.body.data.items[0].allocations.map((a: { batchNumber: string; quantity: string }) => [a.batchNumber, a.quantity])).toEqual([["LOT-A-PROCHE", "10.000"]]);
    expect(approved.body.data.items[1].allocations.map((a: { batchNumber: string; quantity: string }) => [a.batchNumber, a.quantity])).toEqual([["LOT-B", "4.000"]]);
    expect(await levelOf(ids.batchProche!)).toEqual({ onHand: 120, reserved: 10 });
    expect(await levelOf(ids.batchLoin!)).toEqual({ onHand: 80, reserved: 0 });

    // Une réservation est un mouvement de stock comme un autre : elle laisse sa trace.
    const reservations = await prisma.inventoryTransaction.findMany({ where: { transactionType: "RESERVATION", referenceId: ids.order } });
    expect(reservations).toHaveLength(2);
    expect(reservations.every((r) => r.referenceType === "SALES_ORDER" && r.referenceNumber === ids.orderNumber)).toBe(true);
  });

  // ===========================================================================
  // 5. Livraison : chauffeur, véhicule, expédition, preuve
  // ===========================================================================

  it("5. la livraison affectée, préparée et expédiée sort le stock ; la preuve de livraison clôt la commande", async () => {
    const driver = await request(server()).post("/api/v1/logistique/chauffeurs").set(as(logistics)).send({ name: "Abakar Chauffeur", phone: "+235 66 11 22 33", licenseNumber: "TD-12345", licenseExpiresAt: dateIn(400), userId: fixture.driver.id });
    expect(driver.status).toBe(201);
    ids.driver = driver.body.data.id;
    const vehicle = await request(server()).post("/api/v1/logistique/vehicules").set(as(logistics)).send({ plateNumber: "TD-9090-AB", model: "Toyota Hiace", capacityKg: "1200.00", refrigerated: true, insuranceExpiresAt: dateIn(300), inspectionExpiresAt: dateIn(300) });
    expect(vehicle.status).toBe(201);
    ids.vehicle = vehicle.body.data.id;

    const delivery = await request(server()).post(`/api/v1/livraisons/depuis-commande/${ids.order}`).set(as(logistics)).send({ plannedAt: dateIn(0), notes: "livrer avant midi" });
    expect(delivery.status).toBe(201);
    expect(delivery.body.data.number).toMatch(/^MED-BL-\d{4}-\d{6}$/);
    expect(delivery.body.data.status).toBe("PREPARING");
    expect(delivery.body.data.items.map((i: { batchNumber: string; quantity: string }) => [i.batchNumber, i.quantity])).toEqual([["LOT-A-PROCHE", "10.000"], ["LOT-B", "4.000"]]);
    expect(delivery.body.data.address).toMatchObject({ label: "Officine", contactName: "Dr Mahamat" });
    ids.delivery = delivery.body.data.id;
    ids.deliveryNumber = delivery.body.data.number;

    const assigned = await request(server()).post(`/api/v1/livraisons/${ids.delivery}/affecter`).set(as(logistics)).send({ driverId: ids.driver, vehicleId: ids.vehicle, routeName: "Tournée centre", routeOrder: 1 });
    expect(assigned.status).toBe(200);
    expect(assigned.body.data.driver).toMatchObject({ id: ids.driver, name: "Abakar Chauffeur" });
    expect(assigned.body.data.vehicle.plateNumber).toBe("TD-9090-AB");

    expect((await request(server()).post(`/api/v1/livraisons/${ids.delivery}/preparer`).set(as(keeper)).send({ packages: 2 })).body.data.status).toBe("READY");
    const shipped = await request(server()).post(`/api/v1/livraisons/${ids.delivery}/expedier`).set(as(keeper));
    expect(shipped.status).toBe(200);
    expect(shipped.body.data.status).toBe("SHIPPED");

    // Le stock a baissé, la réservation est consommée, et chaque sortie a sa transaction.
    expect(await levelOf(ids.batchProche!)).toEqual({ onHand: 110, reserved: 0 });
    expect(await levelOf(ids.batchB!)).toEqual({ onHand: 96, reserved: 0 });
    const exits = await prisma.inventoryTransaction.findMany({ where: { referenceId: ids.delivery, transactionType: "SALE" } });
    expect(exits).toHaveLength(2);
    expect(exits.every((e) => Number(e.quantity) < 0 && e.referenceType === "DELIVERY" && e.referenceNumber === ids.deliveryNumber)).toBe(true);
    expect(exits.map((e) => Number(e.quantity)).sort((a, b) => a - b)).toEqual([-10, -4]);

    expect((await request(server()).post(`/api/v1/livraisons/${ids.delivery}/en-transit`).set(as(driverToken))).body.data.status).toBe("IN_TRANSIT");
    const noName = await request(server()).post(`/api/v1/livraisons/${ids.delivery}/livrer`).set(as(driverToken)).send({ podComment: "sans nom" });
    expect(noName.status).toBe(400);
    const delivered = await request(server()).post(`/api/v1/livraisons/${ids.delivery}/livrer`).set(as(driverToken)).send({ podRecipientName: "Dr Mahamat", podComment: "reçu en bon état", podLatitude: "12.104200", podLongitude: "15.044400" });
    expect(delivered.status).toBe(200);
    expect(delivered.body.data.status).toBe("DELIVERED");
    expect(delivered.body.data.pod).toMatchObject({ recipientName: "Dr Mahamat", latitude: "12.1042", longitude: "15.0444" });
    expect((await request(server()).get(`/api/v1/ventes/commandes/${ids.order}`).set(as(salesManager))).body.data.status).toBe("DELIVERED");
  });

  // ===========================================================================
  // 6. Facture issue de la livraison
  // ===========================================================================

  it("6. la facture émise depuis la livraison porte un numéro MED-FAC, l'écriture VTE 411/701+445, et ouvre la créance", async () => {
    const draft = await request(server()).post(`/api/v1/ventes/factures/depuis-livraison/${ids.delivery}`).set(as(accountant)).send({});
    expect(draft.status).toBe(201);
    expect(draft.body.data.status).toBe("DRAFT");
    expect((draft.body.data.items as Array<{ batchNumber: string; quantity: string }>).map((i) => [i.batchNumber, i.quantity]).sort()).toEqual([["LOT-A-PROCHE", "10.000"], ["LOT-B", "4.000"]]);
    ids.invoice = draft.body.data.id;

    // La livraison a déjà sorti la marchandise : la facture ne la sort pas une seconde fois.
    const exitsBefore = await prisma.inventoryTransaction.count({ where: { companyId: fixture.companyId, transactionType: "SALE" } });
    const issued = await request(server()).post(`/api/v1/ventes/factures/${ids.invoice}/emettre`).set(as(accountant)).send({});
    expect(issued.status).toBe(200);
    expect(issued.body.data.number).toMatch(/^MED-FAC-\d{4}-\d{6}$/);
    expect(issued.body.data).toMatchObject({ status: "ISSUED", subtotal: "12000.00", taxTotal: "1200.00", total: "13200.00", balance: "13200.00", amountPaid: "0.00", costOfGoods: "1200.00", issueDate: dateIn(0), dueDate: dateIn(30) });
    ids.invoiceNumber = issued.body.data.number;
    expect(await prisma.inventoryTransaction.count({ where: { companyId: fixture.companyId, transactionType: "SALE" } })).toBe(exitsBefore);
    expect(await levelOf(ids.batchProche!)).toEqual({ onHand: 110, reserved: 0 });

    // 411 Clients au débit du TTC, 701 Ventes au crédit du net HT, 445 TVA au crédit de la taxe.
    const sale = await entryOf("INVOICE", ids.invoice!, "VTE");
    expect(sale).not.toBeNull();
    expect(sale).toMatchObject({ journal: "VTE", referenceNumber: ids.invoiceNumber, totalDebit: 13200, totalCredit: 13200 });
    expect(sale!.debits).toEqual({ "411": 13200 });
    expect(sale!.credits).toEqual({ "701": 12000, "445": 1200 });

    // Le coût des ventes part au journal des stocks : 603 au débit, 31 au crédit.
    const cogs = await entryOf("INVOICE", ids.invoice!, "STK");
    expect(cogs).not.toBeNull();
    expect(cogs!.debits).toEqual({ "603": 1200 });
    expect(cogs!.credits).toEqual({ "31": 1200 });

    // La créance est ouverte, côté client comme côté finance.
    const balance = await request(server()).get(`/api/v1/clients/${ids.customer}/solde`).set(as(finance));
    expect(balance.status).toBe(200);
    expect(balance.body.data).toMatchObject({ creditLimit: "5000.00", balance: "13200.00" });
    const receivables = await request(server()).get("/api/v1/finance/creances").set(as(finance));
    expect(receivables.status).toBe(200);
    expect(receivables.body.data.find((r: { customerId: string }) => r.customerId === ids.customer)).toMatchObject({ total: "13200.00", notDue: "13200.00", overdue: "0.00", invoices: 1 });
  });

  // ===========================================================================
  // 7. Encaissement client
  // ===========================================================================

  it("7. un encaissement au-delà du solde est refusé ; l'encaissement exact solde la facture, écrit au journal CAI et remplit la caisse", async () => {
    const tooMuch = await request(server())
      .post("/api/v1/finance/paiements/encaissement")
      .set(as(accountant))
      .send({ customerId: ids.customer, paymentMethodId: ids.paymentMethod, currency: "XAF", amount: "14000.00", allocations: [{ invoiceId: ids.invoice, amount: "14000.00" }] });
    expect(tooMuch.status).toBe(409);
    expect(tooMuch.body.error.code).toBe("PAYMENT_EXCEEDS_BALANCE");
    expect(await prisma.payment.count({ where: { companyId: fixture.companyId } })).toBe(0);
    expect(Number((await prisma.invoice.findUniqueOrThrow({ where: { id: ids.invoice }, select: { balance: true } })).balance)).toBe(13200);

    const paid = await request(server())
      .post("/api/v1/finance/paiements/encaissement")
      .set(as(accountant))
      .send({ customerId: ids.customer, paymentMethodId: ids.paymentMethod, currency: "XAF", amount: "13200.00", allocations: [{ invoiceId: ids.invoice, amount: "13200.00" }] });
    expect(paid.status).toBe(201);
    expect(paid.body.data.number).toMatch(/^MED-PAY-\d{4}-\d{6}$/);
    expect(paid.body.data.receiptNumber).toMatch(/^MED-REC-\d{4}-\d{6}$/);
    expect(paid.body.data).toMatchObject({ direction: "IN", status: "CONFIRMED", amount: "13200.00", allocatedAmount: "13200.00", unallocatedAmount: "0.00", isAdvance: false });
    ids.payment = paid.body.data.id;

    const invoice = await request(server()).get(`/api/v1/ventes/factures/${ids.invoice}`).set(as(accountant));
    expect(invoice.body.data).toMatchObject({ status: "PAID", amountPaid: "13200.00", balance: "0.00" });

    // 571 Caisse au débit, 411 Clients au crédit.
    const entry = await entryOf("PAYMENT", ids.payment!, "CAI");
    expect(entry).not.toBeNull();
    expect(entry).toMatchObject({ referenceNumber: paid.body.data.number, totalDebit: 13200, totalCredit: 13200 });
    expect(entry!.debits).toEqual({ "571": 13200 });
    expect(entry!.credits).toEqual({ "411": 13200 });

    // La trésorerie a bougé une fois, et la créance est retombée à zéro.
    const movements = await prisma.treasuryMovement.findMany({ where: { referenceType: "PAYMENT", referenceId: ids.payment }, select: { direction: true, amount: true, movementType: true, cashAccountId: true } });
    expect(movements).toHaveLength(1);
    expect(movements[0]).toMatchObject({ direction: "IN", movementType: "PAYMENT", cashAccountId: ids.cashAccount });
    expect(Number(movements[0]!.amount)).toBe(13200);
    expect((await request(server()).get(`/api/v1/finance/caisses/${ids.cashAccount}`).set(as(finance))).body.data.balance).toBe("13200.00");
    expect((await request(server()).get(`/api/v1/clients/${ids.customer}/solde`).set(as(finance))).body.data.balance).toBe("0.00");
    expect((await request(server()).get("/api/v1/finance/creances/totaux").set(as(finance))).body.data.totalDue).toBe("0.00");
  });

  // ===========================================================================
  // 8. Retour client : quarantaine sans condition
  // ===========================================================================

  it("8. le retour d'une partie de la livraison repart toujours en quarantaine, sur un lot de retour distinct, et donne un avoir", async () => {
    // Même quand le paramètre dispense les réceptions d'achat de la quarantaine.
    await setSetting("stock.receiptsToQuarantine", false);

    const created = await request(server())
      .post("/api/v1/ventes/retours")
      .set(as(rep))
      .send({
        customerId: ids.customer, warehouseId: stock.warehouseA.id, invoiceId: ids.invoice, salesOrderId: ids.order, deliveryId: ids.delivery,
        reason: "deux boîtes refusées par l'officine",
        items: [{ productId: stock.productA.id, batchId: ids.batchProche, quantity: "2", condition: "GOOD" }],
      });
    expect(created.status).toBe(201);
    expect(created.body.data.number).toMatch(/^MED-RET-\d{4}-\d{6}$/);
    expect(created.body.data).toMatchObject({ status: "REQUESTED", totalValue: "2000.00" });
    ids.return = created.body.data.id;
    ids.returnNumber = created.body.data.number;

    expect((await request(server()).post(`/api/v1/ventes/retours/${ids.return}/approuver`).set(as(salesManager))).body.data.status).toBe("APPROVED");
    const received = await request(server()).post(`/api/v1/ventes/retours/${ids.return}/receptionner`).set(as(warehouse)).send({});
    expect(received.status).toBe(200);
    expect(received.body.data.status).toBe("QUARANTINE");
    expect(received.body.data.items.map((i: { returnBatchNumber: string; returnBatchStatus: string }) => [i.returnBatchNumber, i.returnBatchStatus])).toEqual([["LOT-A-PROCHE-RET-1", "QUARANTINE"]]);

    const returnBatch = await prisma.inventoryBatch.findFirstOrThrow({ where: { companyId: fixture.companyId, sourceType: "SALES_RETURN", sourceId: ids.return } });
    expect(returnBatch.status).toBe("QUARANTINE");
    expect(returnBatch.expiresAt.toISOString().slice(0, 10)).toBe(dateIn(180));
    // La marchandise revenue ne se mélange pas au lot d'origine : elle attend son contrôle.
    expect(await levelOf(returnBatch.id)).toEqual({ onHand: 2, reserved: 0 });
    expect(await levelOf(ids.batchProche!)).toEqual({ onHand: 110, reserved: 0 });
    const back = await prisma.inventoryTransaction.findMany({ where: { transactionType: "CUSTOMER_RETURN", referenceId: ids.return } });
    expect(back).toHaveLength(1);
    expect(Number(back[0]!.quantity)).toBe(2);
    expect(back[0]).toMatchObject({ referenceNumber: ids.returnNumber, batchId: returnBatch.id, warehouseId: stock.warehouseA.id });

    const items = received.body.data.items as Array<{ id: string }>;
    const qc = await request(server()).post(`/api/v1/ventes/retours/${ids.return}/controle-qualite`).set(as(warehouse)).send({ notes: "emballage intact", items: items.map((i) => ({ itemId: i.id, result: "RELEASED" })) });
    expect(qc.status).toBe(200);
    expect(qc.body.data.status).toBe("RELEASED");
    expect((await prisma.inventoryBatch.findUniqueOrThrow({ where: { id: returnBatch.id } })).status).toBe("RELEASED");

    const credit = await request(server()).post(`/api/v1/ventes/retours/${ids.return}/generer-avoir`).set(as(salesManager));
    expect(credit.status).toBe(201);
    expect(credit.body.data).toMatchObject({ status: "ISSUED", total: "2000.00", salesReturnId: ids.return, invoiceId: ids.invoice });
    expect(credit.body.data.number).toMatch(/^MED-AV-\d{4}-\d{6}$/);
    ids.creditNote = credit.body.data.id;

    // L'avoir s'écrit à l'envers de la vente : 701 au débit, 411 au crédit.
    const entry = await entryOf("CREDIT_NOTE", ids.creditNote!, "VTE");
    expect(entry).not.toBeNull();
    expect(entry!.debits).toEqual({ "701": 2000 });
    expect(entry!.credits).toEqual({ "411": 2000 });
    expect((await request(server()).post(`/api/v1/ventes/retours/${ids.return}/cloturer`).set(as(salesManager))).body.data.status).toBe("CLOSED");
    await setSetting("stock.receiptsToQuarantine", true);
  });

  // ===========================================================================
  // 9. La chaîne d'audit et le tableau de bord
  // ===========================================================================

  it("9. la chaîne d'audit du parcours est intacte et couvre chaque module traversé", async () => {
    const verified = await request(server()).get("/api/v1/audit-logs/verify").set(as(admin));
    expect(verified.status).toBe(200);
    expect(verified.body.data).toMatchObject({ intact: true, unchained: 0, brokenAt: null });
    expect(verified.body.data.checked).toBeGreaterThan(50);

    const modules = await request(server()).get("/api/v1/audit-logs/modules").set(as(admin));
    expect(modules.status).toBe(200);
    const names = (modules.body.data as Array<{ module: string }>).map((m) => m.module);
    for (const module of ["procurement", "stock", "sales", "deliveries", "finance", "customers"]) expect(names).toContain(module);

    // Les documents du parcours sont tous retrouvables par leur entité.
    for (const [entityType, entityId] of [
      ["purchase_request", ids.request], ["purchase_order", ids.purchaseOrder], ["goods_receipt", ids.receipt],
      ["sales_order", ids.order], ["delivery", ids.delivery], ["invoice", ids.invoice], ["payment", ids.payment], ["sales_return", ids.return],
    ] as const) {
      expect(await prisma.auditLog.count({ where: { companyId: fixture.companyId, entityType, entityId } })).toBeGreaterThan(0);
    }
  });

  it("9 bis. le tableau de bord reflète la vente, la créance soldée et les opérations du parcours", async () => {
    const dashboard = await request(server()).get("/api/v1/dashboard").set(as(admin));
    expect(dashboard.status).toBe(200);
    expect(Number(dashboard.body.data.sales.today)).toBe(13200);
    expect(dashboard.body.data.sales.trend).toHaveLength(30);
    // La facture est soldée : plus rien à recouvrer.
    expect(dashboard.body.data.finance).toMatchObject({ receivables: "0.00", overdueReceivables: "0.00", unpaidInvoices: 0 });
    expect(dashboard.body.data.operations).toMatchObject({ pendingPurchaseOrders: 0, pendingSalesOrders: 0, pendingDeliveries: 0, pendingReturns: 0 });
    // Le stock restant après achat, vente et retour : 190 + 2 du lot de retour pour A, 96 pour B.
    const summary = await request(server()).get(`/api/v1/stocks/produits/${stock.productA.id}/resume`).set(as(warehouse));
    expect(summary.status).toBe(200);
    expect(Number(summary.body.data.totalOnHand)).toBe(192);
  });
});
