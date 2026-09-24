import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import { verifyChain } from "../../src/core/audit.js";
import { asSystem } from "../../src/core/db.js";
import { owner as prisma } from "../fixtures/company.js";
import { closeTestApp, hasDatabase, seedTestCompany, testApp, tokenFor, type TestFixture } from "../fixtures/company.js";

const describeDb = hasDatabase ? describe : describe.skip;

describeDb("entrepôts, zones et emplacements", () => {
  let app: INestApplication;
  let fixture: TestFixture;
  let admin: string;
  let warehouseManager: string;
  const server = () => app.getHttpServer();
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    app = await testApp();
    fixture = await seedTestCompany();
    admin = await tokenFor(app, fixture.admin.email);
    // Un responsable de dépôt : un rôle personnalisé qui gère entrepôts et emplacements, sans les paramètres.
    const role = await request(server()).post("/api/v1/roles").set(as(admin)).send({
      code: "RESP_DEPOT", name: "Responsable de dépôt",
      permissionKeys: ["warehouses.view", "warehouses.create", "warehouses.update", "warehouses.delete", "locations.view", "locations.create", "locations.update", "locations.delete", "stock.view"],
    });
    if (role.status !== 201) throw new Error(JSON.stringify(role.body));
    const user = await request(server()).post("/api/v1/users").set(as(admin)).send({
      fullName: "Responsable Dépôt", email: "depot@test.local", password: "Depot@Passe123", mustChangePassword: false, roleIds: [role.body.data.id], allBranches: true,
    });
    if (user.status !== 201) throw new Error(JSON.stringify(user.body));
    warehouseManager = await tokenFor(app, "depot@test.local", "Depot@Passe123");
  });
  afterAll(closeTestApp);

  async function createWarehouse(token: string, body: Record<string, unknown>) {
    return request(server()).post("/api/v1/entrepots").set(as(token)).send({ name: "Entrepôt", branchId: fixture.branchId, ...body });
  }

  it("a provisionné l'entrepôt principal de l'agence, et en crée un second avec ses zones par défaut", async () => {
    const provisioned = await request(server()).get(`/api/v1/entrepots/${fixture.warehouseId}`).set(as(warehouseManager));
    expect(provisioned.status).toBe(200);
    expect(provisioned.body.data.isMain).toBe(true);
    expect(provisioned.body.data.branchId).toBe(fixture.branchId);

    const created = await createWarehouse(warehouseManager, { code: "wh-a", name: "Dépôt A", city: "N'Djamena", isMain: true });
    expect(created.status).toBe(201);
    expect(created.body.data.code).toBe("WH-A");
    expect(created.body.data.isMain).toBe(true);
    expect(created.body.data.zoneCount).toBe(7);
    expect(created.body.data.stockValue).toBe("0.00");

    const zones = await request(server()).get(`/api/v1/entrepots/${created.body.data.id}/zones`).set(as(warehouseManager));
    expect(zones.status).toBe(200);
    expect(zones.body.data.map((z: { code: string }) => z.code).sort()).toEqual(["DOM", "EXP", "EXPED", "FRD", "QUA", "REC", "STD"]);
    const cold = zones.body.data.find((z: { code: string }) => z.code === "FRD");
    expect(cold.zoneType).toBe("COLD");
    expect(cold.tempMin).toBe("2");
    expect(cold.tempMax).toBe("8");
    expect(zones.body.data.some((z: { zoneType: string }) => z.zoneType === "QUARANTINE")).toBe(true);

    const audit = await prisma.auditLog.findFirst({ where: { action: "CREATE", module: "warehouses", entityId: created.body.data.id } });
    expect(audit?.summary).toContain("WH-A");
  });

  it("ne garde qu'un seul entrepôt principal par agence", async () => {
    const second = await createWarehouse(admin, { code: "WH-B", name: "Dépôt B", isMain: true });
    expect(second.status).toBe(201);
    const mains = await prisma.warehouse.findMany({ where: { tenantId: fixture.tenantId, branchId: fixture.branchId, isMain: true }, select: { code: true } });
    expect(mains.map((m) => m.code)).toEqual(["WH-B"]);

    const first = await prisma.warehouse.findFirstOrThrow({ where: { tenantId: fixture.tenantId, code: "WH-A" } });
    const promote = await request(server()).patch(`/api/v1/entrepots/${first.id}`).set(as(admin)).send({ isMain: true });
    expect(promote.status).toBe(200);
    const after = await prisma.warehouse.findMany({ where: { tenantId: fixture.tenantId, branchId: fixture.branchId, isMain: true }, select: { code: true } });
    expect(after.map((m) => m.code)).toEqual(["WH-A"]);

    const deactivate = await request(server()).post(`/api/v1/entrepots/${first.id}/statut`).set(as(admin)).send({ status: "INACTIVE" });
    expect(deactivate.status).toBe(409);
    expect(deactivate.body.error.messageKey).toBe("errors.mainWarehouseRequired");
  });

  it("refuse un code d'entrepôt en double", async () => {
    const duplicate = await createWarehouse(admin, { code: "WH-A", name: "Doublon" });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe("DUPLICATE");
  });

  it("zones : type inconnu refusé (400), température min > max refusée par la base (409)", async () => {
    const warehouse = await prisma.warehouse.findFirstOrThrow({ where: { tenantId: fixture.tenantId, code: "WH-A" } });
    const unknown = await request(server()).post(`/api/v1/entrepots/${warehouse.id}/zones`).set(as(warehouseManager)).send({ code: "X1", name: "Zone X", zoneType: "TROPICALE" });
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.code).toBe("VALIDATION_ERROR");

    const inverted = await request(server()).post(`/api/v1/entrepots/${warehouse.id}/zones`).set(as(warehouseManager)).send({ code: "FRD2", name: "Froid 2", zoneType: "COLD", tempMin: "8.0", tempMax: "2.0" });
    expect(inverted.status).toBe(409);
    expect(inverted.body.error.messageKey).toBe("rules.warehouse_zones_temp_order");

    const ok = await request(server()).post(`/api/v1/entrepots/${warehouse.id}/zones`).set(as(warehouseManager)).send({ code: "FRD2", name: "Froid 2", zoneType: "COLD", tempMin: "-20.0", tempMax: "-15.5" });
    expect(ok.status).toBe(201);
    expect(ok.body.data.tempMax).toBe("-15.5");

    const edited = await request(server()).patch(`/api/v1/entrepots/${warehouse.id}/zones/${ok.body.data.id}`).set(as(warehouseManager)).send({ name: "Congélateur" });
    expect(edited.status).toBe(200);
    const audit = await prisma.auditLog.findFirst({ where: { action: "UPDATE", entityType: "warehouse_zone", entityId: ok.body.data.id } });
    expect(audit?.after).toMatchObject({ name: "Congélateur" });

    const removed = await request(server()).delete(`/api/v1/entrepots/${warehouse.id}/zones/${ok.body.data.id}`).set(as(warehouseManager));
    expect(removed.status).toBe(200);
  });

  it("emplacements : code unique par entrepôt, génération en série, étiquettes", async () => {
    const warehouse = await prisma.warehouse.findFirstOrThrow({ where: { tenantId: fixture.tenantId, code: "WH-A" } });
    const standard = await prisma.warehouseZone.findFirstOrThrow({ where: { warehouseId: warehouse.id, code: "STD" } });

    const created = await request(server()).post(`/api/v1/entrepots/${warehouse.id}/emplacements`).set(as(warehouseManager)).send({ code: "rec-01", zoneId: standard.id, aisle: "REC", shelf: "01" });
    expect(created.status).toBe(201);
    expect(created.body.data.code).toBe("REC-01");
    expect(created.body.data.barcode).toBe("WH-WH-A-REC-01");

    const duplicate = await request(server()).post(`/api/v1/entrepots/${warehouse.id}/emplacements`).set(as(warehouseManager)).send({ code: "REC-01" });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.messageKey).toBe("errors.locationCodeTaken");

    const generated = await request(server()).post(`/api/v1/entrepots/${warehouse.id}/emplacements/generer`).set(as(warehouseManager)).send({ zoneId: standard.id, prefix: "", aisles: 2, shelves: 2, bins: 3 });
    expect(generated.status).toBe(201);
    expect(generated.body.data.created).toBe(12);
    expect(generated.body.data.codes[0]).toBe("A-01-01");
    expect(generated.body.data.codes.at(-1)).toBe("B-02-03");

    const again = await request(server()).post(`/api/v1/entrepots/${warehouse.id}/emplacements/generer`).set(as(warehouseManager)).send({ zoneId: standard.id, prefix: "", aisles: 1, shelves: 2, bins: 3 });
    expect(again.body.data.created).toBe(0);
    expect(again.body.data.skipped).toBe(6);

    const tooMany = await request(server()).post(`/api/v1/entrepots/${warehouse.id}/emplacements/generer`).set(as(warehouseManager)).send({ aisles: 26, shelves: 99, bins: 99 });
    expect(tooMany.status).toBe(400);

    const list = await request(server()).get(`/api/v1/entrepots/${warehouse.id}/emplacements`).set(as(warehouseManager)).query({ zoneId: standard.id, q: "A-02" });
    expect(list.status).toBe(200);
    expect(list.body.meta.total).toBe(3);

    const labels = await request(server()).get(`/api/v1/entrepots/${warehouse.id}/emplacements/etiquettes`).set(as(warehouseManager));
    expect(labels.status).toBe(200);
    expect(labels.body.data.warehouse.code).toBe("WH-A");
    expect(labels.body.data.labels).toHaveLength(13);
    expect(labels.body.data.labels.find((l: { code: string }) => l.code === "A-01-01").barcode).toBe("WH-WH-A-A-01-01");

    const summary = await request(server()).get(`/api/v1/entrepots/${warehouse.id}/resume`).set(as(warehouseManager));
    expect(summary.status).toBe(200);
    expect(summary.body.data.locations).toBe(13);
    expect(summary.body.data.products).toBe(0);
    expect(summary.body.data.stockValue).toBe("0.00");
  });

  it("refuse d'archiver un entrepôt ou de supprimer un emplacement qui porte du stock", async () => {
    const warehouse = await prisma.warehouse.findFirstOrThrow({ where: { tenantId: fixture.tenantId, code: "WH-B" } });
    const location = await prisma.warehouseLocation.create({ data: { tenantId: fixture.tenantId, warehouseId: warehouse.id, code: "S-01", barcode: "WH-WH-B-S-01" } });
    const product = await prisma.product.create({ data: { tenantId: fixture.tenantId, code: "PRD-2026-000001", name: "Paracétamol 500 mg" } });
    const batch = await prisma.inventoryBatch.create({
      data: { tenantId: fixture.tenantId, productId: product.id, batchNumber: "LOT-001", expiresAt: new Date("2028-01-01"), receivedQuantity: "100.000", unitCost: "250.50", status: "QUARANTINE" },
    });
    await prisma.stockLevel.create({ data: { tenantId: fixture.tenantId, warehouseId: warehouse.id, locationId: location.id, productId: product.id, batchId: batch.id, quantityOnHand: "40.000" } });

    const summary = await request(server()).get(`/api/v1/entrepots/${warehouse.id}/resume`).set(as(admin));
    expect(summary.body.data.products).toBe(1);
    expect(summary.body.data.stockValue).toBe("10020.00");

    const listed = await request(server()).get("/api/v1/entrepots").set(as(admin));
    expect(listed.body.data.find((w: { code: string }) => w.code === "WH-B").stockValue).toBe("10020.00");

    const removeLocation = await request(server()).delete(`/api/v1/entrepots/${warehouse.id}/emplacements/${location.id}`).set(as(admin));
    expect(removeLocation.status).toBe(409);
    expect(removeLocation.body.error.messageKey).toBe("errors.locationHasStock");

    const archive = await request(server()).delete(`/api/v1/entrepots/${warehouse.id}`).set(as(admin));
    expect(archive.status).toBe(409);
    expect(archive.body.error.messageKey).toBe("errors.warehouseHasStock");

    await prisma.stockLevel.updateMany({ where: { warehouseId: warehouse.id }, data: { quantityOnHand: "0.000" } });
    const archived = await request(server()).delete(`/api/v1/entrepots/${warehouse.id}`).set(as(admin));
    expect(archived.status).toBe(200);
    const gone = await request(server()).get(`/api/v1/entrepots/${warehouse.id}`).set(as(admin));
    expect(gone.status).toBe(404);
    const audit = await prisma.auditLog.findFirst({ where: { action: "DELETE", module: "warehouses", entityId: warehouse.id } });
    expect(audit).toBeTruthy();
  });

  it("réserve l'activation du stock négatif à settings.update et l'audite comme CONFIG_CHANGE", async () => {
    const warehouse = await prisma.warehouse.findFirstOrThrow({ where: { tenantId: fixture.tenantId, code: "WH-A" } });
    const refused = await request(server()).patch(`/api/v1/entrepots/${warehouse.id}`).set(as(warehouseManager)).send({ allowNegativeStock: true });
    expect(refused.status).toBe(403);

    const refusedAtCreation = await createWarehouse(warehouseManager, { code: "WH-NEG", name: "Négatif", allowNegativeStock: true });
    expect(refusedAtCreation.status).toBe(403);

    const manager = await tokenFor(app, fixture.manager.email);
    const allowed = await request(server()).patch(`/api/v1/entrepots/${warehouse.id}`).set(as(manager)).send({ allowNegativeStock: true, city: "Moundou" });
    expect(allowed.status).toBe(200);
    expect(allowed.body.data.allowNegativeStock).toBe(true);
    const config = await prisma.auditLog.findFirst({ where: { action: "CONFIG_CHANGE", module: "warehouses", entityId: warehouse.id } });
    expect(config?.after).toMatchObject({ allowNegativeStock: true });
    const update = await prisma.auditLog.findFirst({ where: { action: "UPDATE", module: "warehouses", entityId: warehouse.id, entityType: "warehouse" }, orderBy: { createdAt: "desc" } });
    expect(update?.after).toMatchObject({ city: "Moundou" });

    // Désactiver ne demande pas settings.update mais reste audité.
    const back = await request(server()).patch(`/api/v1/entrepots/${warehouse.id}`).set(as(warehouseManager)).send({ allowNegativeStock: false });
    expect(back.status).toBe(200);
    const configs = await prisma.auditLog.count({ where: { action: "CONFIG_CHANGE", module: "warehouses", entityId: warehouse.id } });
    expect(configs).toBe(2);
  });

  it("refuse le caissier, laisse le magasinier consulter, et garde la chaîne d'audit intacte", async () => {
    const warehouse = await prisma.warehouse.findFirstOrThrow({ where: { tenantId: fixture.tenantId, code: "WH-A" } });
    const cashier = await tokenFor(app, fixture.cashier.email);
    const denied = await request(server()).get("/api/v1/entrepots").set(as(cashier));
    expect(denied.status).toBe(403);

    const storekeeper = await tokenFor(app, fixture.storekeeper.email);
    const view = await request(server()).get(`/api/v1/entrepots/${warehouse.id}/emplacements`).set(as(storekeeper));
    expect(view.status).toBe(200);
    const write = await request(server()).post(`/api/v1/entrepots/${warehouse.id}/emplacements`).set(as(storekeeper)).send({ code: "Z-01" });
    expect(write.status).toBe(403);

    const report = await asSystem(() => verifyChain(fixture.tenantId));
    expect(report.intact).toBe(true);
    expect(report.checked).toBeGreaterThan(10);
  });
});
