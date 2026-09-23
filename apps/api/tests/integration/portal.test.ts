import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import { prisma } from "../../src/core/db.js";
import { closeTestApp, hasDatabase, seedTestCompany, testApp, tokenFor, type TestFixture } from "../fixtures/company.js";
import { dateIn, seedBatchWithStock, seedStockFixture, type StockFixture } from "../fixtures/stock.js";

const describeDb = hasDatabase ? describe : describe.skip;

const PORTAL_PASSWORD = "Portail@Passe1";

describeDb("portail client : périmètre, catalogue, commandes, relevé", () => {
  let app: INestApplication;
  let fixture: TestFixture;
  let stock: StockFixture;
  let admin: string;
  /** Le compte du portail de la pharmacie. */
  let portal: string;
  /** Le compte du portail d'un second client : il ne doit rien voir du premier. */
  let otherPortal: string;
  const server = () => app.getHttpServer();
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  const ids: Record<string, string> = {};

  beforeAll(async () => {
    app = await testApp();
    fixture = await seedTestCompany();
    stock = await seedStockFixture(fixture.companyId);
    admin = await tokenFor(app, fixture.admin.email);

    await prisma.product.update({ where: { id: stock.productA.id }, data: { salePrice: "1000.00", status: "ACTIVE" } });
    await prisma.product.update({ where: { id: stock.productB.id }, data: { salePrice: "500.00", status: "ACTIVE" } });
    // Produit C : actif mais jamais approvisionné — il doit ressortir « indisponible ».
    await prisma.product.update({ where: { id: stock.productC.id }, data: { salePrice: "250.00", status: "ACTIVE" } });

    ids.batchA = await seedBatchWithStock({ companyId: fixture.companyId, productId: stock.productA.id, warehouseId: stock.warehouseA.id, batchNumber: "P-A1", expiresAt: dateIn(180), quantity: "200" });
    ids.batchB = await seedBatchWithStock({ companyId: fixture.companyId, productId: stock.productB.id, warehouseId: stock.warehouseA.id, batchNumber: "P-B1", expiresAt: dateIn(180), quantity: "100" });

    const customer = await prisma.customer.create({
      data: {
        companyId: fixture.companyId, code: "MED-CLI-2026-000001", name: "Pharmacie du Centre", customerType: "PHARMACY",
        creditLimit: "1000000.00", paymentTermDays: 30, discountPercent: "2.50", allowCredit: true, salesRepId: fixture.salesRep.id,
        addresses: { create: [{ label: "Boutique", address: "Avenue Charles de Gaulle", city: "N'Djamena", isDefault: true }] },
      },
      select: { id: true, addresses: { select: { id: true } } },
    });
    ids.customer = customer.id;
    ids.address = customer.addresses[0]!.id;

    const other = await prisma.customer.create({
      data: { companyId: fixture.companyId, code: "MED-CLI-2026-000002", name: "Clinique Espoir", customerType: "CLINIC", allowCredit: false },
      select: { id: true },
    });
    ids.otherCustomer = other.id;

    const createPortalUser = async (customerId: string, email: string, fullName: string) => {
      const response = await request(server()).post(`/api/v1/clients/${customerId}/utilisateur-portail`).set(as(admin)).send({ fullName, email, password: PORTAL_PASSWORD });
      expect(response.status).toBe(201);
      // Un compte portail doit changer son mot de passe : on lève l'obligation pour le test.
      await prisma.user.update({ where: { id: response.body.data.id as string }, data: { mustChangePassword: false } });
      return response.body.data.id as string;
    };
    ids.portalUser = await createPortalUser(ids.customer, "portail@pharmacentre.td", "Compte Pharmacie");
    ids.otherPortalUser = await createPortalUser(ids.otherCustomer, "portail@espoir.td", "Compte Clinique");

    portal = await tokenFor(app, "portail@pharmacentre.td", PORTAL_PASSWORD);
    otherPortal = await tokenFor(app, "portail@espoir.td", PORTAL_PASSWORD);
  });
  afterAll(closeTestApp);

  // ---------------------------------------------------------------------------
  // Périmètre
  // ---------------------------------------------------------------------------

  it("le compte portail voit sa fiche, son solde et ses compteurs", async () => {
    const response = await request(server()).get("/api/v1/portail/moi").set(as(portal));
    expect(response.status).toBe(200);
    const body = response.body.data;
    expect(body.customer.id).toBe(ids.customer);
    expect(body.customer.code).toBe("MED-CLI-2026-000001");
    expect(body.customer.name).toBe("Pharmacie du Centre");
    expect(body.customer.salesRep.id).toBe(fixture.salesRep.id);
    expect(body.customer.creditLimit).toBe("1000000.00");
    expect(body.balance).toMatchObject({ creditLimit: "1000000.00", balance: "0.00", overdue: "0.00", available: "1000000.00", allowCredit: true });
    expect(body.counters).toMatchObject({ pendingOrders: 0, openDeliveries: 0, overdueInvoices: 0 });
    // Le portail ne remonte jamais la liste des autres clients.
    expect(JSON.stringify(body)).not.toContain("Clinique Espoir");
  });

  it("un utilisateur interne, même super administrateur, est refusé sur le portail (403)", async () => {
    for (const path of ["/api/v1/portail/moi", "/api/v1/portail/catalogue", "/api/v1/portail/commandes", "/api/v1/portail/livraisons", "/api/v1/portail/factures", "/api/v1/portail/releve", "/api/v1/portail/documents"]) {
      const response = await request(server()).get(path).set(as(admin));
      expect(response.status, path).toBe(403);
      expect(response.body.error.code).toBe("FORBIDDEN");
    }
    const post = await request(server()).post("/api/v1/portail/commandes").set(as(admin)).send({ items: [{ productId: stock.productA.id, quantity: "1" }] });
    expect(post.status).toBe(403);
  });

  it("un compte portail n'atteint pas les écrans internes : pas de liste de clients, pas de stock", async () => {
    expect((await request(server()).get("/api/v1/clients").set(as(portal))).status).toBe(403);
    expect((await request(server()).get("/api/v1/stocks").set(as(portal))).status).toBe(403);
    expect((await request(server()).get("/api/v1/importation/historique").set(as(portal))).status).toBe(403);
    expect((await request(server()).get("/api/v1/users").set(as(portal))).status).toBe(403);
    expect((await request(server()).get("/api/v1/audit-logs").set(as(portal))).status).toBe(403);
  });

  // ---------------------------------------------------------------------------
  // Catalogue
  // ---------------------------------------------------------------------------

  it("le catalogue applique la tarification du client et dit disponible ou non, sans quantité", async () => {
    const response = await request(server()).get("/api/v1/portail/catalogue").set(as(portal)).query({ pageSize: 50 });
    expect(response.status).toBe(200);
    const rows = response.body.data as Array<{ id: string; code: string; unitPrice: string; discountPercent: string; available: boolean }>;
    expect(rows.length).toBe(3);

    const a = rows.find((r) => r.id === stock.productA.id)!;
    expect(a.unitPrice).toBe("1000.00");
    // La remise de base du client est celle qui s'applique, faute de promotion.
    expect(a.discountPercent).toBe("2.50");
    expect(a.available).toBe(true);

    const c = rows.find((r) => r.id === stock.productC.id)!;
    expect(c.available).toBe(false);

    // Aucune quantité, aucun coût d'achat, aucun lot ne sort du catalogue du portail.
    const payload = JSON.stringify(rows);
    expect(payload).not.toContain("quantityOnHand");
    expect(payload).not.toContain("purchasePrice");
    expect(payload).not.toContain("P-A1");

    const search = await request(server()).get("/api/v1/portail/catalogue").set(as(portal)).query({ q: "Amoxicilline" });
    expect(search.body.data).toHaveLength(1);
    expect(search.body.data[0].id).toBe(stock.productA.id);
  });

  it("une liste de prix du client remplace le prix de vente du produit", async () => {
    const priceList = await prisma.priceList.create({
      data: { companyId: fixture.companyId, code: "PHARMA", name: "Tarif pharmacies", items: { create: [{ productId: stock.productB.id, unitPrice: "440.00", minQuantity: "0" }] } },
      select: { id: true },
    });
    await prisma.customer.update({ where: { id: ids.customer }, data: { priceListId: priceList.id } });

    const response = await request(server()).get("/api/v1/portail/catalogue").set(as(portal)).query({ q: "Paracétamol" });
    expect(response.body.data[0].unitPrice).toBe("440.00");

    // Le second client n'a pas cette liste : il garde le prix du produit.
    const other = await request(server()).get("/api/v1/portail/catalogue").set(as(otherPortal)).query({ q: "Paracétamol" });
    expect(other.body.data[0].unitPrice).toBe("500.00");
    expect(other.body.data[0].discountPercent).toBe("0.00");
  });

  // ---------------------------------------------------------------------------
  // Commandes
  // ---------------------------------------------------------------------------

  it("le portail crée une commande DRAFT rattachée au client, chiffrée par le serveur, et notifie le commercial", async () => {
    const response = await request(server())
      .post("/api/v1/portail/commandes")
      .set(as(portal))
      .send({
        customerReference: "BC-2026-11",
        notes: "Livraison le matin.",
        items: [
          { productId: stock.productA.id, quantity: "10" },
          { productId: stock.productB.id, quantity: "4" },
        ],
      });
    expect(response.status).toBe(201);
    const order = response.body.data;
    ids.order = order.id;

    expect(order.status).toBe("DRAFT");
    expect(order.number).toMatch(/^MED-CMD-\d{4}-\d{6}$/);
    expect(order.customer.id).toBe(ids.customer);
    // Le client n'a pas dit « à crédit » : c'est sa fiche qui le dit.
    expect(order.paymentMode).toBe("CREDIT");
    expect(order.warehouse.id).toBe(stock.warehouseA.id);
    expect(order.salesRep.id).toBe(fixture.salesRep.id);
    expect(order.deliveryAddress.id).toBe(ids.address);

    // Prix et remise viennent de la tarification, jamais du client :
    // 10 × 1000 (produit) + 4 × 440 (liste de prix) = 11 760, remise client 2,5 % = 294.
    const lineA = order.items.find((i: { productId: string }) => i.productId === stock.productA.id);
    expect(lineA.unitPrice).toBe("1000.00");
    expect(lineA.discountPercent).toBe("2.50");
    const lineB = order.items.find((i: { productId: string }) => i.productId === stock.productB.id);
    expect(lineB.unitPrice).toBe("440.00");
    expect(order.subtotal).toBe("11760.00");
    expect(order.discountTotal).toBe("294.00");
    // Taxe par défaut 19,25 % du net, ligne par ligne : 9 750 → 1 876,88 ; 1 716 → 330,33.
    expect(order.taxTotal).toBe("2207.21");
    expect(order.total).toBe("13673.21");

    const notification = await prisma.notification.findFirst({ where: { companyId: fixture.companyId, userId: fixture.salesRep.id, entityId: order.id }, select: { title: true, body: true, type: true } });
    expect(notification).not.toBeNull();
    expect(notification!.type).toBe("SYSTEM");
    expect(notification!.title).toBe("Nouvelle commande du portail");
    expect(notification!.body).toContain("Pharmacie du Centre");

    const audit = await prisma.auditLog.findFirst({ where: { module: "sales", entityType: "sales_order", entityId: order.id, action: "CREATE" } });
    expect(audit!.summary).toContain(order.number);
  });

  it("le portail ne fixe ni prix ni entrepôt : les champs envoyés en trop sont ignorés", async () => {
    const response = await request(server())
      .post("/api/v1/portail/commandes")
      .set(as(portal))
      .send({ warehouseId: stock.warehouseB.id, paymentMode: "CASH", items: [{ productId: stock.productA.id, quantity: "1", unitPrice: "1.00", discountPercent: "99" }] });
    expect(response.status).toBe(201);
    expect(response.body.data.warehouse.id).toBe(stock.warehouseA.id);
    expect(response.body.data.paymentMode).toBe("CREDIT");
    expect(response.body.data.items[0].unitPrice).toBe("1000.00");
    expect(response.body.data.items[0].discountPercent).toBe("2.50");
  });

  it("refuse une commande vide, un produit inconnu et une adresse qui n'est pas la sienne", async () => {
    const empty = await request(server()).post("/api/v1/portail/commandes").set(as(portal)).send({ items: [] });
    expect(empty.status).toBe(400);

    const unknown = await request(server()).post("/api/v1/portail/commandes").set(as(portal)).send({ items: [{ productId: "00000000-0000-4000-8000-000000000000", quantity: "1" }] });
    expect(unknown.status).toBe(404);

    const foreign = await request(server()).post("/api/v1/portail/commandes").set(as(otherPortal)).send({ deliveryAddressId: ids.address, items: [{ productId: stock.productA.id, quantity: "1" }] });
    expect(foreign.status).toBe(404);
  });

  it("chaque compte ne voit que ses commandes ; celle d'un autre client est un 404", async () => {
    const mine = await request(server()).get("/api/v1/portail/commandes").set(as(portal));
    expect(mine.status).toBe(200);
    expect(mine.body.data.length).toBe(2);
    expect(mine.body.data.every((o: { id: string }) => typeof o.id === "string")).toBe(true);

    const detail = await request(server()).get(`/api/v1/portail/commandes/${ids.order}`).set(as(portal));
    expect(detail.status).toBe(200);
    expect(detail.body.data.customerReference).toBe("BC-2026-11");

    const theirs = await request(server()).get("/api/v1/portail/commandes").set(as(otherPortal));
    expect(theirs.body.data).toHaveLength(0);
    expect((await request(server()).get(`/api/v1/portail/commandes/${ids.order}`).set(as(otherPortal))).status).toBe(404);
  });

  // ---------------------------------------------------------------------------
  // Livraisons, factures, relevé
  // ---------------------------------------------------------------------------

  it("les livraisons du client sont visibles sans lot ni coût ; celle d'un autre est un 404", async () => {
    const orderItem = await prisma.salesOrderItem.findFirstOrThrow({ where: { orderId: ids.order, productId: stock.productA.id }, select: { id: true } });
    const delivery = await prisma.delivery.create({
      data: {
        companyId: fixture.companyId, salesOrderId: ids.order, customerId: ids.customer, warehouseId: stock.warehouseA.id, number: "MED-BL-2026-000001",
        status: "IN_TRANSIT", addressSnapshot: JSON.stringify({ label: "Boutique", address: "Avenue Charles de Gaulle", city: "N'Djamena" }),
        items: { create: [{ salesOrderItemId: orderItem.id, productId: stock.productA.id, batchId: ids.batchA, quantity: "10", pickedQuantity: "10", unitCost: "100.00" }] },
      },
      select: { id: true },
    });
    ids.delivery = delivery.id;
    const foreignOrder = await prisma.salesOrder.create({
      data: { companyId: fixture.companyId, customerId: ids.otherCustomer, warehouseId: stock.warehouseA.id, number: "MED-CMD-2026-009999" },
      select: { id: true },
    });
    const foreign = await prisma.delivery.create({
      data: { companyId: fixture.companyId, salesOrderId: foreignOrder.id, customerId: ids.otherCustomer, warehouseId: stock.warehouseA.id, number: "MED-BL-2026-000002", status: "PREPARING" },
      select: { id: true },
    });

    const list = await request(server()).get("/api/v1/portail/livraisons").set(as(portal));
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0].number).toBe("MED-BL-2026-000001");
    expect(list.body.data[0].status).toBe("IN_TRANSIT");

    const detail = await request(server()).get(`/api/v1/portail/livraisons/${ids.delivery}`).set(as(portal));
    expect(detail.status).toBe(200);
    expect(detail.body.data.items[0].quantity).toBe("10.000");
    expect(detail.body.data.address).toMatchObject({ label: "Boutique", city: "N'Djamena" });
    const payload = JSON.stringify(detail.body.data);
    expect(payload).not.toContain("unitCost");
    expect(payload).not.toContain("P-A1");

    expect((await request(server()).get(`/api/v1/portail/livraisons/${foreign.id}`).set(as(portal))).status).toBe(404);
  });

  it("les factures du client : les brouillons restent invisibles, le document est imprimable", async () => {
    const invoice = (number: string, customerId: string, status: string, total: string, balance: string, dueDays: number) =>
      prisma.invoice.create({
        data: {
          companyId: fixture.companyId, customerId, number, status, paymentMode: "CREDIT",
          issueDate: new Date(`${dateIn(-10)}T00:00:00.000Z`), dueDate: new Date(`${dateIn(dueDays)}T00:00:00.000Z`),
          subtotal: total, total, balance, amountPaid: "0.00",
          // Une facture émise est signée et ses lignes sont figées par déclencheur :
          // la fixture n'en pose donc pas, seul l'en-tête intéresse le portail.
          ...(status === "DRAFT" ? {} : { issuedById: fixture.admin.id, issuedAt: new Date() }),
        },
        select: { id: true },
      });
    ids.invoice = (await invoice("MED-FAC-2026-000001", ids.customer, "ISSUED", "10000.00", "10000.00", 20)).id;
    ids.overdue = (await invoice("MED-FAC-2026-000002", ids.customer, "OVERDUE", "4000.00", "4000.00", -3)).id;
    ids.draft = (await invoice("MED-FAC-2026-000003", ids.customer, "DRAFT", "999.00", "999.00", 30)).id;
    ids.foreignInvoice = (await invoice("MED-FAC-2026-000004", ids.otherCustomer, "ISSUED", "7000.00", "7000.00", 30)).id;

    const list = await request(server()).get("/api/v1/portail/factures").set(as(portal));
    expect(list.status).toBe(200);
    const numbers = (list.body.data as Array<{ number: string }>).map((i) => i.number);
    expect(numbers).toContain("MED-FAC-2026-000001");
    expect(numbers).toContain("MED-FAC-2026-000002");
    expect(numbers).not.toContain("MED-FAC-2026-000003");
    expect(numbers).not.toContain("MED-FAC-2026-000004");

    const document = await request(server()).get(`/api/v1/portail/factures/${ids.invoice}/document`).set(as(portal));
    expect(document.status).toBe(200);
    expect(document.body.data.invoice.number).toBe("MED-FAC-2026-000001");
    expect(document.body.data.company.name).toBe("Afrique Pharma Test");

    expect((await request(server()).get(`/api/v1/portail/factures/${ids.foreignInvoice}/document`).set(as(portal))).status).toBe(404);
    expect((await request(server()).get(`/api/v1/portail/factures/${ids.draft}/document`).set(as(portal))).status).toBe(404);
  });

  it("le relevé est cohérent : facturé, avoirs, paiements, et le solde du contrôle de crédit", async () => {
    await prisma.creditNote.create({
      data: { companyId: fixture.companyId, customerId: ids.customer, number: "MED-AV-2026-000001", status: "ISSUED", issueDate: new Date(`${dateIn(-5)}T00:00:00.000Z`), total: "1000.00", amountApplied: "0.00", reason: "Casse au transport" },
    });
    const method = await prisma.paymentMethod.create({ data: { companyId: fixture.companyId, code: "ESP", name: "Espèces", kind: "CASH" }, select: { id: true } });
    await prisma.payment.create({
      data: {
        companyId: fixture.companyId, customerId: ids.customer, paymentMethodId: method.id, number: "MED-PAY-2026-000001", receiptNumber: "MED-REC-2026-000001",
        direction: "IN", partyType: "CUSTOMER", status: "CONFIRMED", paidAt: new Date(`${dateIn(-2)}T00:00:00.000Z`), amount: "2500.00", amountBase: "2500.00",
      },
    });

    const response = await request(server()).get("/api/v1/portail/releve").set(as(portal)).query({ from: dateIn(-30), to: dateIn(1) });
    expect(response.status).toBe(200);
    const body = response.body.data;
    expect(body.customer.code).toBe("MED-CLI-2026-000001");
    expect(body.period).toEqual({ from: dateIn(-30), to: dateIn(1) });

    // Le brouillon n'entre pas dans le relevé : seules les factures émises comptent.
    expect(body.invoices.map((i: { number: string }) => i.number).sort()).toEqual(["MED-FAC-2026-000001", "MED-FAC-2026-000002"]);
    expect(body.totals.invoiced).toBe("14000.00");
    expect(body.creditNotes).toHaveLength(1);
    expect(body.totals.credited).toBe("1000.00");
    expect(body.payments).toHaveLength(1);
    expect(body.payments[0].number).toBe("MED-REC-2026-000001");
    expect(body.totals.paid).toBe("2500.00");

    // Le solde est celui du contrôle de crédit : la somme des factures ouvertes.
    expect(body.totals.balance).toBe("14000.00");
    expect(body.totals.overdue).toBe("4000.00");
    expect(body.totals.creditLimit).toBe("1000000.00");

    // Hors période : rien.
    const empty = await request(server()).get("/api/v1/portail/releve").set(as(portal)).query({ from: dateIn(60), to: dateIn(90) });
    expect(empty.body.data.invoices).toHaveLength(0);
    expect(empty.body.data.totals.invoiced).toBe("0.00");
    // Le solde, lui, reste le solde : il ne dépend pas de la fenêtre choisie.
    expect(empty.body.data.totals.balance).toBe("14000.00");

    const theirs = await request(server()).get("/api/v1/portail/releve").set(as(otherPortal));
    expect(theirs.body.data.customer.code).toBe("MED-CLI-2026-000002");
    expect(theirs.body.data.invoices.map((i: { number: string }) => i.number)).toEqual(["MED-FAC-2026-000004"]);
  });

  it("les documents du client sont listés par type, du plus récent au plus ancien", async () => {
    const response = await request(server()).get("/api/v1/portail/documents").set(as(portal));
    expect(response.status).toBe(200);
    const rows = response.body.data as Array<{ kind: string; number: string; date: string }>;
    const kinds = new Set(rows.map((r) => r.kind));
    expect(kinds.has("order")).toBe(true);
    expect(kinds.has("delivery")).toBe(true);
    expect(kinds.has("invoice")).toBe(true);
    expect(kinds.has("credit-note")).toBe(true);
    expect(rows.map((r) => r.number)).not.toContain("MED-FAC-2026-000004");
    expect(rows.map((r) => r.number)).not.toContain("MED-FAC-2026-000003");
    for (let i = 1; i < rows.length; i += 1) expect(rows[i - 1]!.date >= rows[i]!.date).toBe(true);

    const invoices = await request(server()).get("/api/v1/portail/documents").set(as(portal)).query({ kind: "invoice" });
    expect((invoices.body.data as Array<{ kind: string }>).every((r) => r.kind === "invoice")).toBe(true);
    expect(invoices.body.data).toHaveLength(2);
  });

  it("le compteur de la fiche suit l'activité : commandes en attente, livraison ouverte, facture échue", async () => {
    const response = await request(server()).get("/api/v1/portail/moi").set(as(portal));
    expect(response.body.data.counters).toMatchObject({ pendingOrders: 2, openDeliveries: 1, overdueInvoices: 1 });
    expect(response.body.data.balance.balance).toBe("14000.00");
    expect(response.body.data.balance.available).toBe("986000.00");
  });
});
