import { Injectable } from "@nestjs/common";
import {
  money,
  type CreateExpenseCategoryInput,
  type CreateExpenseInput,
  type ListExpensesQuery,
  type PayExpenseInput,
  type UpdateExpenseCategoryInput,
  type UpdateExpenseInput,
} from "@medpharma/shared";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient } from "../../core/db.js";
import { BusinessRuleError, NotFoundError } from "../../core/errors.js";
import { nextDocumentNumber } from "../../core/numbering.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { AccountingService } from "../accounting/accounting.service.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { dateOnly, invalidStatus, isoDate, isoDateTime, m, rate, resolveRate, resolveTreasuryAccount, todayIso, todayUtc, userLabels } from "./common.js";
import { activeMethodOf } from "./payment-methods.service.js";
import { recordMovement } from "./treasury.service.js";

/**
 * Dépenses (§23).
 *
 * Une dépense suit le chemin des approbations : saisie, soumise, approuvée par
 * quelqu'un d'autre, puis payée. Le paiement crée un vrai `Payment` sortant de
 * partie OTHER, son mouvement de trésorerie et son écriture — une dépense payée
 * pèse dans le compte de résultat comme n'importe quelle charge.
 */

const categorySelect = { id: true, code: true, name: true, nameAr: true, accountId: true, status: true, createdAt: true } satisfies Prisma.ExpenseCategorySelect;

const expenseSelect = {
  id: true, number: true, status: true, description: true, expenseDate: true, currency: true, exchangeRate: true, amount: true, amountBase: true,
  receiptUrl: true, notes: true, requestedById: true, approvedById: true, approvedAt: true, rejectedReason: true, paidAt: true, paidById: true,
  journalEntryId: true, cashAccountId: true, bankAccountId: true, paymentMethodId: true, createdAt: true, updatedAt: true,
  category: { select: { id: true, code: true, name: true, nameAr: true, accountId: true } },
  supplier: { select: { id: true, code: true, name: true } },
  paymentMethod: { select: { id: true, code: true, name: true, kind: true } },
  cashAccount: { select: { id: true, code: true, name: true } },
  bankAccount: { select: { id: true, code: true, bankName: true, accountNumber: true } },
} satisfies Prisma.ExpenseSelect;

type CategoryRow = Prisma.ExpenseCategoryGetPayload<{ select: typeof categorySelect }>;
type ExpenseRow = Prisma.ExpenseGetPayload<{ select: typeof expenseSelect }>;

export const shapeCategory = (row: CategoryRow) => ({ ...row, createdAt: row.createdAt.toISOString() });

export function shapeExpense(row: ExpenseRow, names?: Map<string, string>) {
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    description: row.description,
    expenseDate: isoDate(row.expenseDate)!,
    currency: row.currency,
    exchangeRate: rate(row.exchangeRate),
    amount: m(row.amount),
    amountBase: m(row.amountBase),
    receiptUrl: row.receiptUrl,
    notes: row.notes,
    category: row.category,
    supplier: row.supplier,
    paymentMethod: row.paymentMethod,
    cashAccountId: row.cashAccountId,
    cashAccount: row.cashAccount,
    bankAccountId: row.bankAccountId,
    bankAccount: row.bankAccount ? { ...row.bankAccount, name: `${row.bankAccount.bankName} — ${row.bankAccount.accountNumber}` } : null,
    requestedById: row.requestedById,
    requestedByName: names?.get(row.requestedById ?? "") ?? null,
    approvedById: row.approvedById,
    approvedByName: names?.get(row.approvedById ?? "") ?? null,
    approvedAt: isoDateTime(row.approvedAt),
    rejectedReason: row.rejectedReason,
    paidAt: isoDateTime(row.paidAt),
    paidById: row.paidById,
    journalEntryId: row.journalEntryId,
    createdAt: row.createdAt.toISOString(),
  };
}

export type ExpenseView = ReturnType<typeof shapeExpense>;

@Injectable()
export class ExpensesService {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly accounting: AccountingService,
  ) {}

  // ---------------------------------------------------------------------------
  // Catégories
  // ---------------------------------------------------------------------------

  async listCategories(actor: RequestActor) {
    const rows = await prisma.expenseCategory.findMany({ where: { companyId: actor.companyId }, select: categorySelect, orderBy: { code: "asc" } });
    return rows.map(shapeCategory);
  }

  async createCategory(actor: RequestActor, input: CreateExpenseCategoryInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      if (input.accountId) await assertAccount(tx, actor.companyId, input.accountId);
      const created = await tx.expenseCategory.create({ data: { companyId: actor.companyId, code: input.code, name: input.name, nameAr: input.nameAr ?? null, accountId: input.accountId ?? null, status: input.status }, select: categorySelect });
      await recordAudit(tx, auditor, { action: "CREATE", module: "finance", entityType: "expense_category", entityId: created.id, summary: `Catégorie de dépense ${created.code} — ${created.name} créée`, after: shapeCategory(created) });
      return shapeCategory(created);
    });
  }

  async updateCategory(actor: RequestActor, id: string, input: UpdateExpenseCategoryInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await tx.expenseCategory.findFirst({ where: { id, companyId: actor.companyId }, select: categorySelect });
      if (!before) throw new NotFoundError("Catégorie de dépense");
      if (input.accountId) await assertAccount(tx, actor.companyId, input.accountId);
      const after = await tx.expenseCategory.update({
        where: { id },
        data: {
          ...(input.code !== undefined ? { code: input.code } : {}),
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.nameAr !== undefined ? { nameAr: input.nameAr } : {}),
          ...(input.accountId !== undefined ? { accountId: input.accountId } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
        },
        select: categorySelect,
      });
      await recordAudit(tx, auditor, { action: "UPDATE", module: "finance", entityType: "expense_category", entityId: id, summary: `Catégorie de dépense ${after.code} modifiée`, before: shapeCategory(before), after: shapeCategory(after) });
      return shapeCategory(after);
    });
  }

  // ---------------------------------------------------------------------------
  // Dépenses
  // ---------------------------------------------------------------------------

  private async load(db: DbClient, companyId: string, id: string): Promise<ExpenseRow> {
    const row = await db.expense.findFirst({ where: { id, companyId }, select: expenseSelect });
    if (!row) throw new NotFoundError("Dépense");
    return row;
  }

  async list(actor: RequestActor, query: ListExpensesQuery) {
    const where: Prisma.ExpenseWhereInput = {
      companyId: actor.companyId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      ...(query.supplierId ? { supplierId: query.supplierId } : {}),
      ...(query.from || query.to ? { expenseDate: { ...(query.from ? { gte: dateOnly(query.from) } : {}), ...(query.to ? { lte: dateOnly(query.to) } : {}) } } : {}),
      ...(query.q ? { OR: [{ number: { contains: query.q, mode: "insensitive" } }, { description: { contains: query.q, mode: "insensitive" } }] } : {}),
    };
    const [rows, total, sums] = await Promise.all([
      prisma.expense.findMany({ where, select: expenseSelect, orderBy: { expenseDate: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.expense.count({ where }),
      prisma.expense.groupBy({ by: ["status"], where, _sum: { amountBase: true } }),
    ]);
    const names = await userLabels(prisma, rows.flatMap((r) => [r.requestedById, r.approvedById]));
    return {
      data: rows.map((row) => shapeExpense(row, names)),
      total,
      totalPaid: m(sums.find((s) => s.status === "PAID")?._sum.amountBase),
      totalPending: money.add(m(sums.find((s) => s.status === "SUBMITTED")?._sum.amountBase), m(sums.find((s) => s.status === "APPROVED")?._sum.amountBase)),
    };
  }

  async get(actor: RequestActor, id: string) {
    const row = await this.load(prisma, actor.companyId, id);
    return shapeExpense(row, await userLabels(prisma, [row.requestedById, row.approvedById]));
  }

  async create(actor: RequestActor, input: CreateExpenseInput, receiptUrl: string | null, auditor: AuditActor) {
    return transaction(async (tx) => {
      if (input.categoryId) {
        const category = await tx.expenseCategory.findFirst({ where: { id: input.categoryId, companyId: actor.companyId }, select: { id: true, status: true, name: true } });
        if (!category) throw new NotFoundError("Catégorie de dépense");
        if (category.status !== "ACTIVE") throw new BusinessRuleError(`La catégorie ${category.name} est inactive`, "BUSINESS_RULE", { messageKey: "errors.expenseCategoryInactive" });
      }
      if (input.supplierId && !(await tx.supplier.findFirst({ where: { id: input.supplierId, companyId: actor.companyId, deletedAt: null }, select: { id: true } }))) throw new NotFoundError("Fournisseur");
      const expenseDate = input.expenseDate ?? todayIso();
      const exchangeRate = await resolveRate(tx, actor.companyId, input.currency, input.exchangeRate, expenseDate);
      const number = await nextDocumentNumber(tx, actor.companyId, "EXPENSE");
      const created = await tx.expense.create({
        data: {
          companyId: actor.companyId, categoryId: input.categoryId ?? null, supplierId: input.supplierId ?? null,
          number, status: "DRAFT", description: input.description, expenseDate: dateOnly(expenseDate),
          currency: input.currency, exchangeRate, amount: money.normalize(input.amount), amountBase: money.convert(input.amount, exchangeRate),
          receiptUrl, notes: input.notes ?? null, requestedById: actor.id,
        },
        select: expenseSelect,
      });
      await recordAudit(tx, auditor, { action: "CREATE", module: "finance", entityType: "expense", entityId: created.id, summary: `Dépense ${number} créée : ${input.description} — ${m(created.amount)} ${input.currency}`, after: { number, description: input.description, amount: m(created.amount), amountBase: m(created.amountBase), currency: input.currency, category: created.category?.code ?? null, receiptUrl } });
      return shapeExpense(created);
    });
  }

  async update(actor: RequestActor, id: string, input: UpdateExpenseInput, receiptUrl: string | null, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await this.load(tx, actor.companyId, id);
      if (!["DRAFT", "REJECTED"].includes(before.status)) throw invalidStatus("La dépense", before.number, before.status, "errors.invalidExpenseStatus");
      const currency = input.currency ?? before.currency;
      const expenseDate = input.expenseDate ?? isoDate(before.expenseDate)!;
      const exchangeRate = input.exchangeRate ? rate(input.exchangeRate) : currency === before.currency ? rate(before.exchangeRate) : await resolveRate(tx, actor.companyId, currency, null, expenseDate);
      const amount = input.amount !== undefined ? money.normalize(input.amount) : m(before.amount);
      const after = await tx.expense.update({
        where: { id },
        data: {
          ...(input.categoryId !== undefined ? { categoryId: input.categoryId } : {}),
          ...(input.supplierId !== undefined ? { supplierId: input.supplierId } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
          ...(receiptUrl ? { receiptUrl } : {}),
          expenseDate: dateOnly(expenseDate), currency, exchangeRate, amount, amountBase: money.convert(amount, exchangeRate),
          ...(before.status === "REJECTED" ? { status: "DRAFT", rejectedReason: null } : {}),
        },
        select: expenseSelect,
      });
      await recordAudit(tx, auditor, { action: "UPDATE", module: "finance", entityType: "expense", entityId: id, summary: `Dépense ${after.number} modifiée : ${m(after.amount)} ${after.currency}`, before: { amount: m(before.amount), description: before.description, status: before.status }, after: { amount: m(after.amount), description: after.description, status: after.status } });
      return shapeExpense(after);
    });
  }

  async submit(actor: RequestActor, id: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const expense = await this.load(tx, actor.companyId, id);
      if (!["DRAFT", "REJECTED"].includes(expense.status)) throw invalidStatus("La dépense", expense.number, expense.status, "errors.invalidExpenseStatus");
      const updated = await tx.expense.update({ where: { id }, data: { status: "SUBMITTED", rejectedReason: null }, select: expenseSelect });
      await recordAudit(tx, auditor, { action: "STATUS_CHANGE", module: "finance", entityType: "expense", entityId: id, summary: `Dépense ${expense.number} soumise à approbation : ${m(expense.amount)} ${expense.currency}`, before: { status: expense.status }, after: { status: "SUBMITTED" } });
      await this.notifications.notify(tx, {
        companyId: actor.companyId, permission: "expenses.approve", type: "APPROVAL_PENDING", severity: "warning",
        title: `Dépense ${expense.number} à approuver`, body: `${expense.description} — ${m(expense.amount)} ${expense.currency}`,
        link: `/finance/depenses?id=${id}`, entityType: "expense", entityId: id, dedupKey: `APPROVAL_PENDING:expense:${id}`,
      });
      return shapeExpense(updated);
    });
  }

  async approve(actor: RequestActor, id: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const expense = await this.load(tx, actor.companyId, id);
      if (expense.status !== "SUBMITTED") throw invalidStatus("La dépense", expense.number, expense.status, "errors.invalidExpenseStatus");
      if (expense.requestedById === actor.id && !actor.security.isSuperAdmin) {
        throw new BusinessRuleError("Le demandeur ne peut pas approuver sa propre dépense", "BUSINESS_RULE", { messageKey: "errors.selfApproval" });
      }
      const updated = await tx.expense.update({ where: { id }, data: { status: "APPROVED", approvedById: actor.id, approvedAt: new Date(), rejectedReason: null }, select: expenseSelect });
      await recordAudit(tx, auditor, { action: "APPROVE", module: "finance", entityType: "expense", entityId: id, summary: `Dépense ${expense.number} approuvée : ${m(expense.amount)} ${expense.currency}`, before: { status: "SUBMITTED" }, after: { status: "APPROVED", approvedById: actor.id } });
      if (expense.requestedById && expense.requestedById !== actor.id) {
        await this.notifications.notify(tx, { companyId: actor.companyId, userIds: [expense.requestedById], type: "APPROVAL_PENDING", title: `Dépense ${expense.number} approuvée`, body: expense.description, link: `/finance/depenses?id=${id}`, entityType: "expense", entityId: id });
      }
      return shapeExpense(updated);
    });
  }

  async reject(actor: RequestActor, id: string, reason: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const expense = await this.load(tx, actor.companyId, id);
      if (expense.status !== "SUBMITTED") throw invalidStatus("La dépense", expense.number, expense.status, "errors.invalidExpenseStatus");
      const updated = await tx.expense.update({ where: { id }, data: { status: "REJECTED", rejectedReason: reason }, select: expenseSelect });
      await recordAudit(tx, auditor, { action: "REJECT", module: "finance", entityType: "expense", entityId: id, summary: `Dépense ${expense.number} rejetée — ${reason}`, before: { status: "SUBMITTED" }, after: { status: "REJECTED", reason } });
      if (expense.requestedById && expense.requestedById !== actor.id) {
        await this.notifications.notify(tx, { companyId: actor.companyId, userIds: [expense.requestedById], type: "APPROVAL_PENDING", severity: "warning", title: `Dépense ${expense.number} rejetée`, body: reason, link: `/finance/depenses?id=${id}`, entityType: "expense", entityId: id });
      }
      return shapeExpense(updated);
    });
  }

  /**
   * Règlement d'une dépense approuvée : un paiement sortant de partie OTHER,
   * son mouvement de trésorerie et son écriture (compte de la catégorie ou 658).
   */
  async pay(actor: RequestActor, id: string, input: PayExpenseInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const expense = await this.load(tx, actor.companyId, id);
      if (expense.status !== "APPROVED") throw invalidStatus("La dépense", expense.number, expense.status, "errors.invalidExpenseStatus");
      const method = await activeMethodOf(tx, actor.companyId, input.paymentMethodId);
      const treasury = await resolveTreasuryAccount(tx, actor.companyId, method, { cashAccountId: input.cashAccountId, bankAccountId: input.bankAccountId });
      if (treasury.currency !== expense.currency) {
        throw new BusinessRuleError(`${treasury.name} tient ses comptes en ${treasury.currency}, la dépense est en ${expense.currency}`, "BUSINESS_RULE", { messageKey: "errors.treasuryCurrencyMismatch", messageParams: { account: treasury.currency, payment: expense.currency } });
      }
      if (method.requiresReference && !input.reference?.trim()) {
        throw new BusinessRuleError(`Le mode ${method.name} exige une référence de transaction`, "BUSINESS_RULE", { messageKey: "errors.referenceRequired", messageParams: { method: method.name } });
      }
      const paidAt = input.paidAt ? dateOnly(input.paidAt) : todayUtc();
      const amount = m(expense.amount);

      const number = await nextDocumentNumber(tx, actor.companyId, "PAYMENT");
      const payment = await tx.payment.create({
        data: {
          companyId: actor.companyId, paymentMethodId: method.id,
          cashAccountId: treasury.kind === "CASH" ? treasury.id : null,
          bankAccountId: treasury.kind === "BANK" ? treasury.id : null,
          number, direction: "OUT", partyType: "OTHER", status: "CONFIRMED", paidAt,
          currency: expense.currency, exchangeRate: rate(expense.exchangeRate), amount, amountBase: m(expense.amountBase),
          unallocatedAmount: money.zero, isAdvance: false,
          reference: input.reference ?? null, notes: `Dépense ${expense.number} — ${expense.description}`, createdById: actor.id,
        },
        select: { id: true, number: true },
      });

      await recordMovement(tx, {
        companyId: actor.companyId, userId: actor.id, kind: treasury.kind, accountId: treasury.id, direction: "OUT", movementType: "EXPENSE",
        amount, movementDate: paidAt, description: `Dépense ${expense.number} — ${expense.description}`,
        referenceType: "EXPENSE", referenceId: expense.id, referenceNumber: expense.number,
      });

      const accountCode = expense.category?.accountId ? (await tx.account.findUnique({ where: { id: expense.category.accountId }, select: { code: true } }))?.code ?? null : null;
      const entry = await this.accounting.postDocument(tx, {
        kind: "EXPENSE", companyId: actor.companyId, userId: actor.id,
        expense: { id: expense.id, number: expense.number, paidAt, amountBase: m(expense.amountBase), description: expense.description, accountCode, treasury: treasury.kind },
      });

      const paid = await tx.expense.update({
        where: { id },
        data: {
          status: "PAID", paidAt, paidById: actor.id, paymentMethodId: method.id,
          cashAccountId: treasury.kind === "CASH" ? treasury.id : null,
          bankAccountId: treasury.kind === "BANK" ? treasury.id : null,
          ...(entry ? { journalEntryId: entry.id } : {}),
        },
        select: expenseSelect,
      });
      await recordAudit(tx, auditor, {
        action: "PAYMENT", module: "finance", entityType: "expense", entityId: id,
        summary: `Dépense ${expense.number} payée : ${amount} ${expense.currency} depuis ${treasury.name} (${method.name}), paiement ${payment.number}`,
        before: { status: "APPROVED" },
        after: { status: "PAID", paymentNumber: payment.number, treasury: { kind: treasury.kind, code: treasury.code }, method: method.code, journalEntry: entry?.number ?? null, accountCode },
      });
      return shapeExpense(paid);
    });
  }

  async cancel(actor: RequestActor, id: string, reason: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const expense = await this.load(tx, actor.companyId, id);
      if (expense.status === "PAID") throw new BusinessRuleError(`La dépense ${expense.number} est payée : annulez le paiement d'abord`, "BUSINESS_RULE", { messageKey: "errors.expensePaid" });
      if (expense.status === "CANCELLED") throw invalidStatus("La dépense", expense.number, expense.status, "errors.invalidExpenseStatus");
      const cancelled = await tx.expense.update({ where: { id }, data: { status: "CANCELLED", notes: [expense.notes, `Annulée : ${reason}`].filter(Boolean).join("\n") }, select: expenseSelect });
      await recordAudit(tx, auditor, { action: "CANCEL", module: "finance", entityType: "expense", entityId: id, summary: `Dépense ${expense.number} annulée — ${reason}`, before: { status: expense.status }, after: { status: "CANCELLED", reason } });
      return shapeExpense(cancelled);
    });
  }
}

async function assertAccount(db: DbClient, companyId: string, accountId: string): Promise<void> {
  const account = await db.account.findFirst({ where: { id: accountId, companyId }, select: { id: true, isHeader: true, code: true } });
  if (!account) throw new NotFoundError("Compte comptable");
  if (account.isHeader) throw new BusinessRuleError(`Le compte ${account.code} est un compte de regroupement`, "BUSINESS_RULE", { messageKey: "errors.headerAccountNotPostable", messageParams: { code: account.code } });
}
