import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../../src/core/db.js";
import { seedChartOfAccounts } from "../../src/modules/accounting/chart-of-accounts.js";
import { closeTestApp, hasDatabase, seedTestCompany, testApp, tokenFor, type TestFixture } from "../fixtures/company.js";

const describeDb = hasDatabase ? describe : describe.skip;

/**
 * Comptabilité (§25) : plan comptable, écriture manuelle, équilibre exigé à la
 * comptabilisation, immuabilité d'une écriture comptabilisée, extourne, grand
 * livre, balance et compte de résultat.
 */
describeDb("comptabilité : plan comptable, écritures, grand livre, balance, résultat", () => {
  let app: INestApplication;
  let fixture: TestFixture;
  let admin: string;
  let accountant: string;
  let rep: string;
  const server = () => app.getHttpServer();
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  const ids: Record<string, string> = {};
  const today = () => new Date().toISOString().slice(0, 10);

  const accountId = async (code: string) => (await prisma.account.findFirstOrThrow({ where: { companyId: fixture.companyId, code }, select: { id: true } })).id;

  beforeAll(async () => {
    app = await testApp();
    fixture = await seedTestCompany();
    admin = await tokenFor(app, fixture.admin.email);
    accountant = await tokenFor(app, fixture.accountant.email);
    rep = await tokenFor(app, fixture.salesRep.email);
  });
  afterAll(closeTestApp);

  it("initialise le plan comptable SYSCOHADA simplifié et les journaux, sans doublon", async () => {
    const first = await request(server()).post("/api/v1/comptabilite/comptes/initialiser").set(as(admin));
    expect(first.status).toBe(200);
    expect(first.body.data.accounts).toBeGreaterThan(10);
    expect(first.body.data.journals).toBe(6);

    // Idempotent : un second appel ne recrée rien.
    const second = await request(server()).post("/api/v1/comptabilite/comptes/initialiser").set(as(admin));
    expect(second.body.data).toMatchObject({ accounts: 0, journals: 0 });

    const tree = await request(server()).get("/api/v1/comptabilite/comptes/arborescence").set(as(accountant));
    expect(tree.status).toBe(200);
    const codes = tree.body.data.map((row: { code: string }) => row.code);
    for (const code of ["401", "411", "445", "521", "571", "31", "601", "603", "62", "63", "701", "4191", "4091", "66", "658", "758"]) {
      expect(codes, `compte ${code}`).toContain(code);
    }
    const customers = tree.body.data.find((row: { code: string }) => row.code === "411");
    expect(customers).toMatchObject({ type: "ASSET", isSystem: true, isHeader: false });
    expect(customers.parentId).toBeTruthy();

    const journals = await request(server()).get("/api/v1/comptabilite/journaux").set(as(accountant));
    expect(journals.body.data.map((j: { code: string }) => j.code).sort()).toEqual(["ACH", "BQ", "CAI", "OD", "STK", "VTE"]);
    ids.journalOd = journals.body.data.find((j: { code: string }) => j.code === "OD").id;
    ids.cash = await accountId("571");
    ids.customers = await accountId("411");
    ids.sales = await accountId("701");
    ids.charges = await accountId("658");
  });

  it("refuse de mouvementer un compte de regroupement", async () => {
    const header = await prisma.account.findFirstOrThrow({ where: { companyId: fixture.companyId, code: "4" }, select: { id: true } });
    const response = await request(server())
      .post("/api/v1/comptabilite/ecritures")
      .set(as(accountant))
      .send({ journalId: ids.journalOd, description: "Essai sur un compte de regroupement", lines: [{ accountId: header.id, debit: "100.00", credit: "0.00" }, { accountId: ids.cash, debit: "0.00", credit: "100.00" }] });
    expect(response.status).toBe(409);
    expect(response.body.error.messageKey).toBe("errors.headerAccountNotPostable");
  });

  it("écriture manuelle déséquilibrée : enregistrée en brouillon, refusée à la comptabilisation", async () => {
    const created = await request(server())
      .post("/api/v1/comptabilite/ecritures")
      .set(as(accountant))
      .send({
        journalId: ids.journalOd,
        entryDate: today(),
        description: "Régularisation déséquilibrée",
        lines: [
          { accountId: ids.charges, debit: "5000.00", credit: "0.00" },
          { accountId: ids.cash, debit: "0.00", credit: "4000.00" },
        ],
      });
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ status: "DRAFT", totalDebit: "5000.00", totalCredit: "4000.00", balanced: false });
    ids.unbalanced = created.body.data.id;

    const posted = await request(server()).post(`/api/v1/comptabilite/ecritures/${ids.unbalanced}/comptabiliser`).set(as(accountant));
    expect(posted.status).toBe(409);
    expect(posted.body.error.messageKey).toBe("errors.entryUnbalanced");
    expect((await prisma.journalEntry.findUniqueOrThrow({ where: { id: ids.unbalanced }, select: { status: true } })).status).toBe("DRAFT");

    // Corrigée, elle passe.
    const fixed = await request(server())
      .patch(`/api/v1/comptabilite/ecritures/${ids.unbalanced}`)
      .set(as(accountant))
      .send({ lines: [{ accountId: ids.charges, debit: "5000.00", credit: "0.00" }, { accountId: ids.cash, debit: "0.00", credit: "5000.00" }] });
    expect(fixed.status).toBe(200);
    expect(fixed.body.data.balanced).toBe(true);
  });

  it("comptabilise une écriture : signée, immuable en base, puis extournée", async () => {
    const posted = await request(server()).post(`/api/v1/comptabilite/ecritures/${ids.unbalanced}/comptabiliser`).set(as(accountant));
    expect(posted.status).toBe(200);
    expect(posted.body.data).toMatchObject({ status: "POSTED", totalDebit: "5000.00", totalCredit: "5000.00", postedById: fixture.accountant.id });
    expect(posted.body.data.postedAt).toBeTruthy();

    // Le déclencheur SQL : une écriture comptabilisée ne se modifie plus.
    await expect(prisma.$executeRawUnsafe(`UPDATE journal_entries SET description = 'falsifiée' WHERE id = '${ids.unbalanced}'::uuid`)).rejects.toThrow();
    await expect(prisma.$executeRawUnsafe(`DELETE FROM journal_entries WHERE id = '${ids.unbalanced}'::uuid`)).rejects.toThrow();
    await expect(prisma.$executeRawUnsafe(`UPDATE journal_entry_lines SET debit = debit + 1 WHERE entry_id = '${ids.unbalanced}'::uuid`)).rejects.toThrow();
    expect((await prisma.journalEntry.findUniqueOrThrow({ where: { id: ids.unbalanced }, select: { description: true } })).description).toBe("Régularisation déséquilibrée");

    const reversed = await request(server()).post(`/api/v1/comptabilite/ecritures/${ids.unbalanced}/extourner`).set(as(accountant)).send({ reason: "erreur de saisie" });
    expect(reversed.status).toBe(200);
    expect(reversed.body.data.status).toBe("POSTED");
    expect(reversed.body.data.reversalOfId).toBe(ids.unbalanced);
    // Les sens sont inversés.
    expect(reversed.body.data.lines.find((l: { accountCode: string }) => l.accountCode === "658").credit).toBe("5000.00");
    expect(reversed.body.data.lines.find((l: { accountCode: string }) => l.accountCode === "571").debit).toBe("5000.00");
    expect((await prisma.journalEntry.findUniqueOrThrow({ where: { id: ids.unbalanced }, select: { status: true, reversedById: true } })).status).toBe("REVERSED");

    const audit = await prisma.auditLog.count({ where: { companyId: fixture.companyId, module: "accounting", entityType: "journal_entry" } });
    expect(audit).toBeGreaterThanOrEqual(3);
  });

  it("grand livre, balance et résultat restent cohérents", async () => {
    // Une vente et un encaissement en écritures manuelles : produits et trésorerie.
    const post = async (description: string, lines: Array<{ accountId: string; debit: string; credit: string }>) => {
      const created = await request(server()).post("/api/v1/comptabilite/ecritures").set(as(accountant)).send({ journalId: ids.journalOd, entryDate: today(), description, lines });
      expect(created.status).toBe(201);
      const posted = await request(server()).post(`/api/v1/comptabilite/ecritures/${created.body.data.id}/comptabiliser`).set(as(accountant));
      expect(posted.status).toBe(200);
      return posted.body.data.number as string;
    };
    await post("Vente comptant", [
      { accountId: ids.customers, debit: "120000.00", credit: "0.00" },
      { accountId: ids.sales, debit: "0.00", credit: "120000.00" },
    ]);
    await post("Encaissement", [
      { accountId: ids.cash, debit: "120000.00", credit: "0.00" },
      { accountId: ids.customers, debit: "0.00", credit: "120000.00" },
    ]);

    const ledger = await request(server()).get("/api/v1/comptabilite/grand-livre").set(as(accountant)).query({ accountId: ids.customers });
    expect(ledger.status).toBe(200);
    expect(ledger.body.data.account.code).toBe("411");
    expect(ledger.body.data.totalDebit).toBe("120000.00");
    expect(ledger.body.data.totalCredit).toBe("120000.00");
    expect(ledger.body.data.closingBalance).toBe("0.00");
    // Le solde progressif suit les lignes.
    expect(ledger.body.data.data.at(-1).balance).toBe(ledger.body.data.closingBalance);

    const balance = await request(server()).get("/api/v1/comptabilite/balance").set(as(accountant));
    expect(balance.status).toBe(200);
    expect(balance.body.data.balanced).toBe(true);
    expect(balance.body.data.totalDebit).toBe(balance.body.data.totalCredit);
    const cashRow = balance.body.data.accounts.find((a: { code: string }) => a.code === "571");
    // 120 000 encaissés − 5 000 de la charge, extournée : 120 000.
    expect(cashRow.balance).toBe("120000.00");

    const income = await request(server()).get("/api/v1/comptabilite/resultat").set(as(accountant));
    expect(income.status).toBe(200);
    expect(income.body.data.totalRevenue).toBe("120000.00");
    // La charge de 5 000 a été extournée : elle ne pèse plus.
    expect(income.body.data.totalExpenses).toBe("0.00");
    expect(income.body.data.result).toBe("120000.00");
  });

  it("filtre les écritures par journal, période, compte et référence, et les exporte", async () => {
    const byAccount = await request(server()).get("/api/v1/comptabilite/ecritures").set(as(accountant)).query({ accountId: ids.sales });
    expect(byAccount.status).toBe(200);
    expect(byAccount.body.data).toHaveLength(1);
    expect(byAccount.body.data[0].description).toBe("Vente comptant");

    const byJournal = await request(server()).get("/api/v1/comptabilite/ecritures").set(as(accountant)).query({ journalId: ids.journalOd, status: "POSTED" });
    expect(byJournal.body.data.every((e: { status: string }) => e.status === "POSTED")).toBe(true);

    const byReference = await request(server()).get("/api/v1/comptabilite/ecritures").set(as(accountant)).query({ referenceType: "MANUAL" });
    expect(byReference.body.meta.total).toBeGreaterThanOrEqual(3);

    const exported = await request(server()).get("/api/v1/comptabilite/export").set(as(accountant)).query({ format: "csv" });
    expect(exported.status).toBe(200);
    expect(exported.headers["content-type"]).toContain("text/csv");
    expect(exported.text).toContain("Débit");
  });

  it("ferme la comptabilité à qui n'a pas les droits", async () => {
    expect((await request(server()).get("/api/v1/comptabilite/ecritures").set(as(rep))).status).toBe(403);
    expect((await request(server()).post("/api/v1/comptabilite/comptes").set(as(rep)).send({ code: "999", name: "Compte pirate", type: "EXPENSE" })).status).toBe(403);
  });

  it("crée et modifie un compte, mais protège le code d'un compte système", async () => {
    const created = await request(server()).post("/api/v1/comptabilite/comptes").set(as(accountant)).send({ code: "6581", name: "Frais bancaires", type: "EXPENSE", parentId: ids.charges });
    expect(created.status).toBe(201);
    const updated = await request(server()).patch(`/api/v1/comptabilite/comptes/${created.body.data.id}`).set(as(accountant)).send({ name: "Frais et commissions bancaires" });
    expect(updated.status).toBe(200);
    expect(updated.body.data.name).toBe("Frais et commissions bancaires");

    const system = await accountId("571");
    const refused = await request(server()).patch(`/api/v1/comptabilite/comptes/${system}`).set(as(accountant)).send({ code: "5710" });
    expect(refused.status).toBe(409);
    expect(refused.body.error.messageKey).toBe("errors.systemAccountImmutable");
  });

  it("le plan comptable semé hors API donne les mêmes comptes", async () => {
    const company = await prisma.company.create({ data: { slug: `compta-${Date.now()}`, name: "Société bis", code: "BIS" }, select: { id: true } });
    const result = await seedChartOfAccounts(prisma, company.id);
    expect(result.journals).toBe(6);
    expect(await prisma.account.count({ where: { companyId: company.id, code: "411" } })).toBe(1);
  });
});
