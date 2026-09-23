import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import { prisma } from "../../src/core/db.js";
import { closeTestApp, hasDatabase, seedTestCompany, testApp, tokenFor, type TestFixture } from "../fixtures/company.js";
import { dateIn, seedBatchWithStock, seedStockFixture, type StockFixture } from "../fixtures/stock.js";
import { seedChartOfAccounts } from "../../src/modules/accounting/chart-of-accounts.js";

const describeDb = hasDatabase ? describe : describe.skip;

describeDb("ventes : tarification, devis, commandes, factures, avoirs, retours", () => {
  let app: INestApplication;
  let fixture: TestFixture;
  let stock: StockFixture;
  let admin: string;
  let salesManager: string;
  let rep: string;
  let finance: string;
  let accountant: string;
  let warehouse: string;
  const server = () => app.getHttpServer();
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  const customers: Record<string, string> = {};
  const batches: Record<string, string> = {};
  const ids: Record<string, string> = {};

  const levelOf = async (batchId: string) => {
    const rows = await prisma.stockLevel.findMany({ where: { batchId }, select: { quantityOnHand: true, quantityReserved: true } });
    return { onHand: rows.reduce((s, r) => s + Number(r.quantityOnHand), 0), reserved: rows.reduce((s, r) => s + Number(r.quantityReserved), 0) };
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
    salesManager = await tokenFor(app, fixture.salesManager.email);
    rep = await tokenFor(app, fixture.salesRep.email);
    finance = await tokenFor(app, fixture.finance.email);
    accountant = await tokenFor(app, fixture.accountant.email);
    warehouse = await tokenFor(app, fixture.warehouse.email);

    await prisma.product.update({ where: { id: stock.productA.id }, data: { salePrice: "1000.00" } });
    await prisma.product.update({ where: { id: stock.productB.id }, data: { salePrice: "500.00" } });
    const customer = (code: string, name: string, data: Record<string, unknown>) =>
      prisma.customer.create({ data: { companyId: fixture.companyId, code, name, customerType: "PHARMACY", ...data }, select: { id: true } });
    customers.pharmacy = (await customer("MED-CLI-2026-000001", "Pharmacie du Centre", { creditLimit: "100000.00", paymentTermDays: 30, discountPercent: "2.50", allowCredit: true, salesRepId: fixture.salesRep.id })).id;
    customers.blocked = (await customer("MED-CLI-2026-000002", "Pharmacie Bloquée", { status: "BLOCKED", allowCredit: true })).id;
    customers.clinic = (await customer("MED-CLI-2026-000003", "Clinique Espoir", { allowCredit: false })).id;

    const seed = (productId: string, batchNumber: string, expiresAt: string, quantity: string, status?: string, unitCost?: string) =>
      seedBatchWithStock({ companyId: fixture.companyId, productId, warehouseId: stock.warehouseA.id, batchNumber, expiresAt, quantity, status, unitCost });
    batches.EARLY = await seed(stock.productA.id, "L-EARLY", dateIn(40), "30");
    batches.LATE = await seed(stock.productA.id, "L-LATE", dateIn(120), "100");
    batches.BLOCK = await seed(stock.productA.id, "L-BLOCK", dateIn(50), "50", "BLOCKED");
    batches.EXP = await seed(stock.productA.id, "L-EXP", dateIn(-5), "10", "EXPIRED");
    batches.B1 = await seed(stock.productB.id, "B1", dateIn(90), "20", "RELEASED", "50.00");
    await setSetting("sales.defaultTaxRate", "10.00");
  });
  afterAll(closeTestApp);

  // ---------------------------------------------------------------------------
  // Tarification
  // ---------------------------------------------------------------------------

  it("tarification : prix produit, liste de prix par palier, promotion la plus favorable, provenance", async () => {
    const simulate = (quantity: string) => request(server()).post("/api/v1/ventes/tarification/simuler").set(as(rep)).send({ customerId: customers.pharmacy, productId: stock.productA.id, quantity });
    const base = await simulate("1");
    expect(base.status).toBe(200);
    expect(base.body.data).toMatchObject({ unitPrice: "1000.00", priceSource: "PRODUCT", discountPercent: "2.50", discountSource: "CUSTOMER", taxRatePercent: "10.00", taxSource: "DEFAULT" });

    const priceList = await request(server())
      .post("/api/v1/ventes/tarifs")
      .set(as(salesManager))
      .send({ code: "PHARMA", name: "Tarif pharmacies", items: [{ productId: stock.productA.id, unitPrice: "900.00", minQuantity: "0" }, { productId: stock.productA.id, unitPrice: "850.00", minQuantity: "10" }] });
    expect(priceList.status).toBe(201);
    expect(priceList.body.data.items).toHaveLength(2);
    ids.priceList = priceList.body.data.id;
    await prisma.customer.update({ where: { id: customers.pharmacy }, data: { priceListId: ids.priceList } });
    expect((await request(server()).post("/api/v1/ventes/tarifs").set(as(await tokenFor(app, fixture.driver.email))).send({ code: "X", name: "Interdit" })).status).toBe(403);

    const listed = await simulate("1");
    expect(listed.body.data).toMatchObject({ unitPrice: "900.00", priceSource: "PRICE_LIST", priceList: { code: "PHARMA", minQuantity: "0.000" } });
    const tier = await simulate("10");
    expect(tier.body.data).toMatchObject({ unitPrice: "850.00", priceList: { minQuantity: "10.000" } });

    const promotion = await request(server())
      .post("/api/v1/ventes/promotions")
      .set(as(salesManager))
      .send({ code: "AMOX10", name: "Amoxicilline −10 %", discountType: "PERCENT", value: "10.00", productId: stock.productA.id, startsAt: dateIn(-1), endsAt: dateIn(30) });
    expect(promotion.status).toBe(201);
    const promoted = await simulate("1");
    expect(promoted.body.data).toMatchObject({ discountPercent: "10.00", discountSource: "PROMOTION", promotion: { code: "AMOX10" }, amounts: { gross: "900.00", discount: "90.00", net: "810.00", tax: "81.00", total: "891.00" } });

    const audit = await prisma.auditLog.count({ where: { companyId: fixture.companyId, module: "sales", entityType: { in: ["price_list", "promotion"] } } });
    expect(audit).toBe(2);
  });

  it("refuse une remise au-delà du plafond sans approbation, accepte une remise sous le plafond", async () => {
    const tooMuch = await request(server())
      .post("/api/v1/ventes/devis")
      .set(as(rep))
      .send({ customerId: customers.pharmacy, items: [{ productId: stock.productA.id, quantity: "5", discountPercent: "25" }] });
    expect(tooMuch.status).toBe(409);
    expect(tooMuch.body.error.messageKey).toBe("errors.discountRequiresApproval");
    expect(await prisma.salesQuotation.count({ where: { companyId: fixture.companyId } })).toBe(0);

    const ok = await request(server())
      .post("/api/v1/ventes/devis")
      .set(as(rep))
      .send({ customerId: customers.pharmacy, items: [{ productId: stock.productA.id, quantity: "1", discountPercent: "15" }] });
    expect(ok.status).toBe(201);
    expect(ok.body.data.items[0].discountPercent).toBe("15.00");
    await request(server()).post(`/api/v1/ventes/devis/${ok.body.data.id}/annuler`).set(as(salesManager)).send({ reason: "essai de remise" });
  });

  // ---------------------------------------------------------------------------
  // Devis → commande
  // ---------------------------------------------------------------------------

  it("devis : prix proposés, totaux serveur, validité, envoi, acceptation, conversion en commande", async () => {
    const created = await request(server())
      .post("/api/v1/ventes/devis")
      .set(as(rep))
      .send({ customerId: customers.pharmacy, items: [{ productId: stock.productA.id, quantity: "5" }, { productId: stock.productB.id, quantity: "2", unitPrice: "400.00" }] });
    expect(created.status).toBe(201);
    const quotation = created.body.data;
    expect(quotation.number).toMatch(/^MED-DEV-\d{4}-\d{6}$/);
    expect(quotation.status).toBe("DRAFT");
    expect(quotation.validUntil).toBe(dateIn(30));
    expect(quotation.salesRepId).toBe(fixture.salesRep.id);
    expect(quotation.items[0]).toMatchObject({ unitPrice: "900.00", discountPercent: "10.00", taxRatePercent: "10.00", lineTotal: "4050.00" });
    expect(quotation.items[1]).toMatchObject({ unitPrice: "400.00", discountPercent: "2.50", lineTotal: "780.00" });
    expect(quotation).toMatchObject({ subtotal: "5300.00", discountTotal: "470.00", taxTotal: "483.00", total: "5313.00" });
    ids.quotation = quotation.id;

    const document = await request(server()).get(`/api/v1/ventes/devis/${quotation.id}/document`).set(as(rep));
    expect(document.status).toBe(200);
    expect(document.body.data.company.name).toBe("Afrique Pharma Test");
    expect(document.body.data.quotation.number).toBe(quotation.number);

    expect((await request(server()).post(`/api/v1/ventes/devis/${quotation.id}/envoyer`).set(as(rep))).body.data.status).toBe("SENT");
    expect((await request(server()).post(`/api/v1/ventes/devis/${quotation.id}/accepter`).set(as(rep))).body.data.status).toBe("ACCEPTED");
    expect((await request(server()).patch(`/api/v1/ventes/devis/${quotation.id}`).set(as(rep)).send({ notes: "trop tard" })).status).toBe(409);

    const converted = await request(server()).post(`/api/v1/ventes/devis/${quotation.id}/convertir`).set(as(rep)).send({ warehouseId: stock.warehouseA.id, paymentMode: "CASH" });
    expect(converted.status).toBe(200);
    const order = converted.body.data;
    expect(order.number).toMatch(/^MED-CMD-\d{4}-\d{6}$/);
    expect(order).toMatchObject({ status: "DRAFT", paymentMode: "CASH", total: "5313.00", quotation: { number: quotation.number }, salesRepId: fixture.salesRep.id });
    ids.order1 = order.id;
    const after = await request(server()).get(`/api/v1/ventes/devis/${quotation.id}`).set(as(rep));
    expect(after.body.data).toMatchObject({ status: "CONVERTED", convertedOrderId: order.id });
  });

  // ---------------------------------------------------------------------------
  // Confirmation comptant : réservation FEFO
  // ---------------------------------------------------------------------------

  it("commande comptant confirmée : allocations FEFO sur le lot qui expire en premier, lots bloqués et expirés ignorés, réservations", async () => {
    const before = await prisma.inventoryTransaction.count({ where: { transactionType: "RESERVATION" } });
    const confirmed = await request(server()).post(`/api/v1/ventes/commandes/${ids.order1}/confirmer`).set(as(rep));
    expect(confirmed.status).toBe(200);
    const order = confirmed.body.data;
    expect(order.status).toBe("RESERVED");
    expect(order.creditCheckStatus).toBe("NOT_REQUIRED");
    expect(order.confirmedById).toBe(fixture.salesRep.id);
    expect(order.items[0].reservedQuantity).toBe("5.000");
    expect(order.items[0].allocations).toEqual([expect.objectContaining({ batchNumber: "L-EARLY", quantity: "5.000", status: "RESERVED", unitCost: "100.00" })]);
    expect(order.items[1].allocations).toEqual([expect.objectContaining({ batchNumber: "B1", quantity: "2.000" })]);
    expect((await levelOf(batches.EARLY!)).reserved).toBe(5);
    expect((await levelOf(batches.B1!)).reserved).toBe(2);
    const reservations = await prisma.inventoryTransaction.findMany({ where: { transactionType: "RESERVATION", referenceId: ids.order1 } });
    expect(reservations).toHaveLength(2);
    expect(reservations.every((r) => r.referenceNumber === order.number && r.referenceType === "SALES_ORDER")).toBe(true);
    expect(await prisma.inventoryTransaction.count({ where: { transactionType: "RESERVATION" } })).toBe(before + 2);
    const audit = await prisma.auditLog.findFirst({ where: { entityId: ids.order1, action: "STATUS_CHANGE" } });
    expect(audit?.summary).toContain("FEFO");

    // Une grosse commande couvre L-EARLY (le reste) puis L-LATE ; jamais L-BLOCK ni L-EXP.
    const big = await request(server())
      .post("/api/v1/ventes/commandes")
      .set(as(admin))
      .send({ customerId: customers.pharmacy, warehouseId: stock.warehouseA.id, paymentMode: "CASH", items: [{ productId: stock.productA.id, quantity: "120" }] });
    expect(big.status).toBe(201);
    expect(big.body.data.items[0].unitPrice).toBe("850.00");
    const bigConfirmed = await request(server()).post(`/api/v1/ventes/commandes/${big.body.data.id}/confirmer`).set(as(admin));
    expect(bigConfirmed.status).toBe(200);
    expect(bigConfirmed.body.data.items[0].allocations.map((a: { batchNumber: string; quantity: string }) => [a.batchNumber, a.quantity])).toEqual([
      ["L-EARLY", "25.000"],
      ["L-LATE", "95.000"],
    ]);
    expect((await levelOf(batches.EARLY!)).reserved).toBe(30);

    // L'annulation rend tout au stock.
    const cancelled = await request(server()).post(`/api/v1/ventes/commandes/${big.body.data.id}/annuler`).set(as(admin)).send({ reason: "commande de test" });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.status).toBe("CANCELLED");
    expect((await levelOf(batches.EARLY!)).reserved).toBe(5);
    expect((await levelOf(batches.LATE!)).reserved).toBe(0);
    expect(await prisma.inventoryTransaction.count({ where: { transactionType: "RESERVATION_RELEASE", referenceId: big.body.data.id } })).toBe(2);
    expect(await prisma.salesOrderAllocation.count({ where: { orderItem: { orderId: big.body.data.id }, status: "RELEASED" } })).toBe(2);
  });

  it("stock insuffisant sans livraison partielle : 409 et aucune réservation ni allocation (rollback)", async () => {
    await setSetting("sales.allowPartialDelivery", false);
    const created = await request(server())
      .post("/api/v1/ventes/commandes")
      .set(as(admin))
      .send({ customerId: customers.pharmacy, warehouseId: stock.warehouseA.id, paymentMode: "CASH", items: [{ productId: stock.productA.id, quantity: "3" }, { productId: stock.productB.id, quantity: "50" }] });
    const id = created.body.data.id as string;
    const reservationsBefore = await prisma.inventoryTransaction.count({ where: { transactionType: "RESERVATION" } });
    const refused = await request(server()).post(`/api/v1/ventes/commandes/${id}/confirmer`).set(as(admin));
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe("INSUFFICIENT_STOCK");
    expect(refused.body.error.messageKey).toBe("errors.insufficientStock");
    const order = await prisma.salesOrder.findUnique({ where: { id }, select: { status: true, items: { select: { reservedQuantity: true } } } });
    expect(order?.status).toBe("DRAFT");
    expect(order?.items.every((i) => Number(i.reservedQuantity) === 0)).toBe(true);
    expect(await prisma.salesOrderAllocation.count({ where: { orderItem: { orderId: id } } })).toBe(0);
    expect(await prisma.inventoryTransaction.count({ where: { transactionType: "RESERVATION" } })).toBe(reservationsBefore);
    expect((await levelOf(batches.EARLY!)).reserved).toBe(5);
    expect((await levelOf(batches.B1!)).reserved).toBe(2);

    await setSetting("sales.allowPartialDelivery", true);
    const partial = await request(server()).post(`/api/v1/ventes/commandes/${id}/confirmer`).set(as(admin));
    expect(partial.status).toBe(200);
    expect(partial.body.data.items[1].reservedQuantity).toBe("18.000");
    await request(server()).post(`/api/v1/ventes/commandes/${id}/annuler`).set(as(admin)).send({ reason: "reliquat non souhaité" });
    expect((await levelOf(batches.B1!)).reserved).toBe(2);
  });

  // ---------------------------------------------------------------------------
  // Crédit
  // ---------------------------------------------------------------------------

  it("commande à crédit au-dessus de la limite : PENDING_CREDIT, notification, auto-approbation refusée, approbation puis réservation", async () => {
    await prisma.customer.update({ where: { id: customers.pharmacy }, data: { creditLimit: "3000.00" } });
    const created = await request(server())
      .post("/api/v1/ventes/commandes")
      .set(as(rep))
      .send({ customerId: customers.pharmacy, warehouseId: stock.warehouseA.id, paymentMode: "CREDIT", items: [{ productId: stock.productA.id, quantity: "4" }] });
    expect(created.status).toBe(201);
    expect(created.body.data.total).toBe("3564.00");
    const id = created.body.data.id as string;
    const pending = await request(server()).post(`/api/v1/ventes/commandes/${id}/confirmer`).set(as(rep));
    expect(pending.status).toBe(200);
    expect(pending.body.data).toMatchObject({ status: "PENDING_CREDIT", creditCheckStatus: "PENDING" });
    expect(pending.body.data.items[0].allocations).toEqual([]);
    expect((await levelOf(batches.EARLY!)).reserved).toBe(5);
    const notification = await prisma.notification.findFirst({ where: { type: "APPROVAL_PENDING", entityId: id, userId: fixture.salesManager.id } });
    expect(notification?.title).toContain(created.body.data.number);
    expect(await prisma.notification.count({ where: { type: "APPROVAL_PENDING", entityId: id, userId: fixture.salesRep.id } })).toBe(0);

    expect((await request(server()).post(`/api/v1/ventes/commandes/${id}/approuver-credit`).set(as(rep)).send({})).status).toBe(403);
    const approved = await request(server()).post(`/api/v1/ventes/commandes/${id}/approuver-credit`).set(as(salesManager)).send({ note: "client fiable" });
    expect(approved.status).toBe(200);
    expect(approved.body.data).toMatchObject({ status: "RESERVED", creditCheckStatus: "APPROVED", creditApprovedById: fixture.salesManager.id });
    expect(approved.body.data.items[0].allocations[0]).toMatchObject({ batchNumber: "L-EARLY", quantity: "4.000" });
    expect((await levelOf(batches.EARLY!)).reserved).toBe(9);
    ids.creditOrder1 = id;

    // Le créateur ne valide pas son propre crédit ; un autre responsable le fait.
    const own = await request(server())
      .post("/api/v1/ventes/commandes")
      .set(as(salesManager))
      .send({ customerId: customers.pharmacy, warehouseId: stock.warehouseA.id, paymentMode: "CREDIT", items: [{ productId: stock.productA.id, quantity: "1" }] });
    const ownPending = await request(server()).post(`/api/v1/ventes/commandes/${own.body.data.id}/confirmer`).set(as(salesManager));
    expect(ownPending.body.data.status).toBe("PENDING_CREDIT");
    const self = await request(server()).post(`/api/v1/ventes/commandes/${own.body.data.id}/approuver-credit`).set(as(salesManager)).send({});
    expect(self.status).toBe(409);
    expect(self.body.error.messageKey).toBe("errors.selfCreditApproval");
    const byFinance = await request(server()).post(`/api/v1/ventes/commandes/${own.body.data.id}/approuver-credit`).set(as(finance)).send({});
    expect(byFinance.body.data.status).toBe("RESERVED");

    const balance = await request(server()).get(`/api/v1/clients/${customers.pharmacy}/solde`).set(as(admin));
    expect(balance.body.data).toMatchObject({ creditLimit: "3000.00", balance: "0.00", openOrders: "4455.00", available: "-1455.00" });

    await request(server()).post(`/api/v1/ventes/commandes/${own.body.data.id}/annuler`).set(as(admin)).send({ reason: "doublon de test" });
    const refusedCredit = await request(server())
      .post("/api/v1/ventes/commandes")
      .set(as(admin))
      .send({ customerId: customers.clinic, warehouseId: stock.warehouseA.id, paymentMode: "CREDIT", items: [{ productId: stock.productA.id, quantity: "1" }] });
    const notAllowed = await request(server()).post(`/api/v1/ventes/commandes/${refusedCredit.body.data.id}/confirmer`).set(as(admin));
    expect(notAllowed.status).toBe(409);
    expect(notAllowed.body.error.messageKey).toBe("errors.creditNotAllowed");
  });

  it("refuse un client bloqué à la création et à la confirmation", async () => {
    const refused = await request(server())
      .post("/api/v1/ventes/commandes")
      .set(as(admin))
      .send({ customerId: customers.blocked, warehouseId: stock.warehouseA.id, paymentMode: "CASH", items: [{ productId: stock.productA.id, quantity: "1" }] });
    expect(refused.status).toBe(409);
    expect(refused.body.error.messageKey).toBe("errors.customerBlocked");

    const draft = await request(server())
      .post("/api/v1/ventes/commandes")
      .set(as(admin))
      .send({ customerId: customers.clinic, warehouseId: stock.warehouseA.id, paymentMode: "CASH", items: [{ productId: stock.productA.id, quantity: "1" }] });
    await prisma.customer.update({ where: { id: customers.clinic }, data: { status: "BLOCKED" } });
    const confirm = await request(server()).post(`/api/v1/ventes/commandes/${draft.body.data.id}/confirmer`).set(as(admin));
    expect(confirm.status).toBe(409);
    expect(confirm.body.error.messageKey).toBe("errors.customerBlocked");
    await prisma.customer.update({ where: { id: customers.clinic }, data: { status: "ACTIVE" } });
    ids.clinicOrder = draft.body.data.id;
  });

  // ---------------------------------------------------------------------------
  // Facturation
  // ---------------------------------------------------------------------------

  it("facture émise depuis la commande comptant avec sortie de stock : SALE, réservation consommée, coût des marchandises, commande facturée", async () => {
    expect((await request(server()).post(`/api/v1/ventes/factures/depuis-commande/${ids.order1}`).set(as(rep)).send({})).status).toBe(403);
    const draft = await request(server()).post(`/api/v1/ventes/factures/depuis-commande/${ids.order1}`).set(as(accountant)).send({});
    expect(draft.status).toBe(201);
    const invoice = draft.body.data;
    expect(invoice.status).toBe("DRAFT");
    expect(invoice.number).toMatch(/^FAC-BROUILLON-/);
    expect(invoice.items.map((i: { batchNumber: string; quantity: string; unitCost: string }) => [i.batchNumber, i.quantity, i.unitCost])).toEqual([
      ["L-EARLY", "5.000", "100.00"],
      ["B1", "2.000", "50.00"],
    ]);
    expect(invoice).toMatchObject({ total: "5313.00", balance: "5313.00", costOfGoods: "600.00", salesRepId: fixture.salesRep.id });
    ids.invoice1 = invoice.id;

    const issued = await request(server()).post(`/api/v1/ventes/factures/${invoice.id}/emettre`).set(as(accountant)).send({ deductStock: true });
    expect(issued.status).toBe(200);
    expect(issued.body.data.number).toMatch(/^MED-FAC-\d{4}-\d{6}$/);
    expect(issued.body.data).toMatchObject({ status: "ISSUED", issuedById: fixture.accountant.id, issueDate: dateIn(0), dueDate: dateIn(0), balance: "5313.00", amountPaid: "0.00", costOfGoods: "600.00" });
    expect(issued.body.data.issuedAt).toBeTruthy();
    ids.invoice1Number = issued.body.data.number;

    expect(await levelOf(batches.EARLY!)).toEqual({ onHand: 25, reserved: 4 });
    expect(await levelOf(batches.B1!)).toEqual({ onHand: 18, reserved: 0 });
    const sales = await prisma.inventoryTransaction.findMany({ where: { transactionType: "SALE", referenceId: invoice.id }, orderBy: { createdAt: "asc" } });
    expect(sales.map((s) => [Number(s.quantity), s.referenceNumber, Number(s.totalCost)])).toEqual([
      [-5, ids.invoice1Number, 500],
      [-2, ids.invoice1Number, 100],
    ]);
    const order = await request(server()).get(`/api/v1/ventes/commandes/${ids.order1}`).set(as(rep));
    expect(order.body.data.status).toBe("INVOICED");
    expect(order.body.data.items.map((i: { invoicedQuantity: string; deliveredQuantity: string; reservedQuantity: string }) => [i.invoicedQuantity, i.deliveredQuantity, i.reservedQuantity])).toEqual([
      ["5.000", "5.000", "0.000"],
      ["2.000", "2.000", "0.000"],
    ]);
    expect(order.body.data.items[0].allocations[0]).toMatchObject({ status: "DELIVERED", deliveredQuantity: "5.000" });

    const document = await request(server()).get(`/api/v1/ventes/factures/${invoice.id}/document`).set(as(finance));
    expect(document.status).toBe(200);
    expect(document.body.data.settings.taxLabel).toBe("TVA");
    expect(document.body.data.invoice.customer.name).toBe("Pharmacie du Centre");
    expect((await request(server()).get(`/api/v1/ventes/factures/${invoice.id}/document`).set(as(rep))).status).toBe(403);
  });

  it("une facture émise est immuable en SQL : montants figés, lignes gelées", async () => {
    await expect(prisma.$executeRawUnsafe(`UPDATE invoices SET total = 1 WHERE id = '${ids.invoice1}'`)).rejects.toThrow(/invoices_issued_immutable|cannot be changed/);
    await expect(
      prisma.$executeRawUnsafe(`INSERT INTO invoice_items (id, invoice_id, description, quantity, unit_price, line_total) VALUES (gen_random_uuid(), '${ids.invoice1}', 'intrus', 1, 1, 1)`),
    ).rejects.toThrow(/frozen/);
    await expect(prisma.$executeRawUnsafe(`DELETE FROM invoice_items WHERE invoice_id = '${ids.invoice1}'`)).rejects.toThrow(/frozen/);
    expect(await prisma.invoiceItem.count({ where: { invoiceId: ids.invoice1 } })).toBe(2);
    expect((await request(server()).patch(`/api/v1/ventes/factures/${ids.invoice1}`).set(as(accountant)).send({ notes: "trop tard" })).status).toBe(409);
  });

  it("avoir : brouillon, émission AV, imputation sur la facture (solde et statut), contrainte SQL", async () => {
    const created = await request(server())
      .post("/api/v1/ventes/avoirs")
      .set(as(accountant))
      .send({ customerId: customers.pharmacy, invoiceId: ids.invoice1, reason: "geste commercial", items: [{ description: "Remise exceptionnelle", quantity: "1", unitPrice: "1000.00" }] });
    expect(created.status).toBe(201);
    expect(created.body.data.status).toBe("DRAFT");
    const id = created.body.data.id as string;
    expect((await request(server()).post(`/api/v1/ventes/avoirs/${id}/imputer`).set(as(accountant)).send({})).status).toBe(409);
    const issued = await request(server()).post(`/api/v1/ventes/avoirs/${id}/emettre`).set(as(accountant));
    expect(issued.body.data.number).toMatch(/^MED-AV-\d{4}-\d{6}$/);
    expect(issued.body.data.status).toBe("ISSUED");

    const applied = await request(server()).post(`/api/v1/ventes/avoirs/${id}/imputer`).set(as(accountant)).send({});
    expect(applied.status).toBe(200);
    expect(applied.body.data).toMatchObject({ status: "APPLIED", amountApplied: "1000.00", remaining: "0.00" });
    const invoice = await request(server()).get(`/api/v1/ventes/factures/${ids.invoice1}`).set(as(accountant));
    expect(invoice.body.data).toMatchObject({ status: "PARTIALLY_PAID", creditApplied: "1000.00", balance: "4313.00" });
    await expect(prisma.$executeRawUnsafe(`UPDATE invoices SET credit_applied = 99999, balance = total - 99999 WHERE id = '${ids.invoice1}'`)).rejects.toThrow(/invoices_paid_within_total/);

    const rest = await request(server())
      .post("/api/v1/ventes/avoirs")
      .set(as(accountant))
      .send({ customerId: customers.pharmacy, invoiceId: ids.invoice1, reason: "solde de tout compte", items: [{ description: "Solde", quantity: "1", unitPrice: "4313.00" }] });
    await request(server()).post(`/api/v1/ventes/avoirs/${rest.body.data.id}/emettre`).set(as(accountant));
    const paid = await request(server()).post(`/api/v1/ventes/avoirs/${rest.body.data.id}/imputer`).set(as(accountant)).send({});
    expect(paid.status).toBe(200);
    const settled = await request(server()).get(`/api/v1/ventes/factures/${ids.invoice1}`).set(as(accountant));
    expect(settled.body.data).toMatchObject({ status: "PAID", balance: "0.00" });
    expect(settled.body.data.creditNotes).toHaveLength(2);
    expect((await request(server()).post(`/api/v1/ventes/factures/${ids.invoice1}/annuler`).set(as(finance)).send({ reason: "impossible" })).status).toBe(409);
  });

  it("annule une facture émise sans supprimer ses lignes ; une facture annulée ne revient pas", async () => {
    const draft = await request(server())
      .post("/api/v1/ventes/factures")
      .set(as(accountant))
      .send({ customerId: customers.pharmacy, paymentMode: "CASH", items: [{ productId: stock.productC.id, quantity: "3", unitPrice: "20.00" }] });
    expect(draft.status).toBe(201);
    expect(draft.body.data.items[0]).toMatchObject({ description: "Gants nitrile M", taxRatePercent: "10.00", lineTotal: "60.00" });
    const id = draft.body.data.id as string;
    const issued = await request(server()).post(`/api/v1/ventes/factures/${id}/emettre`).set(as(accountant)).send({});
    expect(issued.body.data.status).toBe("ISSUED");
    expect((await request(server()).post(`/api/v1/ventes/factures/${id}/annuler`).set(as(accountant)).send({ reason: "erreur de saisie" })).status).toBe(403);
    const cancelled = await request(server()).post(`/api/v1/ventes/factures/${id}/annuler`).set(as(finance)).send({ reason: "erreur de saisie" });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data).toMatchObject({ status: "CANCELLED", cancelReason: "erreur de saisie" });
    expect(await prisma.invoiceItem.count({ where: { invoiceId: id } })).toBe(1);
    await expect(prisma.$executeRawUnsafe(`UPDATE invoices SET status = 'ISSUED' WHERE id = '${id}'`)).rejects.toThrow(/cancelled/);
    expect(await prisma.auditLog.count({ where: { entityId: id, action: "CANCEL", module: "sales" } })).toBe(1);
  });

  // ---------------------------------------------------------------------------
  // Retours clients (§22)
  // ---------------------------------------------------------------------------

  it("retour client : lot de retour en quarantaine malgré le paramètre, mouvement CUSTOMER_RETURN, blocage forcé des lignes endommagées, avoir généré", async () => {
    await setSetting("stock.receiptsToQuarantine", false);
    const created = await request(server())
      .post("/api/v1/ventes/retours")
      .set(as(rep))
      .send({
        customerId: customers.pharmacy, warehouseId: stock.warehouseA.id, invoiceId: ids.invoice1, reason: "boîtes abîmées à la livraison",
        items: [{ productId: stock.productA.id, batchId: batches.EARLY, quantity: "2", condition: "GOOD" }, { productId: stock.productB.id, batchId: batches.B1, quantity: "1", condition: "DAMAGED" }],
      });
    expect(created.status).toBe(201);
    const ret = created.body.data;
    expect(ret.number).toMatch(/^MED-RET-\d{4}-\d{6}$/);
    expect(ret.status).toBe("REQUESTED");
    expect(ret.items.map((i: { unitPrice: string }) => i.unitPrice)).toEqual(["810.00", "390.00"]);
    expect(ret.totalValue).toBe("2010.00");
    ids.return = ret.id;

    expect((await request(server()).post(`/api/v1/ventes/retours/${ret.id}/receptionner`).set(as(warehouse)).send({})).status).toBe(409);
    expect((await request(server()).post(`/api/v1/ventes/retours/${ret.id}/approuver`).set(as(rep))).status).toBe(403);
    expect((await request(server()).post(`/api/v1/ventes/retours/${ret.id}/approuver`).set(as(salesManager))).body.data.status).toBe("APPROVED");

    const received = await request(server()).post(`/api/v1/ventes/retours/${ret.id}/receptionner`).set(as(warehouse)).send({});
    expect(received.status).toBe(200);
    expect(received.body.data.status).toBe("QUARANTINE");
    expect(received.body.data.items.map((i: { returnBatchNumber: string; returnBatchStatus: string }) => [i.returnBatchNumber, i.returnBatchStatus])).toEqual([
      ["L-EARLY-RET-1", "QUARANTINE"],
      ["B1-RET-1", "QUARANTINE"],
    ]);
    const returnBatches = await prisma.inventoryBatch.findMany({ where: { sourceType: "SALES_RETURN", sourceId: ret.id }, orderBy: { batchNumber: "asc" } });
    expect(returnBatches.map((b) => [b.batchNumber, b.status, b.expiresAt.toISOString().slice(0, 10), Number(b.unitCost)])).toEqual([
      ["B1-RET-1", "QUARANTINE", dateIn(90), 50],
      ["L-EARLY-RET-1", "QUARANTINE", dateIn(40), 100],
    ]);
    const movements = await prisma.inventoryTransaction.findMany({ where: { transactionType: "CUSTOMER_RETURN", referenceId: ret.id } });
    expect(movements.map((m) => Number(m.quantity)).sort()).toEqual([1, 2]);
    expect(movements.every((m) => m.referenceNumber === ret.number && m.warehouseId === stock.warehouseA.id)).toBe(true);
    const earlyReturn = returnBatches.find((b) => b.batchNumber === "L-EARLY-RET-1")!;
    expect((await levelOf(earlyReturn.id)).onHand).toBe(2);
    expect((await levelOf(batches.EARLY!)).onHand).toBe(25);

    const items = received.body.data.items as Array<{ id: string }>;
    const qc = await request(server())
      .post(`/api/v1/ventes/retours/${ret.id}/controle-qualite`)
      .set(as(warehouse))
      .send({ notes: "contrôle visuel", items: items.map((i) => ({ itemId: i.id, result: "RELEASED" })) });
    expect(qc.status).toBe(200);
    expect(qc.body.data.status).toBe("RELEASED");
    expect(qc.body.data.items.map((i: { qcResult: string; returnBatchStatus: string }) => [i.qcResult, i.returnBatchStatus])).toEqual([
      ["RELEASED", "RELEASED"],
      ["BLOCKED", "BLOCKED"],
    ]);
    const damaged = await prisma.inventoryBatch.findFirst({ where: { batchNumber: "B1-RET-1" } });
    expect(damaged?.statusReason).toContain("DAMAGED");
    expect(await prisma.auditLog.count({ where: { entityId: earlyReturn.id, action: "STATUS_CHANGE" } })).toBe(2);

    const credit = await request(server()).post(`/api/v1/ventes/retours/${ret.id}/generer-avoir`).set(as(salesManager));
    expect(credit.status).toBe(201);
    expect(credit.body.data).toMatchObject({ status: "ISSUED", total: "2010.00", salesReturnId: ret.id, invoiceId: ids.invoice1 });
    expect(credit.body.data.number).toMatch(/^MED-AV-/);
    expect((await request(server()).post(`/api/v1/ventes/retours/${ret.id}/generer-avoir`).set(as(salesManager))).status).toBe(409);
    expect((await request(server()).post(`/api/v1/ventes/retours/${ret.id}/cloturer`).set(as(salesManager))).body.data.status).toBe("CLOSED");
    await setSetting("stock.receiptsToQuarantine", true);
  });

  // ---------------------------------------------------------------------------
  // Échéances
  // ---------------------------------------------------------------------------

  it("passe des échues : une facture à crédit dépassée passe OVERDUE, notifie, apparaît dans /echues et dans le solde du client", async () => {
    const draft = await request(server())
      .post("/api/v1/ventes/factures")
      .set(as(accountant))
      .send({ customerId: customers.pharmacy, paymentMode: "CREDIT", items: [{ productId: stock.productC.id, quantity: "10", unitPrice: "20.00" }] });
    const id = draft.body.data.id as string;
    const issued = await request(server()).post(`/api/v1/ventes/factures/${id}/emettre`).set(as(accountant)).send({});
    expect(issued.body.data.dueDate).toBe(dateIn(30));
    expect(issued.body.data.total).toBe("220.00");

    await prisma.$executeRawUnsafe(`ALTER TABLE invoices DISABLE TRIGGER invoices_immutable`);
    await prisma.$executeRawUnsafe(`UPDATE invoices SET issue_date = current_date - 40, due_date = current_date - 10 WHERE id = '${id}'`);
    await prisma.$executeRawUnsafe(`ALTER TABLE invoices ENABLE TRIGGER invoices_immutable`);

    const none = await request(server()).get("/api/v1/ventes/factures").set(as(accountant)).query({ status: "OVERDUE" });
    expect(none.body.meta.total).toBe(0);
    const overdueList = await request(server()).get("/api/v1/ventes/factures/echues").set(as(accountant));
    expect(overdueList.body.data.map((i: { id: string }) => i.id)).toEqual([id]);

    expect((await request(server()).post("/api/v1/ventes/factures/marquer-echues").set(as(accountant))).status).toBe(403);
    const pass = await request(server()).post("/api/v1/ventes/factures/marquer-echues").set(as(finance));
    expect(pass.status).toBe(200);
    expect(pass.body.data.marked).toBe(1);
    const invoice = await request(server()).get(`/api/v1/ventes/factures/${id}`).set(as(accountant));
    expect(invoice.body.data.status).toBe("OVERDUE");
    expect(invoice.body.data.daysOverdue).toBe(10);
    expect(await prisma.notification.count({ where: { type: "UNPAID_INVOICE", entityId: id, userId: fixture.finance.id } })).toBe(1);
    const again = await request(server()).post("/api/v1/ventes/factures/marquer-echues").set(as(finance));
    expect(again.body.data.marked).toBe(0);

    const balance = await request(server()).get(`/api/v1/clients/${customers.pharmacy}/solde`).set(as(admin));
    expect(balance.body.data).toMatchObject({ balance: "220.00", overdue: "220.00", openOrders: "3564.00" });
    const history = await request(server()).get(`/api/v1/clients/${customers.pharmacy}/historique`).set(as(admin));
    expect(history.body.data.invoices.length).toBeGreaterThanOrEqual(2);
    expect(history.body.data.creditNotes.length).toBeGreaterThanOrEqual(3);
    expect(history.body.data.returns).toHaveLength(1);
    expect(history.body.data.orders.length).toBeGreaterThanOrEqual(3);

    const dashboard = await request(server()).get("/api/v1/dashboard").set(as(admin));
    expect(dashboard.status).toBe(200);
    expect(Number(dashboard.body.data.sales.today)).toBeGreaterThan(5000);
    expect(dashboard.body.data.sales.trend).toHaveLength(30);
    expect(dashboard.body.data.finance).toMatchObject({ receivables: "220.00", overdueReceivables: "220.00", unpaidInvoices: 1 });
    expect(dashboard.body.data.operations.pendingSalesOrders).toBeGreaterThanOrEqual(2);
  });

  // ---------------------------------------------------------------------------
  // Date d'émission fournie (reprise d'antériorité, saisie différée, démonstration)
  // ---------------------------------------------------------------------------

  it("émet une facture à une date passée : issueDate et dueDate décalés d'autant, écritures datées pareil, échue dès la passe", async () => {
    // Le plan comptable doit exister pour que l'émission écrive au journal.
    await seedChartOfAccounts(prisma, fixture.companyId);
    const draft = await request(server())
      .post("/api/v1/ventes/factures")
      .set(as(accountant))
      .send({ customerId: customers.pharmacy, paymentMode: "CREDIT", items: [{ productId: stock.productC.id, quantity: "5", unitPrice: "20.00" }] });
    expect(draft.status).toBe(201);
    const id = draft.body.data.id as string;

    const issued = await request(server()).post(`/api/v1/ventes/factures/${id}/emettre`).set(as(accountant)).send({ issueDate: dateIn(-45) });
    expect(issued.status).toBe(200);
    // Échéance = date d'émission + 30 jours de délai client, donc déjà dépassée de 15 jours.
    expect(issued.body.data).toMatchObject({ status: "ISSUED", issueDate: dateIn(-45), dueDate: dateIn(-15), daysOverdue: 15, total: "110.00" });

    const entries = await prisma.journalEntry.findMany({ where: { companyId: fixture.companyId, referenceType: "INVOICE", referenceId: id }, select: { entryDate: true } });
    expect(entries.length).toBeGreaterThanOrEqual(1);
    expect(entries.map((e) => e.entryDate.toISOString().slice(0, 10))).toEqual(entries.map(() => dateIn(-45)));

    const audit = await prisma.auditLog.findFirst({ where: { module: "sales", entityType: "invoice", entityId: id, action: "STATUS_CHANGE" }, select: { after: true } });
    expect(audit?.after).toMatchObject({ issueDate: dateIn(-45), dueDate: dateIn(-15) });

    // Sans retouche SQL, la passe des échues la trouve et le tableau de bord la compte.
    const overdueList = await request(server()).get("/api/v1/ventes/factures/echues").set(as(accountant));
    expect(overdueList.body.data.map((i: { id: string }) => i.id)).toContain(id);
    const pass = await request(server()).post("/api/v1/ventes/factures/marquer-echues").set(as(finance));
    expect(pass.body.data.marked).toBe(1);
    expect((await request(server()).get(`/api/v1/ventes/factures/${id}`).set(as(accountant))).body.data.status).toBe("OVERDUE");
    const dashboard = await request(server()).get("/api/v1/dashboard").set(as(admin));
    expect(dashboard.body.data.finance).toMatchObject({ overdueReceivables: "330.00", unpaidInvoices: 2 });
  });

  it("refuse une date d'émission future ; la facture reste brouillon sans écriture", async () => {
    const draft = await request(server())
      .post("/api/v1/ventes/factures")
      .set(as(accountant))
      .send({ customerId: customers.pharmacy, paymentMode: "CASH", items: [{ productId: stock.productC.id, quantity: "1", unitPrice: "20.00" }] });
    const id = draft.body.data.id as string;

    const refused = await request(server()).post(`/api/v1/ventes/factures/${id}/emettre`).set(as(accountant)).send({ issueDate: dateIn(1) });
    expect(refused.status).toBe(409);
    expect(refused.body.error.messageKey).toBe("errors.invoiceIssueDateInFuture");
    expect((await request(server()).post(`/api/v1/ventes/factures/${id}/emettre`).set(as(accountant)).send({ issueDate: "2026-13-45" })).status).toBe(400);
    const still = await request(server()).get(`/api/v1/ventes/factures/${id}`).set(as(accountant));
    expect(still.body.data.status).toBe("DRAFT");
    expect(still.body.data.number).toMatch(/^FAC-BROUILLON-/);
    expect(await prisma.journalEntry.count({ where: { referenceType: "INVOICE", referenceId: id } })).toBe(0);
    ids.futureDraft = id;
  });

  it("sans issueDate, la facture porte la date du jour et l'échéance du délai client", async () => {
    const cash = await request(server()).post(`/api/v1/ventes/factures/${ids.futureDraft}/emettre`).set(as(accountant)).send({});
    expect(cash.status).toBe(200);
    expect(cash.body.data).toMatchObject({ status: "ISSUED", issueDate: dateIn(0), dueDate: dateIn(0), daysOverdue: 0 });

    const draft = await request(server())
      .post("/api/v1/ventes/factures")
      .set(as(accountant))
      .send({ customerId: customers.pharmacy, paymentMode: "CREDIT", items: [{ productId: stock.productC.id, quantity: "1", unitPrice: "20.00" }] });
    const credit = await request(server()).post(`/api/v1/ventes/factures/${draft.body.data.id}/emettre`).set(as(accountant)).send({ deductStock: false });
    expect(credit.status).toBe(200);
    expect(credit.body.data).toMatchObject({ status: "ISSUED", issueDate: dateIn(0), dueDate: dateIn(30), daysOverdue: 0 });
    const entries = await prisma.journalEntry.findMany({ where: { referenceType: "INVOICE", referenceId: credit.body.data.id }, select: { entryDate: true } });
    expect(entries.every((e) => e.entryDate.toISOString().slice(0, 10) === dateIn(0))).toBe(true);
  });

  // ---------------------------------------------------------------------------
  // Périmètre du commercial et audit
  // ---------------------------------------------------------------------------

  it("un commercial ne voit que ses devis, commandes et factures ; le responsable voit tout", async () => {
    const mine = await request(server()).get("/api/v1/ventes/commandes").set(as(rep)).query({ pageSize: 100 });
    expect(mine.status).toBe(200);
    const numbers = mine.body.data.map((o: { id: string }) => o.id);
    expect(numbers).toContain(ids.order1);
    expect(numbers).not.toContain(ids.clinicOrder);
    expect(mine.body.data.every((o: { salesRepId: string }) => o.salesRepId === fixture.salesRep.id)).toBe(true);
    expect((await request(server()).get(`/api/v1/ventes/commandes/${ids.clinicOrder}`).set(as(rep))).status).toBe(404);
    expect((await request(server()).get(`/api/v1/ventes/commandes/${ids.clinicOrder}`).set(as(salesManager))).status).toBe(200);
    const all = await request(server()).get("/api/v1/ventes/commandes").set(as(salesManager)).query({ pageSize: 100 });
    expect(all.body.meta.total).toBeGreaterThan(mine.body.meta.total);

    const invoices = await request(server()).get("/api/v1/ventes/factures").set(as(rep)).query({ pageSize: 100 });
    expect(invoices.body.data.every((i: { salesRepId: string }) => i.salesRepId === fixture.salesRep.id)).toBe(true);
    const quotations = await request(server()).get("/api/v1/ventes/devis").set(as(rep));
    expect(quotations.body.data.every((d: { salesRepId: string }) => d.salesRepId === fixture.salesRep.id)).toBe(true);
    expect((await request(server()).get("/api/v1/ventes/commandes").set(as(fixture.driver ? await tokenFor(app, fixture.driver.email) : rep))).status).toBe(403);
  });

  it("audite chaque écriture du module ventes", async () => {
    const actions = await prisma.auditLog.groupBy({ by: ["action"], where: { companyId: fixture.companyId, module: "sales" }, _count: { _all: true } });
    const byAction = Object.fromEntries(actions.map((a) => [a.action, a._count._all]));
    expect(byAction.CREATE).toBeGreaterThanOrEqual(12);
    expect(byAction.STATUS_CHANGE).toBeGreaterThanOrEqual(8);
    expect(byAction.CANCEL).toBeGreaterThanOrEqual(4);
    expect(byAction.PAYMENT).toBeGreaterThanOrEqual(2);
    expect(byAction.PRINT).toBeGreaterThanOrEqual(2);
    expect(byAction.REJECT ?? 0).toBeGreaterThanOrEqual(0);
    const chain = await prisma.auditLog.findMany({ where: { companyId: fixture.companyId, module: "sales" }, select: { entryHash: true, previousHash: true } });
    expect(chain.every((e) => e.entryHash !== null)).toBe(true);
  });
});
