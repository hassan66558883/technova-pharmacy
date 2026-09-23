import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import { prisma } from "../../src/core/db.js";
import { closeTestApp, hasDatabase, seedTestCompany, testApp, tokenFor, type TestFixture } from "../fixtures/company.js";

const describeDb = hasDatabase ? describe : describe.skip;

describeDb("catalogue : produits, catégories, marques, fabricants, unités, taxes", () => {
  let app: INestApplication;
  let fixture: TestFixture;
  let admin: string;
  const server = () => app.getHttpServer();
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  let categoryId: string;
  let childCategoryId: string;
  let brandId: string;
  let manufacturerId: string;
  let unitId: string;
  let productId: string;

  beforeAll(async () => {
    app = await testApp();
    fixture = await seedTestCompany();
    admin = await tokenFor(app, fixture.admin.email);
  });
  afterAll(closeTestApp);

  it("crée les référentiels : fabricant, marque, catégorie parente et enfant, unité", async () => {
    const manufacturer = await request(server()).post("/api/v1/fabricants").set(as(admin)).send({ code: "SANOFI", name: "Sanofi", country: "France", licenseNumber: "GMP-001" });
    expect(manufacturer.status).toBe(201);
    manufacturerId = manufacturer.body.data.id;

    const brand = await request(server()).post("/api/v1/marques").set(as(admin)).send({ code: "DOLIPRANE", name: "Doliprane", manufacturerId });
    expect(brand.status).toBe(201);
    expect(brand.body.data.manufacturer.name).toBe("Sanofi");
    brandId = brand.body.data.id;

    const parent = await request(server()).post("/api/v1/categories").set(as(admin)).send({ code: "ANTALG", name: "Antalgiques", nameAr: "المسكنات" });
    expect(parent.status).toBe(201);
    categoryId = parent.body.data.id;

    const child = await request(server()).post("/api/v1/categories").set(as(admin)).send({ code: "PARACETAMOL", name: "Paracétamol", parentId: categoryId });
    expect(child.status).toBe(201);
    expect(child.body.data.parentId).toBe(categoryId);
    expect(child.body.data.parent.name).toBe("Antalgiques");
    childCategoryId = child.body.data.id;

    const list = await request(server()).get("/api/v1/categories").set(as(admin));
    expect(list.status).toBe(200);
    const parentRow = list.body.data.find((c: { id: string }) => c.id === categoryId);
    expect(parentRow.childCount).toBe(1);

    const unit = await request(server()).post("/api/v1/unites").set(as(admin)).send({ code: "BOITE", name: "Boîte", symbol: "bte" });
    expect(unit.status).toBe(201);
    unitId = unit.body.data.id;
  });

  it("refuse qu'une catégorie devienne sa propre ancêtre", async () => {
    const cycle = await request(server()).patch(`/api/v1/categories/${categoryId}`).set(as(admin)).send({ parentId: childCategoryId });
    expect(cycle.status).toBe(409);
    expect(cycle.body.error.messageKey).toBe("catalogue.errors.categoryCycle");
    const self = await request(server()).patch(`/api/v1/categories/${categoryId}`).set(as(admin)).send({ parentId: categoryId });
    expect(self.status).toBe(409);
  });

  it("ne garde qu'un seul taux de taxe par défaut", async () => {
    const tva = await request(server()).post("/api/v1/taxes").set(as(admin)).send({ code: "TVA", name: "TVA 19,25 %", ratePercent: "19.25", isDefault: true });
    expect(tva.status).toBe(201);
    expect(tva.body.data.ratePercent).toBe("19.25");
    const exo = await request(server()).post("/api/v1/taxes").set(as(admin)).send({ code: "EXO", name: "Exonéré", ratePercent: "0", isDefault: true });
    expect(exo.status).toBe(201);

    const list = await request(server()).get("/api/v1/taxes").set(as(admin));
    const defaults = list.body.data.filter((r: { isDefault: boolean }) => r.isDefault);
    expect(defaults).toHaveLength(1);
    expect(defaults[0].code).toBe("EXO");

    const back = await request(server()).patch(`/api/v1/taxes/${tva.body.data.id}`).set(as(admin)).send({ isDefault: true });
    expect(back.status).toBe(200);
    const again = await request(server()).get("/api/v1/taxes").set(as(admin));
    expect(again.body.data.filter((r: { isDefault: boolean }) => r.isDefault).map((r: { code: string }) => r.code)).toEqual(["TVA"]);

    const removeDefault = await request(server()).delete(`/api/v1/taxes/${tva.body.data.id}`).set(as(admin));
    expect(removeDefault.status).toBe(409);
  });

  it("crée un produit avec un numéro généré, des décimaux en chaînes et les libellés joints", async () => {
    const response = await request(server())
      .post("/api/v1/produits")
      .set(as(admin))
      .send({
        name: "Doliprane 1000 mg",
        genericName: "Paracétamol",
        barcode: "3400930000014",
        alternateBarcodes: ["3400930000021"],
        sku: "DOL-1000",
        brandId,
        categoryId: childCategoryId,
        manufacturerId,
        unitId,
        productType: "MEDICINE",
        form: "Comprimé",
        dosage: "1000 mg",
        packSize: "8",
        purchasePrice: "1200.00",
        salePrice: "1500.00",
        minStock: "20",
        reorderPoint: "40",
        storageCondition: "AMBIENT",
        storageTempMin: "15",
        storageTempMax: "25.5",
      });
    expect(response.status).toBe(201);
    const product = response.body.data;
    productId = product.id;
    expect(product.code).toMatch(/^MED-PRD-\d{4}-000001$/);
    expect(product.salePrice).toBe("1500.00");
    expect(product.packSize).toBe("8.000");
    expect(product.storageTempMax).toBe("25.5");
    expect(product.brand.name).toBe("Doliprane");
    expect(product.category.name).toBe("Paracétamol");
    expect(product.manufacturer.name).toBe("Sanofi");
    expect(product.unit.symbol).toBe("bte");

    const second = await request(server()).post("/api/v1/produits").set(as(admin)).send({ name: "Amoxicilline 500 mg", genericName: "Amoxicilline", productType: "MEDICINE", categoryId, salePrice: "2500.00", status: "INACTIVE" });
    expect(second.status).toBe(201);
    expect(second.body.data.code).toMatch(/000002$/);
  });

  it("écrit l'audit à la création et un diff à la modification", async () => {
    const created = await prisma.auditLog.findFirst({ where: { action: "CREATE", module: "products", entityId: productId } });
    expect(created).toBeTruthy();
    expect(created?.summary).toContain("Doliprane");

    const update = await request(server()).patch(`/api/v1/produits/${productId}`).set(as(admin)).send({ salePrice: "1600.00" });
    expect(update.status).toBe(200);
    expect(update.body.data.salePrice).toBe("1600.00");
    const audit = await prisma.auditLog.findFirst({ where: { action: "UPDATE", module: "products", entityId: productId }, orderBy: { createdAt: "desc" } });
    expect(audit?.before).toEqual({ salePrice: "1500.00" });
    expect(audit?.after).toEqual({ salePrice: "1600.00" });
  });

  it("refuse un code-barres déjà utilisé, principal ou secondaire (409 DUPLICATE)", async () => {
    const primary = await request(server()).post("/api/v1/produits").set(as(admin)).send({ name: "Copie", barcode: "3400930000014" });
    expect(primary.status).toBe(409);
    expect(primary.body.error.code).toBe("DUPLICATE");

    const secondary = await request(server()).post("/api/v1/produits").set(as(admin)).send({ name: "Copie 2", barcode: "3400930000021" });
    expect(secondary.status).toBe(409);
    expect(secondary.body.error.code).toBe("DUPLICATE");

    // La contrainte de la base tient aussi seule : l'index partiel refuse le doublon.
    await expect(
      prisma.product.create({ data: { companyId: fixture.companyId, code: "MED-PRD-0000-999999", name: "Brut", barcode: "3400930000014" } }),
    ).rejects.toThrow();
  });

  it("retrouve un produit par code-barres principal, secondaire ou SKU", async () => {
    for (const code of ["3400930000014", "3400930000021", "DOL-1000"]) {
      const response = await request(server()).get(`/api/v1/produits/code-barres/${code}`).set(as(admin));
      expect(response.status).toBe(200);
      expect(response.body.data.id).toBe(productId);
    }
    const missing = await request(server()).get("/api/v1/produits/code-barres/0000000000000").set(as(admin));
    expect(missing.status).toBe(404);
  });

  it("porte un QR d'enregistrement qui ouvre une vérification publique, sans prix ni stock", async () => {
    const detail = await request(server()).get(`/api/v1/produits/${productId}`).set(as(admin));
    expect(detail.status).toBe(200);
    const url: string = detail.body.data.verificationUrl;
    expect(url).toMatch(/\/verification\/produit\/[0-9a-f-]{36}$/);
    const token = url.split("/").pop()!;

    const svg = await request(server()).get(`/api/v1/codes/produits/${productId}/enregistrement-qr.svg`).set(as(admin)).buffer(true);
    expect(svg.status).toBe(200);
    expect(svg.headers["content-type"]).toContain("image/svg+xml");
    expect(String(svg.body ?? svg.text)).toContain("<svg");

    const anonymous = await request(server()).get(`/api/v1/produits/verification/${token}`);
    expect(anonymous.status).toBe(200);
    expect(anonymous.body.data).toMatchObject({ code: detail.body.data.code, name: "Doliprane 1000 mg", regulatoryStatus: "NOT_REQUIRED", registration: null });
    expect(anonymous.body.data.company.name).toBeTruthy();
    expect(anonymous.body.data).not.toHaveProperty("salePrice");
    expect(anonymous.body.data).not.toHaveProperty("id");

    const unknown = await request(server()).get("/api/v1/produits/verification/00000000-0000-7000-8000-000000000000");
    expect(unknown.status).toBe(404);
  });

  it("filtre, cherche et pagine la liste", async () => {
    const all = await request(server()).get("/api/v1/produits").set(as(admin));
    expect(all.status).toBe(200);
    expect(all.body.meta.total).toBe(2);

    const paged = await request(server()).get("/api/v1/produits?pageSize=1&page=2&sort=name&order=asc").set(as(admin));
    expect(paged.body.data).toHaveLength(1);
    expect(paged.body.data[0].name).toBe("Doliprane 1000 mg");
    expect(paged.body.meta.totalPages).toBe(2);

    const search = await request(server()).get("/api/v1/produits?q=paracét").set(as(admin));
    expect(search.body.meta.total).toBe(1);
    expect(search.body.data[0].id).toBe(productId);

    const byCategory = await request(server()).get(`/api/v1/produits?categoryId=${categoryId}`).set(as(admin));
    expect(byCategory.body.meta.total).toBe(1);
    expect(byCategory.body.data[0].name).toBe("Amoxicilline 500 mg");

    const byBrand = await request(server()).get(`/api/v1/produits?brandId=${brandId}`).set(as(admin));
    expect(byBrand.body.meta.total).toBe(1);

    const inactive = await request(server()).get("/api/v1/produits?status=INACTIVE").set(as(admin));
    expect(inactive.body.meta.total).toBe(1);

    const bad = await request(server()).get("/api/v1/produits?productType=INCONNU").set(as(admin));
    expect(bad.status).toBe(400);
  });

  it("refuse de supprimer une catégorie, une marque ou une unité encore utilisée", async () => {
    const category = await request(server()).delete(`/api/v1/categories/${childCategoryId}`).set(as(admin));
    expect(category.status).toBe(409);
    expect(category.body.error.messageKey).toBe("errors.relatedInUse");

    const parent = await request(server()).delete(`/api/v1/categories/${categoryId}`).set(as(admin));
    expect(parent.status).toBe(409);

    const brand = await request(server()).delete(`/api/v1/marques/${brandId}`).set(as(admin));
    expect(brand.status).toBe(409);

    const manufacturer = await request(server()).delete(`/api/v1/fabricants/${manufacturerId}`).set(as(admin));
    expect(manufacturer.status).toBe(409);

    const unit = await request(server()).delete(`/api/v1/unites/${unitId}`).set(as(admin));
    expect(unit.status).toBe(409);

    const free = await request(server()).post("/api/v1/categories").set(as(admin)).send({ code: "VIDE", name: "Catégorie vide" });
    const removed = await request(server()).delete(`/api/v1/categories/${free.body.data.id}`).set(as(admin));
    expect(removed.status).toBe(200);
    const audit = await prisma.auditLog.findFirst({ where: { action: "DELETE", module: "categories", entityId: free.body.data.id } });
    expect(audit).toBeTruthy();
  });

  it("change le statut, archive le produit et le retire des listes", async () => {
    const status = await request(server()).post(`/api/v1/produits/${productId}/statut`).set(as(admin)).send({ status: "INACTIVE", reason: "Rupture fournisseur" });
    expect(status.status).toBe(200);
    expect(status.body.data.status).toBe("INACTIVE");
    const statusAudit = await prisma.auditLog.findFirst({ where: { action: "STATUS_CHANGE", module: "products", entityId: productId } });
    expect(statusAudit?.summary).toContain("Rupture fournisseur");

    const other = await request(server()).post("/api/v1/produits").set(as(admin)).send({ name: "À archiver" });
    const removed = await request(server()).delete(`/api/v1/produits/${other.body.data.id}`).set(as(admin));
    expect(removed.status).toBe(200);
    const gone = await request(server()).get(`/api/v1/produits/${other.body.data.id}`).set(as(admin));
    expect(gone.status).toBe(404);
    const all = await request(server()).get("/api/v1/produits").set(as(admin));
    expect(all.body.meta.total).toBe(2);
  });

  it("refuse un chauffeur (403) et laisse un commercial lire sans écrire", async () => {
    const driver = await tokenFor(app, fixture.driver.email);
    const denied = await request(server()).get("/api/v1/produits").set(as(driver));
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe("FORBIDDEN");

    const rep = await tokenFor(app, fixture.salesRep.email);
    const read = await request(server()).get("/api/v1/produits").set(as(rep));
    expect(read.status).toBe(200);
    const write = await request(server()).post("/api/v1/produits").set(as(rep)).send({ name: "Interdit" });
    expect(write.status).toBe(403);

    const units = await request(server()).post("/api/v1/unites").set(as(rep)).send({ code: "X", name: "X" });
    expect(units.status).toBe(403);
  });

  it("exporte la liste en CSV et en XLSX, et l'audite", async () => {
    const csv = await request(server()).get("/api/v1/produits/export?format=csv").set(as(admin));
    expect(csv.status).toBe(200);
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.headers["content-disposition"]).toContain("produits-");
    const text = csv.text ?? csv.body.toString("utf8");
    expect(text).toContain("Code;SKU;Code-barres;Nom");
    expect(text).toContain("Doliprane 1000 mg");

    const xlsx = await request(server()).get("/api/v1/produits/export?format=xlsx").set(as(admin)).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => cb(null, Buffer.concat(chunks)));
    });
    expect(xlsx.status).toBe(200);
    expect(xlsx.headers["content-type"]).toContain("spreadsheetml");
    expect((xlsx.body as Buffer).subarray(0, 2).toString("ascii")).toBe("PK");

    const audits = await prisma.auditLog.count({ where: { action: "EXPORT", module: "products" } });
    expect(audits).toBe(2);

    const driver = await tokenFor(app, fixture.driver.email);
    const denied = await request(server()).get("/api/v1/produits/export").set(as(driver));
    expect(denied.status).toBe(403);
  });
});
