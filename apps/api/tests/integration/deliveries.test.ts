import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import { prisma, transaction } from "../../src/core/db.js";
import { FleetService } from "../../src/modules/deliveries/fleet.service.js";
import { StockService } from "../../src/modules/stock/stock.service.js";
import { closeTestApp, hasDatabase, seedTestCompany, testApp, tokenFor, type TestFixture } from "../fixtures/company.js";
import { dateIn, seedBatchWithStock, seedStockFixture, type StockFixture } from "../fixtures/stock.js";

const describeDb = hasDatabase ? describe : describe.skip;

/** Un PNG minimal : la signature suffit à `storeUpload`, qui lit les premiers octets. */
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 0)]);

describeDb("livraisons : chauffeurs, véhicules, bons de livraison, expédition, preuve, échec, QR", () => {
  let app: INestApplication;
  let fixture: TestFixture;
  let stock: StockFixture;
  let stockService: StockService;
  let admin: string;
  let logistics: string;
  let keeper: string;
  let rep: string;
  let driverToken: string;
  const server = () => app.getHttpServer();
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  const batches: Record<string, string> = {};
  let customerId: string;
  let addressId: string;
  let orderId: string;
  let itemA: string;
  let itemB: string;
  const allocations: Record<string, string> = {};
  let driverId: string;
  let vehicleId: string;
  let deliveryId: string;

  const levelOf = async (productId: string, batchId: string, locationId: string | null) => {
    const row = await prisma.stockLevel.findFirst({ where: { warehouseId: stock.warehouseA.id, productId, batchId, locationId }, select: { quantityOnHand: true, quantityReserved: true } });
    return { onHand: Number(row?.quantityOnHand ?? 0), reserved: Number(row?.quantityReserved ?? 0) };
  };
  const allocationOf = (id: string) => prisma.salesOrderAllocation.findUniqueOrThrow({ where: { id }, select: { status: true, deliveredQuantity: true, quantity: true } });
  const orderState = async () => {
    const order = await prisma.salesOrder.findUniqueOrThrow({ where: { id: orderId }, select: { status: true, items: { select: { id: true, deliveredQuantity: true } } } });
    return { status: order.status, delivered: Object.fromEntries(order.items.map((i) => [i.id, Number(i.deliveredQuantity)])) };
  };

  /** Une commande RESERVED : lignes, allocations, et la réservation posée dans le stock par `StockService.reserve`. */
  async function seedReservedOrder(number: string, lines: Array<{ productId: string; quantity: string; allocations: Array<{ key: string; batchId: string; locationId: string | null; quantity: string }> }>) {
    const order = await prisma.salesOrder.create({
      data: { companyId: fixture.companyId, customerId, warehouseId: stock.warehouseA.id, deliveryAddressId: addressId, number, status: "RESERVED", reservedAt: new Date(), items: { create: lines.map((l) => ({ productId: l.productId, quantity: l.quantity, reservedQuantity: l.quantity, unitPrice: "150.00", lineTotal: "0.00" })) } },
      select: { id: true, items: { select: { id: true, productId: true } } },
    });
    for (const line of lines) {
      const item = order.items.find((i) => i.productId === line.productId)!;
      for (const allocation of line.allocations) {
        const created = await prisma.salesOrderAllocation.create({ data: { orderItemId: item.id, batchId: allocation.batchId, locationId: allocation.locationId, quantity: allocation.quantity, unitCost: "100.00", status: "RESERVED" }, select: { id: true } });
        allocations[allocation.key] = created.id;
        await transaction((tx) => stockService.reserve(tx, { companyId: fixture.companyId, userId: fixture.admin.id, warehouseId: stock.warehouseA.id, productId: line.productId, batchId: allocation.batchId, locationId: allocation.locationId, quantity: allocation.quantity, referenceType: "SALES_ORDER", referenceId: order.id, referenceNumber: number }));
      }
    }
    return order;
  }

  beforeAll(async () => {
    app = await testApp();
    fixture = await seedTestCompany();
    stock = await seedStockFixture(fixture.companyId);
    stockService = app.get(StockService);
    admin = await tokenFor(app, fixture.admin.email);
    logistics = await tokenFor(app, fixture.logistics.email);
    keeper = await tokenFor(app, fixture.storekeeper.email);
    rep = await tokenFor(app, fixture.salesRep.email);
    driverToken = await tokenFor(app, fixture.driver.email);

    // Lots libérés en stock dans l'entrepôt A : L1 sur l'emplacement A-01-01, L2 sans emplacement, B1 pour le produit B.
    batches.L1 = await seedBatchWithStock({ companyId: fixture.companyId, productId: stock.productA.id, warehouseId: stock.warehouseA.id, batchNumber: "L1", expiresAt: dateIn(120), quantity: "100" });
    await prisma.stockLevel.updateMany({ where: { batchId: batches.L1 }, data: { locationId: stock.locationA1.id } });
    batches.L2 = await seedBatchWithStock({ companyId: fixture.companyId, productId: stock.productA.id, warehouseId: stock.warehouseA.id, batchNumber: "L2", expiresAt: dateIn(60), quantity: "50" });
    batches.B1 = await seedBatchWithStock({ companyId: fixture.companyId, productId: stock.productB.id, warehouseId: stock.warehouseA.id, batchNumber: "B1", expiresAt: dateIn(200), quantity: "20", unitCost: "50.00" });

    const customer = await prisma.customer.create({ data: { companyId: fixture.companyId, code: "MED-CLI-2026-000001", name: "Pharmacie du Centre", phone: "+235 66 00 00 01", address: "Avenue Charles de Gaulle", city: "N'Djamena" }, select: { id: true } });
    customerId = customer.id;
    const address = await prisma.customerAddress.create({ data: { customerId, label: "Officine", address: "Rue 3020, quartier Moursal", city: "N'Djamena", country: "Tchad", phone: "+235 66 00 00 02", contactName: "Dr Mahamat", latitude: "12.104200", longitude: "15.044400", isDefault: true }, select: { id: true } });
    addressId = address.id;

    const order = await seedReservedOrder("MED-CMD-2026-000001", [
      { productId: stock.productA.id, quantity: "40", allocations: [{ key: "A-L2", batchId: batches.L2!, locationId: null, quantity: "20" }, { key: "A-L1", batchId: batches.L1!, locationId: stock.locationA1.id, quantity: "20" }] },
      { productId: stock.productB.id, quantity: "10", allocations: [{ key: "B-B1", batchId: batches.B1!, locationId: null, quantity: "10" }] },
    ]);
    orderId = order.id;
    itemA = order.items.find((i) => i.productId === stock.productA.id)!.id;
    itemB = order.items.find((i) => i.productId === stock.productB.id)!.id;
  });
  afterAll(closeTestApp);

  // ---------------------------------------------------------------------------
  // Chauffeurs et véhicules
  // ---------------------------------------------------------------------------

  it("crée un chauffeur lié à un compte DRIVER et un véhicule ; refuse un doublon d'immatriculation et un commercial", async () => {
    const forbidden = await request(server()).post("/api/v1/logistique/chauffeurs").set(as(rep)).send({ name: "Intrus" });
    expect(forbidden.status).toBe(403);

    const accounts = await request(server()).get("/api/v1/logistique/chauffeurs/comptes").set(as(logistics));
    expect(accounts.status).toBe(200);
    expect(accounts.body.data.map((u: { id: string }) => u.id)).toEqual([fixture.driver.id]);

    const wrongRole = await request(server()).post("/api/v1/logistique/chauffeurs").set(as(logistics)).send({ name: "Mauvais compte", userId: fixture.salesRep.id });
    expect(wrongRole.status).toBe(409);
    expect(wrongRole.body.error.messageKey).toBe("errors.driverAccountRole");

    const driver = await request(server()).post("/api/v1/logistique/chauffeurs").set(as(logistics)).send({ name: "Abakar Chauffeur", phone: "+235 66 11 22 33", licenseNumber: "TD-12345", licenseExpiresAt: dateIn(10), userId: fixture.driver.id });
    expect(driver.status).toBe(201);
    expect(driver.body.data).toMatchObject({ name: "Abakar Chauffeur", status: "ACTIVE", licenseState: "EXPIRING", licenseDaysLeft: 10, userId: fixture.driver.id });
    driverId = driver.body.data.id;

    const vehicle = await request(server()).post("/api/v1/logistique/vehicules").set(as(logistics)).send({ plateNumber: "td-1234-ab", model: "Toyota Hiace", capacityKg: "1200.00", refrigerated: true, insuranceExpiresAt: dateIn(5), inspectionExpiresAt: dateIn(200) });
    expect(vehicle.status).toBe(201);
    expect(vehicle.body.data).toMatchObject({ plateNumber: "TD-1234-AB", refrigerated: true, insuranceState: "EXPIRING", inspectionState: "OK", capacityKg: "1200" });
    vehicleId = vehicle.body.data.id;

    const duplicate = await request(server()).post("/api/v1/logistique/vehicules").set(as(logistics)).send({ plateNumber: "TD-1234-AB" });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe("DUPLICATE");

    const updated = await request(server()).patch(`/api/v1/logistique/vehicules/${vehicleId}`).set(as(keeper)).send({ status: "MAINTENANCE" });
    expect(updated.status).toBe(200);
    expect(updated.body.data.status).toBe("MAINTENANCE");
    const list = await request(server()).get("/api/v1/logistique/vehicules").set(as(driverToken)).query({ status: "MAINTENANCE" });
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(1);
    expect(await prisma.auditLog.count({ where: { companyId: fixture.companyId, module: "deliveries", entityType: { in: ["driver", "vehicle"] } } })).toBe(3);
  });

  it("alerte sous 30 jours pour un permis et une assurance, une fois par jour seulement", async () => {
    const fleet = app.get(FleetService);
    const first = await fleet.expiryAlerts(fixture.companyId);
    expect(first).toMatchObject({ drivers: 1, vehicles: 1 });
    const mine = await prisma.notification.findMany({ where: { companyId: fixture.companyId, userId: fixture.logistics.id, type: "SYSTEM" }, orderBy: { title: "asc" } });
    expect(mine.map((n) => n.title)).toEqual(["Chauffeur Abakar Chauffeur : permis expire dans 10 jour(s)", "Véhicule TD-1234-AB : assurance expire dans 5 jour(s)"]);
    expect(mine.map((n) => n.severity)).toEqual(["warning", "critical"]);
    expect(await prisma.notification.count({ where: { companyId: fixture.companyId, userId: fixture.salesRep.id, type: "SYSTEM" } })).toBe(0);

    const second = await fleet.expiryAlerts(fixture.companyId);
    expect(second.notified).toBe(0);
    expect(await prisma.notification.count({ where: { companyId: fixture.companyId, userId: fixture.logistics.id, type: "SYSTEM" } })).toBe(2);
  });

  // ---------------------------------------------------------------------------
  // Création depuis une commande réservée
  // ---------------------------------------------------------------------------

  it("crée une livraison partielle depuis la commande : le reste reste réservé ; l'annulation laisse tout réservé", async () => {
    expect((await request(server()).post(`/api/v1/livraisons/depuis-commande/${orderId}`).set(as(rep)).send({})).status).toBe(403);

    const tooMuch = await request(server()).post(`/api/v1/livraisons/depuis-commande/${orderId}`).set(as(logistics)).send({ items: [{ allocationId: allocations["A-L2"], quantity: "25" }] });
    expect(tooMuch.status).toBe(409);
    expect(tooMuch.body.error.messageKey).toBe("errors.deliveryQuantityExceedsReserved");

    const partial = await request(server()).post(`/api/v1/livraisons/depuis-commande/${orderId}`).set(as(logistics)).send({ items: [{ allocationId: allocations["A-L2"], quantity: "5" }] });
    expect(partial.status).toBe(201);
    expect(partial.body.data.number).toMatch(/^MED-BL-\d{4}-\d{6}$/);
    expect(partial.body.data.status).toBe("PREPARING");
    expect(partial.body.data.items).toHaveLength(1);
    expect(partial.body.data.items[0]).toMatchObject({ batchNumber: "L2", quantity: "5.000", locationCode: null });
    expect(partial.body.data.address).toMatchObject({ label: "Officine", address: "Rue 3020, quartier Moursal", latitude: "12.1042", contactName: "Dr Mahamat" });
    expect((await levelOf(stock.productA.id, batches.L2!, null)).reserved).toBe(20);

    // Ce qu'une livraison en préparation réclame n'est plus proposé une seconde fois.
    const next = await request(server()).post(`/api/v1/livraisons/depuis-commande/${orderId}`).set(as(logistics)).send({});
    expect(next.status).toBe(201);
    expect(next.body.data.items.map((i: { batchNumber: string; quantity: string }) => [i.batchNumber, i.quantity])).toEqual([["L1", "20.000"], ["L2", "15.000"], ["B1", "10.000"]]);
    for (const id of [partial.body.data.id, next.body.data.id]) {
      const cancelled = await request(server()).post(`/api/v1/livraisons/${id}/annuler`).set(as(logistics)).send({ reason: "regroupement des livraisons" });
      expect(cancelled.status).toBe(200);
      expect(cancelled.body.data.status).toBe("CANCELLED");
    }
    expect((await allocationOf(allocations["A-L2"]!)).status).toBe("RESERVED");
    expect((await levelOf(stock.productA.id, batches.L2!, null)).reserved).toBe(20);
  });

  it("crée la livraison complète : lignes = allocations réservées, adresse figée, audit", async () => {
    const created = await request(server()).post(`/api/v1/livraisons/depuis-commande/${orderId}`).set(as(logistics)).send({ plannedAt: dateIn(0), notes: "livrer avant midi" });
    expect(created.status).toBe(201);
    deliveryId = created.body.data.id;
    expect(created.body.data.items.map((i: { batchNumber: string; quantity: string; locationCode: string | null }) => [i.batchNumber, i.quantity, i.locationCode])).toEqual([["L1", "20.000", "A-01-01"], ["L2", "20.000", null], ["B1", "10.000", null]]);
    expect(created.body.data.totalQuantity).toBe("50.000");
    expect(created.body.data.preparedById).toBe(fixture.logistics.id);
    expect(created.body.data.qrToken).toMatch(/^[0-9a-f-]{36}$/);
    const audit = await prisma.auditLog.findFirst({ where: { entityId: deliveryId, action: "CREATE", module: "deliveries" } });
    expect(audit?.summary).toContain("3 ligne(s)");

    const empty = await request(server()).post(`/api/v1/livraisons/depuis-commande/${orderId}`).set(as(logistics)).send({});
    expect(empty.status).toBe(409);
    expect(empty.body.error.messageKey).toBe("errors.deliveryNothingToDeliver");
  });

  // ---------------------------------------------------------------------------
  // Affectation, préparation, expédition
  // ---------------------------------------------------------------------------

  it("affecte chauffeur et véhicule (véhicule en maintenance refusé) puis valide la préparation", async () => {
    const busy = await request(server()).post(`/api/v1/livraisons/${deliveryId}/affecter`).set(as(logistics)).send({ driverId, vehicleId });
    expect(busy.status).toBe(409);
    expect(busy.body.error.messageKey).toBe("errors.vehicleUnavailable");
    await request(server()).patch(`/api/v1/logistique/vehicules/${vehicleId}`).set(as(logistics)).send({ status: "ACTIVE" });

    const assigned = await request(server()).post(`/api/v1/livraisons/${deliveryId}/affecter`).set(as(logistics)).send({ driverId, vehicleId, routeName: "Tournée centre", routeOrder: 1 });
    expect(assigned.status).toBe(200);
    expect(assigned.body.data.driver).toMatchObject({ id: driverId, name: "Abakar Chauffeur" });
    expect(assigned.body.data.vehicle.plateNumber).toBe("TD-1234-AB");

    expect((await request(server()).post(`/api/v1/livraisons/${deliveryId}/expedier`).set(as(keeper))).status).toBe(409);
    const picking = await request(server()).get(`/api/v1/livraisons/${deliveryId}/liste-preparation`).set(as(keeper));
    expect(picking.status).toBe(200);
    expect(picking.body.data.kind).toBe("picking-list");
    expect(picking.body.data.verificationUrl).toContain("/verification/");

    const prepared = await request(server()).post(`/api/v1/livraisons/${deliveryId}/preparer`).set(as(keeper)).send({ packages: 2 });
    expect(prepared.status).toBe(200);
    expect(prepared.body.data.status).toBe("READY");
    expect(prepared.body.data.packages).toBe(2);
    expect(prepared.body.data.items.every((i: { pickedQuantity: string; quantity: string }) => i.pickedQuantity === i.quantity)).toBe(true);
  });

  it("refuse l'expédition si un lot n'est plus libéré, sans rien bouger", async () => {
    await prisma.inventoryBatch.update({ where: { id: batches.L2! }, data: { status: "BLOCKED", statusReason: "suspicion qualité" } });
    const refused = await request(server()).post(`/api/v1/livraisons/${deliveryId}/expedier`).set(as(keeper));
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe("BLOCKED_STOCK");
    expect(refused.body.error.messageKey).toBe("errors.batchNotReleased");
    expect(await prisma.inventoryTransaction.count({ where: { referenceId: deliveryId } })).toBe(0);
    expect(await levelOf(stock.productA.id, batches.L1!, stock.locationA1.id)).toEqual({ onHand: 100, reserved: 20 });
    expect((await allocationOf(allocations["A-L1"]!)).status).toBe("RESERVED");
    expect((await prisma.delivery.findUniqueOrThrow({ where: { id: deliveryId } })).status).toBe("READY");
    await prisma.inventoryBatch.update({ where: { id: batches.L2! }, data: { status: "RELEASED", statusReason: null } });
  });

  it("expédie : sorties SALE qui consomment la réservation, allocations DELIVERED ; annulation refusée ensuite", async () => {
    const shipped = await request(server()).post(`/api/v1/livraisons/${deliveryId}/expedier`).set(as(keeper));
    expect(shipped.status).toBe(200);
    expect(shipped.body.data.status).toBe("SHIPPED");
    expect(await levelOf(stock.productA.id, batches.L1!, stock.locationA1.id)).toEqual({ onHand: 80, reserved: 0 });
    expect(await levelOf(stock.productA.id, batches.L2!, null)).toEqual({ onHand: 30, reserved: 0 });
    expect(await levelOf(stock.productB.id, batches.B1!, null)).toEqual({ onHand: 10, reserved: 0 });
    const movements = await prisma.inventoryTransaction.findMany({ where: { referenceId: deliveryId, transactionType: "SALE" } });
    expect(movements).toHaveLength(3);
    expect(movements.every((m) => Number(m.quantity) < 0 && m.referenceType === "DELIVERY" && m.referenceNumber === shipped.body.data.number)).toBe(true);
    for (const key of ["A-L1", "A-L2", "B-B1"]) expect(await allocationOf(allocations[key]!)).toMatchObject({ status: "DELIVERED" });
    expect(Number((await allocationOf(allocations["A-L1"]!)).deliveredQuantity)).toBe(20);
    const audit = await prisma.auditLog.findFirst({ where: { entityId: deliveryId, action: "STOCK_MOVE" } });
    expect(audit?.summary).toContain("3 sortie(s)");

    const cancel = await request(server()).post(`/api/v1/livraisons/${deliveryId}/annuler`).set(as(logistics)).send({ reason: "trop tard" });
    expect(cancel.status).toBe(409);
    expect(cancel.body.error.messageKey).toBe("errors.deliveryAlreadyShipped");

    const transit = await request(server()).post(`/api/v1/livraisons/${deliveryId}/en-transit`).set(as(driverToken));
    expect(transit.status).toBe(200);
    expect(transit.body.data.status).toBe("IN_TRANSIT");
  });

  // ---------------------------------------------------------------------------
  // Tournée du chauffeur, vérification publique
  // ---------------------------------------------------------------------------

  it("le chauffeur ne voit que sa tournée ; la vérification par QR est publique et sans prix", async () => {
    const other = await seedReservedOrder("MED-CMD-2026-000002", [{ productId: stock.productB.id, quantity: "4", allocations: [{ key: "O-B1", batchId: batches.B1!, locationId: null, quantity: "4" }] }]);
    const unassigned = await request(server()).post(`/api/v1/livraisons/depuis-commande/${other.id}`).set(as(logistics)).send({});
    expect(unassigned.status).toBe(201);

    const all = await request(server()).get("/api/v1/livraisons").set(as(logistics));
    expect(all.body.meta.total).toBe(4);
    const mine = await request(server()).get("/api/v1/livraisons").set(as(driverToken));
    expect(mine.body.meta.total).toBe(1);
    expect(mine.body.data[0].id).toBe(deliveryId);
    expect((await request(server()).get(`/api/v1/livraisons/${unassigned.body.data.id}`).set(as(driverToken))).status).toBe(404);

    const route = await request(server()).get("/api/v1/livraisons/tournee").set(as(driverToken)).query({ date: dateIn(0) });
    expect(route.status).toBe(200);
    expect(route.body.data.driver.id).toBe(driverId);
    expect(route.body.data.deliveries.map((d: { id: string }) => d.id)).toEqual([deliveryId]);
    const byDriver = await request(server()).get("/api/v1/livraisons/tournee").set(as(logistics)).query({ driverId });
    expect(byDriver.body.data.deliveries).toHaveLength(1);

    const delivery = await prisma.delivery.findUniqueOrThrow({ where: { id: deliveryId }, select: { qrToken: true, number: true } });
    const verified = await request(server()).get(`/api/v1/livraisons/verifier/${delivery.qrToken}`);
    expect(verified.status).toBe(200);
    expect(verified.body.data).toMatchObject({ number: delivery.number, customerName: "Pharmacie du Centre", status: "IN_TRANSIT", itemCount: 3 });
    expect(JSON.stringify(verified.body.data)).not.toMatch(/unitCost|unitPrice|total|batch/i);
    expect((await request(server()).get("/api/v1/livraisons/verifier/00000000-0000-7000-8000-000000000000")).status).toBe(404);

    const qr = await request(server()).get(`/api/v1/livraisons/${deliveryId}/qr.svg`).set(as(driverToken));
    expect(qr.status).toBe(200);
    expect(qr.headers["content-type"]).toContain("image/svg+xml");
    expect(String(qr.text || qr.body)).toContain("<svg");
  });

  // ---------------------------------------------------------------------------
  // Preuve de livraison
  // ---------------------------------------------------------------------------

  it("exige le nom du réceptionnaire (API et contrainte SQL), puis enregistre une livraison partielle avec preuve", async () => {
    const noName = await request(server()).post(`/api/v1/livraisons/${deliveryId}/livrer`).set(as(driverToken)).send({ podComment: "sans nom" });
    expect(noName.status).toBe(400);
    expect(noName.body.error.details.map((d: { path: string }) => d.path)).toContain("body.podRecipientName");
    await expect(prisma.$executeRawUnsafe(`UPDATE deliveries SET status = 'DELIVERED' WHERE id = '${deliveryId}'`)).rejects.toThrow(/deliveries_pod_required/);
    expect((await request(server()).post(`/api/v1/livraisons/${deliveryId}/livrer`).set(as(rep)).send({ podRecipientName: "Intrus" })).status).toBe(403);

    const items = (await prisma.deliveryItem.findMany({ where: { deliveryId }, select: { id: true, batchId: true } }));
    const l1 = items.find((i) => i.batchId === batches.L1)!;
    const delivered = await request(server())
      .post(`/api/v1/livraisons/${deliveryId}/livrer`)
      .set(as(driverToken))
      .field("podRecipientName", "Dr Mahamat")
      .field("podComment", "5 boîtes refusées (emballage abîmé)")
      .field("podLatitude", "12.104200")
      .field("podLongitude", "15.044400")
      .field("items", JSON.stringify([{ itemId: l1.id, deliveredQuantity: "15" }]))
      .attach("signature", PNG, "signature.png")
      .attach("photo", PNG, "photo.png");
    expect(delivered.status).toBe(200);
    expect(delivered.body.data.status).toBe("PARTIALLY_DELIVERED");
    expect(delivered.body.data.pod).toMatchObject({ recipientName: "Dr Mahamat", latitude: "12.1042", longitude: "15.0444" });
    expect(delivered.body.data.pod.signatureUrl).toMatch(/^\/api\/v1\/files\/deliveries\/[0-9a-f-]{36}\.png$/);
    expect(delivered.body.data.pod.photoUrl).toMatch(/\.png$/);
    expect(delivered.body.data.items.find((i: { batchNumber: string }) => i.batchNumber === "L1").deliveredQuantity).toBe("15.000");

    // Le non-livré revient en stock sur le même lot et le même emplacement, et redevient réservé pour la commande.
    expect(await levelOf(stock.productA.id, batches.L1!, stock.locationA1.id)).toEqual({ onHand: 85, reserved: 5 });
    const back = await prisma.inventoryTransaction.findFirst({ where: { referenceId: deliveryId, transactionType: "CUSTOMER_RETURN" } });
    expect(Number(back?.quantity)).toBe(5);
    expect(back?.batchId).toBe(batches.L1);
    expect(await allocationOf(allocations["A-L1"]!)).toMatchObject({ status: "RESERVED" });
    expect(Number((await allocationOf(allocations["A-L1"]!)).deliveredQuantity)).toBe(15);

    expect(await orderState()).toEqual({ status: "PARTIALLY_DELIVERED", delivered: { [itemA]: 35, [itemB]: 10 } });
    const audit = await prisma.auditLog.findFirst({ where: { entityId: deliveryId, action: "STATUS_CHANGE", summary: { contains: "partiellement livrée" } } });
    expect(audit?.summary).toContain("Dr Mahamat");
  });

  it("échec de livraison du reliquat : marchandise remise en stock, réservation rétablie ; puis livraison finale et commande DELIVERED", async () => {
    const rest = await request(server()).post(`/api/v1/livraisons/depuis-commande/${orderId}`).set(as(logistics)).send({});
    expect(rest.status).toBe(201);
    expect(rest.body.data.items.map((i: { batchNumber: string; quantity: string }) => [i.batchNumber, i.quantity])).toEqual([["L1", "5.000"]]);
    const restId = rest.body.data.id as string;
    await request(server()).post(`/api/v1/livraisons/${restId}/preparer`).set(as(keeper)).send({});
    expect((await request(server()).post(`/api/v1/livraisons/${restId}/expedier`).set(as(keeper))).status).toBe(200);
    expect(await levelOf(stock.productA.id, batches.L1!, stock.locationA1.id)).toEqual({ onHand: 80, reserved: 0 });

    expect((await request(server()).post(`/api/v1/livraisons/${restId}/echec`).set(as(logistics)).send({ reason: "" })).status).toBe(400);
    const failed = await request(server()).post(`/api/v1/livraisons/${restId}/echec`).set(as(logistics)).send({ reason: "client fermé" });
    expect(failed.status).toBe(200);
    expect(failed.body.data.status).toBe("FAILED");
    expect(failed.body.data.failedReason).toBe("client fermé");
    expect(await levelOf(stock.productA.id, batches.L1!, stock.locationA1.id)).toEqual({ onHand: 85, reserved: 5 });
    expect(await allocationOf(allocations["A-L1"]!)).toMatchObject({ status: "RESERVED" });
    expect(await orderState()).toEqual({ status: "PARTIALLY_DELIVERED", delivered: { [itemA]: 35, [itemB]: 10 } });
    await expect(prisma.$executeRawUnsafe(`UPDATE deliveries SET failed_reason = NULL WHERE id = '${restId}'`)).rejects.toThrow(/deliveries_failure_reasoned/);

    const again = await request(server()).post(`/api/v1/livraisons/depuis-commande/${orderId}`).set(as(logistics)).send({});
    expect(again.status).toBe(201);
    const againId = again.body.data.id as string;
    await request(server()).post(`/api/v1/livraisons/${againId}/preparer`).set(as(keeper)).send({});
    await request(server()).post(`/api/v1/livraisons/${againId}/expedier`).set(as(keeper));
    const done = await request(server()).post(`/api/v1/livraisons/${againId}/livrer`).set(as(logistics)).send({ podRecipientName: "Dr Mahamat" });
    expect(done.status).toBe(200);
    expect(done.body.data.status).toBe("DELIVERED");
    expect(await levelOf(stock.productA.id, batches.L1!, stock.locationA1.id)).toEqual({ onHand: 80, reserved: 0 });
    expect(await orderState()).toEqual({ status: "DELIVERED", delivered: { [itemA]: 40, [itemB]: 10 } });

    const filtered = await request(server()).get("/api/v1/livraisons").set(as(logistics)).query({ status: "FAILED", customerId });
    expect(filtered.body.data.map((d: { id: string }) => d.id)).toEqual([restId]);
    const dashboard = await request(server()).get("/api/v1/dashboard").set(as(admin));
    expect(dashboard.status).toBe(200);
    expect(dashboard.body.data.operations.pendingDeliveries).toBe(1);
  });
});
