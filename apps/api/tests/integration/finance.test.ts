import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { owner as prisma } from "../fixtures/company.js";
import { closeTestApp, hasDatabase, seedTestCompany, testApp, tokenFor, type TestFixture } from "../fixtures/company.js";

const describeDb = hasDatabase ? describe : describe.skip;

/**
 * Finance d'une pharmacie : encaissement des ventes à crédit, avances,
 * décaissements fournisseurs autorisés au-delà d'un seuil, annulations
 * contre-passées, trésorerie en ajout seul, dépenses, factures fournisseurs.
 */
describeDb("finance : trésorerie, encaissements, décaissements, dépenses, dettes", () => {
  let app: INestApplication;
  let fixture: TestFixture;
  let admin: string;
  let manager: string;
  let accountant: string;
  let cashier: string;
  const server = () => app.getHttpServer();
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  const ids: Record<string, string> = {};
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  let saleSeq = 0;

  const setSetting = async (key: string, value: unknown) => {
    const response = await request(server()).patch("/api/v1/settings").set(as(admin)).send({ values: { [key]: value } });
    expect(response.status).toBe(200);
  };

  /** Une vente à crédit déjà conclue, écrite directement : la caisse a ses propres tests. */
  const seedCreditSale = async (total: string, dueOffset: number) => {
    saleSeq += 1;
    const sale = await prisma.sale.create({
      data: {
        tenantId: fixture.tenantId, branchId: fixture.branchId, warehouseId: fixture.warehouseId, customerId: ids.customer, soldById: fixture.admin.id,
        number: `TCK-TEST-${String(saleSeq).padStart(6, "0")}`, status: "COMPLETED", paymentStatus: "UNPAID",
        subtotal: total, total, balance: total, dueDate: new Date(`${day(dueOffset)}T00:00:00.000Z`), soldAt: new Date(`${day(-10)}T09:00:00.000Z`),
      },
      select: { id: true },
    });
    return sale.id;
  };

  /** Une facture fournisseur émise, écrite directement, hors de la séquence FRF. */
  const seedSupplierInvoice = async (number: string, total: string, dueOffset: number) => {
    const invoice = await prisma.supplierInvoice.create({
      data: {
        tenantId: fixture.tenantId, supplierId: ids.supplier, number, status: "ISSUED",
        issueDate: new Date(`${day(-10)}T00:00:00.000Z`), dueDate: new Date(`${day(dueOffset)}T00:00:00.000Z`),
        currency: "XAF", exchangeRate: "1.000000", subtotal: total, taxTotal: "0.00", total, totalBase: total,
        amountPaid: "0.00", balance: total, createdById: fixture.admin.id,
      },
      select: { id: true },
    });
    return invoice.id;
  };

  const saleRow = (id: string) => prisma.sale.findUniqueOrThrow({ where: { id }, select: { paymentStatus: true, amountPaid: true, balance: true } });

  beforeAll(async () => {
    app = await testApp();
    fixture = await seedTestCompany();
    admin = await tokenFor(app, fixture.admin.email);
    manager = await tokenFor(app, fixture.manager.email);
    accountant = await tokenFor(app, fixture.accountant.email);
    cashier = await tokenFor(app, fixture.cashier.email);

    ids.customer = (await prisma.customer.create({ data: { tenantId: fixture.tenantId, code: "CLI-TEST-000001", name: "Société Sucrière", customerType: "CORPORATE", allowCredit: true, creditLimit: "1000000.00", paymentTermDays: 30 }, select: { id: true } })).id;
    ids.supplier = (await prisma.supplier.create({ data: { tenantId: fixture.tenantId, code: "FRN-TEST-000001", name: "Grossiste Test", currency: "XAF", paymentTermDays: 30 }, select: { id: true } })).id;

    const cash = await request(server()).post("/api/v1/finance/caisses").set(as(admin)).send({ code: "COFFRE", name: "Coffre", currency: "XAF", openingBalance: "100000.00", branchId: fixture.branchId });
    expect(cash.status).toBe(201);
    ids.cash = cash.body.data.id;
    expect(cash.body.data.balance).toBe("100000.00");

    const bank = await request(server()).post("/api/v1/finance/banques").set(as(admin)).send({ code: "BQ1", bankName: "Banque Test", accountNumber: "0001234567", currency: "XAF", openingBalance: "500000.00" });
    expect(bank.status).toBe(201);
    ids.bank = bank.body.data.id;

    const cashMethod = await request(server()).post("/api/v1/finance/modes-paiement").set(as(admin)).send({ code: "ESP-COFFRE", name: "Espèces (coffre)", kind: "CASH", cashAccountId: ids.cash });
    expect(cashMethod.status).toBe(201);
    ids.methodCash = cashMethod.body.data.id;

    const transfer = await request(server()).post("/api/v1/finance/modes-paiement").set(as(admin)).send({ code: "VIR-BQ1", name: "Virement BQ1", kind: "BANK_TRANSFER", bankAccountId: ids.bank, requiresReference: true });
    expect(transfer.status).toBe(201);
    ids.methodBank = transfer.body.data.id;

    // Livré avec la pharmacie : Mobile Money, référence obligatoire.
    ids.methodMomo = (await prisma.paymentMethod.findFirstOrThrow({ where: { tenantId: fixture.tenantId, code: "MOBILE_MONEY" }, select: { id: true } })).id;
  });
  afterAll(closeTestApp);

  // ---------------------------------------------------------------------------
  // Encaissement des ventes à crédit
  // ---------------------------------------------------------------------------

  it("encaisse sur deux ventes à crédit : statuts, soldes, mouvement de caisse, reçu", async () => {
    ids.saleA = await seedCreditSale("60000.00", -5);
    ids.saleB = await seedCreditSale("40000.00", 20);

    const response = await request(server())
      .post("/api/v1/finance/paiements/encaissement")
      .set(as(accountant))
      .send({
        customerId: ids.customer, paymentMethodId: ids.methodCash, currency: "XAF", amount: "70000.00",
        allocations: [{ saleId: ids.saleA, amount: "60000.00" }, { saleId: ids.saleB, amount: "10000.00" }],
      });
    expect(response.status).toBe(201);
    const payment = response.body.data;
    ids.payment = payment.id;
    expect(payment.number).toMatch(/^PAY-\d{4}-\d+$/);
    expect(payment.receiptNumber).toMatch(/^RCU-\d{4}-\d+$/);
    expect(payment).toMatchObject({ direction: "IN", status: "CONFIRMED", amount: "70000.00", allocatedAmount: "70000.00", unallocatedAmount: "0.00", isAdvance: false });

    const a = await saleRow(ids.saleA);
    expect(a.paymentStatus).toBe("PAID");
    expect(Number(a.balance)).toBe(0);
    const b = await saleRow(ids.saleB);
    expect(b.paymentStatus).toBe("PARTIALLY_PAID");
    expect(Number(b.balance)).toBe(30000);

    const movements = await prisma.treasuryMovement.findMany({ where: { referenceType: "PAYMENT", referenceId: ids.payment }, select: { direction: true, cashAccountId: true } });
    expect(movements).toEqual([{ direction: "IN", cashAccountId: ids.cash }]);
    const cash = await request(server()).get(`/api/v1/finance/caisses/${ids.cash}`).set(as(accountant));
    expect(cash.body.data.balance).toBe("170000.00");

    const audit = await prisma.auditLog.findFirst({ where: { tenantId: fixture.tenantId, module: "finance", entityType: "payment", entityId: ids.payment, action: "PAYMENT" }, select: { summary: true } });
    expect(audit?.summary).toContain(payment.number);

    const open = await request(server()).get("/api/v1/finance/paiements/documents-ouverts").set(as(accountant)).query({ customerId: ids.customer });
    expect(open.status).toBe(200);
  });

  it("refuse une imputation au-delà du solde (409 PAYMENT_EXCEEDS_BALANCE) sans rien écrire", async () => {
    const before = { payments: await prisma.payment.count({ where: { tenantId: fixture.tenantId } }), movements: await prisma.treasuryMovement.count({ where: { tenantId: fixture.tenantId } }) };
    const response = await request(server())
      .post("/api/v1/finance/paiements/encaissement")
      .set(as(accountant))
      .send({ customerId: ids.customer, paymentMethodId: ids.methodCash, amount: "50000.00", allocations: [{ saleId: ids.saleB, amount: "50000.00" }] });
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("PAYMENT_EXCEEDS_BALANCE");
    expect(await prisma.payment.count({ where: { tenantId: fixture.tenantId } })).toBe(before.payments);
    expect(await prisma.treasuryMovement.count({ where: { tenantId: fixture.tenantId } })).toBe(before.movements);
    expect(Number((await saleRow(ids.saleB)).balance)).toBe(30000);

    const over = await request(server())
      .post("/api/v1/finance/paiements/encaissement")
      .set(as(accountant))
      .send({ customerId: ids.customer, paymentMethodId: ids.methodCash, amount: "5000.00", allocations: [{ saleId: ids.saleB, amount: "10000.00" }] });
    expect(over.status).toBe(409);
    expect(over.body.error.code).toBe("PAYMENT_EXCEEDS_BALANCE");
  });

  it("refuse une avance quand le paramètre l'interdit, l'accepte sinon, puis l'impute plus tard", async () => {
    await setSetting("finance.allowAdvancePayment", false);
    const refused = await request(server()).post("/api/v1/finance/paiements/encaissement").set(as(accountant)).send({ customerId: ids.customer, paymentMethodId: ids.methodCash, amount: "25000.00", allocations: [] });
    expect(refused.status).toBe(409);
    expect(refused.body.error.messageKey).toBe("errors.advanceNotAllowed");

    await setSetting("finance.allowAdvancePayment", true);
    const accepted = await request(server()).post("/api/v1/finance/paiements/encaissement").set(as(accountant)).send({ customerId: ids.customer, paymentMethodId: ids.methodCash, amount: "25000.00", allocations: [] });
    expect(accepted.status).toBe(201);
    ids.advance = accepted.body.data.id;
    expect(accepted.body.data).toMatchObject({ isAdvance: true, unallocatedAmount: "25000.00", allocatedAmount: "0.00" });

    const allocated = await request(server()).post(`/api/v1/finance/paiements/${ids.advance}/imputer`).set(as(accountant)).send({ allocations: [{ saleId: ids.saleB, amount: "20000.00" }] });
    expect(allocated.status).toBe(200);
    expect(allocated.body.data).toMatchObject({ unallocatedAmount: "5000.00", allocatedAmount: "20000.00" });
    const b = await saleRow(ids.saleB);
    expect(Number(b.balance)).toBe(10000);
    expect(b.paymentStatus).toBe("PARTIALLY_PAID");
  });

  // ---------------------------------------------------------------------------
  // Décaissements et autorisation
  // ---------------------------------------------------------------------------

  it("décaissement au-delà du seuil : en attente, auto-autorisation refusée, autorisation du gérant exécute tout", async () => {
    await setSetting("finance.paymentApprovalThreshold", "50000.00");
    ids.supplierInvoice = await seedSupplierInvoice("FRF-INIT-001", "200000.00", 5);

    const requested = await request(server())
      .post("/api/v1/finance/paiements/decaissement")
      .set(as(accountant))
      .send({ supplierId: ids.supplier, paymentMethodId: ids.methodBank, amount: "200000.00", reference: "VIR-001", allocations: [{ supplierInvoiceId: ids.supplierInvoice, amount: "200000.00" }] });
    expect(requested.status).toBe(201);
    ids.disbursement = requested.body.data.id;
    expect(requested.body.data.status).toBe("PENDING_APPROVAL");
    expect(Number((await prisma.supplierInvoice.findUniqueOrThrow({ where: { id: ids.supplierInvoice }, select: { balance: true } })).balance)).toBe(200000);
    expect(await prisma.treasuryMovement.count({ where: { referenceType: "PAYMENT", referenceId: ids.disbursement } })).toBe(0);

    const self = await request(server()).post(`/api/v1/finance/paiements/${ids.disbursement}/approuver`).set(as(accountant));
    expect(self.status).toBe(409);
    expect(self.body.error.messageKey).toBe("errors.selfApproval");

    const approved = await request(server()).post(`/api/v1/finance/paiements/${ids.disbursement}/approuver`).set(as(manager));
    expect(approved.status).toBe(200);
    expect(approved.body.data).toMatchObject({ status: "CONFIRMED", approvedById: fixture.manager.id });
    const invoice = await prisma.supplierInvoice.findUniqueOrThrow({ where: { id: ids.supplierInvoice }, select: { status: true, balance: true } });
    expect(invoice.status).toBe("PAID");
    expect(Number(invoice.balance)).toBe(0);
    const movement = await prisma.treasuryMovement.findFirstOrThrow({ where: { referenceType: "PAYMENT", referenceId: ids.disbursement }, select: { direction: true, bankAccountId: true } });
    expect(movement).toMatchObject({ direction: "OUT", bankAccountId: ids.bank });
  });

  it("refuse le décaissement au caissier, et un refus libère les imputations sans toucher aux soldes", async () => {
    const forbidden = await request(server()).post("/api/v1/finance/paiements/decaissement").set(as(cashier)).send({ supplierId: ids.supplier, paymentMethodId: ids.methodCash, amount: "1000.00", allocations: [] });
    expect(forbidden.status).toBe(403);

    const invoiceId = await seedSupplierInvoice("FRF-INIT-002", "90000.00", 15);
    const requested = await request(server())
      .post("/api/v1/finance/paiements/decaissement")
      .set(as(accountant))
      .send({ supplierId: ids.supplier, paymentMethodId: ids.methodBank, amount: "90000.00", reference: "VIR-002", allocations: [{ supplierInvoiceId: invoiceId, amount: "90000.00" }] });
    expect(requested.status).toBe(201);
    const rejected = await request(server()).post(`/api/v1/finance/paiements/${requested.body.data.id}/rejeter`).set(as(manager)).send({ reason: "budget non validé" });
    expect(rejected.status).toBe(200);
    expect(rejected.body.data.status).toBe("CANCELLED");
    expect(Number((await prisma.supplierInvoice.findUniqueOrThrow({ where: { id: invoiceId }, select: { balance: true } })).balance)).toBe(90000);
    expect(await prisma.paymentAllocation.count({ where: { paymentId: requested.body.data.id } })).toBe(0);
  });

  // ---------------------------------------------------------------------------
  // Annulation et immuabilité
  // ---------------------------------------------------------------------------

  it("annule un encaissement : tout est contre-passé, la ligne survit, UPDATE et DELETE sont refusés par la base", async () => {
    const saleId = await seedCreditSale("15000.00", 10);
    const created = await request(server()).post("/api/v1/finance/paiements/encaissement").set(as(accountant)).send({ customerId: ids.customer, paymentMethodId: ids.methodCash, amount: "15000.00", allocations: [{ saleId, amount: "15000.00" }] });
    expect(created.status).toBe(201);
    const paymentId = created.body.data.id as string;
    expect((await saleRow(saleId)).paymentStatus).toBe("PAID");

    const cancelled = await request(server()).post(`/api/v1/finance/paiements/${paymentId}/annuler`).set(as(manager)).send({ reason: "chèque sans provision" });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.status).toBe("CANCELLED");

    const sale = await saleRow(saleId);
    expect(Number(sale.balance)).toBe(15000);
    expect(Number(sale.amountPaid)).toBe(0);
    expect(sale.paymentStatus).toBe("UNPAID");
    expect(await prisma.payment.count({ where: { id: paymentId } })).toBe(1);

    const movements = await prisma.treasuryMovement.findMany({ where: { referenceType: "PAYMENT", referenceId: paymentId }, select: { direction: true } });
    expect(movements.map((mv) => mv.direction).sort()).toEqual(["IN", "OUT"]);

    await expect(prisma.$executeRawUnsafe(`UPDATE payments SET amount = amount + 1 WHERE id = '${ids.payment}'::uuid`)).rejects.toThrow();
    await expect(prisma.$executeRawUnsafe(`DELETE FROM payments WHERE id = '${ids.payment}'::uuid`)).rejects.toThrow();
    expect(Number((await prisma.payment.findUniqueOrThrow({ where: { id: ids.payment }, select: { amount: true } })).amount)).toBe(70000);

    // Une vente ne se supprime jamais, et son total ne bouge plus.
    await expect(prisma.$executeRawUnsafe(`DELETE FROM sales WHERE id = '${saleId}'::uuid`)).rejects.toThrow(/sales are never deleted/);
    await expect(prisma.$executeRawUnsafe(`UPDATE sales SET total = total + 1, balance = balance + 1 WHERE id = '${saleId}'::uuid`)).rejects.toThrow();
  });

  it("un mouvement de trésorerie ne se modifie ni ne s'efface, sauf pour le rapprochement", async () => {
    const movement = await prisma.treasuryMovement.findFirstOrThrow({ where: { tenantId: fixture.tenantId, cashAccountId: ids.cash, movementType: "PAYMENT" }, select: { id: true } });
    await expect(prisma.$executeRawUnsafe(`UPDATE treasury_movements SET amount = amount + 1 WHERE id = '${movement.id}'::uuid`)).rejects.toThrow();
    await expect(prisma.$executeRawUnsafe(`DELETE FROM treasury_movements WHERE id = '${movement.id}'::uuid`)).rejects.toThrow();
    await prisma.$executeRawUnsafe(`UPDATE treasury_movements SET reconciled_at = now(), statement_ref = 'TEST' WHERE id = '${movement.id}'::uuid`);
    expect((await prisma.treasuryMovement.findUniqueOrThrow({ where: { id: movement.id }, select: { statementRef: true } })).statementRef).toBe("TEST");
  });

  // ---------------------------------------------------------------------------
  // Trésorerie
  // ---------------------------------------------------------------------------

  it("transfère du coffre vers la banque : deux mouvements liés, soldes à jour, pas au-delà du disponible", async () => {
    const bankBefore = Number((await request(server()).get(`/api/v1/finance/banques/${ids.bank}`).set(as(accountant))).body.data.balance);
    const transfer = await request(server()).post("/api/v1/finance/tresorerie/transfert").set(as(accountant)).send({ fromKind: "CASH", fromId: ids.cash, toKind: "BANK", toId: ids.bank, amount: "50000.00", description: "Versement du jour" });
    expect(transfer.status).toBe(200);
    const movements = await prisma.treasuryMovement.findMany({ where: { referenceType: "TRANSFER", referenceId: transfer.body.data.reference }, select: { direction: true, cashAccountId: true, bankAccountId: true } });
    expect(movements).toHaveLength(2);
    expect(movements.find((mv) => mv.direction === "OUT")?.cashAccountId).toBe(ids.cash);
    expect(movements.find((mv) => mv.direction === "IN")?.bankAccountId).toBe(ids.bank);
    expect(Number((await request(server()).get(`/api/v1/finance/banques/${ids.bank}`).set(as(accountant))).body.data.balance)).toBe(bankBefore + 50000);

    const tooMuch = await request(server()).post("/api/v1/finance/tresorerie/transfert").set(as(accountant)).send({ fromKind: "CASH", fromId: ids.cash, toKind: "BANK", toId: ids.bank, amount: "99999999.00" });
    expect(tooMuch.status).toBe(409);
    expect(tooMuch.body.error.messageKey).toBe("errors.treasuryInsufficient");
  });

  it("rapproche des mouvements bancaires et signale l'écart avec le relevé", async () => {
    const journal = await request(server()).get(`/api/v1/finance/banques/${ids.bank}/mouvements`).set(as(accountant)).query({ reconciled: "false" });
    expect(journal.status).toBe(200);
    const movementIds = journal.body.data.data.map((row: { id: string }) => row.id).slice(0, 2);
    expect(movementIds.length).toBeGreaterThan(0);
    const reconciled = await request(server()).post(`/api/v1/finance/banques/${ids.bank}/rapprochement`).set(as(accountant)).send({ statementRef: "REL-2026-01", movementIds, statementBalance: "1.00" });
    expect(reconciled.status).toBe(200);
    expect(reconciled.body.data.reconciled).toBe(movementIds.length);
    expect(reconciled.body.data.matches).toBe(false);
    const again = await request(server()).post(`/api/v1/finance/banques/${ids.bank}/rapprochement`).set(as(accountant)).send({ statementRef: "REL-2026-01", movementIds });
    expect(again.status).toBe(409);
    expect(again.body.error.messageKey).toBe("errors.alreadyReconciled");
  });

  // ---------------------------------------------------------------------------
  // Dépenses
  // ---------------------------------------------------------------------------

  it("dépense d'agence : soumise, approuvée par un autre, payée avec mouvement de caisse", async () => {
    const categories = await request(server()).get("/api/v1/finance/depenses/categories").set(as(accountant));
    const rent = categories.body.data.find((c: { code: string }) => c.code === "RENT");
    expect(rent).toBeTruthy();

    const created = await request(server()).post("/api/v1/finance/depenses").set(as(accountant)).send({ branchId: fixture.branchId, categoryId: rent.id, description: "Loyer de l'officine", amount: "30000.00" });
    expect(created.status).toBe(201);
    const expenseId = created.body.data.id as string;
    expect(created.body.data.number).toMatch(/^DEP-\d{4}-\d+$/);

    expect((await request(server()).post(`/api/v1/finance/depenses/${expenseId}/soumettre`).set(as(accountant))).status).toBe(200);
    const self = await request(server()).post(`/api/v1/finance/depenses/${expenseId}/approuver`).set(as(accountant));
    expect(self.status).toBe(409);
    expect(self.body.error.messageKey).toBe("errors.selfApproval");
    const approved = await request(server()).post(`/api/v1/finance/depenses/${expenseId}/approuver`).set(as(manager));
    expect(approved.body.data.status).toBe("APPROVED");

    const cashBefore = Number((await request(server()).get(`/api/v1/finance/caisses/${ids.cash}`).set(as(accountant))).body.data.balance);
    const paid = await request(server()).post(`/api/v1/finance/depenses/${expenseId}/payer`).set(as(manager)).send({ paymentMethodId: ids.methodCash });
    expect(paid.status).toBe(200);
    expect(paid.body.data.status).toBe("PAID");
    const movement = await prisma.treasuryMovement.findFirstOrThrow({ where: { referenceType: "EXPENSE", referenceId: expenseId }, select: { direction: true, movementType: true } });
    expect(movement).toMatchObject({ direction: "OUT", movementType: "EXPENSE" });
    expect(Number((await request(server()).get(`/api/v1/finance/caisses/${ids.cash}`).set(as(accountant))).body.data.balance)).toBe(cashBefore - 30000);

    expect((await request(server()).post("/api/v1/finance/depenses").set(as(cashier)).send({ description: "Interdit", amount: "10.00" })).status).toBe(403);
  });

  // ---------------------------------------------------------------------------
  // Dettes fournisseurs
  // ---------------------------------------------------------------------------

  it("saisit une facture fournisseur, l'émet, passe les échéances, puis l'annule", async () => {
    const created = await request(server()).post("/api/v1/finance/dettes/factures").set(as(accountant)).send({ supplierId: ids.supplier, supplierInvoiceNumber: "F-2026-42", issueDate: day(-40), dueDate: day(-10), subtotal: "80000.00", taxTotal: "0.00" });
    expect(created.status).toBe(201);
    const invoiceId = created.body.data.id as string;
    expect(created.body.data.status).toBe("DRAFT");
    expect((await request(server()).post(`/api/v1/finance/dettes/factures/${invoiceId}/emettre`).set(as(accountant))).body.data.status).toBe("ISSUED");

    const marked = await request(server()).post("/api/v1/finance/dettes/marquer-echues").set(as(accountant));
    expect(marked.status).toBe(200);
    expect(marked.body.data.marked).toBeGreaterThanOrEqual(1);
    expect((await prisma.supplierInvoice.findUniqueOrThrow({ where: { id: invoiceId }, select: { status: true } })).status).toBe("OVERDUE");

    const schedule = await request(server()).get("/api/v1/finance/dettes/echeances").set(as(accountant)).query({ days: 60 });
    expect(schedule.body.data.data.some((row: { id: string }) => row.id === invoiceId)).toBe(true);

    const cancelled = await request(server()).post(`/api/v1/finance/dettes/factures/${invoiceId}/annuler`).set(as(accountant)).send({ reason: "double saisie" });
    expect(cancelled.body.data.status).toBe("CANCELLED");
  });

  // ---------------------------------------------------------------------------
  // Reçu, export, paramétrage, tableau de bord
  // ---------------------------------------------------------------------------

  it("produit le reçu imprimable d'un encaissement et exporte les paiements", async () => {
    const receipt = await request(server()).get(`/api/v1/finance/paiements/${ids.payment}/recu`).set(as(accountant));
    expect(receipt.status).toBe(200);
    expect(receipt.body.data.payment.receiptNumber).toMatch(/^RCU-/);
    expect(receipt.body.data.payment.allocations).toHaveLength(2);
    expect(receipt.body.data.company.name).toBeTruthy();

    const csv = await request(server()).get("/api/v1/finance/paiements/export").set(as(accountant)).query({ format: "csv" });
    expect(csv.status).toBe(200);
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(await prisma.auditLog.count({ where: { tenantId: fixture.tenantId, module: "finance", action: "EXPORT" } })).toBeGreaterThanOrEqual(1);
  });

  it("configure un mode de paiement (réservé aux paramètres) et exige la référence quand il l'impose", async () => {
    const configured = await request(server()).patch(`/api/v1/finance/modes-paiement/${ids.methodMomo}`).set(as(admin)).send({ providerName: "Opérateur Test", providerConfig: { marchand: "TN-001" }, feePercent: "1.50" });
    expect(configured.status).toBe(200);
    expect(configured.body.data).toMatchObject({ providerName: "Opérateur Test", feePercent: "1.50", providerConfig: { marchand: "TN-001" } });
    const cleared = await request(server()).patch(`/api/v1/finance/modes-paiement/${ids.methodMomo}`).set(as(admin)).send({ providerConfig: null });
    expect(cleared.body.data.providerConfig).toBeNull();
    expect((await request(server()).patch(`/api/v1/finance/modes-paiement/${ids.methodMomo}`).set(as(accountant)).send({ name: "X" })).status).toBe(403);

    // Le mode Mobile Money n'a pas de compte : on précise la caisse, mais la référence manque.
    const noRef = await request(server()).post("/api/v1/finance/paiements/encaissement").set(as(accountant)).send({ customerId: ids.customer, paymentMethodId: ids.methodMomo, cashAccountId: ids.cash, amount: "1000.00", allocations: [] });
    expect(noRef.status).toBe(409);
    expect(noRef.body.error.messageKey).toBe("errors.referenceRequired");
  });

  it("alimente le bloc finance du tableau de bord", async () => {
    const dashboard = await request(server()).get("/api/v1/dashboard").set(as(manager));
    expect(dashboard.status).toBe(200);
    const block = dashboard.body.data.finance;
    expect(block).toHaveProperty("payables");
    expect(Number(block.customerCredit)).toBeGreaterThan(0);
    expect(Number(block.cashBalance)).toBeGreaterThan(0);
    expect(Number(block.bankBalance)).toBeGreaterThan(0);
  });
});
