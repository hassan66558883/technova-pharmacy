import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { nextDocumentNumber } from "../../src/core/numbering.js";
import { closeTestApp, hasDatabase, owner as prisma, seedTestCompany, testApp, tokenFor, type TestFixture } from "../fixtures/company.js";
import { dateIn, seedBatchWithStock } from "../fixtures/stock.js";

const describeDb = hasDatabase ? describe : describe.skip;

/**
 * Le comptoir : session obligatoire, prix et lots décidés par le serveur (FEFO),
 * remises plafonnées, ordonnances, crédit dans la limite, annulation qui rend
 * stock et argent, clôture avec écart. Chaque règle est aussi attaquée en base.
 */
describeDb("point de vente : sessions, ventes FEFO, crédit, annulation", () => {
  let app: INestApplication;
  let fixture: TestFixture;
  let admin: string;
  let cashier: string;
  let pharmacist: string;
  const server = () => app.getHttpServer();
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const ids: Record<string, string> = {};

  const level = async (batchId: string) =>
    String((await prisma.stockLevel.findFirstOrThrow({ where: { batchId, warehouseId: fixture.warehouseId }, select: { quantityOnHand: true } })).quantityOnHand);

  const sell = (token: string, body: Record<string, unknown>) => request(server()).post("/api/v1/ventes").set(as(token)).send({ registerId: fixture.registerId, ...body });

  beforeAll(async () => {
    fixture = await seedTestCompany();
    app = await testApp();
    admin = await tokenFor(app, fixture.admin.email);
    cashier = await tokenFor(app, fixture.cashier.email);
    pharmacist = await tokenFor(app, fixture.pharmacist.email);
    const tenantId = fixture.tenantId;

    const product = async (name: string, salePrice: string, extra: Record<string, unknown> = {}) =>
      (await prisma.product.create({ data: { tenantId, code: await nextDocumentNumber(prisma, tenantId, "PRODUCT"), name, purchasePrice: "600.00", salePrice, requiresBatch: true, ...extra }, select: { id: true } })).id;
    ids.para = await product("Paracétamol 500 mg", "1000.00", { maxDiscountPercent: "30" });
    ids.amox = await product("Amoxicilline 1 g", "2500.00", { productType: "RX_MEDICINE", requiresPrescription: true });

    ids.soon = await seedBatchWithStock({ tenantId, productId: ids.para, warehouseId: fixture.warehouseId, batchNumber: "P-SOON", expiresAt: dateIn(30), quantity: "5", unitCost: "600.00" });
    ids.later = await seedBatchWithStock({ tenantId, productId: ids.para, warehouseId: fixture.warehouseId, batchNumber: "P-LATER", expiresAt: dateIn(200), quantity: "10", unitCost: "650.00" });
    ids.expired = await seedBatchWithStock({ tenantId, productId: ids.para, warehouseId: fixture.warehouseId, batchNumber: "P-EXP", expiresAt: dateIn(-3), quantity: "5" });
    ids.blocked = await seedBatchWithStock({ tenantId, productId: ids.para, warehouseId: fixture.warehouseId, batchNumber: "P-BLK", expiresAt: dateIn(90), quantity: "5", status: "BLOCKED" });
    ids.amoxBatch = await seedBatchWithStock({ tenantId, productId: ids.amox, warehouseId: fixture.warehouseId, batchNumber: "A-1", expiresAt: dateIn(300), quantity: "20", unitCost: "1500.00" });

    const methods = await prisma.paymentMethod.findMany({ where: { tenantId }, select: { id: true, code: true } });
    for (const m of methods) ids[`pm_${m.code}`] = m.id;
    ids.customer = (await prisma.customer.create({ data: { tenantId, code: "CLI-T-1", name: "Entreprise Crédit", customerType: "CORPORATE", allowCredit: true, creditLimit: "5000.00", paymentTermDays: 30 }, select: { id: true } })).id;
  }, 120_000);

  afterAll(async () => {
    await closeTestApp();
  });

  it("refuse de vendre sans session ouverte", async () => {
    const response = await sell(cashier, { items: [{ productId: ids.para, quantity: "1" }], payments: [{ paymentMethodId: ids.pm_ESPECES, amount: "1000.00" }] });
    expect(response.status).toBe(409);
    expect(response.body.error.messageKey).toBe("errors.sessionRequired");
  });

  it("ouvre une session, une seule par caisse", async () => {
    const opened = await request(server()).post("/api/v1/caisse/sessions").set(as(cashier)).send({ registerId: fixture.registerId, openingFloat: "10000.00" });
    expect(opened.status).toBe(201);
    ids.session = opened.body.data.id;
    const again = await request(server()).post("/api/v1/caisse/sessions").set(as(pharmacist)).send({ registerId: fixture.registerId });
    expect(again.status).toBe(409);
    expect(again.body.error.messageKey).toBe("errors.sessionAlreadyOpen");
  });

  it("la recherche ne compte que le stock vendable", async () => {
    const response = await request(server()).get("/api/v1/caisse/produits").query({ registerId: fixture.registerId, q: "Paracétamol" }).set(as(cashier));
    expect(response.status).toBe(200);
    const para = response.body.data.find((p: { id: string }) => p.id === ids.para);
    expect(para.available).toBe("15.000");
    expect(para.nearestExpiry).toBe(dateIn(30));
  });

  it("vend en FEFO au prix du catalogue, rend la monnaie et encaisse dans le tiroir", async () => {
    const response = await sell(cashier, {
      items: [{ productId: ids.para, quantity: "7", unitPrice: "1.00" }],
      payments: [{ paymentMethodId: ids.pm_ESPECES, amount: "7000.00" }],
      amountTendered: "10000.00",
    });
    expect(response.status).toBe(201);
    const sale = response.body.data;
    ids.cashSale = sale.id;
    expect(sale.total).toBe("7000.00");
    expect(sale.costTotal).toBe("4300.00");
    expect(sale.changeGiven).toBe("3000.00");
    expect(sale.paymentStatus).toBe("PAID");
    expect(sale.items[0].batches.map((b: { batchNumber: string; quantity: string }) => [b.batchNumber, b.quantity])).toEqual([
      ["P-SOON", "5.000"],
      ["P-LATER", "2.000"],
    ]);
    expect(await level(ids.soon)).toBe("0");
    expect(await level(ids.later)).toBe("8");
    expect(await level(ids.expired)).toBe("5");
    const cash = await prisma.treasuryMovement.findFirst({ where: { referenceId: sale.id, direction: "IN" }, select: { amount: true, cashAccountId: true } });
    expect(String(cash?.amount)).toBe("7000");
    expect(cash?.cashAccountId).toBe(fixture.cashAccountId);
  });

  it("plafonne la remise sans autorisation, et jamais au-delà du plafond produit", async () => {
    const over = await sell(cashier, { items: [{ productId: ids.para, quantity: "1", discountPercent: "20" }], payments: [{ paymentMethodId: ids.pm_ESPECES, amount: "800.00" }] });
    expect(over.status).toBe(409);
    expect(over.body.error.code).toBe("APPROVAL_REQUIRED");
    const cap = await sell(admin, { items: [{ productId: ids.para, quantity: "1", discountPercent: "40" }], payments: [], customerId: ids.customer });
    expect(cap.status).toBe(409);
    expect(cap.body.error.messageKey).toBe("errors.discountAboveProductCap");
    const ok = await sell(admin, { items: [{ productId: ids.para, quantity: "1", discountPercent: "20" }], payments: [{ paymentMethodId: ids.pm_ESPECES, amount: "800.00" }] });
    expect(ok.status).toBe(201);
    expect(ok.body.data.discountTotal).toBe("200.00");
  });

  it("refuse un encaissement supérieur au total et une rupture, sans rien écrire", async () => {
    const before = await prisma.sale.count();
    const overpaid = await sell(cashier, { items: [{ productId: ids.para, quantity: "1" }], payments: [{ paymentMethodId: ids.pm_ESPECES, amount: "5000.00" }] });
    expect(overpaid.status).toBe(409);
    expect(overpaid.body.error.code).toBe("PAYMENT_EXCEEDS_BALANCE");
    const shortage = await sell(cashier, { items: [{ productId: ids.para, quantity: "50" }], payments: [] });
    expect(shortage.status).toBe(409);
    expect(shortage.body.error.code).toBe("INSUFFICIENT_STOCK");
    expect(await prisma.sale.count()).toBe(before);
    expect(await level(ids.later)).toBe("7");
  });

  it("un médicament sur ordonnance se délivre sur une ligne d'ordonnance, dans sa quantité", async () => {
    const without = await sell(cashier, { items: [{ productId: ids.amox, quantity: "1" }], payments: [{ paymentMethodId: ids.pm_ESPECES, amount: "2500.00" }] });
    expect(without.status).toBe(409);
    expect(without.body.error.code).toBe("PRESCRIPTION_REQUIRED");

    const prescription = await prisma.prescription.create({
      data: {
        tenantId: fixture.tenantId, branchId: fixture.branchId, number: "ORD-T-000001", patientName: "Patient Test", doctorName: "Dr Test", prescribedAt: new Date(`${dateIn(-1)}T00:00:00.000Z`),
        items: { create: { tenantId: fixture.tenantId, productId: ids.amox, medicationName: "Amoxicilline 1 g", quantityPrescribed: "2" } },
      },
      select: { id: true, items: { select: { id: true } } },
    });
    const line = prescription.items[0]!.id;
    const first = await sell(pharmacist, { prescriptionId: prescription.id, items: [{ productId: ids.amox, quantity: "2", prescriptionItemId: line }], payments: [{ paymentMethodId: ids.pm_ESPECES, amount: "5000.00" }] });
    expect(first.status).toBe(201);
    ids.rxSale = first.body.data.id;
    expect((await prisma.prescription.findUniqueOrThrow({ where: { id: prescription.id } })).status).toBe("DISPENSED");
    const second = await sell(pharmacist, { prescriptionId: prescription.id, items: [{ productId: ids.amox, quantity: "1", prescriptionItemId: line }], payments: [] });
    expect(second.status).toBe(409);
    expect(second.body.error.messageKey).toBe("errors.prescriptionNotDispensable");
  });

  it("le crédit exige le droit, un client habilité et la limite", async () => {
    const byCashier = await sell(cashier, { customerId: ids.customer, items: [{ productId: ids.para, quantity: "3" }], payments: [] });
    expect(byCashier.status).toBe(409);
    expect(byCashier.body.error.messageKey).toBe("errors.creditNeedsPermission");
    const walkIn = await sell(admin, { walkInName: "Passant", items: [{ productId: ids.para, quantity: "1" }], payments: [] });
    expect(walkIn.status).toBe(409);
    expect(walkIn.body.error.messageKey).toBe("errors.creditNeedsCustomer");

    const credit = await sell(admin, { customerId: ids.customer, items: [{ productId: ids.para, quantity: "3" }], payments: [{ paymentMethodId: ids.pm_ESPECES, amount: "500.00" }] });
    expect(credit.status).toBe(201);
    expect(credit.body.data.balance).toBe("2500.00");
    expect(credit.body.data.paymentStatus).toBe("PARTIALLY_PAID");
    expect(credit.body.data.dueDate).toBe(dateIn(30));

    const beyond = await sell(admin, { customerId: ids.customer, items: [{ productId: ids.para, quantity: "3" }], payments: [] });
    expect(beyond.status).toBe(409);
    expect(beyond.body.error.code).toBe("CREDIT_LIMIT_EXCEEDED");
  });

  it("attribue une facture une seule fois", async () => {
    const first = await request(server()).post(`/api/v1/ventes/${ids.cashSale}/facture`).set(as(cashier));
    expect(first.status).toBe(200);
    expect(first.body.data.invoiceNumber).toMatch(/^FAC-\d{4}-\d{6}$/);
    const again = await request(server()).post(`/api/v1/ventes/${ids.cashSale}/facture`).set(as(cashier));
    expect(again.body.data.invoiceNumber).toBe(first.body.data.invoiceNumber);
  });

  it("annuler rend le stock lot par lot et l'argent ; une seule fois", async () => {
    const denied = await request(server()).post(`/api/v1/ventes/${ids.cashSale}/annuler`).set(as(cashier)).send({ reason: "Erreur de saisie" });
    expect(denied.status).toBe(403);
    const soonBefore = await level(ids.soon);
    const cancelled = await request(server()).post(`/api/v1/ventes/${ids.cashSale}/annuler`).set(as(pharmacist)).send({ reason: "Erreur de saisie" });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.status).toBe("CANCELLED");
    expect(Number(await level(ids.soon))).toBe(Number(soonBefore) + 5);
    const refund = await prisma.treasuryMovement.findFirst({ where: { referenceId: ids.cashSale, direction: "OUT", movementType: "REFUND" }, select: { amount: true } });
    expect(String(refund?.amount)).toBe("7000");
    const twice = await request(server()).post(`/api/v1/ventes/${ids.cashSale}/annuler`).set(as(pharmacist)).send({ reason: "Encore" });
    expect(twice.status).toBe(409);
  });

  it("clôture avec les espèces attendues et l'écart ; ensuite plus de vente", async () => {
    // Fond 10000 + espèces des ventes non annulées : 800 (remise) + 5000 (ordonnance) + 500 (acompte crédit).
    const closed = await request(server()).post(`/api/v1/caisse/sessions/${ids.session}/cloturer`).set(as(cashier)).send({ countedCash: "16200.00" });
    expect(closed.status).toBe(200);
    expect(closed.body.data.expectedCash).toBe("16300.00");
    expect(closed.body.data.cashDifference).toBe("-100.00");
    const after = await sell(cashier, { items: [{ productId: ids.para, quantity: "1" }], payments: [{ paymentMethodId: ids.pm_ESPECES, amount: "1000.00" }] });
    expect(after.status).toBe(409);
    expect(after.body.error.messageKey).toBe("errors.sessionRequired");
  });

  it("après clôture, l'annulation demande une approbation", async () => {
    const byPharmacist = await request(server()).post(`/api/v1/ventes/${ids.rxSale}/annuler`).set(as(pharmacist)).send({ reason: "Retour patient" });
    expect(byPharmacist.status).toBe(409);
    expect(byPharmacist.body.error.code).toBe("APPROVAL_REQUIRED");
    const byAdmin = await request(server()).post(`/api/v1/ventes/${ids.rxSale}/annuler`).set(as(admin)).send({ reason: "Retour patient" });
    expect(byAdmin.status).toBe(200);
    const prescription = await prisma.prescription.findFirstOrThrow({ where: { number: "ORD-T-000001" }, select: { status: true } });
    expect(prescription.status).toBe("OPEN");
  });

  it("la base refuse de modifier ou supprimer une vente, et une session close", async () => {
    await expect(prisma.$executeRawUnsafe(`UPDATE sales SET total = 1 WHERE id = '${ids.rxSale}'`)).rejects.toThrow(/is final/);
    await expect(prisma.$executeRawUnsafe(`DELETE FROM sales WHERE id = '${ids.rxSale}'`)).rejects.toThrow(/never deleted/);
    await expect(prisma.$executeRawUnsafe(`UPDATE pos_sessions SET counted_cash = 16300 WHERE id = '${ids.session}'`)).rejects.toThrow(/is closed/);
  });
});
