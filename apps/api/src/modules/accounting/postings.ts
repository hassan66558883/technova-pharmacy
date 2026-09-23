import { money, type EntryReferenceType } from "@medpharma/shared";
import type { TxClient } from "../../core/db.js";
import { BusinessRuleError } from "../../core/errors.js";
import { nextDocumentNumber } from "../../core/numbering.js";
import { ACCOUNT_CODES, JOURNAL_CODES } from "./chart-of-accounts.js";

/**
 * Les écritures automatiques des documents source (§25).
 *
 * Des fonctions pures, sans injection : les ventes, les achats et le stock les
 * appellent directement avec leur transaction ouverte, sans importer le module
 * comptabilité — donc sans cycle d'import. Chaque écriture porte
 * `referenceType/Id/Number` : on remonte toujours du chiffre au document.
 *
 * Tant que le plan comptable d'une société n'est pas semé, `postEntry` renvoie
 * `null` sans rien écrire : la vente et l'achat continuent de fonctionner chez
 * qui n'a pas ouvert sa comptabilité. Une fois le plan présent, un compte
 * manquant est une erreur, pas un silence.
 */

export interface PostingLine {
  accountCode: string;
  debit?: string;
  credit?: string;
  description?: string | null;
  partyType?: "CUSTOMER" | "SUPPLIER" | null;
  partyId?: string | null;
}

export interface PostEntryInput {
  companyId: string;
  journalCode: string;
  entryDate: Date;
  description: string;
  referenceType: EntryReferenceType;
  referenceId: string;
  referenceNumber: string;
  lines: PostingLine[];
  userId: string | null;
}

export interface PostedEntry {
  id: string;
  number: string;
  totalDebit: string;
  totalCredit: string;
}

const dateOf = (value: Date): Date => new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));

/** La comptabilité est-elle ouverte pour cette société ? */
export async function accountingReady(tx: TxClient, companyId: string): Promise<boolean> {
  return (await tx.account.count({ where: { companyId } })) > 0;
}

/**
 * Écrit une écriture et la comptabilise. Les lignes sont insérées pendant que
 * l'écriture est encore en brouillon — le déclencheur `journal_entry_lines_frozen`
 * refuse toute ligne sur une écriture comptabilisée —, puis l'écriture bascule
 * en POSTED avec ses totaux.
 */
export async function postEntry(tx: TxClient, input: PostEntryInput): Promise<PostedEntry | null> {
  const lines = input.lines.filter((line) => money.isPositive(line.debit ?? "0") || money.isPositive(line.credit ?? "0"));
  if (lines.length < 2) return null;
  if (!(await accountingReady(tx, input.companyId))) return null;

  const journal = await tx.journal.findUnique({ where: { companyId_code: { companyId: input.companyId, code: input.journalCode } }, select: { id: true } });
  if (!journal) throw new BusinessRuleError(`Journal ${input.journalCode} absent du plan comptable`, "BUSINESS_RULE", { messageKey: "errors.journalMissing", messageParams: { code: input.journalCode } });

  const codes = [...new Set(lines.map((l) => l.accountCode))];
  const accounts = await tx.account.findMany({ where: { companyId: input.companyId, code: { in: codes } }, select: { id: true, code: true } });
  const idByCode = new Map(accounts.map((a) => [a.code, a.id]));
  const missing = codes.filter((code) => !idByCode.has(code));
  if (missing.length > 0) {
    throw new BusinessRuleError(`Compte(s) ${missing.join(", ")} absent(s) du plan comptable`, "BUSINESS_RULE", { messageKey: "errors.accountMissing", messageParams: { code: missing.join(", ") } });
  }

  const totalDebit = money.sum(lines.map((l) => l.debit ?? "0"));
  const totalCredit = money.sum(lines.map((l) => l.credit ?? "0"));
  if (!money.equals(totalDebit, totalCredit)) {
    throw new BusinessRuleError(`Écriture déséquilibrée : débit ${totalDebit}, crédit ${totalCredit}`, "BUSINESS_RULE", { messageKey: "errors.entryUnbalanced", messageParams: { debit: totalDebit, credit: totalCredit } });
  }

  const number = await nextDocumentNumber(tx, input.companyId, "JOURNAL_ENTRY");
  const entry = await tx.journalEntry.create({
    data: {
      companyId: input.companyId,
      journalId: journal.id,
      number,
      status: "DRAFT",
      entryDate: dateOf(input.entryDate),
      description: input.description,
      referenceType: input.referenceType,
      referenceId: input.referenceId,
      referenceNumber: input.referenceNumber,
      createdById: input.userId,
      lines: {
        create: lines.map((line, index) => ({
          accountId: idByCode.get(line.accountCode)!,
          lineOrder: index,
          description: line.description ?? null,
          debit: money.normalize(line.debit ?? "0"),
          credit: money.normalize(line.credit ?? "0"),
          partyType: line.partyType ?? null,
          partyId: line.partyId ?? null,
        })),
      },
    },
    select: { id: true, number: true },
  });
  await tx.journalEntry.update({
    where: { id: entry.id },
    data: { status: "POSTED", totalDebit, totalCredit, postedById: input.userId, postedAt: new Date() },
  });
  return { id: entry.id, number: entry.number, totalDebit, totalCredit };
}

/**
 * L'extourne d'une écriture comptabilisée : la même écriture, débits et crédits
 * échangés. L'originale passe REVERSED — le déclencheur SQL n'autorise que ce
 * changement-là sur une écriture comptabilisée.
 */
export async function reverseEntry(
  tx: TxClient,
  input: { companyId: string; entryId: string; reason: string; userId: string | null; entryDate?: Date },
): Promise<PostedEntry | null> {
  const original = await tx.journalEntry.findFirst({
    where: { id: input.entryId, companyId: input.companyId },
    select: {
      id: true, number: true, status: true, description: true, journalId: true, referenceType: true, referenceId: true, referenceNumber: true,
      lines: { select: { accountId: true, description: true, debit: true, credit: true, partyType: true, partyId: true, lineOrder: true }, orderBy: { lineOrder: "asc" } },
    },
  });
  if (!original || original.status !== "POSTED") return null;

  const number = await nextDocumentNumber(tx, input.companyId, "JOURNAL_ENTRY");
  const totalDebit = money.sum(original.lines.map((l) => String(l.credit)));
  const totalCredit = money.sum(original.lines.map((l) => String(l.debit)));
  const created = await tx.journalEntry.create({
    data: {
      companyId: input.companyId,
      journalId: original.journalId,
      number,
      status: "DRAFT",
      entryDate: dateOf(input.entryDate ?? new Date()),
      description: `Extourne de ${original.number} — ${input.reason}`,
      referenceType: original.referenceType,
      referenceId: original.referenceId,
      referenceNumber: original.referenceNumber,
      reversalOfId: original.id,
      createdById: input.userId,
      lines: {
        create: original.lines.map((line, index) => ({
          accountId: line.accountId,
          lineOrder: index,
          description: line.description,
          debit: money.normalize(String(line.credit)),
          credit: money.normalize(String(line.debit)),
          partyType: line.partyType,
          partyId: line.partyId,
        })),
      },
    },
    select: { id: true, number: true },
  });
  await tx.journalEntry.update({ where: { id: created.id }, data: { status: "POSTED", totalDebit, totalCredit, postedById: input.userId, postedAt: new Date() } });
  await tx.journalEntry.update({ where: { id: original.id }, data: { status: "REVERSED", reversedById: input.userId, reversedAt: new Date() } });
  return { id: created.id, number: created.number, totalDebit, totalCredit };
}

/** Extourne toutes les écritures comptabilisées d'un document source. */
export async function reverseEntriesOf(
  tx: TxClient,
  input: { companyId: string; referenceType: EntryReferenceType; referenceId: string; reason: string; userId: string | null },
): Promise<string[]> {
  const entries = await tx.journalEntry.findMany({
    where: { companyId: input.companyId, referenceType: input.referenceType, referenceId: input.referenceId, status: "POSTED" },
    select: { id: true },
    orderBy: { createdAt: "asc" },
  });
  const numbers: string[] = [];
  for (const entry of entries) {
    const reversal = await reverseEntry(tx, { companyId: input.companyId, entryId: entry.id, reason: input.reason, userId: input.userId });
    if (reversal) numbers.push(reversal.number);
  }
  return numbers;
}

// =============================================================================
// Les écritures des documents source
// =============================================================================

/**
 * Facture client émise : 411 Clients au débit du TTC, 701 Ventes au crédit du
 * net hors taxe, 445 TVA au crédit de la taxe. Le coût des ventes part dans une
 * seconde écriture au journal des stocks (603 / 31).
 */
export async function postInvoiceEntry(
  tx: TxClient,
  input: {
    companyId: string;
    userId: string | null;
    invoice: { id: string; number: string; issueDate: Date; subtotal: string; discountTotal: string; taxTotal: string; total: string; costOfGoods: string; customerId: string; customerName: string };
  },
): Promise<PostedEntry | null> {
  const netHt = money.subtract(input.invoice.subtotal, input.invoice.discountTotal);
  const sales = await postEntry(tx, {
    companyId: input.companyId,
    journalCode: JOURNAL_CODES.sales,
    entryDate: input.invoice.issueDate,
    description: `Facture ${input.invoice.number} — ${input.invoice.customerName}`,
    referenceType: "INVOICE",
    referenceId: input.invoice.id,
    referenceNumber: input.invoice.number,
    userId: input.userId,
    lines: [
      { accountCode: ACCOUNT_CODES.customers, debit: input.invoice.total, description: input.invoice.customerName, partyType: "CUSTOMER", partyId: input.invoice.customerId },
      { accountCode: ACCOUNT_CODES.sales, credit: netHt },
      { accountCode: ACCOUNT_CODES.tax, credit: input.invoice.taxTotal },
    ],
  });
  if (money.isPositive(input.invoice.costOfGoods)) {
    await postEntry(tx, {
      companyId: input.companyId,
      journalCode: JOURNAL_CODES.inventory,
      entryDate: input.invoice.issueDate,
      description: `Coût des ventes de la facture ${input.invoice.number}`,
      referenceType: "INVOICE",
      referenceId: input.invoice.id,
      referenceNumber: input.invoice.number,
      userId: input.userId,
      lines: [
        { accountCode: ACCOUNT_CODES.stockVariation, debit: input.invoice.costOfGoods, description: "Sortie de stock à la facturation" },
        { accountCode: ACCOUNT_CODES.stock, credit: input.invoice.costOfGoods },
      ],
    });
  }
  return sales;
}

/** Avoir émis : l'inverse de la vente — 701 au débit, 411 au crédit. */
export async function postCreditNoteEntry(
  tx: TxClient,
  input: { companyId: string; userId: string | null; creditNote: { id: string; number: string; issueDate: Date; total: string; customerId: string; customerName: string } },
): Promise<PostedEntry | null> {
  return postEntry(tx, {
    companyId: input.companyId,
    journalCode: JOURNAL_CODES.sales,
    entryDate: input.creditNote.issueDate,
    description: `Avoir ${input.creditNote.number} — ${input.creditNote.customerName}`,
    referenceType: "CREDIT_NOTE",
    referenceId: input.creditNote.id,
    referenceNumber: input.creditNote.number,
    userId: input.userId,
    lines: [
      { accountCode: ACCOUNT_CODES.sales, debit: input.creditNote.total, description: input.creditNote.customerName },
      { accountCode: ACCOUNT_CODES.customers, credit: input.creditNote.total, partyType: "CUSTOMER", partyId: input.creditNote.customerId },
    ],
  });
}

/** Facture fournisseur : 601 Achats et 445 TVA au débit, 401 Fournisseurs au crédit, en devise société. */
export async function postSupplierInvoiceEntry(
  tx: TxClient,
  input: {
    companyId: string;
    userId: string | null;
    invoice: { id: string; number: string; issueDate: Date; subtotal: string; taxTotal: string; total: string; totalBase: string; exchangeRate: string; supplierId: string; supplierName: string };
  },
): Promise<PostedEntry | null> {
  const subtotalBase = money.convert(input.invoice.subtotal, input.invoice.exchangeRate);
  // La taxe porte l'écart d'arrondi : l'écriture reste équilibrée sur totalBase.
  const taxBase = money.subtract(input.invoice.totalBase, subtotalBase);
  return postEntry(tx, {
    companyId: input.companyId,
    journalCode: JOURNAL_CODES.purchases,
    entryDate: input.invoice.issueDate,
    description: `Facture fournisseur ${input.invoice.number} — ${input.invoice.supplierName}`,
    referenceType: "SUPPLIER_INVOICE",
    referenceId: input.invoice.id,
    referenceNumber: input.invoice.number,
    userId: input.userId,
    lines: [
      { accountCode: ACCOUNT_CODES.purchases, debit: subtotalBase, description: input.invoice.supplierName },
      { accountCode: ACCOUNT_CODES.tax, debit: money.isNegative(taxBase) ? money.zero : taxBase },
      { accountCode: ACCOUNT_CODES.suppliers, credit: input.invoice.totalBase, partyType: "SUPPLIER", partyId: input.invoice.supplierId },
    ],
  });
}

/**
 * Encaissement client : la trésorerie au débit, 411 au crédit de la part
 * imputée et 4191 Avances clients au crédit du reste.
 */
export async function postCustomerPaymentEntry(
  tx: TxClient,
  input: {
    companyId: string;
    userId: string | null;
    payment: { id: string; number: string; paidAt: Date; amountBase: string; allocatedBase: string; partyId: string; partyName: string; treasury: "CASH" | "BANK" };
  },
): Promise<PostedEntry | null> {
  const advance = money.subtract(input.payment.amountBase, input.payment.allocatedBase);
  return postEntry(tx, {
    companyId: input.companyId,
    journalCode: input.payment.treasury === "CASH" ? JOURNAL_CODES.cash : JOURNAL_CODES.bank,
    entryDate: input.payment.paidAt,
    description: `Encaissement ${input.payment.number} — ${input.payment.partyName}`,
    referenceType: "PAYMENT",
    referenceId: input.payment.id,
    referenceNumber: input.payment.number,
    userId: input.userId,
    lines: [
      { accountCode: input.payment.treasury === "CASH" ? ACCOUNT_CODES.cash : ACCOUNT_CODES.bank, debit: input.payment.amountBase, description: input.payment.partyName },
      { accountCode: ACCOUNT_CODES.customers, credit: input.payment.allocatedBase, partyType: "CUSTOMER", partyId: input.payment.partyId },
      { accountCode: ACCOUNT_CODES.customerAdvances, credit: money.isPositive(advance) ? advance : money.zero, partyType: "CUSTOMER", partyId: input.payment.partyId },
    ],
  });
}

/** Décaissement fournisseur : 401 au débit de la part imputée, 4091 du reste, trésorerie au crédit. */
export async function postSupplierPaymentEntry(
  tx: TxClient,
  input: {
    companyId: string;
    userId: string | null;
    payment: { id: string; number: string; paidAt: Date; amountBase: string; allocatedBase: string; partyId: string; partyName: string; treasury: "CASH" | "BANK" };
  },
): Promise<PostedEntry | null> {
  const advance = money.subtract(input.payment.amountBase, input.payment.allocatedBase);
  return postEntry(tx, {
    companyId: input.companyId,
    journalCode: input.payment.treasury === "CASH" ? JOURNAL_CODES.cash : JOURNAL_CODES.bank,
    entryDate: input.payment.paidAt,
    description: `Décaissement ${input.payment.number} — ${input.payment.partyName}`,
    referenceType: "PAYMENT",
    referenceId: input.payment.id,
    referenceNumber: input.payment.number,
    userId: input.userId,
    lines: [
      { accountCode: ACCOUNT_CODES.suppliers, debit: input.payment.allocatedBase, description: input.payment.partyName, partyType: "SUPPLIER", partyId: input.payment.partyId },
      { accountCode: ACCOUNT_CODES.supplierAdvances, debit: money.isPositive(advance) ? advance : money.zero, partyType: "SUPPLIER", partyId: input.payment.partyId },
      { accountCode: input.payment.treasury === "CASH" ? ACCOUNT_CODES.cash : ACCOUNT_CODES.bank, credit: input.payment.amountBase },
    ],
  });
}

/**
 * Imputation différée d'une avance : elle quitte 4191 (client) ou 4091
 * (fournisseur) pour le compte de tiers. La trésorerie ne bouge pas — l'argent
 * est déjà encaissé ou versé.
 */
export async function postAdvanceAllocationEntry(
  tx: TxClient,
  input: {
    companyId: string;
    userId: string | null;
    payment: { id: string; number: string; date: Date; amountBase: string; partyId: string; partyName: string; direction: "IN" | "OUT" };
  },
): Promise<PostedEntry | null> {
  const customer = input.payment.direction === "IN";
  return postEntry(tx, {
    companyId: input.companyId,
    journalCode: JOURNAL_CODES.general,
    entryDate: input.payment.date,
    description: `Imputation de l'avance ${input.payment.number} — ${input.payment.partyName}`,
    referenceType: "PAYMENT",
    referenceId: input.payment.id,
    referenceNumber: input.payment.number,
    userId: input.userId,
    lines: customer
      ? [
          { accountCode: ACCOUNT_CODES.customerAdvances, debit: input.payment.amountBase, description: input.payment.partyName, partyType: "CUSTOMER", partyId: input.payment.partyId },
          { accountCode: ACCOUNT_CODES.customers, credit: input.payment.amountBase, partyType: "CUSTOMER", partyId: input.payment.partyId },
        ]
      : [
          { accountCode: ACCOUNT_CODES.suppliers, debit: input.payment.amountBase, description: input.payment.partyName, partyType: "SUPPLIER", partyId: input.payment.partyId },
          { accountCode: ACCOUNT_CODES.supplierAdvances, credit: input.payment.amountBase, partyType: "SUPPLIER", partyId: input.payment.partyId },
        ],
  });
}

/** Dépense payée : le compte de la catégorie (ou 658 Charges diverses) au débit, la trésorerie au crédit. */
export async function postExpenseEntry(
  tx: TxClient,
  input: {
    companyId: string;
    userId: string | null;
    expense: { id: string; number: string; paidAt: Date; amountBase: string; description: string; accountCode: string | null; treasury: "CASH" | "BANK" };
  },
): Promise<PostedEntry | null> {
  return postEntry(tx, {
    companyId: input.companyId,
    journalCode: input.expense.treasury === "CASH" ? JOURNAL_CODES.cash : JOURNAL_CODES.bank,
    entryDate: input.expense.paidAt,
    description: `Dépense ${input.expense.number} — ${input.expense.description}`,
    referenceType: "EXPENSE",
    referenceId: input.expense.id,
    referenceNumber: input.expense.number,
    userId: input.userId,
    lines: [
      { accountCode: input.expense.accountCode ?? ACCOUNT_CODES.otherCharges, debit: input.expense.amountBase, description: input.expense.description },
      { accountCode: input.expense.treasury === "CASH" ? ACCOUNT_CODES.cash : ACCOUNT_CODES.bank, credit: input.expense.amountBase },
    ],
  });
}

/** Réception de stock : 31 Stocks au débit, 601 Achats au crédit (contrepartie de l'entrée). */
export async function postGoodsReceiptEntry(
  tx: TxClient,
  input: { companyId: string; userId: string | null; receipt: { id: string; number: string; receivedAt: Date; value: string; supplierName: string } },
): Promise<PostedEntry | null> {
  return postEntry(tx, {
    companyId: input.companyId,
    journalCode: JOURNAL_CODES.inventory,
    entryDate: input.receipt.receivedAt,
    description: `Entrée en stock de la réception ${input.receipt.number} — ${input.receipt.supplierName}`,
    referenceType: "GOODS_RECEIPT",
    referenceId: input.receipt.id,
    referenceNumber: input.receipt.number,
    userId: input.userId,
    lines: [
      { accountCode: ACCOUNT_CODES.stock, debit: input.receipt.value, description: `Réception ${input.receipt.number}` },
      { accountCode: ACCOUNT_CODES.purchases, credit: input.receipt.value },
    ],
  });
}

/**
 * Ajustement de stock approuvé : un écart positif entre en stock (31 au débit,
 * 603 au crédit), un écart négatif en sort (l'inverse).
 */
export async function postStockAdjustmentEntry(
  tx: TxClient,
  input: { companyId: string; userId: string | null; adjustment: { id: string; number: string; date: Date; value: string; increase: boolean; reason: string } },
): Promise<PostedEntry | null> {
  const value = money.abs(input.adjustment.value);
  if (!money.isPositive(value)) return null;
  const stockLine = { accountCode: ACCOUNT_CODES.stock, description: input.adjustment.reason };
  const variationLine = { accountCode: ACCOUNT_CODES.stockVariation };
  return postEntry(tx, {
    companyId: input.companyId,
    journalCode: JOURNAL_CODES.inventory,
    entryDate: input.adjustment.date,
    description: `Ajustement de stock ${input.adjustment.number} — ${input.adjustment.reason}`,
    referenceType: "STOCK_ADJUSTMENT",
    referenceId: input.adjustment.id,
    referenceNumber: input.adjustment.number,
    userId: input.userId,
    lines: input.adjustment.increase
      ? [{ ...stockLine, debit: value }, { ...variationLine, credit: value }]
      : [{ ...variationLine, debit: value }, { ...stockLine, credit: value }],
  });
}
