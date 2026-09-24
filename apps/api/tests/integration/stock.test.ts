import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import { owner as prisma } from "../fixtures/company.js";
import { closeTestApp, hasDatabase, seedTestCompany, testApp, tokenFor, type TestFixture } from "../fixtures/company.js";
import { dateIn, seedBatchWithStock, seedStockFixture, type StockFixture } from "../fixtures/stock.js";

const describeDb = hasDatabase ? describe : describe.skip;

describeDb("stock : lots, FEFO, mouvements, transferts, ajustements, inventaires, expiration", () => {
  let app: INestApplication;
  let fixture: TestFixture;
  let stock: StockFixture;
  let admin: string;
  let manager: string;
  let keeper: string;
  let rep: string;
  const server = () => app.getHttpServer();
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  const batches: Record<string, string> = {};

  const levelOf = async (warehouseId: string, productId: string, batchId: string | null) => {
    const rows = await prisma.stockLevel.findMany({ where: { warehouseId, productId, batchId }, select: { quantityOnHand: true, quantityReserved: true } });
    return { onHand: rows.reduce((s, r) => s + Number(r.quantityOnHand), 0), reserved: rows.reduce((s, r) => s + Number(r.quantityReserved), 0) };
  };

  beforeAll(async () => {
    app = await testApp();
    fixture = await seedTestCompany();
    stock = await seedStockFixture(fixture.tenantId, fixture.branchId);
    admin = await tokenFor(app, fixture.admin.email);
    manager = await tokenFor(app, fixture.manager.email);
    keeper = await tokenFor(app, fixture.storekeeper.email);
    rep = await tokenFor(app, fixture.cashier.email);
  });
  afterAll(closeTestApp);

  // ---------------------------------------------------------------------------
  // Stock initial
  // ---------------------------------------------------------------------------

  it("enregistre le stock initial : lots libérés signés, mouvements OPENING_STOCK, niveaux", async () => {
    const response = await request(server())
      .post("/api/v1/stocks/stock-initial")
      .set(as(keeper))
      .send({
        lines: [
          { productId: stock.productA.id, warehouseId: stock.warehouseA.id, locationId: stock.locationA1.id, batchNumber: "L1", expiresAt: dateIn(60), quantity: "100", unitCost: "100.00", supplierId: stock.supplierId },
          { productId: stock.productA.id, warehouseId: stock.warehouseA.id, batchNumber: "L2", expiresAt: dateIn(30), quantity: "50", unitCost: "100.00" },
          { productId: stock.productB.id, warehouseId: stock.warehouseB.id, batchNumber: "B1", expiresAt: dateIn(200), quantity: "20", unitCost: "50.00" },
        ],
      });
    expect(response.status).toBe(201);
    expect(response.body.data.lines).toHaveLength(3);
    expect(response.body.data.totalValue).toBe("16000.00");
    for (const line of response.body.data.lines as Array<{ batchNumber: string; batchId: string }>) batches[line.batchNumber] = line.batchId;

    const created = await prisma.inventoryBatch.findMany({ where: { tenantId: fixture.tenantId }, orderBy: { batchNumber: "asc" } });
    expect(created.map((b) => b.status)).toEqual(["RELEASED", "RELEASED", "RELEASED"]);
    expect(created.every((b) => b.releasedAt !== null && b.releasedById === fixture.storekeeper.id && b.sourceType === "OPENING_STOCK")).toBe(true);

    const movements = await prisma.inventoryTransaction.findMany({ where: { tenantId: fixture.tenantId, transactionType: "OPENING_STOCK" } });
    expect(movements).toHaveLength(3);
    expect(movements.every((m) => Number(m.quantity) > 0 && m.balanceAfter !== null)).toBe(true);
    expect((await levelOf(stock.warehouseA.id, stock.productA.id, batches.L1!)).onHand).toBe(100);

    const levels = await request(server()).get("/api/v1/stocks").set(as(rep)).query({ warehouseId: stock.warehouseA.id });
    expect(levels.status).toBe(200);
    expect(levels.body.data).toHaveLength(1);
    expect(levels.body.data[0]).toMatchObject({ productId: stock.productA.id, quantityOnHand: "150.000", quantityAvailable: "150.000", value: "15000.00", level: "OK", batchCount: 2 });

    const summary = await request(server()).get(`/api/v1/stocks/produits/${stock.productA.id}/resume`).set(as(rep));
    expect(summary.body.data.totalOnHand).toBe("150.000");
    expect(summary.body.data.byWarehouse).toEqual([{ warehouseId: stock.warehouseA.id, warehouseName: "Entrepôt central", quantityOnHand: "150.000", quantityReserved: "0.000" }]);
    expect(summary.body.data.batches.map((b: { batchNumber: string; quantityOnHand: string; supplierName: string | null }) => [b.batchNumber, b.quantityOnHand, b.supplierName])).toEqual([
      ["L2", "50.000", null],
      ["L1", "100.000", "Fournisseur Test"],
    ]);

    const audit = await prisma.auditLog.findFirst({ where: { tenantId: fixture.tenantId, action: "STOCK_MOVE", entityType: "opening_stock" } });
    expect(audit?.summary).toContain("3 lot(s)");
  });

  it("refuse un lot en double et une date d'expiration passée", async () => {
    const duplicate = await request(server())
      .post("/api/v1/stocks/stock-initial")
      .set(as(keeper))
      .send({ lines: [{ productId: stock.productA.id, warehouseId: stock.warehouseA.id, batchNumber: "L1", expiresAt: dateIn(60), quantity: "1", unitCost: "1.00" }] });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe("DUPLICATE");
    const past = await request(server())
      .post("/api/v1/stocks/stock-initial")
      .set(as(keeper))
      .send({ lines: [{ productId: stock.productA.id, warehouseId: stock.warehouseA.id, batchNumber: "OLD", expiresAt: dateIn(-1), quantity: "1", unitCost: "1.00" }] });
    expect(past.status).toBe(409);
    expect(past.body.error.code).toBe("EXPIRED_STOCK");
    expect(await prisma.inventoryBatch.count({ where: { batchNumber: "OLD" } })).toBe(0);
  });

  // ---------------------------------------------------------------------------
  // Garde-fous SQL
  // ---------------------------------------------------------------------------

  it("refuse en SQL un stock négatif et toute modification du journal", async () => {
    await expect(prisma.$executeRawUnsafe(`UPDATE stock_levels SET quantity_on_hand = -1 WHERE warehouse_id = '${stock.warehouseA.id}'`)).rejects.toThrow(/stock_levels_negative_refused/);
    await expect(prisma.$executeRawUnsafe(`UPDATE inventory_transactions SET quantity = 999 WHERE tenant_id = '${fixture.tenantId}'`)).rejects.toThrow(/append-only/);
    await expect(prisma.$executeRawUnsafe(`DELETE FROM inventory_transactions WHERE tenant_id = '${fixture.tenantId}'`)).rejects.toThrow(/append-only/);
    expect(await prisma.inventoryTransaction.count({ where: { tenantId: fixture.tenantId } })).toBe(3);
  });

  // ---------------------------------------------------------------------------
  // FEFO
  // ---------------------------------------------------------------------------

  it("FEFO : le lot qui expire en premier, sans les lots bloqués, en quarantaine, expirés ou trop courts, avec le manque", async () => {
    const seed = (batchNumber: string, expiresAt: string, quantity: string, status?: string) =>
      seedBatchWithStock({ tenantId: fixture.tenantId, productId: stock.productA.id, warehouseId: stock.warehouseA.id, batchNumber, expiresAt, quantity, status });
    batches.SHORT = await seed("SHORT", dateIn(10), "10");
    batches.BLOCKED = await seed("BLOCKED", dateIn(45), "40", "BLOCKED");
    batches.QUAR = await seed("QUAR", dateIn(20), "40", "QUARANTINE");
    batches.GONE = await seed("GONE", dateIn(-5), "7", "EXPIRED");
    // Une officine peut exiger une durée de vie restante minimale (0 par défaut) : 30 jours ici.
    const setting = await request(server()).patch("/api/v1/settings").set(as(admin)).send({ values: { "stock.minSellableShelfLifeDays": 30 } });
    expect(setting.status).toBe(200);

    const simulate = (quantity: string, minShelfLifeDays?: number) =>
      request(server()).post("/api/v1/stocks/fefo/simuler").set(as(rep)).send({ warehouseId: stock.warehouseA.id, productId: stock.productA.id, quantity, minShelfLifeDays });

    const covered = await simulate("120");
    expect(covered.status).toBe(200);
    expect(covered.body.data.allocations.map((a: { batchNumber: string; quantity: string }) => [a.batchNumber, a.quantity])).toEqual([
      ["L2", "50.000"],
      ["L1", "70.000"],
    ]);
    expect(covered.body.data.shortfall).toBe("0.000");
    expect(covered.body.data.allocations[1].locationId).toBe(stock.locationA1.id);

    const short = await simulate("200");
    expect(short.body.data.allocations.map((a: { batchNumber: string }) => a.batchNumber)).toEqual(["L2", "L1"]);
    expect(short.body.data.shortfall).toBe("50.000");

    const noMinimum = await simulate("15", 0);
    expect(noMinimum.body.data.allocations.map((a: { batchNumber: string; quantity: string }) => [a.batchNumber, a.quantity])).toEqual([
      ["SHORT", "10.000"],
      ["L2", "5.000"],
    ]);
  });

  // ---------------------------------------------------------------------------
  // Transferts
  // ---------------------------------------------------------------------------

  it("refuse une sortie supérieure au disponible (409 INSUFFICIENT_STOCK)", async () => {
    const created = await request(server())
      .post("/api/v1/stocks/transferts")
      .set(as(keeper))
      .send({ fromWarehouseId: stock.warehouseA.id, toWarehouseId: stock.warehouseB.id, items: [{ productId: stock.productA.id, batchId: batches.L1, quantity: "500" }] });
    expect(created.status).toBe(201);
    expect(created.body.data.number).toMatch(/^TRF-\d{4}-\d{6}$/);
    const approved = await request(server()).post(`/api/v1/stocks/transferts/${created.body.data.id}/approuver`).set(as(manager));
    expect(approved.status).toBe(200);
    const shipped = await request(server()).post(`/api/v1/stocks/transferts/${created.body.data.id}/expedier`).set(as(keeper));
    expect(shipped.status).toBe(409);
    expect(shipped.body.error.code).toBe("INSUFFICIENT_STOCK");
    expect(shipped.body.error.messageKey).toBe("errors.insufficientStock");
    expect((await levelOf(stock.warehouseA.id, stock.productA.id, batches.L1!)).onHand).toBe(100);
    const cancelled = await request(server()).post(`/api/v1/stocks/transferts/${created.body.data.id}/annuler`).set(as(keeper)).send({ reason: "quantité irréaliste" });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.status).toBe("CANCELLED");
  });

  it("autorise le négatif seulement pour un entrepôt tolérant ET le paramètre activé", async () => {
    const opening = await request(server())
      .post("/api/v1/stocks/stock-initial")
      .set(as(keeper))
      .send({ lines: [{ productId: stock.productB.id, warehouseId: stock.warehouseC.id, batchNumber: "T1", expiresAt: dateIn(120), quantity: "5", unitCost: "50.00" }] });
    expect(opening.status).toBe(201);
    batches.T1 = opening.body.data.lines[0].batchId;
    const transfer = async () => {
      const created = await request(server())
        .post("/api/v1/stocks/transferts")
        .set(as(keeper))
        .send({ fromWarehouseId: stock.warehouseC.id, toWarehouseId: stock.warehouseB.id, items: [{ productId: stock.productB.id, batchId: batches.T1, quantity: "8" }] });
      await request(server()).post(`/api/v1/stocks/transferts/${created.body.data.id}/approuver`).set(as(manager));
      return request(server()).post(`/api/v1/stocks/transferts/${created.body.data.id}/expedier`).set(as(keeper));
    };
    expect((await transfer()).status).toBe(409);
    const set = await request(server()).patch("/api/v1/settings").set(as(admin)).send({ values: { "stock.allowNegative": true } });
    expect(set.status).toBe(200);
    try {
      const shipped = await transfer();
      expect(shipped.status).toBe(200);
      expect((await levelOf(stock.warehouseC.id, stock.productB.id, batches.T1!)).onHand).toBe(-3);
    } finally {
      await request(server()).patch("/api/v1/settings").set(as(admin)).send({ values: { "stock.allowNegative": false } });
    }
  });

  it("transfère A → B : sortie lot par lot, réception partielle, écart audité", async () => {
    const created = await request(server())
      .post("/api/v1/stocks/transferts")
      .set(as(keeper))
      .send({ fromWarehouseId: stock.warehouseA.id, toWarehouseId: stock.warehouseB.id, notes: "réassort", items: [{ productId: stock.productA.id, batchId: batches.L1, quantity: "20" }] });
    const id = created.body.data.id as string;
    expect((await request(server()).post(`/api/v1/stocks/transferts/${id}/expedier`).set(as(keeper))).status).toBe(409);
    expect((await request(server()).post(`/api/v1/stocks/transferts/${id}/approuver`).set(as(keeper))).status).toBe(403);
    expect((await request(server()).post(`/api/v1/stocks/transferts/${id}/approuver`).set(as(manager))).body.data.status).toBe("APPROVED");

    const shipped = await request(server()).post(`/api/v1/stocks/transferts/${id}/expedier`).set(as(keeper));
    expect(shipped.status).toBe(200);
    expect(shipped.body.data.status).toBe("IN_TRANSIT");
    expect((await levelOf(stock.warehouseA.id, stock.productA.id, batches.L1!)).onHand).toBe(80);
    expect((await levelOf(stock.warehouseB.id, stock.productA.id, batches.L1!)).onHand).toBe(0);
    expect((await request(server()).post(`/api/v1/stocks/transferts/${id}/annuler`).set(as(keeper)).send({ reason: "trop tard" })).status).toBe(409);

    const itemId = shipped.body.data.items[0].id as string;
    const received = await request(server()).post(`/api/v1/stocks/transferts/${id}/recevoir`).set(as(keeper)).send({ items: [{ itemId, receivedQuantity: "18" }] });
    expect(received.status).toBe(200);
    expect(received.body.data.status).toBe("RECEIVED");
    expect(received.body.data.discrepancies).toEqual([{ itemId, product: "Amoxicilline 500 mg", batchNumber: "L1", shipped: "20.000", received: "18.000", missing: "2.000" }]);
    expect((await levelOf(stock.warehouseB.id, stock.productA.id, batches.L1!)).onHand).toBe(18);

    const movements = await prisma.inventoryTransaction.findMany({ where: { referenceId: id }, orderBy: { createdAt: "asc" } });
    expect(movements.map((m) => [m.transactionType, Number(m.quantity), m.warehouseId])).toEqual([
      ["TRANSFER_OUT", -20, stock.warehouseA.id],
      ["TRANSFER_IN", 18, stock.warehouseB.id],
    ]);
    const audit = await prisma.auditLog.findFirst({ where: { entityId: id, action: "STOCK_MOVE", summary: { contains: "reçu" } } });
    expect(audit?.summary).toContain("1 écart(s)");
    expect(JSON.stringify(audit?.after)).toContain('"missing":"2.000"');

    const detail = await request(server()).get(`/api/v1/stocks/transferts/${id}`).set(as(rep));
    expect(detail.body.data.notes).toContain("Écart de réception");
  });

  // ---------------------------------------------------------------------------
  // Ajustements
  // ---------------------------------------------------------------------------

  it("approuve immédiatement un ajustement sous le seuil et applique le mouvement", async () => {
    const response = await request(server())
      .post("/api/v1/stocks/ajustements")
      .set(as(keeper))
      .send({ warehouseId: stock.warehouseB.id, reasonCode: "DAMAGE", reason: "deux boîtes écrasées", items: [{ productId: stock.productB.id, batchId: batches.B1, quantityAfter: "18" }] });
    expect(response.status).toBe(201);
    expect(response.body.data).toMatchObject({ status: "APPROVED", totalValue: "100.00", approvedById: fixture.storekeeper.id });
    expect(response.body.data.number).toMatch(/^AJU-/);
    expect(response.body.data.items[0]).toMatchObject({ quantityBefore: "20.000", quantityAfter: "18.000", difference: "-2.000" });
    expect((await levelOf(stock.warehouseB.id, stock.productB.id, batches.B1!)).onHand).toBe(18);
    const movement = await prisma.inventoryTransaction.findFirst({ where: { referenceId: response.body.data.id } });
    expect(movement?.transactionType).toBe("ADJUSTMENT");
    expect(Number(movement?.quantity)).toBe(-2);
    expect(movement?.reason).toContain("DAMAGE");
    const audit = await prisma.auditLog.findFirst({ where: { entityId: response.body.data.id, action: "STOCK_ADJUST" } });
    expect(audit).toBeTruthy();
  });

  it("met en attente un ajustement au-dessus du seuil, notifie, refuse l'auto-approbation, applique à l'approbation", async () => {
    const pending = await request(server())
      .post("/api/v1/stocks/ajustements")
      .set(as(keeper))
      .send({ warehouseId: stock.warehouseA.id, reasonCode: "COUNT_DIFFERENCE", reason: "recomptage du rayon A", items: [{ productId: stock.productA.id, batchId: batches.L1, locationId: stock.locationA1.id, quantityAfter: "2080" }] });
    expect(pending.status).toBe(201);
    expect(pending.body.data.status).toBe("PENDING_APPROVAL");
    expect(pending.body.data.totalValue).toBe("200000.00");
    const id = pending.body.data.id as string;
    expect((await levelOf(stock.warehouseA.id, stock.productA.id, batches.L1!)).onHand).toBe(80);

    const notification = await prisma.notification.findFirst({ where: { tenantId: fixture.tenantId, type: "APPROVAL_PENDING", entityId: id, userId: fixture.manager.id } });
    expect(notification?.title).toContain(pending.body.data.number);
    expect(await prisma.notification.count({ where: { type: "APPROVAL_PENDING", entityId: id, userId: fixture.storekeeper.id } })).toBe(0);

    expect((await request(server()).post(`/api/v1/stocks/ajustements/${id}/approuver`).set(as(keeper))).status).toBe(403);

    const own = await request(server())
      .post("/api/v1/stocks/ajustements")
      .set(as(manager))
      .send({ warehouseId: stock.warehouseA.id, reasonCode: "DATA_ERROR", reason: "erreur de saisie", items: [{ productId: stock.productA.id, batchId: batches.L2, quantityAfter: "3000" }] });
    expect(own.body.data.status).toBe("PENDING_APPROVAL");
    const self = await request(server()).post(`/api/v1/stocks/ajustements/${own.body.data.id}/approuver`).set(as(manager));
    expect(self.status).toBe(409);
    expect(self.body.error.messageKey).toBe("errors.selfApproval");
    const rejected = await request(server()).post(`/api/v1/stocks/ajustements/${own.body.data.id}/rejeter`).set(as(manager)).send({ reason: "chiffre improbable" });
    expect(rejected.body.data.status).toBe("REJECTED");
    expect((await request(server()).post(`/api/v1/stocks/ajustements/${own.body.data.id}/approuver`).set(as(admin))).status).toBe(409);

    const approved = await request(server()).post(`/api/v1/stocks/ajustements/${id}/approuver`).set(as(manager));
    expect(approved.status).toBe(200);
    expect(approved.body.data).toMatchObject({ status: "APPROVED", approvedById: fixture.manager.id });
    expect((await levelOf(stock.warehouseA.id, stock.productA.id, batches.L1!)).onHand).toBe(2080);
    await expect(prisma.$executeRawUnsafe(`UPDATE stock_adjustments SET reason = 'autre' WHERE id = '${id}'`)).rejects.toThrow(/final/);
  });

  it("refuse un ajustement à un commercial (403) et sans motif (400)", async () => {
    const forbidden = await request(server())
      .post("/api/v1/stocks/ajustements")
      .set(as(rep))
      .send({ warehouseId: stock.warehouseB.id, reasonCode: "OTHER", reason: "je voudrais", items: [{ productId: stock.productB.id, batchId: batches.B1, quantityAfter: "0" }] });
    expect(forbidden.status).toBe(403);
    const noReason = await request(server()).post("/api/v1/stocks/ajustements").set(as(keeper)).send({ warehouseId: stock.warehouseB.id, reasonCode: "OTHER", reason: "", items: [{ productId: stock.productB.id, quantityAfter: "0" }] });
    expect(noReason.status).toBe(400);
    expect(noReason.body.error.details.map((d: { path: string }) => d.path)).toContain("body.reason");
  });

  // ---------------------------------------------------------------------------
  // Inventaire
  // ---------------------------------------------------------------------------

  it("inventaire : lignes préremplies, comptage, clôture, approbation avec ajustement lié", async () => {
    const created = await request(server()).post("/api/v1/stocks/inventaires").set(as(keeper)).send({ warehouseId: stock.warehouseB.id });
    expect(created.status).toBe(201);
    expect(created.body.data.number).toMatch(/^INV-/);
    expect(created.body.data.status).toBe("IN_PROGRESS");
    const items = created.body.data.items as Array<{ id: string; batchId: string; expectedQuantity: string }>;
    expect(items.map((i) => [i.batchId, i.expectedQuantity]).sort()).toEqual([[batches.B1, "18.000"], [batches.L1, "18.000"]].sort());
    const id = created.body.data.id as string;

    expect((await request(server()).post(`/api/v1/stocks/inventaires/${id}/cloturer`).set(as(keeper))).status).toBe(409);
    const entries = items.map((i) => ({ itemId: i.id, countedQuantity: i.batchId === batches.B1 ? "15" : i.expectedQuantity }));
    const counted = await request(server()).post(`/api/v1/stocks/inventaires/${id}/comptages`).set(as(keeper)).send({ entries });
    expect(counted.status).toBe(200);
    expect(counted.body.data.discrepancyCount).toBe(1);
    const closed = await request(server()).post(`/api/v1/stocks/inventaires/${id}/cloturer`).set(as(keeper));
    expect(closed.body.data.status).toBe("PENDING_APPROVAL");
    expect((await request(server()).post(`/api/v1/stocks/inventaires/${id}/approuver`).set(as(keeper))).status).toBe(403);

    const approved = await request(server()).post(`/api/v1/stocks/inventaires/${id}/approuver`).set(as(manager));
    expect(approved.status).toBe(200);
    expect(approved.body.data.status).toBe("APPROVED");
    expect(approved.body.data.adjustmentId).toBeTruthy();
    const adjustment = await request(server()).get(`/api/v1/stocks/ajustements/${approved.body.data.adjustmentId}`).set(as(rep));
    expect(adjustment.body.data).toMatchObject({ status: "APPROVED", reasonCode: "COUNT_DIFFERENCE" });
    expect(adjustment.body.data.items).toHaveLength(1);
    expect(adjustment.body.data.items[0]).toMatchObject({ batchId: batches.B1, quantityBefore: "18.000", quantityAfter: "15.000", difference: "-3.000" });
    expect((await levelOf(stock.warehouseB.id, stock.productB.id, batches.B1!)).onHand).toBe(15);
    const movement = await prisma.inventoryTransaction.findFirst({ where: { referenceId: approved.body.data.adjustmentId } });
    expect(movement?.transactionType).toBe("INVENTORY_COUNT");
    expect(Number(movement?.quantity)).toBe(-3);

    const clean = await request(server()).post("/api/v1/stocks/inventaires").set(as(keeper)).send({ warehouseId: stock.warehouseB.id, productIds: [stock.productB.id] });
    const cleanItems = clean.body.data.items as Array<{ id: string; expectedQuantity: string }>;
    await request(server()).post(`/api/v1/stocks/inventaires/${clean.body.data.id}/comptages`).set(as(keeper)).send({ entries: cleanItems.map((i) => ({ itemId: i.id, countedQuantity: i.expectedQuantity })) });
    await request(server()).post(`/api/v1/stocks/inventaires/${clean.body.data.id}/cloturer`).set(as(keeper));
    const noDiff = await request(server()).post(`/api/v1/stocks/inventaires/${clean.body.data.id}/approuver`).set(as(manager));
    expect(noDiff.body.data.status).toBe("APPROVED");
    expect(noDiff.body.data.adjustmentId).toBeNull();
  });

  // ---------------------------------------------------------------------------
  // Lots
  // ---------------------------------------------------------------------------

  it("lots : transition invalide refusée, blocage motivé, libération signée, destruction sort le stock", async () => {
    const setStatus = (token: string, id: string, body: object) => request(server()).post(`/api/v1/stocks/lots/${id}/statut`).set(as(token)).send(body);

    const invalid = await setStatus(manager, batches.L2!, { status: "QUALITY_CONTROL" });
    expect(invalid.status).toBe(409);
    expect(invalid.body.error.messageKey).toBe("errors.invalidBatchTransition");

    const noReason = await setStatus(manager, batches.L2!, { status: "BLOCKED" });
    expect(noReason.status).toBe(409);
    expect(noReason.body.error.messageKey).toBe("errors.batchReasonRequired");
    await expect(prisma.$executeRawUnsafe(`UPDATE inventory_batches SET status = 'BLOCKED', status_reason = NULL WHERE id = '${batches.L2}'`)).rejects.toThrow(/inventory_batches_block_has_reason/);
    await expect(prisma.$executeRawUnsafe(`UPDATE inventory_batches SET released_at = NULL WHERE id = '${batches.L2}'`)).rejects.toThrow(/inventory_batches_release_is_signed/);

    expect((await setStatus(keeper, batches.L2!, { status: "BLOCKED", reason: "suspicion" })).status).toBe(403);
    const blocked = await setStatus(manager, batches.L2!, { status: "BLOCKED", reason: "étiquetage douteux" });
    expect(blocked.status).toBe(200);
    expect(blocked.body.data).toMatchObject({ status: "BLOCKED", statusReason: "étiquetage douteux" });
    const fefo = await request(server()).post("/api/v1/stocks/fefo/simuler").set(as(rep)).send({ warehouseId: stock.warehouseA.id, productId: stock.productA.id, quantity: "10" });
    expect(fefo.body.data.allocations[0].batchNumber).toBe("L1");

    expect((await setStatus(keeper, batches.L2!, { status: "RELEASED" })).status).toBe(403);
    const released = await setStatus(manager, batches.L2!, { status: "RELEASED", notes: "contrôle visuel conforme" });
    expect(released.status).toBe(200);
    const row = await prisma.inventoryBatch.findUnique({ where: { id: batches.L2 } });
    expect(row?.status).toBe("RELEASED");
    expect(row?.releasedById).toBe(fixture.manager.id);
    expect(row?.releasedAt).toBeTruthy();
    expect(await prisma.auditLog.count({ where: { entityId: batches.L2, action: "STATUS_CHANGE" } })).toBe(2);

    expect((await setStatus(manager, batches.SHORT!, { status: "BLOCKED", reason: "à détruire" })).status).toBe(200);
    const destroyed = await setStatus(keeper, batches.SHORT!, { status: "DESTROYED", reason: "incinération" });
    expect(destroyed.status).toBe(200);
    expect(destroyed.body.data.quantityOnHand).toBe("0.000");
    const destruction = await prisma.inventoryTransaction.findFirst({ where: { batchId: batches.SHORT, transactionType: "DESTRUCTION" } });
    expect(Number(destruction?.quantity)).toBe(-10);
    expect((await setStatus(manager, batches.SHORT!, { status: "RELEASED" })).status).toBe(409);

    expect((await request(server()).get("/api/v1/stocks/lots").set(as(rep))).status).toBe(403);
    const list = await request(server()).get("/api/v1/stocks/lots").set(as(manager)).query({ productId: stock.productA.id, status: "RELEASED", inStockOnly: true });
    expect(list.status).toBe(200);
    expect(list.body.data.map((b: { batchNumber: string }) => b.batchNumber).sort()).toEqual(["L1", "L2"]);
    const detail = await request(server()).get(`/api/v1/stocks/lots/${batches.L1}`).set(as(manager));
    expect(detail.body.data.levels.length).toBeGreaterThanOrEqual(2);
    expect(detail.body.data.movements.length).toBeGreaterThan(0);
  });

  // ---------------------------------------------------------------------------
  // Expiration
  // ---------------------------------------------------------------------------

  it("passe d'expiration : lot périmé → EXPIRED, alertes dédoublonnées, stock faible et rupture", async () => {
    batches.E1 = await seedBatchWithStock({ tenantId: fixture.tenantId, productId: stock.productA.id, warehouseId: stock.warehouseA.id, batchNumber: "E1", expiresAt: dateIn(-2), quantity: "5" });
    expect((await request(server()).post("/api/v1/stocks/expiration/rafraichir").set(as(keeper))).status).toBe(403);

    const first = await request(server()).post("/api/v1/stocks/expiration/rafraichir").set(as(manager));
    expect(first.status).toBe(200);
    expect(first.body.data.expiredMarked).toBe(1);
    expect(first.body.data.notifications.expired).toBeGreaterThanOrEqual(1);
    expect(first.body.data.notifications.outOfStock).toBe(1);
    expect(first.body.data.notifications.lowStock).toBeGreaterThanOrEqual(1);

    const e1 = await prisma.inventoryBatch.findUnique({ where: { id: batches.E1 } });
    expect(e1?.status).toBe("EXPIRED");
    expect((await levelOf(stock.warehouseA.id, stock.productA.id, batches.E1!)).onHand).toBe(5);
    expect(await prisma.auditLog.count({ where: { entityId: batches.E1, action: "STATUS_CHANGE" } })).toBe(1);

    const forManager = await prisma.notification.findMany({ where: { tenantId: fixture.tenantId, type: "EXPIRED", entityId: batches.E1, userId: fixture.manager.id } });
    expect(forManager).toHaveLength(1);
    expect(await prisma.notification.count({ where: { type: "OUT_OF_STOCK", entityId: stock.productC.id, userId: fixture.manager.id } })).toBe(1);
    expect(await prisma.notification.count({ where: { type: "LOW_STOCK", entityId: stock.productB.id, userId: fixture.manager.id } })).toBe(1);

    const second = await request(server()).post("/api/v1/stocks/expiration/rafraichir").set(as(manager));
    expect(second.body.data.expiredMarked).toBe(0);
    expect(second.body.data.notifications).toEqual({ expired: 0, expiring: 0, lowStock: 0, outOfStock: 0 });
    expect(await prisma.notification.count({ where: { type: "EXPIRED", entityId: batches.E1, userId: fixture.manager.id } })).toBe(1);

    expect((await request(server()).get("/api/v1/stocks/expiration").set(as(rep))).status).toBe(403);
    const dashboard = await request(server()).get("/api/v1/stocks/expiration").set(as(manager));
    expect(dashboard.status).toBe(200);
    expect(dashboard.body.data.expired.items.map((i: { batchNumber: string }) => i.batchNumber).sort()).toEqual(["E1", "GONE"]);
    expect(dashboard.body.data.expired.quantity).toBe("12.000");
    expect(dashboard.body.data.within30.items.map((i: { batchNumber: string }) => i.batchNumber).sort()).toEqual(["L2", "QUAR"]);
    expect(dashboard.body.data.within60.items.map((i: { batchNumber: string }) => i.batchNumber).sort()).toEqual(["BLOCKED", "L1", "L1"]);
    const filtered = await request(server()).get("/api/v1/stocks/expiration").set(as(manager)).query({ warehouseId: stock.warehouseB.id });
    expect(filtered.body.data.within60.items).toHaveLength(1);
  });

  // ---------------------------------------------------------------------------
  // Journal, export, tableau de bord
  // ---------------------------------------------------------------------------

  it("expose le journal filtrable, l'export et le bloc stock du tableau de bord", async () => {
    const journal = await request(server()).get("/api/v1/stocks/mouvements").set(as(rep)).query({ batchId: batches.L1, transactionType: "TRANSFER_OUT" });
    expect(journal.status).toBe(200);
    expect(journal.body.meta.total).toBe(1);
    expect(journal.body.data[0]).toMatchObject({ transactionType: "TRANSFER_OUT", quantity: "-20.000", balanceAfter: "80.000", batch: { batchNumber: "L1" } });
    const byDate = await request(server()).get("/api/v1/stocks/mouvements").set(as(rep)).query({ from: dateIn(1) });
    expect(byDate.body.meta.total).toBe(0);
    expect((await request(server()).get("/api/v1/stocks/mouvements/export").set(as(rep)).query({ format: "csv" })).status).toBe(403);
    const csv = await request(server()).get("/api/v1/stocks/mouvements/export").set(as(manager)).query({ format: "csv", productId: stock.productA.id });
    expect(csv.status).toBe(200);
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.text).toContain("OPENING_STOCK");
    expect(await prisma.auditLog.count({ where: { tenantId: fixture.tenantId, action: "EXPORT", module: "stock" } })).toBe(1);

    const low = await request(server()).get("/api/v1/stocks").set(as(rep)).query({ lowOnly: true });
    expect(low.body.data.map((r: { productId: string; level: string }) => [r.productId, r.level])).toContainEqual([stock.productB.id, "LOW"]);

    const dashboard = await request(server()).get("/api/v1/dashboard").set(as(manager));
    expect(dashboard.status).toBe(200);
    expect(dashboard.body.data.stock).toMatchObject({ productCount: 2, lowStock: 1, outOfStock: 1, expired: 2, expiring30: 2, expiring60: 4, expiring90: 4, slowMoving: 0 });
    expect(Number(dashboard.body.data.stock.totalValue)).toBeGreaterThan(200000);
    expect(dashboard.body.data.operations.activeTransfers).toBe(2);
  });
});
