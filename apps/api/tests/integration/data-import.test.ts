import ExcelJS from "exceljs";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import { owner as prisma } from "../fixtures/company.js";
import { closeTestApp, hasDatabase, seedTestCompany, testApp, tokenFor, type TestFixture } from "../fixtures/company.js";
import { dateIn, seedStockFixture, type StockFixture } from "../fixtures/stock.js";

const describeDb = hasDatabase ? describe : describe.skip;

/** Un CSV français : point-virgule, BOM, guillemets là où il en faut. */
function csv(rows: string[][]): Buffer {
  const cell = (value: string) => (/[";\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
  return Buffer.from(`\uFEFF${rows.map((row) => row.map(cell).join(";")).join("\r\n")}\r\n`, "utf8");
}

/** Le même tableau, en classeur XLSX — pour vérifier que les deux chemins de lecture concordent. */
async function xlsx(rows: string[][]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Données");
  for (const row of rows) sheet.addRow(row);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

describeDb("importation de données : modèles, analyse, confirmation", () => {
  let app: INestApplication;
  let fixture: TestFixture;
  let stock: StockFixture;
  let admin: string;
  let rep: string;
  const server = () => app.getHttpServer();
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  const analyse = (type: string, file: Buffer, name: string, token = admin) =>
    request(server()).post(`/api/v1/importation/${type}/analyser`).set(as(token)).attach("file", file, name);
  const confirm = (type: string, body: Record<string, unknown>, token = admin) =>
    request(server()).post(`/api/v1/importation/${type}/confirmer`).set(as(token)).send(body);

  beforeAll(async () => {
    app = await testApp();
    fixture = await seedTestCompany();
    stock = await seedStockFixture(fixture.tenantId, fixture.branchId);
    admin = await tokenFor(app, fixture.admin.email);
    rep = await tokenFor(app, fixture.cashier.email);
    // Un produit existant porte ce code-barres : une ligne du fichier tombera dessus.
    await prisma.product.update({ where: { id: stock.productA.id }, data: { barcode: "5000000000001", internalCode: "AMOX-500" } });
    // La fixture alloue ses codes par `nextDocumentNumber` : les séquences sont
    // déjà avancées, et les numéros de l'importation ne retombent pas dessus.
  });
  afterAll(closeTestApp);

  // ---------------------------------------------------------------------------
  // Modèles
  // ---------------------------------------------------------------------------

  it("sert un modèle XLSX par type, avec en-têtes françaises, exemple et feuille d'instructions", async () => {
    const response = await request(server()).get("/api/v1/importation/modeles/products").set(as(admin)).buffer().parse((res, callback) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => callback(null, Buffer.concat(chunks)));
    });
    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("spreadsheetml");
    expect(response.headers["content-disposition"]).toContain("modele-products.xlsx");

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(response.body as Buffer);
    expect(workbook.worksheets.map((s) => s.name)).toEqual(["Produits", "Instructions"]);
    const sheet = workbook.getWorksheet("Produits")!;
    const headers = (sheet.getRow(1).values as unknown[]).slice(1).map(String);
    expect(headers).toContain("Nom");
    expect(headers).toContain("Prix de vente");
    expect(headers).toContain("Code catégorie");
    // La ligne d'exemple est là, sous l'en-tête.
    expect(String(sheet.getRow(2).getCell(1).value)).toContain("Doliprane");

    // Les instructions listent les codes de référence qui existent vraiment.
    const guide = workbook.getWorksheet("Instructions")!;
    const flat: string[] = [];
    guide.eachRow((row) => flat.push((row.values as unknown[]).slice(1).map((v) => String(v ?? "")).join(" | ")));
    expect(flat.join("\n")).toContain("Codes de catégorie disponibles");
    expect(flat.join("\n")).toContain("ANTIB");
    expect(flat.join("\n")).toContain("Antibiotiques");

    for (const type of ["customers", "suppliers", "prices", "opening-stock"]) {
      expect((await request(server()).get(`/api/v1/importation/modeles/${type}`).set(as(admin))).status).toBe(200);
    }
    expect((await request(server()).get("/api/v1/importation/modeles/inconnu").set(as(admin))).status).toBe(400);
  });

  // ---------------------------------------------------------------------------
  // Analyse
  // ---------------------------------------------------------------------------

  const PRODUCT_HEADERS = ["Nom", "Code-barres", "Référence interne", "Prix de vente", "Prix d'achat", "Code catégorie", "Code unité", "Suivi par lot"];
  const productRows = () => [
    PRODUCT_HEADERS,
    ["Ibuprofène 400 mg", "6000000000001", "IBU-400", "750.00", "400.00", "ANTIB", "BTE", "Oui"],
    ["Metformine 850 mg", "6000000000002", "MET-850", "1200,50", "800.00", "ANTIB", "BTE", "Oui"],
    ["Oméprazole 20 mg", "6000000000003", "OME-20", "950.00", "600.00", "", "", "Non"],
    // Invalide : prix de vente négatif.
    ["Ceftriaxone 1 g", "6000000000004", "CEF-1G", "-100.00", "700.00", "ANTIB", "BTE", "Oui"],
    // Doublon interne : même code-barres que la première ligne.
    ["Ibuprofène 400 mg gélule", "6000000000001", "IBU-400-G", "760.00", "410.00", "ANTIB", "BTE", "Oui"],
    // Doublon avec la base : le code-barres appartient déjà à un produit.
    ["Amoxicilline 500 mg", "5000000000001", "AMOX-500", "1500.00", "900.00", "ANTIB", "BTE", "Oui"],
  ];

  let preview: { token: string; total: number; valid: number; invalid: number; duplicates: number; columns: string[]; rows: Array<{ line: number; status: string; data: Record<string, string>; errors: Array<{ field: string; message: string }> }> };

  it("analyse un CSV produits : compteurs, erreurs par champ, doublons — et n'écrit rien", async () => {
    const before = await prisma.product.count({ where: { tenantId: fixture.tenantId } });
    const response = await analyse("products", csv(productRows()), "produits.csv");
    expect(response.status).toBe(200);
    preview = response.body.data;

    expect(preview.token).toMatch(/^[a-f0-9]{48}$/);
    expect(preview.total).toBe(6);
    expect(preview.valid).toBe(3);
    expect(preview.invalid).toBe(1);
    expect(preview.duplicates).toBe(2);
    expect(preview.columns).toEqual(PRODUCT_HEADERS);

    const byLine = new Map(preview.rows.map((r) => [r.line, r]));
    expect(byLine.get(2)!.status).toBe("ok");
    expect(byLine.get(3)!.status).toBe("ok");
    expect(byLine.get(4)!.status).toBe("ok");

    const invalid = byLine.get(5)!;
    expect(invalid.status).toBe("error");
    expect(invalid.errors.some((e) => e.field === "salePrice")).toBe(true);
    expect(invalid.errors.find((e) => e.field === "salePrice")!.message).toMatch(/négatif/i);
    // La prévisualisation montre la ligne telle qu'elle a été lue, même refusée.
    expect(invalid.data.name).toBe("Ceftriaxone 1 g");
    expect(invalid.data.salePrice).toBe("-100.00");

    // Le doublon interne perd, le doublon avec la base est signalé comme mise à jour possible.
    expect(byLine.get(6)!.status).toBe("duplicate");
    expect(byLine.get(7)!.status).toBe("update");

    // Rien n'a été écrit par l'analyse.
    expect(await prisma.product.count({ where: { tenantId: fixture.tenantId } })).toBe(before);
  });

  it("lit un XLSX comme un CSV : mêmes compteurs, en-têtes sans accents ni majuscules acceptées", async () => {
    const rows = productRows().map((row) => [...row]);
    rows[0] = ["nom", "code barres", "reference interne", "prix de vente", "PRIX D'ACHAT", "code categorie", "code unite", "suivi par lot"];
    const response = await analyse("products", await xlsx(rows), "produits.xlsx");
    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({ total: 6, valid: 3, invalid: 1, duplicates: 2 });
    expect(response.body.data.columns).toHaveLength(8);
  });

  it("refuse un fichier sans colonne obligatoire et un type de fichier non tabulaire", async () => {
    const missing = await analyse("opening-stock", csv([["Code produit", "Quantité"], ["PRD-2026-000001", "5"]]), "stock.csv");
    expect(missing.status).toBe(400);
    expect(missing.body.error.code).toBe("VALIDATION_ERROR");
    expect(JSON.stringify(missing.body.error.details)).toContain("Code entrepôt");

    const binary = await analyse("products", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 1, 2]), "image.png");
    expect(binary.status).toBe(400);
  });

  // ---------------------------------------------------------------------------
  // Confirmation
  // ---------------------------------------------------------------------------

  it("refuse de confirmer tant qu'une ligne est invalide et que `skipInvalid` n'est pas coché (§45)", async () => {
    const refused = await confirm("products", { token: preview.token, mode: "create-only", skipInvalid: false });
    expect(refused.status).toBe(409);
    expect(refused.body.error.messageKey).toBe("dataImport.errors.invalidRows");
    expect(await prisma.product.count({ where: { tenantId: fixture.tenantId, name: "Ibuprofène 400 mg" } })).toBe(0);
  });

  it("confirme avec `skipInvalid` : crée 3 produits numérotés, ignore le reste, et audite l'importation", async () => {
    const response = await confirm("products", { token: preview.token, mode: "create-only", skipInvalid: true });
    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({ type: "products", created: 3, updated: 0, skipped: 3 });
    expect(response.body.data.errors.length).toBe(1);
    expect(response.body.data.errors[0].field).toBe("5.salePrice");

    const created = await prisma.product.findMany({ where: { tenantId: fixture.tenantId, barcode: { in: ["6000000000001", "6000000000002", "6000000000003"] } }, select: { code: true, name: true, salePrice: true, categoryId: true, requiresBatch: true } });
    expect(created).toHaveLength(3);
    for (const product of created) expect(product.code).toMatch(/^PRD-\d{4}-\d{6}$/);
    // La virgule décimale française est comprise.
    expect(created.find((p) => p.name === "Metformine 850 mg")!.salePrice.toString()).toBe("1200.5");
    expect(created.find((p) => p.name === "Oméprazole 20 mg")!.categoryId).toBeNull();
    expect(created.find((p) => p.name === "Oméprazole 20 mg")!.requiresBatch).toBe(false);

    const audit = await prisma.auditLog.findFirst({ where: { tenantId: fixture.tenantId, action: "IMPORT", module: "data_import", entityType: "products" }, orderBy: { createdAt: "desc" } });
    expect(audit).not.toBeNull();
    expect(audit!.summary).toContain("6 ligne(s) lue(s)");
    expect(audit!.summary).toContain("3 créée(s)");
    expect((audit!.after as Record<string, unknown>).rows).toBe(6);

    // Le jeton est consommé : on ne rejoue pas une importation.
    expect((await confirm("products", { token: preview.token, skipInvalid: true })).status).toBe(404);
  });

  it("mode upsert : la ligne qui retombe sur un produit existant le met à jour au lieu de le doubler", async () => {
    const rows = [
      ["Nom", "Code-barres", "Prix de vente", "Dosage"],
      ["Amoxicilline 500 mg", "5000000000001", "1750.00", "500 mg"],
    ];
    const analysed = await analyse("products", csv(rows), "maj.csv");
    expect(analysed.body.data).toMatchObject({ total: 1, valid: 0, invalid: 0, duplicates: 1 });
    expect(analysed.body.data.rows[0].status).toBe("update");

    const created = await confirm("products", { token: analysed.body.data.token, mode: "create-only", skipInvalid: false });
    expect(created.body.data).toMatchObject({ created: 0, updated: 0, skipped: 1 });

    const again = await analyse("products", csv(rows), "maj.csv");
    const upserted = await confirm("products", { token: again.body.data.token, mode: "upsert", skipInvalid: false });
    expect(upserted.status).toBe(200);
    expect(upserted.body.data).toMatchObject({ created: 0, updated: 1, skipped: 0 });

    const product = await prisma.product.findUnique({ where: { id: stock.productA.id }, select: { salePrice: true, purchasePrice: true, minStock: true, dosage: true, code: true } });
    expect(product!.salePrice.toString()).toBe("1750");
    // Les colonnes absentes du fichier gardent leur valeur : pas de retour aux valeurs par défaut.
    expect(product!.purchasePrice.toString()).toBe("100");
    expect(product!.minStock.toString()).toBe("10");
    expect(product!.dosage).toBe("500 mg");
    expect(product!.code).toBe("PRD-2026-000001");
    expect(await prisma.product.count({ where: { tenantId: fixture.tenantId, barcode: "5000000000001" } })).toBe(1);
  });

  // ---------------------------------------------------------------------------
  // Clients et fournisseurs
  // ---------------------------------------------------------------------------

  it("importe des clients : numéros CLI-…, conditions commerciales, et refuse un type inconnu", async () => {
    const rows = [
      ["Nom", "Type", "Ville", "Limite de crédit", "Échéance (jours)", "Remise (%)", "Vente à crédit", "Téléphone"],
      ["Société Sucrière", "CORPORATE", "N'Djamena", "500000.00", "30", "2,50", "Oui", "+235 66 00 00 11"],
      ["Hôpital de district", "INSTITUTION", "Moundou", "250000.00", "15", "0", "Non", "+235 66 00 00 12"],
      ["Garage du Coin", "GARAGE", "Abéché", "0", "0", "0", "Non", ""],
    ];
    const analysed = await analyse("customers", csv(rows), "clients.csv");
    expect(analysed.body.data).toMatchObject({ total: 3, valid: 2, invalid: 1 });
    expect(analysed.body.data.rows[2].errors.some((e: { field: string }) => e.field === "customerType")).toBe(true);

    const confirmed = await confirm("customers", { token: analysed.body.data.token, mode: "create-only", skipInvalid: true });
    expect(confirmed.body.data).toMatchObject({ created: 2, updated: 0, skipped: 1 });

    const customer = await prisma.customer.findFirst({ where: { tenantId: fixture.tenantId, name: "Société Sucrière" }, select: { code: true, creditLimit: true, discountPercent: true, allowCredit: true, paymentTermDays: true, city: true } });
    expect(customer!.code).toMatch(/^CLI-\d{4}-\d{6}$/);
    expect(customer!.creditLimit.toString()).toBe("500000");
    expect(customer!.discountPercent.toString()).toBe("2.5");
    expect(customer!.allowCredit).toBe(true);
    expect(customer!.paymentTermDays).toBe(30);
    expect(await prisma.customer.count({ where: { tenantId: fixture.tenantId, name: "Garage du Coin" } })).toBe(0);

    // Le même nom une seconde fois retombe sur la fiche existante : doublon, pas de seconde création.
    const again = await analyse("customers", csv([rows[0]!, rows[1]!]), "clients.csv");
    expect(again.body.data).toMatchObject({ valid: 0, duplicates: 1 });
    expect(again.body.data.rows[0].status).toBe("update");
  });

  it("importe des fournisseurs, dates de contrat comprises", async () => {
    const rows = [
      ["Nom", "Pays", "Devise", "Échéance (jours)", "Début du contrat", "Fin du contrat", "Évaluation"],
      ["Laboratoires Atlas", "Maroc", "EUR", "45", "2025-01-01", "2027-12-31", "4"],
      ["Pharma Delta", "Inde", "USD", "60", "01/03/2025", "28/02/2027", "3"],
    ];
    const analysed = await analyse("suppliers", csv(rows), "fournisseurs.csv");
    expect(analysed.body.data).toMatchObject({ total: 2, valid: 2, invalid: 0 });

    const confirmed = await confirm("suppliers", { token: analysed.body.data.token, mode: "create-only", skipInvalid: false });
    expect(confirmed.body.data).toMatchObject({ created: 2, updated: 0 });

    const supplier = await prisma.supplier.findFirst({ where: { tenantId: fixture.tenantId, name: "Pharma Delta" }, select: { code: true, currency: true, paymentTermDays: true, contractStart: true, contractEnd: true, rating: true } });
    expect(supplier!.code).toMatch(/^FRN-\d{4}-\d{6}$/);
    expect(supplier!.currency).toBe("USD");
    expect(supplier!.paymentTermDays).toBe(60);
    // La date à la française est comprise.
    expect(supplier!.contractStart!.toISOString().slice(0, 10)).toBe("2025-03-01");
    expect(supplier!.contractEnd!.toISOString().slice(0, 10)).toBe("2027-02-28");
    expect(supplier!.rating).toBe(3);
  });

  // ---------------------------------------------------------------------------
  // Prix et stock initial
  // ---------------------------------------------------------------------------

  it("importe des prix : par code ou référence interne, produit introuvable en erreur", async () => {
    const rows = [
      ["Code produit", "Prix de vente", "Prix d'achat"],
      // Résolu par le code du produit.
      [stock.productB.code, "620.00", "310.00"],
      // Résolu par la référence interne ; le prix d'achat vide n'est pas touché.
      ["AMOX-500", "1600.00", ""],
      ["PRD-INEXISTANT", "100.00", ""],
    ];
    const analysed = await analyse("prices", csv(rows), "prix.csv");
    expect(analysed.body.data).toMatchObject({ total: 3, valid: 2, invalid: 1 });
    expect(analysed.body.data.rows[2].errors[0].field).toBe("productCode");

    const confirmed = await confirm("prices", { token: analysed.body.data.token, mode: "create-only", skipInvalid: true });
    expect(confirmed.body.data).toMatchObject({ created: 0, updated: 2, skipped: 1 });

    const productB = await prisma.product.findUnique({ where: { id: stock.productB.id }, select: { salePrice: true, purchasePrice: true } });
    expect(productB!.salePrice.toString()).toBe("620");
    expect(productB!.purchasePrice.toString()).toBe("310");

    const productA = await prisma.product.findUnique({ where: { id: stock.productA.id }, select: { salePrice: true, purchasePrice: true } });
    expect(productA!.salePrice.toString()).toBe("1600");
    expect(productA!.purchasePrice.toString()).toBe("100");
    // Chaque changement de prix a sa ligne d'audit : la mise à jour par importation de produits, puis celle-ci.
    expect(await prisma.auditLog.count({ where: { tenantId: fixture.tenantId, action: "PRICE_CHANGE", entityId: stock.productA.id } })).toBe(2);
  });

  it("importe un stock initial : lots créés, mouvements OPENING_STOCK, niveaux à jour", async () => {
    const rows = [
      ["Code produit", "Code entrepôt", "Numéro de lot", "Date d'expiration", "Quantité", "Coût unitaire", "Code fournisseur"],
      [stock.productB.code, "WH-A", "IMP-LOT-1", dateIn(200), "120", "300.00", "FRN-2026-000001"],
      [stock.productB.code, "WH-B", "IMP-LOT-2", dateIn(300), "80.5", "305.00", ""],
      // Entrepôt inconnu.
      [stock.productB.code, "WH-Z", "IMP-LOT-3", dateIn(300), "10", "300.00", ""],
      // Lot déjà importé sur la ligne 2 : doublon interne.
      [stock.productB.code, "WH-A", "IMP-LOT-1", dateIn(200), "5", "300.00", ""],
    ];
    const analysed = await analyse("opening-stock", csv(rows), "stock.csv");
    expect(analysed.body.data).toMatchObject({ total: 4, valid: 2, invalid: 1, duplicates: 1 });
    expect(analysed.body.data.rows[2].errors[0].field).toBe("warehouseCode");

    const confirmed = await confirm("opening-stock", { token: analysed.body.data.token, mode: "create-only", skipInvalid: true });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.data).toMatchObject({ created: 2, updated: 0, skipped: 2 });

    const batch = await prisma.inventoryBatch.findFirst({ where: { tenantId: fixture.tenantId, batchNumber: "IMP-LOT-1" }, select: { id: true, status: true, unitCost: true, supplierId: true, sourceType: true } });
    expect(batch!.status).toBe("RELEASED");
    expect(batch!.unitCost.toString()).toBe("300");
    expect(batch!.supplierId).toBe(stock.supplierId);
    expect(batch!.sourceType).toBe("OPENING_STOCK");

    const level = await prisma.stockLevel.findFirst({ where: { batchId: batch!.id }, select: { quantityOnHand: true, warehouseId: true } });
    expect(Number(level!.quantityOnHand)).toBe(120);
    expect(level!.warehouseId).toBe(stock.warehouseA.id);

    const movements = await prisma.inventoryTransaction.findMany({ where: { tenantId: fixture.tenantId, transactionType: "OPENING_STOCK", referenceNumber: "STOCK-INITIAL" }, select: { quantity: true } });
    expect(movements).toHaveLength(2);
    expect(movements.map((m) => Number(m.quantity)).sort((a, b) => a - b)).toEqual([80.5, 120]);

    const audit = await prisma.auditLog.findFirst({ where: { tenantId: fixture.tenantId, action: "IMPORT", entityType: "opening-stock" } });
    expect(audit!.summary).toContain("2 lot(s) créé(s)");

    // Une seconde analyse du même fichier voit désormais les lots en base.
    const rerun = await analyse("opening-stock", csv([rows[0]!, rows[1]!]), "stock.csv");
    expect(rerun.body.data).toMatchObject({ valid: 0, duplicates: 1 });
  });

  // ---------------------------------------------------------------------------
  // Jetons et permissions
  // ---------------------------------------------------------------------------

  it("un jeton inconnu, celui d'un autre utilisateur ou d'un autre type est un 404", async () => {
    expect((await confirm("products", { token: "a".repeat(48), skipInvalid: true })).status).toBe(404);

    const analysed = await analyse("customers", csv([["Nom"], ["Pharmacie du Lac"]]), "clients.csv");
    const token = analysed.body.data.token as string;
    // Bon jeton, mauvais type.
    expect((await confirm("products", { token, skipInvalid: true })).status).toBe(404);
    // Bon jeton, mais l'analyse appartient à l'administrateur.
    const manager = await tokenFor(app, fixture.manager.email);
    expect((await confirm("customers", { token, skipInvalid: true }, manager)).status).toBe(404);
    // Et il reste utilisable par son propriétaire.
    expect((await confirm("customers", { token, skipInvalid: true })).status).toBe(200);
  });

  it("l'importation exige `data_import` : un commercial est refusé partout", async () => {
    expect((await request(server()).get("/api/v1/importation/modeles/products").set(as(rep))).status).toBe(403);
    expect((await analyse("products", csv([["Nom"], ["Test"]]), "t.csv", rep)).status).toBe(403);
    expect((await confirm("products", { token: "b".repeat(48), skipInvalid: true }, rep)).status).toBe(403);
    expect((await request(server()).get("/api/v1/importation/historique").set(as(rep))).status).toBe(403);
  });

  it("l'historique liste les importations auditées, la plus récente d'abord", async () => {
    const response = await request(server()).get("/api/v1/importation/historique").set(as(admin)).query({ pageSize: 50 });
    expect(response.status).toBe(200);
    const rows = response.body.data as Array<{ type: string; summary: string; actorLabel: string; details: Record<string, unknown> }>;
    expect(rows.length).toBeGreaterThanOrEqual(5);
    expect(rows.map((r) => r.type)).toContain("products");
    expect(rows.map((r) => r.type)).toContain("opening-stock");
    expect(rows[0]!.actorLabel).toContain(fixture.admin.email);

    const filtered = await request(server()).get("/api/v1/importation/historique").set(as(admin)).query({ type: "suppliers" });
    expect((filtered.body.data as unknown[]).length).toBe(1);
    expect(filtered.body.meta.total).toBe(1);
  });
});
