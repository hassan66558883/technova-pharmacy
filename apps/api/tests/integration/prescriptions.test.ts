import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { nextDocumentNumber } from "../../src/core/numbering.js";
import { closeTestApp, hasDatabase, owner as prisma, seedTestCompany, testApp, tokenFor, type TestFixture } from "../fixtures/company.js";
import { dateIn, seedBatchWithStock } from "../fixtures/stock.js";

const describeDb = hasDatabase ? describe : describe.skip;

/**
 * Ordonnances : enregistrées par le pharmacien, lues au comptoir, délivrées en
 * plusieurs fois dans la quantité prescrite, figées dès la première délivrance,
 * inutilisables une fois expirées ou annulées.
 */
describeDb("ordonnances : enregistrement, délivrance partielle, verrou, annulation", () => {
  let app: INestApplication;
  let fixture: TestFixture;
  let pharmacist: string;
  let cashier: string;
  const server = () => app.getHttpServer();
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const ids: Record<string, string> = {};

  const sell = (token: string, body: Record<string, unknown>) =>
    request(server()).post("/api/v1/ventes").set(as(token)).send({ registerId: fixture.registerId, payments: [], ...body });

  beforeAll(async () => {
    fixture = await seedTestCompany();
    app = await testApp();
    pharmacist = await tokenFor(app, fixture.pharmacist.email);
    cashier = await tokenFor(app, fixture.cashier.email);
    const tenantId = fixture.tenantId;
    ids.amox = (await prisma.product.create({ data: { tenantId, code: await nextDocumentNumber(prisma, tenantId, "PRODUCT"), name: "Amoxicilline 1 g", salePrice: "2500.00", productType: "RX_MEDICINE", requiresPrescription: true }, select: { id: true } })).id;
    await seedBatchWithStock({ tenantId, productId: ids.amox, warehouseId: fixture.warehouseId, batchNumber: "A-1", expiresAt: dateIn(300), quantity: "50", unitCost: "1500.00" });
    ids.customer = (await prisma.customer.create({ data: { tenantId, code: "CLI-P-1", name: "Awa Mahamat", phone: "+23566000000" }, select: { id: true } })).id;
    const cash = await prisma.paymentMethod.findFirstOrThrow({ where: { tenantId, code: "ESPECES" }, select: { id: true } });
    ids.cash = cash.id;
    await request(server()).post("/api/v1/caisse/sessions").set(as(pharmacist)).send({ registerId: fixture.registerId, openingFloat: "0.00" });
  }, 120_000);

  afterAll(async () => {
    await closeTestApp();
  });

  it("le caissier lit mais n'enregistre pas ; le pharmacien enregistre, le patient vient du client", async () => {
    const body = {
      customerId: ids.customer,
      doctorName: "Dr Idriss",
      prescribedAt: dateIn(-1),
      validUntil: dateIn(30),
      items: [
        { productId: ids.amox, quantityPrescribed: "3", frequency: "1 gélule matin et soir", durationDays: 7 },
        { medicationName: "Sirop hors catalogue", quantityPrescribed: "1" },
      ],
    };
    const denied = await request(server()).post("/api/v1/ordonnances").set(as(cashier)).send(body);
    expect(denied.status).toBe(403);
    const created = await request(server()).post("/api/v1/ordonnances").set(as(pharmacist)).send(body);
    expect(created.status).toBe(201);
    const p = created.body.data;
    ids.rx = p.id;
    ids.rxLine = p.items[0].id;
    expect(p.number).toMatch(/^ORD-\d{4}-\d{6}$/);
    expect(p.patientName).toBe("Awa Mahamat");
    expect(p.items[0].medicationName).toBe("Amoxicilline 1 g");
    expect(p.dispensable).toBe(true);
    const listed = await request(server()).get("/api/v1/ordonnances").query({ dispensable: "true", q: "Awa" }).set(as(cashier));
    expect(listed.status).toBe(200);
    expect(listed.body.data.map((x: { id: string }) => x.id)).toContain(ids.rx);
  });

  it("refuse une validité antérieure à la prescription", async () => {
    const response = await request(server()).post("/api/v1/ordonnances").set(as(pharmacist)).send({ patientName: "Patient", doctorName: "Dr X", prescribedAt: dateIn(0), validUntil: dateIn(-2), items: [{ medicationName: "Test", quantityPrescribed: "1" }] });
    expect(response.status).toBe(400);
  });

  it("délivre en deux fois, et la vente reprend le client de l'ordonnance", async () => {
    const first = await sell(cashier, { prescriptionId: ids.rx, items: [{ productId: ids.amox, quantity: "2", prescriptionItemId: ids.rxLine }], payments: [{ paymentMethodId: ids.cash, amount: "5000.00" }] });
    expect(first.status).toBe(201);
    expect(first.body.data.customer.id).toBe(ids.customer);
    let p = (await request(server()).get(`/api/v1/ordonnances/${ids.rx}`).set(as(pharmacist))).body.data;
    expect(p.status).toBe("PARTIALLY_DISPENSED");
    expect(p.items[0].quantityRemaining).toBe("1.000");
    expect(p.sales).toHaveLength(1);

    const tooMuch = await sell(cashier, { prescriptionId: ids.rx, items: [{ productId: ids.amox, quantity: "2", prescriptionItemId: ids.rxLine }], payments: [{ paymentMethodId: ids.cash, amount: "5000.00" }] });
    expect(tooMuch.status).toBe(409);
    expect(tooMuch.body.error.messageKey).toBe("errors.prescriptionQuantityExceeded");

    const rest = await sell(cashier, { prescriptionId: ids.rx, items: [{ productId: ids.amox, quantity: "1", prescriptionItemId: ids.rxLine }], payments: [{ paymentMethodId: ids.cash, amount: "2500.00" }] });
    expect(rest.status).toBe(201);
    p = (await request(server()).get(`/api/v1/ordonnances/${ids.rx}`).set(as(pharmacist))).body.data;
    // La ligne hors catalogue reste à délivrer : l'ordonnance n'est que partiellement servie.
    expect(p.status).toBe("PARTIALLY_DISPENSED");
    expect(p.items[0].quantityRemaining).toBe("0.000");
  });

  it("une ordonnance délivrée ne se modifie plus", async () => {
    const response = await request(server()).patch(`/api/v1/ordonnances/${ids.rx}`).set(as(pharmacist)).send({ patientName: "Autre", doctorName: "Dr Y", prescribedAt: dateIn(-1), items: [{ productId: ids.amox, quantityPrescribed: "10" }] });
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("IMMUTABLE_RECORD");
  });

  it("une ordonnance expirée ne se délivre pas et sort de la liste délivrable", async () => {
    const created = await request(server()).post("/api/v1/ordonnances").set(as(pharmacist)).send({ patientName: "Patient Expiré", doctorName: "Dr Z", prescribedAt: dateIn(-40), validUntil: dateIn(-10), items: [{ productId: ids.amox, quantityPrescribed: "1" }] });
    expect(created.status).toBe(201);
    expect(created.body.data.dispensable).toBe(false);
    const listed = await request(server()).get("/api/v1/ordonnances").query({ dispensable: "true" }).set(as(cashier));
    expect(listed.body.data.map((x: { id: string }) => x.id)).not.toContain(created.body.data.id);
    const sale = await sell(pharmacist, { prescriptionId: created.body.data.id, items: [{ productId: ids.amox, quantity: "1", prescriptionItemId: created.body.data.items[0].id }], payments: [{ paymentMethodId: ids.cash, amount: "2500.00" }] });
    expect(sale.status).toBe(409);
    expect(sale.body.error.messageKey).toBe("errors.prescriptionExpired");
  });

  it("modifie avant délivrance, puis annule avec un motif ; annulée, elle ne se délivre plus", async () => {
    const created = await request(server()).post("/api/v1/ordonnances").set(as(pharmacist)).send({ patientName: "Patient Modif", doctorName: "Dr M", prescribedAt: dateIn(0), items: [{ productId: ids.amox, quantityPrescribed: "1" }] });
    const id = created.body.data.id;
    const updated = await request(server()).patch(`/api/v1/ordonnances/${id}`).set(as(pharmacist)).send({ patientName: "Patient Modifié", doctorName: "Dr M", prescribedAt: dateIn(0), items: [{ productId: ids.amox, quantityPrescribed: "4" }] });
    expect(updated.status).toBe(200);
    expect(updated.body.data.items[0].quantityPrescribed).toBe("4.000");
    const cancelled = await request(server()).post(`/api/v1/ordonnances/${id}/annuler`).set(as(pharmacist)).send({ reason: "Erreur de patient" });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.status).toBe("CANCELLED");
    const sale = await sell(pharmacist, { prescriptionId: id, items: [{ productId: ids.amox, quantity: "1", prescriptionItemId: updated.body.data.items[0].id }], payments: [{ paymentMethodId: ids.cash, amount: "2500.00" }] });
    expect(sale.status).toBe(409);
    expect(sale.body.error.messageKey).toBe("errors.prescriptionNotDispensable");
  });

  it("la base refuse de délivrer plus que prescrit", async () => {
    await expect(prisma.$executeRawUnsafe(`UPDATE prescription_items SET quantity_dispensed = quantity_prescribed + 1 WHERE id = '${ids.rxLine}'`)).rejects.toThrow();
  });
});
