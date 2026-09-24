import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { nextDocumentNumber } from "../../src/core/numbering.js";
import { closeTestApp, hasDatabase, owner as prisma, seedTestCompany, testApp, tokenFor, type TestFixture } from "../fixtures/company.js";
import { dateIn, seedBatchWithStock } from "../fixtures/stock.js";

const describeDb = hasDatabase ? describe : describe.skip;

/**
 * Retours clients : rien ne bouge avant l'approbation ; l'approbation rend le
 * lot, réduit d'abord ce que le client doit, rembourse seulement le surplus, et
 * ne peut jamais rendre plus que ce qui a été vendu ou payé.
 */
describeDb("retours clients : demande, approbation, remboursement, crédit", () => {
  let app: INestApplication;
  let fixture: TestFixture;
  let admin: string;
  let pharmacist: string;
  let cashier: string;
  const server = () => app.getHttpServer();
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const ids: Record<string, string> = {};

  const level = async () => String((await prisma.stockLevel.findFirstOrThrow({ where: { batchId: ids.batch, warehouseId: fixture.warehouseId }, select: { quantityOnHand: true } })).quantityOnHand);
  const sale = async (body: Record<string, unknown>) => {
    const response = await request(server()).post("/api/v1/ventes").set(as(admin)).send({ registerId: fixture.registerId, ...body });
    expect(response.status).toBe(201);
    return response.body.data as { id: string; items: Array<{ batches: Array<{ id: string }> }> };
  };
  const batchLine = async (saleId: string) => (await request(server()).get(`/api/v1/retours/vente/${saleId}`).set(as(cashier))).body.data.lines[0];

  beforeAll(async () => {
    fixture = await seedTestCompany();
    app = await testApp();
    admin = await tokenFor(app, fixture.admin.email);
    pharmacist = await tokenFor(app, fixture.pharmacist.email);
    cashier = await tokenFor(app, fixture.cashier.email);
    const tenantId = fixture.tenantId;
    ids.product = (await prisma.product.create({ data: { tenantId, code: await nextDocumentNumber(prisma, tenantId, "PRODUCT"), name: "Ibuprofène 400 mg", salePrice: "1000.00" }, select: { id: true } })).id;
    ids.batch = await seedBatchWithStock({ tenantId, productId: ids.product, warehouseId: fixture.warehouseId, batchNumber: "IBU-1", expiresAt: dateIn(200), quantity: "100", unitCost: "400.00" });
    ids.cash = (await prisma.paymentMethod.findFirstOrThrow({ where: { tenantId, code: "ESPECES" }, select: { id: true } })).id;
    ids.customer = (await prisma.customer.create({ data: { tenantId, code: "CLI-R-1", name: "Mairie", customerType: "INSTITUTION", allowCredit: true, creditLimit: "100000.00", paymentTermDays: 30 }, select: { id: true } })).id;
    await request(server()).post("/api/v1/caisse/sessions").set(as(admin)).send({ registerId: fixture.registerId, openingFloat: "0.00" });

    ids.cashSale = (await sale({ items: [{ productId: ids.product, quantity: "3" }], payments: [{ paymentMethodId: ids.cash, amount: "3000.00" }] })).id;
    ids.creditSale = (await sale({ customerId: ids.customer, items: [{ productId: ids.product, quantity: "4" }], payments: [{ paymentMethodId: ids.cash, amount: "1000.00" }] })).id;
  }, 120_000);

  afterAll(async () => {
    await closeTestApp();
  });

  it("une demande ne bouge rien, et bloque ce qu'elle réserve", async () => {
    const line = await batchLine(ids.cashSale);
    expect(line.returnable).toBe("3.000");
    const before = await level();
    const created = await request(server()).post("/api/v1/retours").set(as(cashier)).send({ saleId: ids.cashSale, reason: "Allergie", items: [{ saleItemBatchId: line.saleItemBatchId, quantity: "1" }] });
    expect(created.status).toBe(201);
    ids.cashReturn = created.body.data.id;
    expect(created.body.data.totalValue).toBe("1000.00");
    expect(await level()).toBe(before);
    const again = await request(server()).post("/api/v1/retours").set(as(cashier)).send({ saleId: ids.cashSale, reason: "Doublon", items: [{ saleItemBatchId: line.saleItemBatchId, quantity: "3" }] });
    expect(again.status).toBe(409);
    expect(again.body.error.messageKey).toBe("errors.returnExceedsSold");
  });

  it("approuver une vente soldée rembourse, dans le mode choisi, et remet le lot", async () => {
    const denied = await request(server()).post(`/api/v1/retours/${ids.cashReturn}/approuver`).set(as(cashier)).send({});
    expect(denied.status).toBe(403);
    const noMethod = await request(server()).post(`/api/v1/retours/${ids.cashReturn}/approuver`).set(as(pharmacist)).send({});
    expect(noMethod.status).toBe(409);
    expect(noMethod.body.error.messageKey).toBe("errors.refundMethodRequired");
    const before = Number(await level());
    const approved = await request(server()).post(`/api/v1/retours/${ids.cashReturn}/approuver`).set(as(pharmacist)).send({ refundMethodId: ids.cash });
    expect(approved.status).toBe(200);
    expect(approved.body.data.refundAmount).toBe("1000.00");
    expect(Number(await level())).toBe(before + 1);
    const s = await prisma.sale.findUniqueOrThrow({ where: { id: ids.cashSale }, select: { returnedAmount: true, amountPaid: true, balance: true } });
    expect([String(s.returnedAmount), String(s.amountPaid), String(s.balance)]).toEqual(["1000", "2000", "0"]);
    const refund = await prisma.treasuryMovement.findFirst({ where: { referenceId: ids.cashReturn, direction: "OUT" }, select: { amount: true, cashAccountId: true } });
    expect(String(refund?.amount)).toBe("1000");
    expect(refund?.cashAccountId).toBe(fixture.cashAccountId);
  });

  it("sur une vente à crédit, le retour réduit la dette sans rien rembourser ; abîmé, il ressort en perte", async () => {
    const line = await batchLine(ids.creditSale);
    const before = await level();
    const created = await request(server()).post("/api/v1/retours").set(as(cashier)).send({ saleId: ids.creditSale, reason: "Boîtes écrasées", items: [{ saleItemBatchId: line.saleItemBatchId, quantity: "2", condition: "DAMAGED" }] });
    expect(created.status).toBe(201);
    const approved = await request(server()).post(`/api/v1/retours/${created.body.data.id}/approuver`).set(as(pharmacist)).send({});
    expect(approved.status).toBe(200);
    expect(approved.body.data.refundAmount).toBe("0.00");
    const s = await prisma.sale.findUniqueOrThrow({ where: { id: ids.creditSale }, select: { balance: true, amountPaid: true, paymentStatus: true } });
    expect([String(s.balance), String(s.amountPaid), s.paymentStatus]).toEqual(["1000", "1000", "PARTIALLY_PAID"]);
    expect(await level()).toBe(before);
    const damage = await prisma.inventoryTransaction.findFirst({ where: { referenceId: created.body.data.id, transactionType: "DAMAGE" }, select: { quantity: true } });
    expect(String(damage?.quantity)).toBe("-2");
  });

  it("une vente qui a des retours ne s'annule plus", async () => {
    const response = await request(server()).post(`/api/v1/ventes/${ids.cashSale}/annuler`).set(as(admin)).send({ reason: "Test" });
    expect(response.status).toBe(409);
    expect(response.body.error.messageKey).toBe("errors.saleHasReturns");
  });

  it("un retour rejeté ne s'approuve plus et libère sa quantité", async () => {
    const line = await batchLine(ids.cashSale);
    expect(line.returnable).toBe("2.000");
    const created = await request(server()).post("/api/v1/retours").set(as(cashier)).send({ saleId: ids.cashSale, reason: "Changement d'avis", items: [{ saleItemBatchId: line.saleItemBatchId, quantity: "2" }] });
    expect((await batchLine(ids.cashSale)).returnable).toBe("0.000");
    const rejected = await request(server()).post(`/api/v1/retours/${created.body.data.id}/rejeter`).set(as(pharmacist)).send({ reason: "Produit ouvert" });
    expect(rejected.status).toBe(200);
    expect(rejected.body.data.status).toBe("REJECTED");
    const late = await request(server()).post(`/api/v1/retours/${created.body.data.id}/approuver`).set(as(pharmacist)).send({ refundMethodId: ids.cash });
    expect(late.status).toBe(409);
    expect((await batchLine(ids.cashSale)).returnable).toBe("2.000");
  });

  it("rendre toute une ligne remisée rend exactement son total, sans centime d'arrondi", async () => {
    const s = await sale({ items: [{ productId: ids.product, quantity: "3", discountPercent: "33.33" }], payments: [{ paymentMethodId: ids.cash, amount: "2000.10" }] });
    const line = await batchLine(s.id);
    for (const qty of ["1", "2"]) {
      const created = await request(server()).post("/api/v1/retours").set(as(cashier)).send({ saleId: s.id, reason: "Retour complet", items: [{ saleItemBatchId: line.saleItemBatchId, quantity: qty }] });
      expect(created.status).toBe(201);
      const approved = await request(server()).post(`/api/v1/retours/${created.body.data.id}/approuver`).set(as(pharmacist)).send({ refundMethodId: ids.cash });
      expect(approved.status).toBe(200);
    }
    const after = await prisma.sale.findUniqueOrThrow({ where: { id: s.id }, select: { total: true, returnedAmount: true, amountPaid: true } });
    expect(String(after.returnedAmount)).toBe(String(after.total));
    expect(String(after.amountPaid)).toBe("0");
  });
});
