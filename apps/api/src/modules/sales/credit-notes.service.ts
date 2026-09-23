import { Injectable } from "@nestjs/common";
import { money, quantity, type ApplyCreditNoteInput, type CreateCreditNoteInput, type ListCreditNotesQuery } from "@medpharma/shared";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient, type TxClient } from "../../core/db.js";
import { BusinessRuleError, NotFoundError } from "../../core/errors.js";
import { nextDocumentNumber } from "../../core/numbering.js";
import type { Prisma } from "../../generated/prisma/client.js";
// Fonction sans injection : l'avoir écrit son écriture sans dépendre du module comptabilité (§25).
import { postCreditNoteEntry } from "../accounting/postings.js";
import { SettingsService } from "../settings/settings.service.js";
import { UNPAID_INVOICE_STATUSES } from "./sales-overview.js";
import { companyHeader, customerOf, dateOnly, draftNumber, invalidStatus, isoDate, isoDateTime, m, q, today } from "./sales-shared.js";

/**
 * Avoirs (§19, §23) : une créance que la société reconnaît au client. Émis
 * avec un numéro AV, imputé sur une facture (le solde de celle-ci baisse,
 * jamais sous zéro : la contrainte SQL `invoices_paid_within_total` veille),
 * annulé tant que rien n'est imputé.
 */

const creditNoteSelect = {
  id: true, number: true, status: true, issueDate: true, currency: true, total: true, amountApplied: true, reason: true, notes: true, issuedById: true, issuedAt: true, invoiceId: true, salesReturnId: true, createdAt: true, updatedAt: true,
  customer: { select: { id: true, code: true, name: true, legalName: true, address: true, city: true, phone: true, email: true, taxNumber: true, salesRepId: true } },
  invoice: { select: { id: true, number: true, status: true, balance: true, total: true } },
  salesReturn: { select: { id: true, number: true } },
  items: { select: { id: true, productId: true, description: true, quantity: true, unitPrice: true, lineTotal: true, product: { select: { code: true, name: true, nameAr: true } } }, orderBy: { id: "asc" } },
} satisfies Prisma.CreditNoteSelect;

type CreditNoteRow = Prisma.CreditNoteGetPayload<{ select: typeof creditNoteSelect }>;

export function shapeCreditNote(row: CreditNoteRow) {
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    issueDate: isoDate(row.issueDate)!,
    currency: row.currency,
    total: m(row.total),
    amountApplied: m(row.amountApplied),
    remaining: money.subtract(m(row.total), m(row.amountApplied)),
    reason: row.reason,
    notes: row.notes,
    issuedById: row.issuedById,
    issuedAt: isoDateTime(row.issuedAt),
    invoiceId: row.invoiceId,
    invoice: row.invoice ? { ...row.invoice, balance: m(row.invoice.balance), total: m(row.invoice.total) } : null,
    salesReturnId: row.salesReturnId,
    salesReturn: row.salesReturn,
    customer: row.customer,
    createdAt: row.createdAt.toISOString(),
    items: row.items.map((i) => ({ id: i.id, productId: i.productId, productCode: i.product?.code ?? null, productName: i.product?.name ?? null, productNameAr: i.product?.nameAr ?? null, description: i.description, quantity: q(i.quantity), unitPrice: m(i.unitPrice), lineTotal: m(i.lineTotal) })),
  };
}

export type CreditNoteView = ReturnType<typeof shapeCreditNote>;

export interface CreditNoteLineData {
  productId: string | null;
  description: string;
  quantity: string;
  unitPrice: string;
}

@Injectable()
export class CreditNotesService {
  constructor(private readonly settings: SettingsService) {}

  private async load(db: DbClient, actor: RequestActor, id: string): Promise<CreditNoteRow> {
    const row = await db.creditNote.findFirst({ where: { id, companyId: actor.companyId }, select: creditNoteSelect });
    if (!row) throw new NotFoundError("Avoir");
    return row;
  }

  /** L'écriture d'un avoir émis : 701 au débit, 411 au crédit (§25). */
  private async postEntry(tx: TxClient, companyId: string, userId: string | null, note: CreditNoteRow): Promise<string | null> {
    const entry = await postCreditNoteEntry(tx, {
      companyId,
      userId,
      creditNote: { id: note.id, number: note.number, issueDate: note.issueDate, total: m(note.total), customerId: note.customer.id, customerName: note.customer.name },
    });
    if (entry) await tx.creditNote.update({ where: { id: note.id }, data: { journalEntryId: entry.id } });
    return entry?.number ?? null;
  }

  async list(actor: RequestActor, query: ListCreditNotesQuery) {
    const where: Prisma.CreditNoteWhereInput = {
      companyId: actor.companyId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.customerId ? { customerId: query.customerId } : {}),
      ...(query.invoiceId ? { invoiceId: query.invoiceId } : {}),
      ...(query.from || query.to ? { issueDate: { ...(query.from ? { gte: dateOnly(query.from) } : {}), ...(query.to ? { lte: dateOnly(query.to) } : {}) } } : {}),
      ...(query.q ? { OR: [{ number: { contains: query.q, mode: "insensitive" } }, { reason: { contains: query.q, mode: "insensitive" } }, { customer: { name: { contains: query.q, mode: "insensitive" } } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.creditNote.findMany({ where, select: creditNoteSelect, orderBy: { createdAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.creditNote.count({ where }),
    ]);
    return { data: rows.map(shapeCreditNote), total };
  }

  async get(actor: RequestActor, id: string) {
    return shapeCreditNote(await this.load(prisma, actor, id));
  }

  private async resolveInvoice(db: DbClient, companyId: string, customerId: string, invoiceId: string | null | undefined) {
    if (!invoiceId) return null;
    const invoice = await db.invoice.findFirst({ where: { id: invoiceId, companyId }, select: { id: true, number: true, customerId: true, status: true, total: true, amountPaid: true, creditApplied: true, balance: true } });
    if (!invoice) throw new NotFoundError("Facture");
    if (invoice.customerId !== customerId) throw new BusinessRuleError(`La facture ${invoice.number} n'appartient pas à ce client`, "BUSINESS_RULE", { messageKey: "errors.invoiceCustomerMismatch" });
    return invoice;
  }

  /** Crée un avoir, brouillon ou directement émis (retour client). Partagé avec les retours. */
  async createInTx(tx: TxClient, actor: RequestActor, input: { customerId: string; invoiceId: string | null; salesReturnId: string | null; reason: string; notes: string | null; lines: CreditNoteLineData[]; issue: boolean }, auditor: AuditActor): Promise<CreditNoteRow> {
    const customer = await customerOf(tx, actor, input.customerId);
    await this.resolveInvoice(tx, actor.companyId, customer.id, input.invoiceId);
    const lines = input.lines.map((l) => ({ ...l, quantity: quantity.normalize(l.quantity), unitPrice: money.normalize(l.unitPrice), lineTotal: money.multiply(l.unitPrice, l.quantity) }));
    const total = money.sum(lines.map((l) => l.lineTotal));
    if (!money.isPositive(total)) throw new BusinessRuleError("Un avoir doit porter un montant positif", "BUSINESS_RULE", { messageKey: "errors.creditNoteEmpty" });
    for (const line of lines) {
      if (line.productId && !(await tx.product.findFirst({ where: { id: line.productId, companyId: actor.companyId }, select: { id: true } }))) throw new NotFoundError("Produit");
    }
    const number = input.issue ? await nextDocumentNumber(tx, actor.companyId, "CREDIT_NOTE") : draftNumber("AV");
    const created = await tx.creditNote.create({
      data: {
        companyId: actor.companyId, customerId: customer.id, invoiceId: input.invoiceId, salesReturnId: input.salesReturnId, number, status: input.issue ? "ISSUED" : "DRAFT", issueDate: today(), currency: customer.currency,
        total, amountApplied: money.zero, reason: input.reason, notes: input.notes, ...(input.issue ? { issuedById: actor.id, issuedAt: new Date() } : {}),
        items: { create: lines.map((l) => ({ productId: l.productId, description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, lineTotal: l.lineTotal })) },
      },
      select: creditNoteSelect,
    });
    const entry = input.issue ? await this.postEntry(tx, actor.companyId, actor.id, created) : null;
    await recordAudit(tx, auditor, { action: "CREATE", module: "sales", entityType: "credit_note", entityId: created.id, summary: `Avoir ${number} ${input.issue ? "émis" : "créé en brouillon"} pour ${customer.name} : ${total} — ${input.reason}`, after: { number, status: created.status, customerId: customer.id, invoiceId: input.invoiceId, salesReturnId: input.salesReturnId, total, reason: input.reason, lines: lines.length, journalEntry: entry } });
    return created;
  }

  async create(actor: RequestActor, input: CreateCreditNoteInput, auditor: AuditActor) {
    return transaction(async (tx) => shapeCreditNote(await this.createInTx(tx, actor, { customerId: input.customerId, invoiceId: input.invoiceId ?? null, salesReturnId: null, reason: input.reason, notes: input.notes ?? null, lines: input.items.map((i) => ({ productId: i.productId ?? null, description: i.description, quantity: i.quantity, unitPrice: i.unitPrice })), issue: false }, auditor)));
  }

  async issue(actor: RequestActor, id: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await this.load(tx, actor, id);
      if (before.status !== "DRAFT") throw invalidStatus("L'avoir", before.number, before.status, "errors.invalidCreditNoteStatus");
      const number = await nextDocumentNumber(tx, actor.companyId, "CREDIT_NOTE");
      const after = await tx.creditNote.update({ where: { id }, data: { number, status: "ISSUED", issueDate: today(), issuedById: actor.id, issuedAt: new Date() }, select: creditNoteSelect });
      const entry = await this.postEntry(tx, actor.companyId, actor.id, after);
      await recordAudit(tx, auditor, { action: "STATUS_CHANGE", module: "sales", entityType: "credit_note", entityId: id, summary: `Avoir ${number} émis pour ${before.customer.name} : ${m(before.total)}${entry ? `, écriture ${entry}` : ""}`, before: { status: "DRAFT", number: before.number }, after: { status: "ISSUED", number, journalEntry: entry } });
      return shapeCreditNote(after);
    });
  }

  /** Impute l'avoir sur une facture : le solde de la facture baisse, PAID à zéro ; l'avoir passe APPLIED quand tout est consommé. */
  async apply(actor: RequestActor, id: string, input: ApplyCreditNoteInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const note = await this.load(tx, actor, id);
      if (note.status !== "ISSUED") throw invalidStatus("L'avoir", note.number, note.status, "errors.invalidCreditNoteStatus");
      const remaining = money.subtract(m(note.total), m(note.amountApplied));
      if (!money.isPositive(remaining)) throw new BusinessRuleError(`L'avoir ${note.number} est entièrement imputé`, "BUSINESS_RULE", { messageKey: "errors.creditNoteExhausted" });
      const invoiceId = input.invoiceId ?? note.invoiceId;
      if (!invoiceId) throw new BusinessRuleError("Aucune facture à imputer", "BUSINESS_RULE", { messageKey: "errors.creditNoteNoInvoice" });
      const invoice = await this.resolveInvoice(tx, actor.companyId, note.customer.id, invoiceId);
      if (!invoice || !UNPAID_INVOICE_STATUSES.includes(invoice.status as (typeof UNPAID_INVOICE_STATUSES)[number])) throw new BusinessRuleError(`La facture ${invoice?.number ?? ""} n'est pas imputable`, "BUSINESS_RULE", { messageKey: "errors.invoiceNotOpen" });
      const ceiling = money.min(remaining, m(invoice.balance));
      const amount = input.amount !== undefined ? money.normalize(input.amount) : ceiling;
      if (!money.isPositive(amount) || money.greaterThan(amount, ceiling)) throw new BusinessRuleError(`Montant ${amount} au-delà de l'imputable ${ceiling}`, "BUSINESS_RULE", { messageKey: "errors.creditExceedsBalance", messageParams: { max: ceiling } });

      const creditApplied = money.add(m(invoice.creditApplied), amount);
      const balance = money.subtract(money.subtract(m(invoice.total), m(invoice.amountPaid)), creditApplied);
      const invoiceStatus = money.isZero(balance) ? "PAID" : invoice.status === "OVERDUE" ? "OVERDUE" : "PARTIALLY_PAID";
      await tx.invoice.update({ where: { id: invoice.id }, data: { creditApplied, balance, status: invoiceStatus } });
      const applied = money.add(m(note.amountApplied), amount);
      const after = await tx.creditNote.update({ where: { id }, data: { amountApplied: applied, status: money.equals(applied, m(note.total)) ? "APPLIED" : "ISSUED", invoiceId: note.invoiceId ?? invoice.id }, select: creditNoteSelect });
      await recordAudit(tx, auditor, {
        action: "PAYMENT", module: "sales", entityType: "credit_note", entityId: id,
        summary: `Avoir ${note.number} imputé sur la facture ${invoice.number} : ${amount} (solde facture ${balance}, ${invoiceStatus})`,
        before: { amountApplied: m(note.amountApplied), invoiceBalance: m(invoice.balance), invoiceStatus: invoice.status }, after: { amountApplied: applied, invoiceBalance: balance, invoiceStatus, invoiceId: invoice.id },
      });
      return shapeCreditNote(after);
    });
  }

  async cancel(actor: RequestActor, id: string, reason: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const note = await this.load(tx, actor, id);
      if (!["DRAFT", "ISSUED"].includes(note.status)) throw invalidStatus("L'avoir", note.number, note.status, "errors.invalidCreditNoteStatus");
      if (money.isPositive(m(note.amountApplied))) throw new BusinessRuleError(`L'avoir ${note.number} est déjà imputé`, "BUSINESS_RULE", { messageKey: "errors.creditNoteApplied" });
      const after = await tx.creditNote.update({ where: { id }, data: { status: "CANCELLED", notes: [note.notes, `Annulé : ${reason}`].filter(Boolean).join("\n") }, select: creditNoteSelect });
      await recordAudit(tx, auditor, { action: "CANCEL", module: "sales", entityType: "credit_note", entityId: id, summary: `Avoir ${note.number} annulé — ${reason}`, before: { status: note.status }, after: { status: "CANCELLED", reason } });
      return shapeCreditNote(after);
    });
  }

  async document(actor: RequestActor, id: string, auditor: AuditActor) {
    const creditNote = shapeCreditNote(await this.load(prisma, actor, id));
    const company = await companyHeader(prisma, actor.companyId);
    const settings = { documentFooter: String(await this.settings.get(prisma, actor.companyId, "general.documentFooter")) };
    await transaction((tx) => recordAudit(tx, auditor, { action: "PRINT", module: "sales", entityType: "credit_note", entityId: id, summary: `Avoir ${creditNote.number} imprimé` }));
    return { company, settings, creditNote };
  }
}
