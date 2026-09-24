import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import { owner as prisma } from "../fixtures/company.js";
import { closeTestApp, hasDatabase, seedTestCompany, testApp, tokenFor, type TestFixture } from "../fixtures/company.js";
import { dateIn, seedBatchWithStock, seedStockFixture, type StockFixture } from "../fixtures/stock.js";

const describeDb = hasDatabase ? describe : describe.skip;

interface ReportPayload {
  slug: string;
  title: string;
  period: { from: string; to: string };
  appliedFilters: Array<{ key: string; label: string }>;
  columns: Array<{ key: string; label: string; type: string; total?: boolean }>;
  rows: Array<Record<string, string | number | null>>;
  totals: Record<string, string | number | null> | null;
  chart: { kind: string; labelKey: string; valueKey: string } | null;
  currency: string;
  rowCount: number;
}

/**
 * Rapports d'une pharmacie, sur un scénario dont chaque chiffre se calcule à la main.
 *
 * Agence principale :
 *   · vente comptant V1 (il y a 10 j) : 10 × A à 1 000 (coût 600), payée en espèces,
 *     dont 1 boîte retournée (retour approuvé, 1 000) ;
 *   · vente à crédit V2 (il y a 3 j) : 5 × A à 1 000 + 4 × B à 500 = 7 000 (coût 3 800), échéance +20 j ;
 *   · vente à crédit V3 (il y a 45 j, hors période) : 2 × A = 2 000, échue depuis 45 j ;
 *   · une dépense approuvée de 1 500.
 * Seconde agence : V4 (il y a 2 j) : 1 × B à 500, payée en espèces.
 */
describeDb("rapports : ventes, stocks, finance, achats, agences, exports et permissions", () => {
  let app: INestApplication;
  let fixture: TestFixture;
  let stock: StockFixture;
  let manager: string;
  let pharmacist: string;
  let cashier: string;
  let customerId: string;
  let secondBranchId: string;
  let dormant: { id: string; code: string };
  const batches: Record<string, string> = {};
  const server = () => app.getHttpServer();
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const period = { from: dateIn(-40), to: dateIn(1) };

  const fetchReport = (token: string, slug: string, query: Record<string, string> = {}) =>
    request(server()).get(`/api/v1/rapports/${slug}`).query({ ...period, ...query }).set(as(token));
  const report = async (token: string, slug: string, query: Record<string, string> = {}) => {
    const response = await fetchReport(token, slug, query);
    expect(response.status, `${slug} ${JSON.stringify(response.body.error ?? "")}`).toBe(200);
    return response.body.data as ReportPayload;
  };
  const rowBy = (payload: ReportPayload, key: string, value: string) => payload.rows.find((r) => String(r[key]) === value);
  const download = (token: string, slug: string, query: Record<string, string>) =>
    request(server())
      .get(`/api/v1/rapports/${slug}`)
      .query({ ...period, ...query })
      .set(as(token))
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
        res.on("end", () => callback(null, Buffer.concat(chunks)));
      });

  let saleSeq = 0;
  /** Une vente conclue, écrite directement avec ses lignes, ses règlements et ses sorties de stock. */
  async function seedSale(input: {
    daysAgo: number;
    branchId: string;
    warehouseId: string;
    customerId?: string | null;
    dueIn?: number;
    lines: Array<{ productId: string; batchId: string; quantity: number; unitPrice: number; unitCost: number }>;
    paidCash?: number;
    returnedAmount?: number;
  }): Promise<{ id: string; itemIds: string[] }> {
    saleSeq += 1;
    const total = input.lines.reduce((sum, l) => sum + l.quantity * l.unitPrice, 0);
    const cost = input.lines.reduce((sum, l) => sum + l.quantity * l.unitCost, 0);
    const returned = input.returnedAmount ?? 0;
    const paid = Math.min(input.paidCash ?? 0, total - returned);
    const balance = total - returned - paid;
    const soldAt = new Date(`${dateIn(-input.daysAgo)}T10:00:00.000Z`);
    const cashMethod = await prisma.paymentMethod.findFirstOrThrow({ where: { tenantId: fixture.tenantId, code: "ESPECES" }, select: { id: true } });
    const sale = await prisma.sale.create({
      data: {
        tenantId: fixture.tenantId, branchId: input.branchId, warehouseId: input.warehouseId, customerId: input.customerId ?? null, soldById: fixture.cashier.id,
        number: `TCK-TEST-${String(saleSeq).padStart(6, "0")}`, status: "COMPLETED", soldAt,
        paymentStatus: balance === 0 ? "PAID" : paid > 0 ? "PARTIALLY_PAID" : "UNPAID",
        subtotal: total.toFixed(2), total: total.toFixed(2), costTotal: cost.toFixed(2), amountPaid: paid.toFixed(2), returnedAmount: returned.toFixed(2), balance: balance.toFixed(2),
        dueDate: input.dueIn !== undefined ? new Date(`${dateIn(input.dueIn)}T00:00:00.000Z`) : null,
        items: {
          create: input.lines.map((l) => ({
            tenantId: fixture.tenantId, productId: l.productId, quantity: String(l.quantity), unitPrice: l.unitPrice.toFixed(2), lineTotal: (l.quantity * l.unitPrice).toFixed(2), unitCost: l.unitCost.toFixed(2),
            batches: { create: [{ tenantId: fixture.tenantId, batchId: l.batchId, quantity: String(l.quantity), unitCost: l.unitCost.toFixed(2) }] },
          })),
        },
        ...(input.paidCash ? { payments: { create: [{ tenantId: fixture.tenantId, paymentMethodId: cashMethod.id, amount: input.paidCash.toFixed(2), receivedAt: soldAt }] } } : {}),
      },
      select: { id: true, items: { select: { id: true }, orderBy: { id: "asc" } } },
    });
    for (const line of input.lines) {
      await prisma.inventoryTransaction.create({
        data: {
          tenantId: fixture.tenantId, warehouseId: input.warehouseId, productId: line.productId, batchId: line.batchId, transactionType: "SALE",
          quantity: String(-line.quantity), unitCost: line.unitCost.toFixed(2), totalCost: (line.quantity * line.unitCost).toFixed(2), referenceType: "SALE", referenceId: sale.id, createdAt: soldAt,
        },
      });
    }
    return { id: sale.id, itemIds: sale.items.map((i) => i.id) };
  }

  beforeAll(async () => {
    app = await testApp();
    fixture = await seedTestCompany();
    stock = await seedStockFixture(fixture.tenantId, fixture.branchId);
    manager = await tokenFor(app, fixture.manager.email);
    pharmacist = await tokenFor(app, fixture.pharmacist.email);
    cashier = await tokenFor(app, fixture.cashier.email);
    const admin = await tokenFor(app, fixture.admin.email);

    const branch = await request(server()).post("/api/v1/branches").set(as(admin)).send({ code: "AG02", name: "Agence du Marché", city: "Moundou" });
    expect(branch.status).toBe(201);
    secondBranchId = branch.body.data.id;
    const secondWarehouse = await prisma.warehouse.findFirstOrThrow({ where: { tenantId: fixture.tenantId, branchId: secondBranchId, isMain: true }, select: { id: true } });

    batches.A1 = await seedBatchWithStock({ tenantId: fixture.tenantId, productId: stock.productA.id, warehouseId: stock.warehouseA.id, batchNumber: "R-A1", expiresAt: dateIn(400), quantity: "200", unitCost: "600.00" });
    batches.A2 = await seedBatchWithStock({ tenantId: fixture.tenantId, productId: stock.productA.id, warehouseId: stock.warehouseA.id, batchNumber: "R-A2", expiresAt: dateIn(20), quantity: "50", unitCost: "600.00" });
    batches.B1 = await seedBatchWithStock({ tenantId: fixture.tenantId, productId: stock.productB.id, warehouseId: stock.warehouseB.id, batchNumber: "R-B1", expiresAt: dateIn(300), quantity: "100", unitCost: "200.00" });
    batches.B2 = await seedBatchWithStock({ tenantId: fixture.tenantId, productId: stock.productB.id, warehouseId: secondWarehouse.id, batchNumber: "R-B2", expiresAt: dateIn(300), quantity: "10", unitCost: "200.00" });
    dormant = await prisma.product.create({ data: { tenantId: fixture.tenantId, code: "PRD-DORMANT", name: "Sirop dormant", categoryId: stock.categoryId, purchasePrice: "100.00" }, select: { id: true, code: true } });
    await seedBatchWithStock({ tenantId: fixture.tenantId, productId: dormant.id, warehouseId: stock.warehouseA.id, batchNumber: "R-D1", expiresAt: dateIn(500), quantity: "30", unitCost: "100.00" });

    customerId = (await prisma.customer.create({ data: { tenantId: fixture.tenantId, code: "CLI-TEST-000001", name: "Société Sucrière", customerType: "CORPORATE", allowCredit: true, creditLimit: "100000.00" }, select: { id: true } })).id;

    const v1 = await seedSale({ daysAgo: 10, branchId: fixture.branchId, warehouseId: stock.warehouseA.id, lines: [{ productId: stock.productA.id, batchId: batches.A1!, quantity: 10, unitPrice: 1000, unitCost: 600 }], paidCash: 10000, returnedAmount: 1000 });
    await seedSale({
      daysAgo: 3, branchId: fixture.branchId, warehouseId: stock.warehouseA.id, customerId, dueIn: 20,
      lines: [{ productId: stock.productA.id, batchId: batches.A1!, quantity: 5, unitPrice: 1000, unitCost: 600 }, { productId: stock.productB.id, batchId: batches.B1!, quantity: 4, unitPrice: 500, unitCost: 200 }],
    });
    await seedSale({ daysAgo: 45, branchId: fixture.branchId, warehouseId: stock.warehouseA.id, customerId, dueIn: -45, lines: [{ productId: stock.productA.id, batchId: batches.A1!, quantity: 2, unitPrice: 1000, unitCost: 600 }] });
    await seedSale({ daysAgo: 2, branchId: secondBranchId, warehouseId: secondWarehouse.id, lines: [{ productId: stock.productB.id, batchId: batches.B2!, quantity: 1, unitPrice: 500, unitCost: 200 }], paidCash: 500 });

    // Le retour approuvé d'une boîte de V1.
    await prisma.customerReturn.create({
      data: {
        tenantId: fixture.tenantId, branchId: fixture.branchId, warehouseId: stock.warehouseA.id, saleId: v1.id, number: "RET-TEST-000001", status: "APPROVED", reason: "Erreur de délivrance", approvedById: fixture.pharmacist.id, approvedAt: new Date(),
        totalValue: "1000.00", refundAmount: "1000.00", refundMethodId: (await prisma.paymentMethod.findFirstOrThrow({ where: { tenantId: fixture.tenantId, code: "ESPECES" } })).id, createdAt: new Date(`${dateIn(-9)}T10:00:00.000Z`),
        items: { create: [{ tenantId: fixture.tenantId, saleItemId: v1.itemIds[0]!, productId: stock.productA.id, batchId: batches.A1!, quantity: "1", unitPrice: "1000.00", lineTotal: "1000.00", condition: "RESALABLE" }] },
      },
    });

    await prisma.expense.create({
      data: { tenantId: fixture.tenantId, branchId: fixture.branchId, number: "DEP-TEST-000001", status: "APPROVED", approvedById: fixture.manager.id, approvedAt: new Date(), description: "Électricité", amount: "1500.00", amountBase: "1500.00", expenseDate: new Date(`${dateIn(-5)}T00:00:00.000Z`) },
    });
  });
  afterAll(closeTestApp);

  // ---------------------------------------------------------------------------
  // Catalogue et enveloppe
  // ---------------------------------------------------------------------------

  it("catalogue : quatre groupes, les rapports d'une officine et leurs filtres", async () => {
    const response = await request(server()).get("/api/v1/rapports/catalogue").set(as(manager));
    expect(response.status).toBe(200);
    const groups = response.body.data.groups as Array<{ group: string; reports: Array<{ slug: string; filters: string[]; chart: string }> }>;
    expect(groups.map((g) => g.group)).toEqual(["ventes", "stocks", "finance", "achats"]);
    const slugs = groups[0]!.reports.map((r) => r.slug);
    expect(slugs).toEqual(expect.arrayContaining(["ventes/par-caissier", "ventes/par-agence", "ventes/par-mode-paiement", "ventes/retours"]));
    expect(groups[0]!.reports.find((r) => r.slug === "ventes/journalieres")!.filters).toEqual(expect.arrayContaining(["groupBy", "branchId", "cashierId"]));
    expect(response.body.data.reports).toHaveLength(29);
  });

  it("la période par défaut est le mois courant ; un slug inconnu est introuvable ; une période inversée est refusée", async () => {
    const response = await request(server()).get("/api/v1/rapports/ventes/journalieres").set(as(manager));
    expect(response.status).toBe(200);
    const now = new Date();
    expect(response.body.data.period.from).toBe(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10));
    expect((await request(server()).get("/api/v1/rapports/ventes/inconnu").set(as(manager))).status).toBe(404);
    expect((await fetchReport(manager, "ventes/journalieres", { from: dateIn(1), to: dateIn(-1) })).status).toBe(400);
  });

  // ---------------------------------------------------------------------------
  // Ventes
  // ---------------------------------------------------------------------------

  it("ventes journalières : un seau par jour, les retours déduits, toutes agences pour le gérant", async () => {
    const payload = await report(manager, "ventes/journalieres");
    expect(payload.rows).toHaveLength(42);
    expect(payload.totals).toMatchObject({ saleCount: 3, total: "17500.00", returned: "1000.00", net: "16500.00" });
    const monthly = await report(manager, "ventes/mensuelles");
    expect(monthly.totals).toMatchObject({ total: "17500.00" });
  });

  it("ventes par produit : quantité nette, HT, coût des lots, marge — retours déduits", async () => {
    const payload = await report(manager, "ventes/par-produit");
    // A : 15 vendues − 1 retournée = 14 ; 15 000 − 1 000 ; coût 9 000 − 600.
    expect(rowBy(payload, "productCode", stock.productA.code)).toMatchObject({ quantity: "14.000", revenue: "14000.00", cost: "8400.00", margin: "5600.00", marginPercent: "40.00" });
    expect(rowBy(payload, "productCode", stock.productB.code)).toMatchObject({ quantity: "5.000", revenue: "2500.00", cost: "1000.00", margin: "1500.00" });
    expect(payload.chart).toMatchObject({ kind: "bar", valueKey: "revenue" });
  });

  it("ventes par client, par caissier, par agence et par mode de paiement", async () => {
    const byCustomer = await report(manager, "ventes/par-client");
    expect(byCustomer.rows).toHaveLength(1);
    expect(byCustomer.rows[0]).toMatchObject({ customerName: "Société Sucrière", saleCount: 1, total: "7000.00", balance: "7000.00" });

    const byCashier = await report(manager, "ventes/par-caissier");
    expect(byCashier.rows[0]).toMatchObject({ cashierName: "Caissier Test", saleCount: 3, total: "17500.00", credit: "7000.00", returned: "1000.00" });
    expect(byCashier.rows[0]!.averageBasket).toBe("5833.33");

    const byBranch = await report(manager, "ventes/par-agence");
    expect(rowBy(byBranch, "branchCode", "AG01")).toMatchObject({ saleCount: 2, total: "17000.00", net: "16000.00" });
    expect(rowBy(byBranch, "branchCode", "AG02")).toMatchObject({ saleCount: 1, total: "500.00" });

    const byMethod = await report(manager, "ventes/par-mode-paiement");
    expect(rowBy(byMethod, "method", "Espèces")).toMatchObject({ paymentCount: 2, amount: "10500.00" });
    expect(rowBy(byMethod, "kind", "CREDIT")).toMatchObject({ paymentCount: 1, amount: "7000.00" });

    const byCategory = await report(manager, "ventes/par-categorie");
    expect(byCategory.totals).toMatchObject({ revenue: "16500.00" });
  });

  it("retours clients : la ligne retournée, son lot, son état et sa valeur", async () => {
    const payload = await report(manager, "ventes/retours");
    expect(payload.rows).toHaveLength(1);
    expect(payload.rows[0]).toMatchObject({ number: "RET-TEST-000001", status: "APPROVED", batchNumber: "R-A1", condition: "RESALABLE", quantity: "1.000", value: "1000.00", customerName: "Client de passage" });
  });

  // ---------------------------------------------------------------------------
  // Agences
  // ---------------------------------------------------------------------------

  it("un utilisateur limité à son agence ne voit qu'elle, et ne peut pas demander l'autre", async () => {
    const own = await report(pharmacist, "ventes/journalieres");
    expect(own.totals).toMatchObject({ saleCount: 2, total: "17000.00" });
    const branches = await report(pharmacist, "ventes/par-agence");
    expect(branches.rows.map((r) => r.branchCode)).toEqual(["AG01"]);
    const denied = await fetchReport(pharmacist, "ventes/journalieres", { branchId: secondBranchId });
    expect(denied.status).toBe(403);

    // Le gérant peut restreindre à une agence : l'en-tête le rappelle.
    const second = await report(manager, "ventes/journalieres", { branchId: secondBranchId });
    expect(second.totals).toMatchObject({ saleCount: 1, total: "500.00" });
    expect(second.appliedFilters.map((f) => f.label)).toContain("Agence : AG02 — Agence du Marché");

    // Le stock de l'autre agence n'apparaît pas non plus.
    const valuation = await report(pharmacist, "stocks/etat");
    expect(valuation.rows.some((r) => r.batchNumber === "R-B2" || String(r.warehouseName).includes("Agence du Marché"))).toBe(false);
  });

  // ---------------------------------------------------------------------------
  // Stocks
  // ---------------------------------------------------------------------------

  it("état et valorisation du stock, au coût des lots", async () => {
    const status = await report(manager, "stocks/etat", { branchId: fixture.branchId });
    const productA = status.rows.filter((r) => r.productCode === stock.productA.code);
    expect(productA).toHaveLength(1);
    expect(productA[0]).toMatchObject({ onHand: "250.000", value: "150000.00" });

    const valuation = await report(manager, "stocks/valorisation", { branchId: fixture.branchId });
    // 250 × 600 + 100 × 200 + 30 × 100 dans l'agence principale.
    expect(valuation.totals).toMatchObject({ value: "173000.00" });
    const all = await report(manager, "stocks/valorisation");
    expect(all.totals).toMatchObject({ value: "175000.00" });
  });

  it("expiration : le lot à vingt jours tombe dans « ≤ 30 jours » avec sa valeur", async () => {
    const payload = await report(manager, "stocks/expiration");
    expect(rowBy(payload, "batchNumber", "R-A2")).toMatchObject({ bucket: "D30", daysLeft: 20, quantity: "50.000", value: "30000.00" });
    expect(payload.rows.every((r) => Number(r.daysLeft) <= 90)).toBe(true);
  });

  it("rotation lente et rupture : le produit jamais vendu est listé, celui qui se vend ne l'est pas", async () => {
    const slow = await report(manager, "stocks/rotation-lente");
    const codes = slow.rows.map((r) => r.productCode);
    expect(codes).toContain(dormant.code);
    expect(codes).not.toContain(stock.productA.code);
    const low = await report(manager, "stocks/faible");
    expect(rowBy(low, "productCode", stock.productC.code)).toMatchObject({ onHand: "0.000", level: "OUT" });
    const movements = await report(manager, "stocks/mouvements", { warehouseId: stock.warehouseA.id });
    expect(movements.rows.every((r) => r.transactionType === "SALE")).toBe(true);
    expect(movements.rows).toHaveLength(3);
  });

  // ---------------------------------------------------------------------------
  // Finance
  // ---------------------------------------------------------------------------

  it("créances : la vente échue depuis 45 jours se range dans la tranche 31 à 60 jours", async () => {
    const payload = await report(manager, "finance/creances");
    const row = rowBy(payload, "customerName", "Société Sucrière")!;
    expect(row).toMatchObject({ invoiceCount: 2, a0_30: "7000.00", a31_60: "2000.00", overdue: "2000.00", totalDue: "9000.00" });
  });

  it("résultat : HT − retours − coût des lots − dépenses", async () => {
    const payload = await report(manager, "finance/resultat", { branchId: fixture.branchId });
    const sum = (key: string) => payload.rows.reduce((total, row) => total + Number(row[key] ?? 0), 0);
    expect(sum("revenue")).toBe(17000);
    expect(sum("returned")).toBe(1000);
    expect(sum("netRevenue")).toBe(16000);
    expect(sum("cost")).toBe(9200);
    expect(sum("expenses")).toBe(1500);
    expect(sum("result")).toBe(5300);

    const margin = await report(manager, "finance/marge", { branchId: fixture.branchId });
    expect(margin.rows[0]).toMatchObject({ categoryName: "Antibiotiques", revenue: "16000.00", cost: "9200.00", grossMargin: "6800.00" });
  });

  it("dettes, encaissements, dépenses, trésorerie et achats répondent, même sans matière", async () => {
    for (const slug of ["finance/dettes", "finance/encaissements", "finance/depenses", "finance/tresorerie", "achats/commandes", "achats/par-fournisseur", "achats/produits-achetes", "achats/performance-fournisseurs", "stocks/lots", "stocks/dormant", "stocks/rotation"]) {
      const payload = await report(manager, slug);
      expect(Array.isArray(payload.rows), slug).toBe(true);
    }
    const expenses = await report(manager, "finance/depenses");
    expect(expenses.totals).toMatchObject({ amount: "1500.00" });
  });

  // ---------------------------------------------------------------------------
  // Exports, audit, permissions
  // ---------------------------------------------------------------------------

  it("exports CSV, XLSX et PDF, chacun audité", async () => {
    const csv = await download(manager, "ventes/par-produit", { format: "csv" });
    expect(csv.status).toBe(200);
    expect(csv.headers["content-type"]).toContain("text/csv");
    const text = (csv.body as Buffer).toString("utf8");
    expect(text.charCodeAt(0)).toBe(0xfeff);
    expect(text).toContain("TOTAL;");

    const xlsx = await download(manager, "stocks/etat", { format: "xlsx" });
    expect(xlsx.status).toBe(200);
    expect((xlsx.body as Buffer).subarray(0, 2).toString("latin1")).toBe("PK");

    const pdf = await download(manager, "ventes/par-caissier", { format: "pdf" });
    expect(pdf.status).toBe(200);
    expect((pdf.body as Buffer).subarray(0, 5).toString("latin1")).toBe("%PDF-");

    const audits = await prisma.auditLog.findMany({ where: { tenantId: fixture.tenantId, action: "EXPORT", module: "reports" }, select: { summary: true } });
    expect(audits).toHaveLength(3);
    expect(audits.some((a) => a.summary.includes("Ventes par caissier"))).toBe(true);
  });

  it("permissions : le caissier n'atteint aucun rapport ; le pharmacien lit sans exporter", async () => {
    expect((await fetchReport(cashier, "ventes/journalieres")).status).toBe(403);
    expect((await request(server()).get("/api/v1/rapports/catalogue").set(as(cashier))).status).toBe(403);
    expect((await fetchReport(pharmacist, "ventes/par-produit")).status).toBe(200);
    expect((await fetchReport(pharmacist, "ventes/par-produit", { format: "xlsx" })).status).toBe(403);
  });
});
