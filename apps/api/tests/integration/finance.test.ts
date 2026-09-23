import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../../src/core/db.js";
import { seedChartOfAccounts } from "../../src/modules/accounting/chart-of-accounts.js";
import { closeTestApp, hasDatabase, seedTestCompany, testApp, tokenFor, type TestFixture } from "../fixtures/company.js";

const describeDb = hasDatabase ? describe : describe.skip;

/**
 * Finance (§23, §24, §29, §34, §36) : encaissements imputés, avances,
 * décaissements autorisés, annulations contre-passées, trésorerie append-only,
 * dépenses et état de compte.
 */
describeDb("finance : trésorerie, paiements, créances, dettes, dépenses", () => {
  let app: INestApplication;
  let fixture: TestFixture;
  let admin: string;
  let finance: string;
  let accountant: string;
  let rep: string;
  const server = () => app.getHttpServer();
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  const ids: Record<string, string> = {};
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

  const setSetting = async (key: string, value: unknown) => {
    const response = await request(server()).patch("/api/v1/settings").set(as(admin)).send({ values: { [key]: value } });
    expect(response.status).toBe(200);
  };

  /** Une facture client émise, écrite directement : le module ventes a ses propres tests. */
  const seedInvoice = async (number: string, total: string, dueOffset: number) => {
    const invoice = await prisma.invoice.create({
      data: {
        companyId: fixture.companyId, customerId: ids.customer, number, status: "ISSUED",
        issueDate: new Date(`${day(-10)}T00:00:00.000Z`), dueDate: new Date(`${day(dueOffset)}T00:00:00.000Z`),
        paymentMode: "CREDIT", currency: "XAF", subtotal: total, discountTotal: "0.00", taxTotal: "0.00", total,
        amountPaid: "0.00", creditApplied: "0.00", balance: total, costOfGoods: "0.00",
        issuedById: fixture.admin.id, issuedAt: new Date(), createdById: fixture.admin.id,
      },
      select: { id: true },
    });
    return invoice.id;
  };

  /** Une facture fournisseur écrite directement ; son numéro sort de l'espace MED-FRF pour ne pas heurter la séquence. */
  const seedSupplierInvoice = async (number: string, total: string, dueOffset: number) => {
    const invoice = await prisma.supplierInvoice.create({
      data: {
        companyId: fixture.companyId, supplierId: ids.supplier, number, status: "ISSUED",
        issueDate: new Date(`${day(-10)}T00:00:00.000Z`), dueDate: new Date(`${day(dueOffset)}T00:00:00.000Z`),
        currency: "XAF", exchangeRate: "1.000000", subtotal: total, taxTotal: "0.00", total, totalBase: total,
        amountPaid: "0.00", balance: total, createdById: fixture.admin.id,
      },
      select: { id: true },
    });
    return invoice.id;
  };

  beforeAll(async () => {
    app = await testApp();
    fixture = await seedTestCompany();
    admin = await tokenFor(app, fixture.admin.email);
    finance = await tokenFor(app, fixture.finance.email);
    accountant = await tokenFor(app, fixture.accountant.email);
    rep = await tokenFor(app, fixture.salesRep.email);

    await seedChartOfAccounts(prisma, fixture.companyId);

    ids.customer = (
      await prisma.customer.create({
        data: { companyId: fixture.companyId, code: "MED-CLI-2026-000001", name: "Pharmacie du Centre", customerType: "PHARMACY", allowCredit: true, paymentTermDays: 30, currency: "XAF", salesRepId: fixture.salesRep.id },
        select: { id: true },
      })
    ).id;
    ids.supplier = (await prisma.supplier.create({ data: { companyId: fixture.companyId, code: "MED-FRN-2026-000001", name: "Laboratoire Test", currency: "XAF", paymentTermDays: 30 }, select: { id: true } })).id;

    const cash = await request(server()).post("/api/v1/finance/caisses").set(as(admin)).send({ code: "CAISSE", name: "Caisse principale", currency: "XAF", openingBalance: "100000.00" });
    expect(cash.status).toBe(201);
    ids.cash = cash.body.data.id;
    expect(cash.body.data.balance).toBe("100000.00");

    const bank = await request(server()).post("/api/v1/finance/banques").set(as(admin)).send({ code: "BQ1", bankName: "Banque Test", accountNumber: "0001234567", currency: "XAF", openingBalance: "500000.00" });
    expect(bank.status).toBe(201);
    ids.bank = bank.body.data.id;

    const cashMethod = await request(server()).post("/api/v1/finance/modes-paiement").set(as(admin)).send({ code: "ESPECES", name: "Espèces", kind: "CASH", cashAccountId: ids.cash });
    expect(cashMethod.status).toBe(201);
    ids.methodCash = cashMethod.body.data.id;

    const transfer = await request(server()).post("/api/v1/finance/modes-paiement").set(as(admin)).send({ code: "VIREMENT", name: "Virement bancaire", kind: "BANK_TRANSFER", bankAccountId: ids.bank, requiresReference: true });
    expect(transfer.status).toBe(201);
    ids.methodBank = transfer.body.data.id;

    const momo = await request(server()).post("/api/v1/finance/modes-paiement").set(as(admin)).send({ code: "MOBILE_MONEY", name: "Mobile Money", kind: "MOBILE_MONEY", providerName: "", requiresReference: true, providerConfig: { marchand: "" }, cashAccountId: ids.cash });
    expect(momo.status).toBe(201);
    ids.methodMomo = momo.body.data.id;
  });
  afterAll(closeTestApp);

  // ---------------------------------------------------------------------------
  // Encaissement (§36)
  // ---------------------------------------------------------------------------

  it("encaisse sur deux factures : statuts, soldes, mouvement de caisse, reçu REC et écriture 571/411 comptabilisée", async () => {
    ids.invoiceA = await seedInvoice("MED-FAC-2026-000001", "60000.00", -5);
    ids.invoiceB = await seedInvoice("MED-FAC-2026-000002", "40000.00", 20);

    const response = await request(server())
      .post("/api/v1/finance/paiements/encaissement")
      .set(as(accountant))
      .send({
        customerId: ids.customer,
        paymentMethodId: ids.methodCash,
        currency: "XAF",
        amount: "70000.00",
        allocations: [
          { invoiceId: ids.invoiceA, amount: "60000.00" },
          { invoiceId: ids.invoiceB, amount: "10000.00" },
        ],
      });
    expect(response.status).toBe(201);
    const payment = response.body.data;
    ids.payment = payment.id;
    expect(payment.number).toMatch(/^MED-PAY-\d{4}-\d{6}$/);
    expect(payment.receiptNumber).toMatch(/^MED-REC-\d{4}-\d{6}$/);
    expect(payment).toMatchObject({ direction: "IN", status: "CONFIRMED", amount: "70000.00", amountBase: "70000.00", allocatedAmount: "70000.00", unallocatedAmount: "0.00", isAdvance: false });

    const a = await prisma.invoice.findUniqueOrThrow({ where: { id: ids.invoiceA }, select: { status: true, amountPaid: true, balance: true } });
    expect(a.status).toBe("PAID");
    expect(String(a.balance)).toBe("0");
    const b = await prisma.invoice.findUniqueOrThrow({ where: { id: ids.invoiceB }, select: { status: true, amountPaid: true, balance: true } });
    expect(b.status).toBe("PARTIALLY_PAID");
    expect(Number(b.balance)).toBe(30000);

    // Le mouvement de caisse et le solde qui en découle.
    const movements = await prisma.treasuryMovement.findMany({ where: { referenceType: "PAYMENT", referenceId: ids.payment }, select: { direction: true, amount: true, movementType: true, cashAccountId: true } });
    expect(movements).toHaveLength(1);
    expect(movements[0]).toMatchObject({ direction: "IN", movementType: "PAYMENT", cashAccountId: ids.cash });
    const cash = await request(server()).get(`/api/v1/finance/caisses/${ids.cash}`).set(as(finance));
    expect(cash.body.data.balance).toBe("170000.00");

    // L'écriture : 571 Caisse au débit, 411 Clients au crédit, comptabilisée et traçable.
    const entry = await prisma.journalEntry.findFirstOrThrow({
      where: { companyId: fixture.companyId, referenceType: "PAYMENT", referenceId: ids.payment },
      select: { number: true, status: true, totalDebit: true, totalCredit: true, referenceNumber: true, postedById: true, postedAt: true, journal: { select: { code: true } }, lines: { select: { debit: true, credit: true, account: { select: { code: true } } } } },
    });
    expect(entry.status).toBe("POSTED");
    expect(entry.number).toMatch(/^MED-ECR-\d{4}-\d{6}$/);
    expect(entry.referenceNumber).toBe(payment.number);
    expect(entry.journal.code).toBe("CAI");
    expect(entry.postedById).toBe(fixture.accountant.id);
    expect(Number(entry.totalDebit)).toBe(Number(entry.totalCredit));
    expect(Number(entry.totalDebit)).toBe(70000);
    const debit = entry.lines.find((l) => Number(l.debit) > 0);
    const credit = entry.lines.find((l) => Number(l.credit) > 0);
    expect(debit?.account.code).toBe("571");
    expect(credit?.account.code).toBe("411");

    // Audit et notification au commercial du client.
    const audit = await prisma.auditLog.findFirst({ where: { companyId: fixture.companyId, module: "finance", entityType: "payment", entityId: ids.payment, action: "PAYMENT" }, select: { summary: true } });
    expect(audit?.summary).toContain(payment.number);
    expect(await prisma.notification.count({ where: { companyId: fixture.companyId, userId: fixture.salesRep.id, type: "PAYMENT_RECEIVED" } })).toBe(1);
  });

  it("refuse une imputation au-delà du solde (409 PAYMENT_EXCEEDS_BALANCE) sans rien écrire", async () => {
    const before = {
      payments: await prisma.payment.count({ where: { companyId: fixture.companyId } }),
      movements: await prisma.treasuryMovement.count({ where: { companyId: fixture.companyId } }),
      entries: await prisma.journalEntry.count({ where: { companyId: fixture.companyId } }),
      invoice: await prisma.invoice.findUniqueOrThrow({ where: { id: ids.invoiceB }, select: { balance: true, amountPaid: true, status: true } }),
    };
    const response = await request(server())
      .post("/api/v1/finance/paiements/encaissement")
      .set(as(accountant))
      .send({ customerId: ids.customer, paymentMethodId: ids.methodCash, currency: "XAF", amount: "50000.00", allocations: [{ invoiceId: ids.invoiceB, amount: "50000.00" }] });
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("PAYMENT_EXCEEDS_BALANCE");

    expect(await prisma.payment.count({ where: { companyId: fixture.companyId } })).toBe(before.payments);
    expect(await prisma.treasuryMovement.count({ where: { companyId: fixture.companyId } })).toBe(before.movements);
    expect(await prisma.journalEntry.count({ where: { companyId: fixture.companyId } })).toBe(before.entries);
    const after = await prisma.invoice.findUniqueOrThrow({ where: { id: ids.invoiceB }, select: { balance: true, amountPaid: true, status: true } });
    expect(String(after.balance)).toBe(String(before.invoice.balance));
    expect(after.status).toBe(before.invoice.status);
  });

  it("refuse la somme des imputations au-delà du montant encaissé", async () => {
    const response = await request(server())
      .post("/api/v1/finance/paiements/encaissement")
      .set(as(accountant))
      .send({ customerId: ids.customer, paymentMethodId: ids.methodCash, currency: "XAF", amount: "5000.00", allocations: [{ invoiceId: ids.invoiceB, amount: "10000.00" }] });
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("PAYMENT_EXCEEDS_BALANCE");
  });

  it("refuse une avance quand le paramètre l'interdit, l'accepte sinon, puis l'impute plus tard", async () => {
    await setSetting("finance.allowAdvancePayment", false);
    const refused = await request(server())
      .post("/api/v1/finance/paiements/encaissement")
      .set(as(accountant))
      .send({ customerId: ids.customer, paymentMethodId: ids.methodCash, currency: "XAF", amount: "25000.00", allocations: [] });
    expect(refused.status).toBe(409);
    expect(refused.body.error.messageKey).toBe("errors.advanceNotAllowed");

    await setSetting("finance.allowAdvancePayment", true);
    const accepted = await request(server())
      .post("/api/v1/finance/paiements/encaissement")
      .set(as(accountant))
      .send({ customerId: ids.customer, paymentMethodId: ids.methodCash, currency: "XAF", amount: "25000.00", allocations: [] });
    expect(accepted.status).toBe(201);
    ids.advance = accepted.body.data.id;
    expect(accepted.body.data).toMatchObject({ isAdvance: true, unallocatedAmount: "25000.00", allocatedAmount: "0.00" });

    // L'avance est portée au crédit de 4191, pas de 411.
    const advanceEntry = await prisma.journalEntry.findFirstOrThrow({
      where: { referenceType: "PAYMENT", referenceId: ids.advance },
      select: { lines: { select: { credit: true, account: { select: { code: true } } } } },
    });
    expect(advanceEntry.lines.find((l) => Number(l.credit) > 0)?.account.code).toBe("4191");

    const allocated = await request(server())
      .post(`/api/v1/finance/paiements/${ids.advance}/imputer`)
      .set(as(accountant))
      .send({ allocations: [{ invoiceId: ids.invoiceB, amount: "20000.00" }] });
    expect(allocated.status).toBe(200);
    expect(allocated.body.data).toMatchObject({ unallocatedAmount: "5000.00", isAdvance: true, allocatedAmount: "20000.00" });
    const invoiceB = await prisma.invoice.findUniqueOrThrow({ where: { id: ids.invoiceB }, select: { balance: true, status: true } });
    expect(Number(invoiceB.balance)).toBe(10000);
    expect(invoiceB.status).toBe("PARTIALLY_PAID");
  });

  // ---------------------------------------------------------------------------
  // Décaissement et autorisation (§29)
  // ---------------------------------------------------------------------------

  it("décaissement au-delà du seuil : PENDING_APPROVAL, auto-approbation refusée, autorisation par la finance exécute tout", async () => {
    await setSetting("finance.paymentApprovalThreshold", "50000.00");
    ids.supplierInvoice = await seedSupplierInvoice("FRF-INIT-001", "200000.00", 5);

    const requested = await request(server())
      .post("/api/v1/finance/paiements/decaissement")
      .set(as(accountant))
      .send({ supplierId: ids.supplier, paymentMethodId: ids.methodBank, currency: "XAF", amount: "200000.00", reference: "VIR-001", allocations: [{ supplierInvoiceId: ids.supplierInvoice, amount: "200000.00" }] });
    expect(requested.status).toBe(201);
    ids.disbursement = requested.body.data.id;
    expect(requested.body.data.status).toBe("PENDING_APPROVAL");
    // Rien n'a bougé : ni solde de facture, ni trésorerie, ni écriture.
    expect(Number((await prisma.supplierInvoice.findUniqueOrThrow({ where: { id: ids.supplierInvoice }, select: { balance: true } })).balance)).toBe(200000);
    expect(await prisma.treasuryMovement.count({ where: { referenceType: "PAYMENT", referenceId: ids.disbursement } })).toBe(0);
    expect(await prisma.journalEntry.count({ where: { referenceType: "PAYMENT", referenceId: ids.disbursement } })).toBe(0);
    expect(await prisma.notification.count({ where: { companyId: fixture.companyId, userId: fixture.finance.id, type: "APPROVAL_PENDING", entityId: ids.disbursement } })).toBe(1);

    const self = await request(server()).post(`/api/v1/finance/paiements/${ids.disbursement}/approuver`).set(as(accountant));
    expect(self.status).toBe(403);

    const approved = await request(server()).post(`/api/v1/finance/paiements/${ids.disbursement}/approuver`).set(as(finance));
    expect(approved.status).toBe(200);
    expect(approved.body.data).toMatchObject({ status: "CONFIRMED", approvedById: fixture.finance.id });

    const invoice = await prisma.supplierInvoice.findUniqueOrThrow({ where: { id: ids.supplierInvoice }, select: { status: true, balance: true, amountPaid: true } });
    expect(invoice.status).toBe("PAID");
    expect(Number(invoice.balance)).toBe(0);
    const movement = await prisma.treasuryMovement.findFirstOrThrow({ where: { referenceType: "PAYMENT", referenceId: ids.disbursement }, select: { direction: true, amount: true, bankAccountId: true } });
    expect(movement).toMatchObject({ direction: "OUT", bankAccountId: ids.bank });
    const entry = await prisma.journalEntry.findFirstOrThrow({
      where: { referenceType: "PAYMENT", referenceId: ids.disbursement },
      select: { status: true, journal: { select: { code: true } }, lines: { select: { debit: true, credit: true, account: { select: { code: true } } } } },
    });
    expect(entry.status).toBe("POSTED");
    expect(entry.journal.code).toBe("BQ");
    expect(entry.lines.find((l) => Number(l.debit) > 0)?.account.code).toBe("401");
    expect(entry.lines.find((l) => Number(l.credit) > 0)?.account.code).toBe("521");
  });

  it("un commercial ne décaisse pas (403) mais l'autorisation reste possible pour la finance", async () => {
    const forbidden = await request(server())
      .post("/api/v1/finance/paiements/decaissement")
      .set(as(rep))
      .send({ supplierId: ids.supplier, paymentMethodId: ids.methodCash, currency: "XAF", amount: "1000.00", allocations: [] });
    expect(forbidden.status).toBe(403);
    expect(await prisma.payment.count({ where: { companyId: fixture.companyId, createdById: fixture.salesRep.id } })).toBe(0);
  });

  it("refuse un décaissement, ce qui libère les imputations sans toucher aux soldes", async () => {
    const invoiceId = await seedSupplierInvoice("FRF-INIT-002", "90000.00", 15);
    const requested = await request(server())
      .post("/api/v1/finance/paiements/decaissement")
      .set(as(accountant))
      .send({ supplierId: ids.supplier, paymentMethodId: ids.methodBank, currency: "XAF", amount: "90000.00", reference: "VIR-002", allocations: [{ supplierInvoiceId: invoiceId, amount: "90000.00" }] });
    expect(requested.status).toBe(201);
    const rejected = await request(server()).post(`/api/v1/finance/paiements/${requested.body.data.id}/rejeter`).set(as(finance)).send({ reason: "budget non validé" });
    expect(rejected.status).toBe(200);
    expect(rejected.body.data.status).toBe("CANCELLED");
    expect(Number((await prisma.supplierInvoice.findUniqueOrThrow({ where: { id: invoiceId }, select: { balance: true } })).balance)).toBe(90000);
    expect(await prisma.paymentAllocation.count({ where: { paymentId: requested.body.data.id } })).toBe(0);
  });

  // ---------------------------------------------------------------------------
  // Annulation et immuabilité
  // ---------------------------------------------------------------------------

  it("annule un paiement : tout est contre-passé, la ligne survit, UPDATE et DELETE sont refusés par la base", async () => {
    const invoiceId = await seedInvoice("MED-FAC-2026-000003", "15000.00", 10);
    const created = await request(server())
      .post("/api/v1/finance/paiements/encaissement")
      .set(as(accountant))
      .send({ customerId: ids.customer, paymentMethodId: ids.methodCash, currency: "XAF", amount: "15000.00", allocations: [{ invoiceId, amount: "15000.00" }] });
    expect(created.status).toBe(201);
    const paymentId = created.body.data.id as string;
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId }, select: { status: true } })).status).toBe("PAID");

    const cancelled = await request(server()).post(`/api/v1/finance/paiements/${paymentId}/annuler`).set(as(finance)).send({ reason: "chèque sans provision" });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.status).toBe("CANCELLED");

    // La facture retrouve son solde, le paiement existe toujours.
    const invoice = await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId }, select: { status: true, balance: true, amountPaid: true } });
    expect(Number(invoice.balance)).toBe(15000);
    expect(Number(invoice.amountPaid)).toBe(0);
    expect(invoice.status).toBe("ISSUED");
    expect(await prisma.payment.count({ where: { id: paymentId } })).toBe(1);

    // Deux mouvements opposés, aucun effacé ; deux écritures, la seconde extourne la première.
    const movements = await prisma.treasuryMovement.findMany({ where: { referenceType: "PAYMENT", referenceId: paymentId }, select: { direction: true, amount: true } });
    expect(movements).toHaveLength(2);
    expect(movements.filter((mv) => mv.direction === "IN")).toHaveLength(1);
    expect(movements.filter((mv) => mv.direction === "OUT")).toHaveLength(1);
    const entries = await prisma.journalEntry.findMany({ where: { referenceType: "PAYMENT", referenceId: paymentId }, select: { status: true, reversalOfId: true } });
    expect(entries).toHaveLength(2);
    expect(entries.filter((e) => e.status === "REVERSED")).toHaveLength(1);
    expect(entries.filter((e) => e.status === "POSTED" && e.reversalOfId)).toHaveLength(1);

    // Les déclencheurs SQL : un paiement confirmé ne change pas de montant, et rien ne se supprime.
    const confirmedId = ids.payment;
    await expect(prisma.$executeRawUnsafe(`UPDATE payments SET amount = amount + 1 WHERE id = '${confirmedId}'::uuid`)).rejects.toThrow();
    await expect(prisma.$executeRawUnsafe(`DELETE FROM payments WHERE id = '${confirmedId}'::uuid`)).rejects.toThrow();
    expect(Number((await prisma.payment.findUniqueOrThrow({ where: { id: confirmedId }, select: { amount: true } })).amount)).toBe(70000);
  });

  it("un mouvement de trésorerie ne se modifie ni ne s'efface, sauf pour le rapprochement", async () => {
    const movement = await prisma.treasuryMovement.findFirstOrThrow({ where: { companyId: fixture.companyId, cashAccountId: ids.cash, movementType: "PAYMENT" }, select: { id: true } });
    await expect(prisma.$executeRawUnsafe(`UPDATE treasury_movements SET amount = amount + 1 WHERE id = '${movement.id}'::uuid`)).rejects.toThrow();
    await expect(prisma.$executeRawUnsafe(`DELETE FROM treasury_movements WHERE id = '${movement.id}'::uuid`)).rejects.toThrow();
    // Seul le rapprochement passe.
    await prisma.$executeRawUnsafe(`UPDATE treasury_movements SET reconciled_at = now(), statement_ref = 'TEST' WHERE id = '${movement.id}'::uuid`);
    expect((await prisma.treasuryMovement.findUniqueOrThrow({ where: { id: movement.id }, select: { statementRef: true } })).statementRef).toBe("TEST");
  });

  // ---------------------------------------------------------------------------
  // Trésorerie (§23)
  // ---------------------------------------------------------------------------

  it("transfère de la caisse vers la banque : deux mouvements liés, soldes à jour", async () => {
    const before = await request(server()).get(`/api/v1/finance/banques/${ids.bank}`).set(as(finance));
    const bankBefore = Number(before.body.data.balance);

    const transfer = await request(server())
      .post("/api/v1/finance/tresorerie/transfert")
      .set(as(finance))
      .send({ fromKind: "CASH", fromId: ids.cash, toKind: "BANK", toId: ids.bank, amount: "50000.00", description: "Versement du jour" });
    expect(transfer.status).toBe(200);
    const reference = transfer.body.data.reference as string;
    const movements = await prisma.treasuryMovement.findMany({ where: { referenceType: "TRANSFER", referenceId: reference }, select: { direction: true, amount: true, movementType: true, cashAccountId: true, bankAccountId: true } });
    expect(movements).toHaveLength(2);
    expect(movements.every((mv) => mv.movementType === "TRANSFER")).toBe(true);
    expect(movements.find((mv) => mv.direction === "OUT")?.cashAccountId).toBe(ids.cash);
    expect(movements.find((mv) => mv.direction === "IN")?.bankAccountId).toBe(ids.bank);

    const after = await request(server()).get(`/api/v1/finance/banques/${ids.bank}`).set(as(finance));
    expect(Number(after.body.data.balance)).toBe(bankBefore + 50000);

    const tooMuch = await request(server())
      .post("/api/v1/finance/tresorerie/transfert")
      .set(as(finance))
      .send({ fromKind: "CASH", fromId: ids.cash, toKind: "BANK", toId: ids.bank, amount: "99999999.00" });
    expect(tooMuch.status).toBe(409);
    expect(tooMuch.body.error.messageKey).toBe("errors.treasuryInsufficient");
  });

  it("rapproche des mouvements bancaires et signale l'écart avec le relevé", async () => {
    const journal = await request(server()).get(`/api/v1/finance/banques/${ids.bank}/mouvements`).set(as(finance)).query({ reconciled: "false" });
    expect(journal.status).toBe(200);
    const movementIds = journal.body.data.data.map((row: { id: string }) => row.id).slice(0, 2);
    expect(movementIds.length).toBeGreaterThan(0);

    const bookBalance = journal.body.data.balance.balance as string;
    const reconciled = await request(server())
      .post(`/api/v1/finance/banques/${ids.bank}/rapprochement`)
      .set(as(finance))
      .send({ statementRef: "REL-2026-01", movementIds, statementBalance: "1.00" });
    expect(reconciled.status).toBe(200);
    expect(reconciled.body.data.reconciled).toBe(movementIds.length);
    expect(reconciled.body.data.matches).toBe(false);
    expect(reconciled.body.data.bookBalance).toBe(bookBalance);

    const again = await request(server()).post(`/api/v1/finance/banques/${ids.bank}/rapprochement`).set(as(finance)).send({ statementRef: "REL-2026-01", movementIds });
    expect(again.status).toBe(409);
    expect(again.body.error.messageKey).toBe("errors.alreadyReconciled");
  });

  // ---------------------------------------------------------------------------
  // Dépenses (§23)
  // ---------------------------------------------------------------------------

  it("dépense : soumise, approuvée par un autre, payée avec mouvement et écriture", async () => {
    const category = await request(server()).post("/api/v1/finance/depenses/categories").set(as(finance)).send({ code: "LOYER", name: "Loyers" });
    expect(category.status).toBe(201);

    const created = await request(server())
      .post("/api/v1/finance/depenses")
      .set(as(accountant))
      .send({ categoryId: category.body.data.id, description: "Loyer du dépôt", amount: "30000.00", currency: "XAF" });
    expect(created.status).toBe(201);
    const expenseId = created.body.data.id as string;
    expect(created.body.data.number).toMatch(/^MED-DEP-\d{4}-\d{6}$/);

    expect((await request(server()).post(`/api/v1/finance/depenses/${expenseId}/soumettre`).set(as(accountant))).status).toBe(200);
    const self = await request(server()).post(`/api/v1/finance/depenses/${expenseId}/approuver`).set(as(accountant));
    expect(self.status).toBe(403);

    const approved = await request(server()).post(`/api/v1/finance/depenses/${expenseId}/approuver`).set(as(finance));
    expect(approved.status).toBe(200);
    expect(approved.body.data.status).toBe("APPROVED");

    const cashBefore = Number((await request(server()).get(`/api/v1/finance/caisses/${ids.cash}`).set(as(finance))).body.data.balance);
    const paid = await request(server()).post(`/api/v1/finance/depenses/${expenseId}/payer`).set(as(finance)).send({ paymentMethodId: ids.methodCash });
    expect(paid.status).toBe(200);
    expect(paid.body.data.status).toBe("PAID");

    const movement = await prisma.treasuryMovement.findFirstOrThrow({ where: { referenceType: "EXPENSE", referenceId: expenseId }, select: { direction: true, movementType: true, amount: true } });
    expect(movement).toMatchObject({ direction: "OUT", movementType: "EXPENSE" });
    const cashAfter = Number((await request(server()).get(`/api/v1/finance/caisses/${ids.cash}`).set(as(finance))).body.data.balance);
    expect(cashAfter).toBe(cashBefore - 30000);

    const entry = await prisma.journalEntry.findFirstOrThrow({
      where: { referenceType: "EXPENSE", referenceId: expenseId },
      select: { status: true, lines: { select: { debit: true, credit: true, account: { select: { code: true } } } } },
    });
    expect(entry.status).toBe("POSTED");
    expect(entry.lines.find((l) => Number(l.debit) > 0)?.account.code).toBe("658");
    expect(entry.lines.find((l) => Number(l.credit) > 0)?.account.code).toBe("571");
    // Une dépense payée crée aussi un paiement sortant de partie OTHER.
    expect(await prisma.payment.count({ where: { companyId: fixture.companyId, partyType: "OTHER", direction: "OUT" } })).toBe(1);
  });

  // ---------------------------------------------------------------------------
  // Dettes et créances (§34)
  // ---------------------------------------------------------------------------

  it("saisit une facture fournisseur manuelle, l'émet, l'annule, et passe les échéances", async () => {
    const created = await request(server())
      .post("/api/v1/finance/dettes/factures")
      .set(as(finance))
      .send({ supplierId: ids.supplier, supplierInvoiceNumber: "F-2026-42", issueDate: day(-40), dueDate: day(-10), currency: "XAF", subtotal: "80000.00", taxTotal: "0.00" });
    expect(created.status).toBe(201);
    const invoiceId = created.body.data.id as string;
    expect(created.body.data.status).toBe("DRAFT");

    const issued = await request(server()).post(`/api/v1/finance/dettes/factures/${invoiceId}/emettre`).set(as(finance));
    expect(issued.status).toBe(200);
    expect(issued.body.data.status).toBe("ISSUED");
    const entry = await prisma.journalEntry.findFirstOrThrow({
      where: { referenceType: "SUPPLIER_INVOICE", referenceId: invoiceId },
      select: { journal: { select: { code: true } }, lines: { select: { debit: true, credit: true, account: { select: { code: true } } } } },
    });
    expect(entry.journal.code).toBe("ACH");
    expect(entry.lines.find((l) => Number(l.credit) > 0)?.account.code).toBe("401");

    const marked = await request(server()).post("/api/v1/finance/dettes/marquer-echues").set(as(finance));
    expect(marked.status).toBe(200);
    expect(marked.body.data.marked).toBeGreaterThanOrEqual(1);
    expect((await prisma.supplierInvoice.findUniqueOrThrow({ where: { id: invoiceId }, select: { status: true } })).status).toBe("OVERDUE");

    const schedule = await request(server()).get("/api/v1/finance/dettes/echeances").set(as(finance)).query({ days: 60 });
    expect(schedule.status).toBe(200);
    expect(schedule.body.data.data.some((row: { id: string }) => row.id === invoiceId)).toBe(true);

    const payables = await request(server()).get("/api/v1/finance/dettes").set(as(finance));
    expect(payables.status).toBe(200);
    expect(Number(payables.body.data[0].total)).toBeGreaterThan(0);

    const cancelled = await request(server()).post(`/api/v1/finance/dettes/factures/${invoiceId}/annuler`).set(as(finance)).send({ reason: "double saisie" });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.status).toBe("CANCELLED");
    expect(await prisma.journalEntry.count({ where: { referenceType: "SUPPLIER_INVOICE", referenceId: invoiceId, status: "REVERSED" } })).toBe(1);
  });

  it("créances : encours par client, balance âgée, retards et état de compte cohérent", async () => {
    const receivables = await request(server()).get("/api/v1/finance/creances").set(as(finance));
    expect(receivables.status).toBe(200);
    const row = receivables.body.data.find((r: { customerId: string }) => r.customerId === ids.customer);
    expect(row).toBeTruthy();
    expect(Number(row.total)).toBeGreaterThan(0);

    const aging = await request(server()).get("/api/v1/finance/creances/balance-agee").set(as(finance));
    expect(aging.status).toBe(200);
    const buckets = aging.body.data.totals;
    const bucketSum = ["current", "d0_30", "d31_60", "d61_90", "d90_plus"].reduce((sum, key) => sum + Number(buckets[key]), 0);
    expect(bucketSum).toBeCloseTo(Number(aging.body.data.total), 2);

    const late = await request(server()).get("/api/v1/finance/creances/retards").set(as(finance));
    expect(late.status).toBe(200);

    const statement = await request(server()).get(`/api/v1/finance/creances/${ids.customer}/releve`).set(as(finance)).query({ to: day(1) });
    expect(statement.status).toBe(200);
    const data = statement.body.data;
    expect(data.company.name).toBeTruthy();
    // Solde final = initial + factures − avoirs − paiements.
    const expected = Number(data.openingBalance) + Number(data.totalInvoiced) - Number(data.totalCredited) - Number(data.totalPaid);
    expect(Number(data.closingBalance)).toBeCloseTo(expected, 2);
    // L'écart avec la somme des soldes de factures, c'est l'avance non imputée.
    expect(Number(data.closingBalance)).toBeCloseTo(Number(data.openBalance) - Number(data.unallocatedAdvances), 2);
    expect(data.entries.at(-1).balance).toBe(data.closingBalance);
    expect(await prisma.auditLog.count({ where: { companyId: fixture.companyId, module: "finance", action: "PRINT", entityType: "customer" } })).toBeGreaterThanOrEqual(1);
  });

  it("produit le reçu imprimable d'un encaissement", async () => {
    const receipt = await request(server()).get(`/api/v1/finance/paiements/${ids.payment}/recu`).set(as(finance));
    expect(receipt.status).toBe(200);
    expect(receipt.body.data.payment.receiptNumber).toMatch(/^MED-REC-/);
    expect(receipt.body.data.payment.allocations).toHaveLength(2);
    expect(receipt.body.data.company.name).toBeTruthy();
  });

  it("exporte les paiements en CSV", async () => {
    const response = await request(server()).get("/api/v1/finance/paiements/export").set(as(finance)).query({ format: "csv" });
    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("text/csv");
    expect(response.text).toContain("Numéro");
    expect(await prisma.auditLog.count({ where: { companyId: fixture.companyId, module: "finance", action: "EXPORT" } })).toBeGreaterThanOrEqual(1);
  });

  it("configure un mode de paiement : fournisseur et paramètres libres, puis effacés", async () => {
    const configured = await request(server())
      .patch(`/api/v1/finance/modes-paiement/${ids.methodMomo}`)
      .set(as(admin))
      .send({ providerName: "Opérateur Test", providerConfig: { marchand: "MED-001", pointDeVente: "SIEGE" }, feePercent: "1.50" });
    expect(configured.status).toBe(200);
    expect(configured.body.data).toMatchObject({ providerName: "Opérateur Test", feePercent: "1.50" });
    expect(configured.body.data.providerConfig).toEqual({ marchand: "MED-001", pointDeVente: "SIEGE" });

    // `null` efface la colonne Json au lieu de la laisser telle quelle.
    const cleared = await request(server()).patch(`/api/v1/finance/modes-paiement/${ids.methodMomo}`).set(as(admin)).send({ providerConfig: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.data.providerConfig).toBeNull();

    // Le paramétrage est réservé : un comptable ne le touche pas.
    expect((await request(server()).patch(`/api/v1/finance/modes-paiement/${ids.methodMomo}`).set(as(accountant)).send({ name: "X" })).status).toBe(403);
  });

  it("alimente le bloc finance du tableau de bord", async () => {
    const dashboard = await request(server()).get("/api/v1/dashboard").set(as(finance));
    expect(dashboard.status).toBe(200);
    const block = dashboard.body.data.finance;
    expect(block).toHaveProperty("payables");
    expect(block).toHaveProperty("collections");
    const cash = await request(server()).get(`/api/v1/finance/caisses/${ids.cash}`).set(as(finance));
    expect(block.cashBalance).toBe(cash.body.data.balance);
    expect(Number(block.collections)).toBeGreaterThan(0);
    expect(Number(block.receivables)).toBeGreaterThan(0);
  });

  it("exige une référence quand le mode l'impose", async () => {
    const response = await request(server())
      .post("/api/v1/finance/paiements/encaissement")
      .set(as(accountant))
      .send({ customerId: ids.customer, paymentMethodId: ids.methodMomo, currency: "XAF", amount: "1000.00", allocations: [] });
    expect(response.status).toBe(409);
    expect(response.body.error.messageKey).toBe("errors.referenceRequired");
  });
});
