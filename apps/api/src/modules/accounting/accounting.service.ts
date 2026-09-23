import { Injectable } from "@nestjs/common";
import ExcelJS from "exceljs";
import {
  money,
  type CreateAccountInput,
  type CreateJournalEntryInput,
  type CreateJournalInput,
  type ExportAccountingQuery,
  type IncomeStatementQuery,
  type LedgerQuery,
  type ListAccountsQuery,
  type ListJournalEntriesQuery,
  type TrialBalanceQuery,
  type UpdateAccountInput,
  type UpdateJournalEntryInput,
  type UpdateJournalInput,
} from "@medpharma/shared";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient, type TxClient } from "../../core/db.js";
import { exportTablePdf } from "../../core/pdf/export-pdf.js";
import { BusinessRuleError, NotFoundError } from "../../core/errors.js";
import { nextDocumentNumber } from "../../core/numbering.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { seedChartOfAccounts } from "./chart-of-accounts.js";
import {
  postCreditNoteEntry,
  postCustomerPaymentEntry,
  postExpenseEntry,
  postGoodsReceiptEntry,
  postInvoiceEntry,
  postStockAdjustmentEntry,
  postSupplierInvoiceEntry,
  postSupplierPaymentEntry,
  reverseEntriesOf,
  reverseEntry,
  type PostedEntry,
} from "./postings.js";

/**
 * Comptabilité (§25) : plan comptable, journaux, écritures, grand livre,
 * balance et compte de résultat.
 *
 * Les écritures automatiques vivent dans `postings.ts` — des fonctions sans
 * injection que les ventes, les achats et le stock appellent directement.
 * `postDocument` les rassemble ici pour qui a déjà le service sous la main.
 */

export const m = (value: Prisma.Decimal | string | number | null | undefined): string =>
  money.normalize(value === null || value === undefined ? "0" : String(value));

const isoDate = (value: Date | null | undefined): string | null => (value ? value.toISOString().slice(0, 10) : null);
const dateOnly = (value: string): Date => new Date(`${value}T00:00:00.000Z`);
/** Ce qui figure aux états : une écriture comptabilisée, et une extournée que son extourne annule. */
const IN_BOOKS = ["POSTED", "REVERSED"] as const;

const todayUtc = (): Date => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
};

const accountSelect = {
  id: true, code: true, name: true, nameAr: true, type: true, isHeader: true, isSystem: true, status: true, parentId: true, createdAt: true,
} satisfies Prisma.AccountSelect;

const entrySelect = {
  id: true, number: true, status: true, entryDate: true, description: true, referenceType: true, referenceId: true, referenceNumber: true,
  totalDebit: true, totalCredit: true, postedById: true, postedAt: true, reversalOfId: true, reversedById: true, reversedAt: true, createdById: true, createdAt: true,
  journal: { select: { id: true, code: true, name: true, type: true } },
  lines: {
    select: { id: true, accountId: true, lineOrder: true, description: true, debit: true, credit: true, partyType: true, partyId: true, account: { select: { code: true, name: true, nameAr: true, type: true } } },
    orderBy: { lineOrder: "asc" },
  },
} satisfies Prisma.JournalEntrySelect;

type AccountRow = Prisma.AccountGetPayload<{ select: typeof accountSelect }>;
type EntryRow = Prisma.JournalEntryGetPayload<{ select: typeof entrySelect }>;

export function shapeAccount(row: AccountRow) {
  return {
    id: row.id, code: row.code, name: row.name, nameAr: row.nameAr, type: row.type,
    isHeader: row.isHeader, isSystem: row.isSystem, status: row.status, parentId: row.parentId,
    createdAt: row.createdAt.toISOString(),
  };
}

export function shapeEntry(row: EntryRow) {
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    entryDate: isoDate(row.entryDate)!,
    description: row.description,
    referenceType: row.referenceType,
    referenceId: row.referenceId,
    referenceNumber: row.referenceNumber,
    totalDebit: m(row.totalDebit),
    totalCredit: m(row.totalCredit),
    balanced: money.equals(m(row.totalDebit), m(row.totalCredit)),
    journal: row.journal,
    postedById: row.postedById,
    postedAt: row.postedAt?.toISOString() ?? null,
    reversalOfId: row.reversalOfId,
    reversedById: row.reversedById,
    reversedAt: row.reversedAt?.toISOString() ?? null,
    createdById: row.createdById,
    createdAt: row.createdAt.toISOString(),
    lines: row.lines.map((line) => ({
      id: line.id,
      accountId: line.accountId,
      accountCode: line.account.code,
      accountName: line.account.name,
      accountNameAr: line.account.nameAr,
      accountType: line.account.type,
      lineOrder: line.lineOrder,
      description: line.description,
      debit: m(line.debit),
      credit: m(line.credit),
      partyType: line.partyType,
      partyId: line.partyId,
    })),
  };
}

export type JournalEntryView = ReturnType<typeof shapeEntry>;

@Injectable()
export class AccountingService {
  // ---------------------------------------------------------------------------
  // Écritures automatiques (§25)
  // ---------------------------------------------------------------------------

  /**
   * Le point d'entrée unique des écritures automatiques : un document source,
   * son écriture. Les services qui ne veulent pas dépendre du module appellent
   * directement les fonctions de `postings.ts`.
   */
  async postDocument(
    tx: TxClient,
    document:
      | { kind: "INVOICE"; companyId: string; userId: string | null; invoice: Parameters<typeof postInvoiceEntry>[1]["invoice"] }
      | { kind: "CREDIT_NOTE"; companyId: string; userId: string | null; creditNote: Parameters<typeof postCreditNoteEntry>[1]["creditNote"] }
      | { kind: "SUPPLIER_INVOICE"; companyId: string; userId: string | null; invoice: Parameters<typeof postSupplierInvoiceEntry>[1]["invoice"] }
      | { kind: "CUSTOMER_PAYMENT"; companyId: string; userId: string | null; payment: Parameters<typeof postCustomerPaymentEntry>[1]["payment"] }
      | { kind: "SUPPLIER_PAYMENT"; companyId: string; userId: string | null; payment: Parameters<typeof postSupplierPaymentEntry>[1]["payment"] }
      | { kind: "EXPENSE"; companyId: string; userId: string | null; expense: Parameters<typeof postExpenseEntry>[1]["expense"] }
      | { kind: "GOODS_RECEIPT"; companyId: string; userId: string | null; receipt: Parameters<typeof postGoodsReceiptEntry>[1]["receipt"] }
      | { kind: "STOCK_ADJUSTMENT"; companyId: string; userId: string | null; adjustment: Parameters<typeof postStockAdjustmentEntry>[1]["adjustment"] },
  ): Promise<PostedEntry | null> {
    const { companyId, userId } = document;
    switch (document.kind) {
      case "INVOICE":
        return postInvoiceEntry(tx, { companyId, userId, invoice: document.invoice });
      case "CREDIT_NOTE":
        return postCreditNoteEntry(tx, { companyId, userId, creditNote: document.creditNote });
      case "SUPPLIER_INVOICE":
        return postSupplierInvoiceEntry(tx, { companyId, userId, invoice: document.invoice });
      case "CUSTOMER_PAYMENT":
        return postCustomerPaymentEntry(tx, { companyId, userId, payment: document.payment });
      case "SUPPLIER_PAYMENT":
        return postSupplierPaymentEntry(tx, { companyId, userId, payment: document.payment });
      case "EXPENSE":
        return postExpenseEntry(tx, { companyId, userId, expense: document.expense });
      case "GOODS_RECEIPT":
        return postGoodsReceiptEntry(tx, { companyId, userId, receipt: document.receipt });
      case "STOCK_ADJUSTMENT":
        return postStockAdjustmentEntry(tx, { companyId, userId, adjustment: document.adjustment });
    }
  }

  // ---------------------------------------------------------------------------
  // Plan comptable
  // ---------------------------------------------------------------------------

  async initialise(actor: RequestActor, auditor: AuditActor) {
    return transaction(async (tx) => {
      const result = await seedChartOfAccounts(tx, actor.companyId);
      await recordAudit(tx, auditor, {
        action: "CONFIG_CHANGE", module: "accounting", entityType: "account",
        summary: `Plan comptable initialisé : ${result.accounts} compte(s) et ${result.journals} journal(aux) créé(s)`,
        after: result,
      });
      return result;
    });
  }

  async listAccounts(actor: RequestActor, query: ListAccountsQuery) {
    const where: Prisma.AccountWhereInput = {
      companyId: actor.companyId,
      ...(query.type ? { type: query.type } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.parentId ? { parentId: query.parentId } : {}),
      ...(query.q ? { OR: [{ code: { contains: query.q, mode: "insensitive" } }, { name: { contains: query.q, mode: "insensitive" } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.account.findMany({ where, select: accountSelect, orderBy: { code: "asc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.account.count({ where }),
    ]);
    return { data: rows.map(shapeAccount), total };
  }

  /** Le plan entier, à plat mais trié par code : le client en tire l'arborescence. */
  async accountTree(actor: RequestActor) {
    const rows = await prisma.account.findMany({ where: { companyId: actor.companyId }, select: accountSelect, orderBy: { code: "asc" }, take: 5000 });
    return rows.map(shapeAccount);
  }

  private async accountOf(db: DbClient, companyId: string, id: string): Promise<AccountRow> {
    const row = await db.account.findFirst({ where: { id, companyId }, select: accountSelect });
    if (!row) throw new NotFoundError("Compte comptable");
    return row;
  }

  async createAccount(actor: RequestActor, input: CreateAccountInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      if (input.parentId) await this.accountOf(tx, actor.companyId, input.parentId);
      const created = await tx.account.create({
        data: {
          companyId: actor.companyId, code: input.code, name: input.name, nameAr: input.nameAr ?? null, type: input.type,
          parentId: input.parentId ?? null, isHeader: input.isHeader, isSystem: false, status: input.status,
        },
        select: accountSelect,
      });
      await recordAudit(tx, auditor, { action: "CREATE", module: "accounting", entityType: "account", entityId: created.id, summary: `Compte ${created.code} — ${created.name} créé`, after: shapeAccount(created) });
      return shapeAccount(created);
    });
  }

  async updateAccount(actor: RequestActor, id: string, input: UpdateAccountInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await this.accountOf(tx, actor.companyId, id);
      if (before.isSystem && (input.code !== undefined || input.type !== undefined)) {
        throw new BusinessRuleError(`Le compte système ${before.code} ne change ni de code ni de type`, "BUSINESS_RULE", { messageKey: "errors.systemAccountImmutable" });
      }
      if (input.parentId) {
        if (input.parentId === id) throw new BusinessRuleError("Un compte ne peut pas être son propre parent", "BUSINESS_RULE", { messageKey: "errors.accountSelfParent" });
        await this.accountOf(tx, actor.companyId, input.parentId);
      }
      const after = await tx.account.update({
        where: { id },
        data: {
          ...(input.code !== undefined ? { code: input.code } : {}),
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.nameAr !== undefined ? { nameAr: input.nameAr } : {}),
          ...(input.type !== undefined ? { type: input.type } : {}),
          ...(input.parentId !== undefined ? { parentId: input.parentId } : {}),
          ...(input.isHeader !== undefined ? { isHeader: input.isHeader } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
        },
        select: accountSelect,
      });
      await recordAudit(tx, auditor, { action: "UPDATE", module: "accounting", entityType: "account", entityId: id, summary: `Compte ${after.code} modifié`, before: shapeAccount(before), after: shapeAccount(after) });
      return shapeAccount(after);
    });
  }

  // ---------------------------------------------------------------------------
  // Journaux
  // ---------------------------------------------------------------------------

  async listJournals(actor: RequestActor) {
    const rows = await prisma.journal.findMany({ where: { companyId: actor.companyId }, select: { id: true, code: true, name: true, type: true, createdAt: true }, orderBy: { code: "asc" } });
    return rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
  }

  async createJournal(actor: RequestActor, input: CreateJournalInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const created = await tx.journal.create({ data: { companyId: actor.companyId, code: input.code, name: input.name, type: input.type }, select: { id: true, code: true, name: true, type: true, createdAt: true } });
      await recordAudit(tx, auditor, { action: "CREATE", module: "accounting", entityType: "journal", entityId: created.id, summary: `Journal ${created.code} — ${created.name} créé`, after: { code: created.code, name: created.name, type: created.type } });
      return { ...created, createdAt: created.createdAt.toISOString() };
    });
  }

  async updateJournal(actor: RequestActor, id: string, input: UpdateJournalInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await tx.journal.findFirst({ where: { id, companyId: actor.companyId }, select: { id: true, code: true, name: true, type: true } });
      if (!before) throw new NotFoundError("Journal");
      const after = await tx.journal.update({
        where: { id },
        data: { ...(input.code !== undefined ? { code: input.code } : {}), ...(input.name !== undefined ? { name: input.name } : {}), ...(input.type !== undefined ? { type: input.type } : {}) },
        select: { id: true, code: true, name: true, type: true, createdAt: true },
      });
      await recordAudit(tx, auditor, { action: "UPDATE", module: "accounting", entityType: "journal", entityId: id, summary: `Journal ${after.code} modifié`, before, after: { code: after.code, name: after.name, type: after.type } });
      return { ...after, createdAt: after.createdAt.toISOString() };
    });
  }

  // ---------------------------------------------------------------------------
  // Écritures
  // ---------------------------------------------------------------------------

  private async load(db: DbClient, companyId: string, id: string): Promise<EntryRow> {
    const row = await db.journalEntry.findFirst({ where: { id, companyId }, select: entrySelect });
    if (!row) throw new NotFoundError("Écriture comptable");
    return row;
  }

  private entryWhere(actor: RequestActor, query: ListJournalEntriesQuery): Prisma.JournalEntryWhereInput {
    return {
      companyId: actor.companyId,
      ...(query.journalId ? { journalId: query.journalId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.referenceType ? { referenceType: query.referenceType } : {}),
      ...(query.referenceId ? { referenceId: query.referenceId } : {}),
      ...(query.accountId ? { lines: { some: { accountId: query.accountId } } } : {}),
      ...(query.from || query.to ? { entryDate: { ...(query.from ? { gte: dateOnly(query.from) } : {}), ...(query.to ? { lte: dateOnly(query.to) } : {}) } } : {}),
      ...(query.q
        ? { OR: [{ number: { contains: query.q, mode: "insensitive" } }, { description: { contains: query.q, mode: "insensitive" } }, { referenceNumber: { contains: query.q, mode: "insensitive" } }] }
        : {}),
    };
  }

  async listEntries(actor: RequestActor, query: ListJournalEntriesQuery) {
    const where = this.entryWhere(actor, query);
    const [rows, total] = await Promise.all([
      prisma.journalEntry.findMany({ where, select: entrySelect, orderBy: [{ entryDate: "desc" }, { number: "desc" }], skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.journalEntry.count({ where }),
    ]);
    return { data: rows.map(shapeEntry), total };
  }

  async getEntry(actor: RequestActor, id: string) {
    return shapeEntry(await this.load(prisma, actor.companyId, id));
  }

  private async resolveLines(tx: TxClient, companyId: string, lines: CreateJournalEntryInput["lines"]) {
    const ids = [...new Set(lines.map((l) => l.accountId))];
    const accounts = await tx.account.findMany({ where: { id: { in: ids }, companyId }, select: { id: true, code: true, isHeader: true, status: true } });
    if (accounts.length !== ids.length) throw new NotFoundError("Compte comptable");
    const header = accounts.find((a) => a.isHeader);
    if (header) throw new BusinessRuleError(`Le compte ${header.code} est un compte de regroupement : il ne se mouvemente pas`, "BUSINESS_RULE", { messageKey: "errors.headerAccountNotPostable", messageParams: { code: header.code } });
    const inactive = accounts.find((a) => a.status !== "ACTIVE");
    if (inactive) throw new BusinessRuleError(`Le compte ${inactive.code} est inactif`, "BUSINESS_RULE", { messageKey: "errors.accountInactiveCode", messageParams: { code: inactive.code } });
    return lines.map((line, index) => ({
      accountId: line.accountId,
      lineOrder: index,
      description: line.description ?? null,
      debit: money.normalize(line.debit),
      credit: money.normalize(line.credit),
      partyType: line.partyType ?? null,
      partyId: line.partyId ?? null,
    }));
  }

  /** Une écriture manuelle naît en brouillon : elle n'entre en comptabilité qu'à la comptabilisation. */
  async createEntry(actor: RequestActor, input: CreateJournalEntryInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const journal = await tx.journal.findFirst({ where: { id: input.journalId, companyId: actor.companyId }, select: { id: true, code: true } });
      if (!journal) throw new NotFoundError("Journal");
      const lines = await this.resolveLines(tx, actor.companyId, input.lines);
      const number = await nextDocumentNumber(tx, actor.companyId, "JOURNAL_ENTRY");
      const created = await tx.journalEntry.create({
        data: {
          companyId: actor.companyId, journalId: journal.id, number, status: "DRAFT",
          entryDate: input.entryDate ? dateOnly(input.entryDate) : todayUtc(),
          description: input.description, referenceType: "MANUAL", referenceNumber: input.referenceNumber ?? null,
          totalDebit: money.sum(lines.map((l) => l.debit)), totalCredit: money.sum(lines.map((l) => l.credit)),
          createdById: actor.id, lines: { create: lines },
        },
        select: entrySelect,
      });
      await recordAudit(tx, auditor, {
        action: "CREATE", module: "accounting", entityType: "journal_entry", entityId: created.id,
        summary: `Écriture ${number} créée en brouillon au journal ${journal.code} : débit ${m(created.totalDebit)}, crédit ${m(created.totalCredit)}`,
        after: { number, journal: journal.code, description: input.description, totalDebit: m(created.totalDebit), totalCredit: m(created.totalCredit), lines: lines.length },
      });
      return shapeEntry(created);
    });
  }

  async updateEntry(actor: RequestActor, id: string, input: UpdateJournalEntryInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await this.load(tx, actor.companyId, id);
      if (before.status !== "DRAFT") throw new BusinessRuleError(`L'écriture ${before.number} est ${before.status}`, "BUSINESS_RULE", { messageKey: "errors.invalidEntryStatus", messageParams: { status: before.status } });
      let totals: { totalDebit: string; totalCredit: string } | Record<string, never> = {};
      if (input.lines) {
        const lines = await this.resolveLines(tx, actor.companyId, input.lines);
        await tx.journalEntryLine.deleteMany({ where: { entryId: id } });
        await tx.journalEntryLine.createMany({ data: lines.map((l) => ({ ...l, entryId: id })) });
        totals = { totalDebit: money.sum(lines.map((l) => l.debit)), totalCredit: money.sum(lines.map((l) => l.credit)) };
      }
      const after = await tx.journalEntry.update({
        where: { id },
        data: {
          ...totals,
          ...(input.journalId ? { journalId: input.journalId } : {}),
          ...(input.entryDate ? { entryDate: dateOnly(input.entryDate) } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.referenceNumber !== undefined ? { referenceNumber: input.referenceNumber } : {}),
        },
        select: entrySelect,
      });
      await recordAudit(tx, auditor, { action: "UPDATE", module: "accounting", entityType: "journal_entry", entityId: id, summary: `Écriture brouillon ${after.number} modifiée`, before: { totalDebit: m(before.totalDebit), totalCredit: m(before.totalCredit), lines: before.lines.length }, after: { totalDebit: m(after.totalDebit), totalCredit: m(after.totalCredit), lines: after.lines.length } });
      return shapeEntry(after);
    });
  }

  /** Comptabiliser : équilibre vérifié, signature posée, écriture close (§25). */
  async post(actor: RequestActor, id: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const entry = await this.load(tx, actor.companyId, id);
      if (entry.status !== "DRAFT") throw new BusinessRuleError(`L'écriture ${entry.number} est ${entry.status}`, "BUSINESS_RULE", { messageKey: "errors.invalidEntryStatus", messageParams: { status: entry.status } });
      const totalDebit = money.sum(entry.lines.map((l) => m(l.debit)));
      const totalCredit = money.sum(entry.lines.map((l) => m(l.credit)));
      if (!money.isPositive(totalDebit) || !money.equals(totalDebit, totalCredit)) {
        throw new BusinessRuleError(`Écriture déséquilibrée : débit ${totalDebit}, crédit ${totalCredit}`, "BUSINESS_RULE", { messageKey: "errors.entryUnbalanced", messageParams: { debit: totalDebit, credit: totalCredit } });
      }
      const posted = await tx.journalEntry.update({ where: { id }, data: { status: "POSTED", totalDebit, totalCredit, postedById: actor.id, postedAt: new Date() }, select: entrySelect });
      await recordAudit(tx, auditor, {
        action: "STATUS_CHANGE", module: "accounting", entityType: "journal_entry", entityId: id,
        summary: `Écriture ${entry.number} comptabilisée : ${totalDebit} au débit, ${totalCredit} au crédit`,
        before: { status: "DRAFT" }, after: { status: "POSTED", totalDebit, totalCredit, postedById: actor.id },
      });
      return shapeEntry(posted);
    });
  }

  /** Extourner : l'écriture inverse est comptabilisée, l'originale passe REVERSED. */
  async reverse(actor: RequestActor, id: string, reason: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const entry = await this.load(tx, actor.companyId, id);
      if (entry.status !== "POSTED") throw new BusinessRuleError(`L'écriture ${entry.number} est ${entry.status}`, "BUSINESS_RULE", { messageKey: "errors.invalidEntryStatus", messageParams: { status: entry.status } });
      const reversal = await reverseEntry(tx, { companyId: actor.companyId, entryId: id, reason, userId: actor.id });
      if (!reversal) throw new BusinessRuleError(`L'écriture ${entry.number} n'a pas pu être extournée`, "BUSINESS_RULE", { messageKey: "errors.invalidEntryStatus", messageParams: { status: entry.status } });
      await recordAudit(tx, auditor, {
        action: "STATUS_CHANGE", module: "accounting", entityType: "journal_entry", entityId: id,
        summary: `Écriture ${entry.number} extournée par ${reversal.number} — ${reason}`,
        before: { status: "POSTED" }, after: { status: "REVERSED", reversalNumber: reversal.number, reason },
      });
      return shapeEntry(await this.load(tx, actor.companyId, reversal.id));
    });
  }

  /** Extourne toutes les écritures d'un document source. Utilisé par l'annulation d'un paiement. */
  async reverseDocument(tx: TxClient, input: { companyId: string; referenceType: Parameters<typeof reverseEntriesOf>[1]["referenceType"]; referenceId: string; reason: string; userId: string | null }): Promise<string[]> {
    return reverseEntriesOf(tx, input);
  }

  // ---------------------------------------------------------------------------
  // Grand livre, balance, résultat (§25)
  // ---------------------------------------------------------------------------

  /** Le grand livre d'un compte : solde d'ouverture avant la période, puis les mouvements. */
  async ledger(actor: RequestActor, query: LedgerQuery) {
    const account = await this.accountOf(prisma, actor.companyId, query.accountId);
    // Une écriture extournée reste au grand livre : c'est son extourne qui
    // l'annule, pas son effacement. Seul un brouillon n'y figure pas.
    const inBooks: string[] = [...IN_BOOKS];
    const lineOf = (entry: Prisma.JournalEntryWhereInput): Prisma.JournalEntryLineWhereInput => ({ accountId: account.id, entry: { companyId: actor.companyId, status: { in: inBooks }, ...entry } });
    const periodFilter: Prisma.JournalEntryWhereInput = query.from || query.to
      ? { entryDate: { ...(query.from ? { gte: dateOnly(query.from) } : {}), ...(query.to ? { lte: dateOnly(query.to) } : {}) } }
      : {};
    const where = lineOf(periodFilter);

    const openingSum = query.from
      ? await prisma.journalEntryLine.aggregate({ where: lineOf({ entryDate: { lt: dateOnly(query.from) } }), _sum: { debit: true, credit: true } })
      : null;
    const [rows, total, sums] = await Promise.all([
      prisma.journalEntryLine.findMany({
        where,
        select: { id: true, description: true, debit: true, credit: true, partyType: true, partyId: true, entry: { select: { id: true, number: true, entryDate: true, description: true, referenceType: true, referenceId: true, referenceNumber: true, journal: { select: { code: true, name: true } } } } },
        orderBy: [{ entry: { entryDate: "asc" } }, { entry: { number: "asc" } }, { lineOrder: "asc" }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      prisma.journalEntryLine.count({ where }),
      prisma.journalEntryLine.aggregate({ where, _sum: { debit: true, credit: true } }),
    ]);

    const openingBalance = openingSum ? money.subtract(m(openingSum._sum.debit), m(openingSum._sum.credit)) : money.zero;
    let running = openingBalance;
    const data = rows.map((line) => {
      running = money.add(running, money.subtract(m(line.debit), m(line.credit)));
      return {
        id: line.id,
        entryId: line.entry.id,
        entryNumber: line.entry.number,
        entryDate: isoDate(line.entry.entryDate)!,
        journalCode: line.entry.journal.code,
        journalName: line.entry.journal.name,
        description: line.description ?? line.entry.description,
        referenceType: line.entry.referenceType,
        referenceId: line.entry.referenceId,
        referenceNumber: line.entry.referenceNumber,
        debit: m(line.debit),
        credit: m(line.credit),
        balance: running,
      };
    });
    const totalDebit = m(sums._sum.debit);
    const totalCredit = m(sums._sum.credit);
    return {
      account: shapeAccount(account),
      openingBalance,
      totalDebit,
      totalCredit,
      closingBalance: money.add(openingBalance, money.subtract(totalDebit, totalCredit)),
      data,
      total,
    };
  }

  /** Balance générale : par compte, le débit, le crédit et le solde de la période. */
  async trialBalance(actor: RequestActor, query: TrialBalanceQuery) {
    const from = query.from ?? null;
    const to = query.to ?? null;
    // La jointure porte le filtre de période : un compte sans mouvement reste
    // dans la balance à zéro au lieu de disparaître.
    const rows = await prisma.$queryRaw<Array<{ id: string; code: string; name: string; name_ar: string | null; type: string; debit: string; credit: string }>>`
      SELECT a.id, a.code, a.name, a.name_ar, a.type,
             COALESCE(SUM(l.debit), 0)::text AS debit,
             COALESCE(SUM(l.credit), 0)::text AS credit
      FROM accounts a
      LEFT JOIN journal_entries e ON e.company_id = a.company_id
        AND e.status IN ('POSTED', 'REVERSED')
        AND (${from}::date IS NULL OR e.entry_date >= ${from}::date)
        AND (${to}::date IS NULL OR e.entry_date <= ${to}::date)
      LEFT JOIN journal_entry_lines l ON l.entry_id = e.id AND l.account_id = a.id
      WHERE a.company_id = ${actor.companyId}::uuid AND a.is_header = false
      GROUP BY a.id, a.code, a.name, a.name_ar, a.type
      ORDER BY a.code
    `;
    const accounts = rows
      .map((row) => ({
        id: row.id,
        code: row.code,
        name: row.name,
        nameAr: row.name_ar,
        type: row.type,
        debit: m(row.debit),
        credit: m(row.credit),
        balance: money.subtract(m(row.debit), m(row.credit)),
      }))
      .filter((row) => query.includeEmpty || !money.isZero(row.debit) || !money.isZero(row.credit));
    const totalDebit = money.sum(accounts.map((a) => a.debit));
    const totalCredit = money.sum(accounts.map((a) => a.credit));
    return {
      from: query.from ?? null,
      to: query.to ?? null,
      accounts,
      totalDebit,
      totalCredit,
      balanced: money.equals(totalDebit, totalCredit),
    };
  }

  /** Compte de résultat : produits − charges. */
  async incomeStatement(actor: RequestActor, query: IncomeStatementQuery) {
    const balance = await this.trialBalance(actor, { from: query.from, to: query.to, includeEmpty: false });
    // Un produit est créditeur, une charge débitrice : on les présente en valeur positive.
    const revenue = balance.accounts.filter((a) => a.type === "REVENUE").map((a) => ({ ...a, amount: money.subtract(a.credit, a.debit) }));
    const expenses = balance.accounts.filter((a) => a.type === "EXPENSE").map((a) => ({ ...a, amount: money.subtract(a.debit, a.credit) }));
    const totalRevenue = money.sum(revenue.map((a) => a.amount));
    const totalExpenses = money.sum(expenses.map((a) => a.amount));
    return {
      from: query.from ?? null,
      to: query.to ?? null,
      revenue,
      expenses,
      totalRevenue,
      totalExpenses,
      result: money.subtract(totalRevenue, totalExpenses),
    };
  }

  // ---------------------------------------------------------------------------
  // Export
  // ---------------------------------------------------------------------------

  async export(actor: RequestActor, query: ExportAccountingQuery, auditor: AuditActor): Promise<{ fileName: string; contentType: string; body: Buffer }> {
    const where: Prisma.JournalEntryWhereInput = {
      companyId: actor.companyId,
      status: { in: ["POSTED", "REVERSED"] },
      ...(query.journalId ? { journalId: query.journalId } : {}),
      ...(query.from || query.to ? { entryDate: { ...(query.from ? { gte: dateOnly(query.from) } : {}), ...(query.to ? { lte: dateOnly(query.to) } : {}) } } : {}),
    };
    const rows = await prisma.journalEntry.findMany({ where, select: entrySelect, orderBy: [{ entryDate: "asc" }, { number: "asc" }], take: 20_000 });
    const columns = [
      ["date", "Date"], ["number", "Numéro"], ["journal", "Journal"], ["account", "Compte"], ["accountName", "Libellé du compte"],
      ["description", "Libellé"], ["debit", "Débit"], ["credit", "Crédit"], ["reference", "Pièce"], ["status", "Statut"],
    ] as const;
    const records: Array<Record<string, string>> = [];
    for (const entry of rows) {
      for (const line of entry.lines) {
        records.push({
          date: isoDate(entry.entryDate) ?? "",
          number: entry.number,
          journal: entry.journal.code,
          account: line.account.code,
          accountName: line.account.name,
          description: line.description ?? entry.description,
          debit: m(line.debit),
          credit: m(line.credit),
          reference: entry.referenceNumber ?? "",
          status: entry.status,
        });
      }
    }

    const stamp = new Date().toISOString().slice(0, 10);
    let body: Buffer;
    let contentType: string;
    let fileName: string;
    if (query.format === "pdf") {
      const debit = records.reduce((sum, r) => money.add(sum, r.debit || "0"), "0.00");
      const credit = records.reduce((sum, r) => money.add(sum, r.credit || "0"), "0.00");
      const file = await exportTablePdf(actor, `ecritures-${stamp}`, {
        title: "Écritures comptables",
        meta: query.from || query.to ? [`Période : ${query.from ?? "…"} → ${query.to ?? "…"}`] : [],
        columns: [
          { header: "Date", width: 8, type: "date" }, { header: "Numéro", width: 13 }, { header: "Journal", width: 6 }, { header: "Compte", width: 8 },
          { header: "Libellé du compte", width: 18 }, { header: "Libellé", width: 24 }, { header: "Débit", width: 11, type: "money" },
          { header: "Crédit", width: 11, type: "money" }, { header: "Pièce", width: 12 }, { header: "Statut", width: 8, type: "code" },
        ],
        rows: records.map((r) => [r.date, r.number, r.journal, r.account, r.accountName, r.description, r.debit, r.credit, r.reference, r.status]),
        totals: ["TOTAL", null, null, null, null, null, debit, credit, null, null],
      });
      body = file.buffer;
      contentType = file.contentType;
      fileName = file.fileName;
    } else if (query.format === "csv") {
      const escape = (v: string) => (/[";\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
      const lines = [columns.map(([, l]) => escape(l)).join(";"), ...records.map((r) => columns.map(([key]) => escape(r[key] ?? "")).join(";"))];
      body = Buffer.from(`﻿${lines.join("\r\n")}`, "utf8");
      contentType = "text/csv; charset=utf-8";
      fileName = `ecritures-${stamp}.csv`;
    } else {
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet("Écritures");
      sheet.columns = columns.map(([key, header]) => ({ key, header, width: Math.max(12, header.length + 4) }));
      sheet.getRow(1).font = { bold: true };
      for (const record of records) sheet.addRow(record);
      body = Buffer.from(await workbook.xlsx.writeBuffer());
      contentType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
      fileName = `ecritures-${stamp}.xlsx`;
    }
    await transaction((tx) => recordAudit(tx, auditor, { action: "EXPORT", module: "accounting", entityType: "journal_entry", summary: `Export ${query.format.toUpperCase()} de ${rows.length} écriture(s) (${records.length} ligne(s))` }));
    return { fileName, contentType, body };
  }
}
