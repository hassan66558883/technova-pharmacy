import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import { prisma, transaction } from "../../src/core/db.js";
import { StockService } from "../../src/modules/stock/stock.service.js";
import { closeTestApp, hasDatabase, seedTestCompany, testApp, tokenFor, type TestFixture } from "../fixtures/company.js";
import { dateIn, seedStockFixture, type StockFixture } from "../fixtures/stock.js";

const describeDb = hasDatabase ? describe : describe.skip;

/** AAAA-MM-JJ à `days` jours d'aujourd'hui (UTC), comme la fixture de stock. */
const day = (days: number) => dateIn(days);

interface ReportColumn {
  key: string;
  label: string;
  type: string;
  total?: boolean;
}
interface ReportPayload {
  slug: string;
  title: string;
  period: { from: string; to: string };
  appliedFilters: Array<{ key: string; label: string }>;
  columns: ReportColumn[];
  rows: Array<Record<string, string | number | null>>;
  totals: Record<string, string | number | null> | null;
  chart: { kind: string; labelKey: string; valueKey: string } | null;
  currency: string;
  rowCount: number;
}

describeDb("rapports : ventes, stocks, finance, achats, exports et permissions", () => {
  let app: INestApplication;
  let fixture: TestFixture;
  let stock: StockFixture;
  let stockService: StockService;
  let admin: string;
  let manager: string;
  let driver: string;
  let salesRep: string;
  const server = () => app.getHttpServer();
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  const customers: Record<string, string> = {};
  const batches: Record<string, string> = {};
  const suppliers: Record<string, string> = {};
  /** Un produit approvisionné mais jamais vendu : la matière du rapport de rotation lente. */
  let dormantProduct: { id: string; code: string };

  /** Un téléchargement : superagent ne doit pas essayer d'interpréter le corps. */
  const download = (token: string, slug: string, query: Record<string, string>) =>
    request(server())
      .get(`/api/v1/rapports/${slug}`)
      .query({ from: day(-40), to: day(1), ...query })
      .set(as(token))
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
        res.on("end", () => callback(null, Buffer.concat(chunks)));
      });

  /** Une facture émise, avec ses lignes, son coût de revient et sa sortie de stock. */
  async function issueInvoice(input: {
    number: string;
    customerId: string;
    issueDate: string;
    dueDate: string;
    salesRepId?: string | null;
    salesOrderId?: string | null;
    lines: Array<{ productId: string; batchId: string; quantity: string; unitPrice: string; unitCost: string; taxRatePercent?: string; warehouseId?: string }>;
    amountPaid?: string;
    status?: string;
  }): Promise<string> {
    let subtotal = 0;
    let taxTotal = 0;
    let cost = 0;
    const items = input.lines.map((line) => {
      const qty = Number(line.quantity);
      const lineTotal = Number(line.unitPrice) * qty;
      const tax = (lineTotal * Number(line.taxRatePercent ?? "0")) / 100;
      subtotal += lineTotal;
      taxTotal += tax;
      cost += Number(line.unitCost) * qty;
      return {
        productId: line.productId,
        batchId: line.batchId,
        description: "ligne",
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        taxRatePercent: line.taxRatePercent ?? "0",
        lineTotal: lineTotal.toFixed(2),
        unitCost: line.unitCost,
      };
    });
    const total = subtotal + taxTotal;
    const paid = Number(input.amountPaid ?? "0");
    // Les lignes d'une facture émise sont gelées par un déclencheur : on crée le
    // brouillon avec ses lignes, puis on l'émet — exactement comme le module ventes.
    const invoice = await prisma.invoice.create({
      data: {
        companyId: fixture.companyId,
        customerId: input.customerId,
        salesOrderId: input.salesOrderId ?? null,
        salesRepId: input.salesRepId ?? null,
        number: input.number,
        status: "DRAFT",
        issueDate: new Date(`${input.issueDate}T00:00:00.000Z`),
        dueDate: new Date(`${input.dueDate}T00:00:00.000Z`),
        subtotal: subtotal.toFixed(2),
        discountTotal: "0.00",
        taxTotal: taxTotal.toFixed(2),
        total: total.toFixed(2),
        balance: total.toFixed(2),
        costOfGoods: cost.toFixed(2),
        items: { create: items },
      },
      select: { id: true },
    });
    await prisma.invoice.update({
      where: { id: invoice.id },
      data: {
        status: input.status ?? "ISSUED",
        amountPaid: paid.toFixed(2),
        balance: (total - paid).toFixed(2),
        issuedAt: new Date(`${input.issueDate}T10:00:00.000Z`),
        issuedById: fixture.admin.id,
      },
    });

    for (const line of input.lines) {
      await transaction((tx) =>
        stockService.applyMovement(tx, {
          companyId: fixture.companyId,
          userId: fixture.admin.id,
          warehouseId: line.warehouseId ?? stock.warehouseA.id,
          productId: line.productId,
          batchId: line.batchId,
          transactionType: "SALE",
          quantity: `-${line.quantity}`,
          unitCost: line.unitCost,
          referenceType: "INVOICE",
          referenceId: invoice.id,
          referenceNumber: input.number,
        }),
      );
    }
    return invoice.id;
  }

  beforeAll(async () => {
    app = await testApp();
    fixture = await seedTestCompany();
    stock = await seedStockFixture(fixture.companyId);
    stockService = app.get(StockService);
    admin = await tokenFor(app, fixture.admin.email);
    manager = await tokenFor(app, fixture.manager.email);
    driver = await tokenFor(app, fixture.driver.email);
    salesRep = await tokenFor(app, fixture.salesRep.email);

    await prisma.product.update({ where: { id: stock.productA.id }, data: { salePrice: "1000.00" } });
    await prisma.product.update({ where: { id: stock.productB.id }, data: { salePrice: "500.00" } });

    const customer = (code: string, name: string, data: Record<string, unknown> = {}) =>
      prisma.customer.create({ data: { companyId: fixture.companyId, code, name, customerType: "PHARMACY", city: "N'Djamena", ...data }, select: { id: true } });
    customers.pharmacy = (await customer("MED-CLI-2026-000001", "Pharmacie du Centre", { salesRepId: fixture.salesRep.id, allowCredit: true })).id;
    customers.clinic = (await customer("MED-CLI-2026-000002", "Clinique Espoir")).id;

    dormantProduct = await prisma.product.create({
      data: { companyId: fixture.companyId, code: "MED-PRD-2026-000004", name: "Seringue 5 ml", unitId: stock.unitId, categoryId: stock.categoryId, purchasePrice: "100.00", salePrice: "150.00", minStock: "0", reorderPoint: "0", requiresBatch: true },
      select: { id: true, code: true },
    });

    // Stock initial : deux lots du produit A dans l'entrepôt A, un lot du produit B dans l'entrepôt B,
    // un lot qui expire dans 20 jours et un lot ancien qui ne bougera jamais (rotation lente).
    const opening = await stockService.openingStock(
      { id: fixture.admin.id, companyId: fixture.companyId } as never,
      {
        notes: "stock initial des rapports",
        lines: [
          { productId: stock.productA.id, warehouseId: stock.warehouseA.id, batchNumber: "R-A1", expiresAt: day(400), quantity: "200", unitCost: "600.00" },
          { productId: stock.productA.id, warehouseId: stock.warehouseA.id, batchNumber: "R-A2", expiresAt: day(20), quantity: "50", unitCost: "600.00" },
          { productId: stock.productB.id, warehouseId: stock.warehouseB.id, batchNumber: "R-B1", expiresAt: day(300), quantity: "80", unitCost: "200.00" },
          { productId: dormantProduct.id, warehouseId: stock.warehouseA.id, batchNumber: "R-D1", expiresAt: day(500), quantity: "30", unitCost: "100.00" },
        ],
      } as never,
      { id: fixture.admin.id, label: "test", companyId: fixture.companyId, branchId: fixture.branchId },
    );
    for (const line of opening.lines) batches[line.batchNumber] = line.batchId;

    // Deux factures émises le même jour, une plus tôt dans le mois.
    await issueInvoice({
      number: "MED-FAC-2026-000001",
      customerId: customers.pharmacy,
      issueDate: day(-10),
      dueDate: day(20),
      salesRepId: fixture.salesRep.id,
      lines: [{ productId: stock.productA.id, batchId: batches["R-A1"]!, quantity: "10", unitPrice: "1000.00", unitCost: "600.00", taxRatePercent: "10.00" }],
      amountPaid: "0.00",
    });
    await issueInvoice({
      number: "MED-FAC-2026-000002",
      customerId: customers.clinic,
      issueDate: day(-3),
      dueDate: day(27),
      lines: [
        { productId: stock.productA.id, batchId: batches["R-A1"]!, quantity: "5", unitPrice: "1000.00", unitCost: "600.00", taxRatePercent: "10.00" },
        { productId: stock.productB.id, batchId: batches["R-B1"]!, quantity: "4", unitPrice: "500.00", unitCost: "200.00", warehouseId: stock.warehouseB.id },
      ],
      amountPaid: "1000.00",
    });

    // Une facture échue depuis 45 jours : elle doit tomber dans la tranche 31 à 60 jours.
    await issueInvoice({
      number: "MED-FAC-2026-000003",
      customerId: customers.pharmacy,
      issueDate: day(-75),
      dueDate: day(-45),
      salesRepId: fixture.salesRep.id,
      status: "OVERDUE",
      lines: [{ productId: stock.productA.id, batchId: batches["R-A1"]!, quantity: "2", unitPrice: "1000.00", unitCost: "600.00" }],
    });

    // Un avoir dans la période.
    await prisma.creditNote.create({
      data: {
        companyId: fixture.companyId,
        customerId: customers.pharmacy,
        number: "MED-AV-2026-000001",
        status: "ISSUED",
        issueDate: new Date(`${day(-3)}T00:00:00.000Z`),
        total: "550.00",
        reason: "retour partiel",
        issuedAt: new Date(),
      },
    });

    // Un objectif commercial couvrant la période.
    await prisma.salesTarget.create({
      data: {
        companyId: fixture.companyId,
        salesRepId: fixture.salesRep.id,
        periodStart: new Date(`${day(-60)}T00:00:00.000Z`),
        periodEnd: new Date(`${day(60)}T00:00:00.000Z`),
        targetAmount: "50000.00",
      },
    });

    // Approvisionnement : une commande envoyée, reçue trois jours plus tard, avec une ligne refusée.
    suppliers.main = stock.supplierId;
    const order = await prisma.purchaseOrder.create({
      data: {
        companyId: fixture.companyId,
        supplierId: suppliers.main,
        warehouseId: stock.warehouseA.id,
        number: "MED-BCF-2026-000001",
        status: "RECEIVED",
        orderDate: new Date(`${day(-20)}T00:00:00.000Z`),
        expectedAt: new Date(`${day(-19)}T00:00:00.000Z`),
        sentAt: new Date(`${day(-20)}T08:00:00.000Z`),
        approvedById: fixture.procurement.id,
        approvedAt: new Date(`${day(-20)}T07:00:00.000Z`),
        subtotal: "60000.00",
        total: "60000.00",
        totalBase: "60000.00",
        items: { create: [{ productId: stock.productA.id, quantity: "100", receivedQuantity: "100", unitPrice: "600.00", lineTotal: "60000.00" }] },
      },
      select: { id: true },
    });
    const receipt = await prisma.goodsReceipt.create({
      data: {
        companyId: fixture.companyId,
        supplierId: suppliers.main,
        warehouseId: stock.warehouseA.id,
        purchaseOrderId: order.id,
        number: "MED-REG-2026-000001",
        status: "COMPLETED",
        receivedAt: new Date(`${day(-17)}T09:00:00.000Z`),
        qcStatus: "PARTIAL",
        totalValue: "60000.00",
      },
      select: { id: true },
    });
    await prisma.goodsReceiptItem.createMany({
      data: [
        { receiptId: receipt.id, productId: stock.productA.id, batchNumber: "R-A1", expiresAt: new Date(`${day(400)}T00:00:00.000Z`), quantityReceived: "80", quantityAccepted: "80", quantityRejected: "0", unitCost: "600.00", qcResult: "ACCEPTED" },
        { receiptId: receipt.id, productId: stock.productA.id, batchNumber: "R-A2", expiresAt: new Date(`${day(20)}T00:00:00.000Z`), quantityReceived: "20", quantityAccepted: "15", quantityRejected: "5", unitCost: "600.00", qcResult: "PARTIAL", rejectReason: "emballage abîmé" },
      ],
    });
  });
  afterAll(closeTestApp);

  const fetchReport = (token: string, slug: string, query: Record<string, string> = {}) =>
    request(server())
      .get(`/api/v1/rapports/${slug}`)
      .query({ from: day(-40), to: day(1), ...query })
      .set(as(token));

  const rowBy = (report: ReportPayload, key: string, value: string) => report.rows.find((r) => String(r[key]) === value);

  // ---------------------------------------------------------------------------
  // Catalogue et enveloppe
  // ---------------------------------------------------------------------------

  it("catalogue : les quatre groupes, leurs rapports et les filtres acceptés", async () => {
    const response = await request(server()).get("/api/v1/rapports/catalogue").set(as(manager));
    expect(response.status).toBe(200);
    const groups = response.body.data.groups as Array<{ group: string; reports: Array<{ slug: string; filters: string[]; titleKey: string; chart: string }> }>;
    expect(groups.map((g) => g.group)).toEqual(["ventes", "stocks", "finance", "achats"]);
    const daily = groups[0]!.reports.find((r) => r.slug === "ventes/journalieres")!;
    expect(daily.filters).toContain("groupBy");
    expect(daily.chart).toBe("line");
    expect(response.body.data.reports).toHaveLength(27);
  });

  it("la période par défaut est le mois courant et un slug inconnu est introuvable", async () => {
    const response = await request(server()).get("/api/v1/rapports/ventes/journalieres").set(as(manager));
    expect(response.status).toBe(200);
    const now = new Date();
    expect(response.body.data.period.from).toBe(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10));
    expect(response.body.data.period.to).toBe(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).toISOString().slice(0, 10));

    expect((await request(server()).get("/api/v1/rapports/ventes/inconnu").set(as(manager))).status).toBe(404);
    expect((await request(server()).get("/api/v1/rapports/ventes/journalieres").query({ from: day(1), to: day(-1) }).set(as(manager))).status).toBe(400);
  });

  // ---------------------------------------------------------------------------
  // Ventes
  // ---------------------------------------------------------------------------

  it("ventes journalières : un seau par jour, les avoirs déduits, les totaux exacts", async () => {
    const response = await fetchReport(manager, "ventes/journalieres");
    expect(response.status).toBe(200);
    const report = response.body.data as ReportPayload;

    // 10 × 1000 = 10 000 HT + 10 % ; 5 × 1000 + 4 × 500 = 7 000 dont 5 000 taxés à 10 %.
    const first = rowBy(report, "bucket", day(-10))!;
    expect(first).toMatchObject({ invoiceCount: 1, subtotal: "10000.00", tax: "1000.00", total: "11000.00", credits: "0.00", net: "11000.00" });
    const second = rowBy(report, "bucket", day(-3))!;
    expect(second).toMatchObject({ invoiceCount: 1, subtotal: "7000.00", tax: "500.00", total: "7500.00", credits: "550.00", net: "6950.00" });

    expect(report.totals).toMatchObject({ invoiceCount: 2, subtotal: "17000.00", tax: "1500.00", total: "18500.00", credits: "550.00", net: "17950.00" });
    expect(report.chart).toMatchObject({ kind: "line", labelKey: "period", valueKey: "net" });
    // Les jours sans facture existent quand même : la courbe n'a pas de trou.
    expect(report.rows.length).toBe(42);
  });

  it("ventes par produit : quantité, chiffre d'affaires, coût et marge en chaînes décimales", async () => {
    const report = (await fetchReport(manager, "ventes/par-produit")).body.data as ReportPayload;
    const productA = rowBy(report, "productCode", stock.productA.code)!;
    // 15 unités vendues dans la période : 15 000 de chiffre, 9 000 de coût, 6 000 de marge (40 %).
    expect(productA).toMatchObject({ quantity: "15.000", revenue: "15000.00", cost: "9000.00", margin: "6000.00", marginPercent: "40.00" });
    const productB = rowBy(report, "productCode", stock.productB.code)!;
    expect(productB).toMatchObject({ quantity: "4.000", revenue: "2000.00", cost: "800.00", margin: "1200.00", marginPercent: "60.00" });
    expect(report.totals).toMatchObject({ revenue: "17000.00", cost: "9800.00", margin: "7200.00" });
    // Le pourcentage n'a pas de total : la moyenne des taux n'est pas le taux moyen.
    expect(report.totals?.marginPercent ?? null).toBeNull();
  });

  it("ventes par client et par commercial : encaissé, reste dû et taux de réalisation de l'objectif", async () => {
    const byCustomer = (await fetchReport(manager, "ventes/par-client")).body.data as ReportPayload;
    const pharmacy = rowBy(byCustomer, "customerName", "Pharmacie du Centre")!;
    expect(pharmacy).toMatchObject({ invoiceCount: 1, total: "11000.00", paid: "0.00", balance: "11000.00" });
    const clinic = rowBy(byCustomer, "customerName", "Clinique Espoir")!;
    expect(clinic).toMatchObject({ invoiceCount: 1, total: "7500.00", paid: "1000.00", balance: "6500.00" });

    const byRep = (await fetchReport(manager, "ventes/par-commercial")).body.data as ReportPayload;
    const rep = rowBy(byRep, "repName", "Commercial Test")!;
    expect(rep).toMatchObject({ invoiceCount: 1, revenue: "11000.00", target: "50000.00", achievementPercent: "22.00" });
  });

  it("ventes par catégorie et par entrepôt : la répartition suit la commande d'origine", async () => {
    const byCategory = (await fetchReport(manager, "ventes/par-categorie")).body.data as ReportPayload;
    expect(byCategory.rows).toHaveLength(1);
    expect(byCategory.rows[0]).toMatchObject({ categoryName: "Antibiotiques", revenue: "17000.00" });
    expect(byCategory.chart?.kind).toBe("donut");

    const byWarehouse = (await fetchReport(manager, "ventes/par-entrepot")).body.data as ReportPayload;
    // Aucune facture n'est rattachée à une commande : tout se range sous « Sans entrepôt ».
    expect(byWarehouse.rows[0]).toMatchObject({ warehouseName: "Sans entrepôt", total: "18500.00" });
  });

  // ---------------------------------------------------------------------------
  // Stocks
  // ---------------------------------------------------------------------------

  it("état et valorisation du stock : cohérents avec les niveaux réels après les ventes", async () => {
    const levels = await request(server()).get("/api/v1/stocks").query({ pageSize: 100 }).set(as(admin));
    expect(levels.status).toBe(200);

    const status = (await fetchReport(manager, "stocks/etat")).body.data as ReportPayload;
    const productA = status.rows.filter((r) => r.productCode === stock.productA.code);
    // 250 reçus, 17 vendus : 233 en main sur l'entrepôt A, valorisés au coût du lot (600).
    expect(productA).toHaveLength(1);
    expect(productA[0]).toMatchObject({ onHand: "233.000", available: "233.000", value: "139800.00", level: "OK" });

    const fromLevels = levels.body.data.filter((r: { productId: string }) => r.productId === stock.productA.id);
    expect(fromLevels[0].quantityOnHand).toBe(productA[0]!.onHand);
    expect(fromLevels[0].value).toBe(productA[0]!.value);

    const valuation = (await fetchReport(manager, "stocks/valorisation")).body.data as ReportPayload;
    // 233 × 600 dans A + 76 × 200 dans B + 30 × 100 pour le produit dormant.
    expect(valuation.totals).toMatchObject({ value: "158000.00" });
    expect(valuation.chart?.kind).toBe("donut");
  });

  it("expiration : le lot à vingt jours tombe dans « ≤ 30 jours » avec sa valeur", async () => {
    const report = (await fetchReport(manager, "stocks/expiration")).body.data as ReportPayload;
    const row = rowBy(report, "batchNumber", "R-A2")!;
    expect(row).toMatchObject({ bucket: "D30", daysLeft: 20, quantity: "50.000", value: "30000.00" });
    expect(report.rows.every((r) => Number(r.daysLeft) <= 90)).toBe(true);
  });

  it("rotation lente : le produit sans aucune sortie est listé, celui qui se vend ne l'est pas", async () => {
    const report = (await fetchReport(manager, "stocks/rotation-lente")).body.data as ReportPayload;
    const codes = report.rows.map((r) => r.productCode);
    expect(codes).toContain(dormantProduct.code);
    expect(codes).not.toContain(stock.productA.code);
    expect(codes).not.toContain(stock.productB.code);

    const turnover = (await fetchReport(manager, "stocks/rotation")).body.data as ReportPayload;
    const productA = rowBy(turnover, "productCode", stock.productA.code)!;
    // 250 entrés puis 17 sortis dans la fenêtre : ouverture 0, clôture 233, sorties 17.
    expect(productA).toMatchObject({ opening: "0.000", closing: "233.000", outflow: "17.000" });
  });

  it("stock faible : le produit jamais approvisionné est en rupture", async () => {
    const report = (await fetchReport(manager, "stocks/faible")).body.data as ReportPayload;
    const productC = rowBy(report, "productCode", stock.productC.code)!;
    expect(productC).toMatchObject({ onHand: "0.000", level: "OUT", minStock: "50.000" });
  });

  it("journal des mouvements et lots : la matière brute, filtrée par entrepôt", async () => {
    const movements = (await fetchReport(manager, "stocks/mouvements", { warehouseId: stock.warehouseB.id })).body.data as ReportPayload;
    expect(movements.rows.every((r) => r.warehouseName === "Dépôt secondaire")).toBe(true);
    expect(movements.rows.some((r) => r.transactionType === "OPENING_STOCK")).toBe(true);

    const batchesReport = (await fetchReport(manager, "stocks/lots")).body.data as ReportPayload;
    const a1 = rowBy(batchesReport, "batchNumber", "R-A1")!;
    expect(a1).toMatchObject({ status: "RELEASED", quantity: "183.000", value: "109800.00" });
  });

  // ---------------------------------------------------------------------------
  // Finance
  // ---------------------------------------------------------------------------

  it("créances : la facture échue depuis 45 jours se range dans la tranche 31 à 60 jours", async () => {
    const report = (await fetchReport(manager, "finance/creances")).body.data as ReportPayload;
    const pharmacy = rowBy(report, "customerName", "Pharmacie du Centre")!;
    expect(pharmacy).toMatchObject({ invoiceCount: 2, a31_60: "2000.00", totalDue: "13000.00", overdue: "2000.00" });
    // La facture à échéance dans vingt jours n'est pas en retard : première tranche.
    expect(pharmacy.a0_30).toBe("11000.00");
    expect(pharmacy.a61_90).toBe("0.00");

    const clinic = rowBy(report, "customerName", "Clinique Espoir")!;
    expect(clinic).toMatchObject({ a0_30: "6500.00", totalDue: "6500.00", overdue: "0.00" });
    expect(report.totals).toMatchObject({ totalDue: "19500.00" });
  });

  it("résultat : chiffre d'affaires net moins coût des ventes moins dépenses", async () => {
    const report = (await fetchReport(manager, "finance/resultat")).body.data as ReportPayload;
    const sum = (key: string) => report.rows.reduce((total, row) => total + Number(row[key] ?? 0), 0);
    expect(sum("revenue")).toBe(17000);
    expect(sum("credits")).toBe(550);
    expect(sum("netRevenue")).toBe(16450);
    expect(sum("cost")).toBe(9800);
    expect(sum("result")).toBe(6650);
    expect(report.chart).toMatchObject({ kind: "line", valueKey: "result" });
  });

  it("dettes, encaissements, dépenses, trésorerie et marge répondent même sans données financières", async () => {
    for (const slug of ["finance/dettes", "finance/encaissements", "finance/depenses", "finance/tresorerie"]) {
      const response = await fetchReport(manager, slug);
      expect(response.status, slug).toBe(200);
      expect(Array.isArray(response.body.data.rows), slug).toBe(true);
    }
    const margin = (await fetchReport(manager, "finance/marge")).body.data as ReportPayload;
    expect(margin.rows[0]).toMatchObject({ categoryName: "Antibiotiques", revenue: "17000.00", cost: "9800.00", grossMargin: "7200.00" });
  });

  // ---------------------------------------------------------------------------
  // Approvisionnement
  // ---------------------------------------------------------------------------

  it("performance fournisseurs : délai moyen, complétude et taux de rejet des lignes", async () => {
    const report = (await fetchReport(manager, "achats/performance-fournisseurs")).body.data as ReportPayload;
    const supplier = rowBy(report, "supplierName", "Fournisseur Test")!;
    // Envoyée il y a 20 jours, attendue il y a 19, reçue il y a 17 : trois jours de délai, hors délai, une ligne sur deux partiellement refusée.
    expect(supplier).toMatchObject({ orderCount: 1, averageLeadTimeDays: 3, completeRate: "100.00", rejectRate: "50.00", rejectedQuantity: "5.000", received: "100.000" });
    expect(supplier.onTimeRate).toBe("0.00");

    const bySupplier = (await fetchReport(manager, "achats/par-fournisseur")).body.data as ReportPayload;
    expect(rowBy(bySupplier, "supplierName", "Fournisseur Test")).toMatchObject({ orderCount: 1, purchased: "60000.00", averageOrder: "60000.00" });

    const products = (await fetchReport(manager, "achats/produits-achetes")).body.data as ReportPayload;
    expect(rowBy(products, "productCode", stock.productA.code)).toMatchObject({ ordered: "100.000", amount: "60000.00", averageCost: "600.00", lastPrice: "600.00" });

    const orders = (await fetchReport(manager, "achats/commandes")).body.data as ReportPayload;
    expect(rowBy(orders, "number", "MED-BCF-2026-000001")).toMatchObject({ status: "RECEIVED", received: "100.000", leadTimeDays: 3 });
  });

  // ---------------------------------------------------------------------------
  // Filtres
  // ---------------------------------------------------------------------------

  it("filtres : entrepôt et période restreignent la matière et sont rappelés dans l'en-tête", async () => {
    const warehouse = (await fetchReport(manager, "stocks/etat", { warehouseId: stock.warehouseB.id })).body.data as ReportPayload;
    expect(warehouse.rows.every((r) => String(r.warehouseName).includes("Dépôt secondaire"))).toBe(true);
    expect(warehouse.appliedFilters.map((f) => f.label)).toContain("Entrepôt : WH-B — Dépôt secondaire");

    const narrow = (await fetchReport(manager, "ventes/journalieres", { from: day(-5), to: day(1) })).body.data as ReportPayload;
    expect(narrow.totals).toMatchObject({ invoiceCount: 1, total: "7500.00" });
    expect(narrow.period).toEqual({ from: day(-5), to: day(1) });

    const byCustomer = (await fetchReport(manager, "ventes/par-produit", { customerId: customers.clinic })).body.data as ReportPayload;
    expect(byCustomer.totals).toMatchObject({ revenue: "7000.00" });
    expect(byCustomer.appliedFilters.map((f) => f.label)).toContain("Client : MED-CLI-2026-000002 — Clinique Espoir");
  });

  // ---------------------------------------------------------------------------
  // Exports et audit
  // ---------------------------------------------------------------------------

  it("export CSV : marque d'ordre des octets, point-virgule et ligne de totaux", async () => {
    const response = await download(manager, "ventes/par-produit", { format: "csv" });
    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("text/csv");
    expect(response.headers["content-disposition"]).toContain("ventes-par-produit-");
    const text = (response.body as Buffer).toString("utf8");
    expect(text.charCodeAt(0)).toBe(0xfeff);
    expect(text).toContain("Chiffre d'affaires");
    expect(text.split("\r\n").find((line) => line.startsWith("Code produit"))).toContain(";");
    expect(text).toContain("TOTAL;");
    expect(text).toContain("17000");
  });

  it("export XLSX : un fichier non vide, le bon type de contenu, et l'audit EXPORT", async () => {
    const before = await prisma.auditLog.count({ where: { companyId: fixture.companyId, action: "EXPORT", module: "reports" } });
    const response = await download(manager, "stocks/etat", { format: "xlsx" });
    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("spreadsheetml");
    const body = response.body as Buffer;
    expect(body.length).toBeGreaterThan(1000);
    // Signature d'un fichier ZIP : un classeur xlsx en est un.
    expect(body.subarray(0, 2).toString("latin1")).toBe("PK");

    const after = await prisma.auditLog.findMany({ where: { companyId: fixture.companyId, action: "EXPORT", module: "reports" }, select: { summary: true }, orderBy: { createdAt: "asc" } });
    expect(after.length).toBe(before + 1);
    expect(after.at(-1)?.summary).toContain("État du stock");
  });

  it("export PDF : un document paginé, montants au format français, et l'audit EXPORT", async () => {
    const response = await download(manager, "ventes/par-produit", { format: "pdf" });
    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("application/pdf");
    expect(response.headers["content-disposition"]).toMatch(/ventes-par-produit-.*\.pdf/);
    const body = response.body as Buffer;
    expect(body.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(body.length).toBeGreaterThan(5000);

    const last = await prisma.auditLog.findFirst({ where: { companyId: fixture.companyId, action: "EXPORT", module: "reports" }, select: { summary: true }, orderBy: { createdAt: "desc" } });
    expect(last?.summary).toContain("Export PDF");
  });

  // ---------------------------------------------------------------------------
  // Permissions
  // ---------------------------------------------------------------------------

  it("permissions : le chauffeur n'atteint aucun rapport, le commercial ne lit pas sans reports.view", async () => {
    expect((await fetchReport(driver, "ventes/journalieres")).status).toBe(403);
    expect((await request(server()).get("/api/v1/rapports/catalogue").set(as(driver))).status).toBe(403);
    // Le commercial n'a pas `reports.view` : les rapports lui sont fermés.
    expect((await fetchReport(salesRep, "ventes/par-produit")).status).toBe(403);
    expect((await fetchReport(manager, "ventes/par-produit", { format: "xlsx" })).status).toBe(200);
  });
});
