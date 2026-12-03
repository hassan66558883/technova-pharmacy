import { Injectable } from "@nestjs/common";
import ExcelJS from "exceljs";
import {
  money,
  type AllocatePaymentInput,
  type CreateCustomerPaymentInput,
  type CreateSupplierPaymentInput,
  type ExportPaymentsQuery,
  type ListPaymentsQuery,
  formatMoney,
} from "@technova/shared";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient, type TxClient } from "../../core/db.js";
import { exportTablePdf } from "../../core/pdf/export-pdf.js";
import { BusinessRuleError, ConflictError, ForbiddenError, NotFoundError } from "../../core/errors.js";
import { nextDocumentNumber } from "../../core/numbering.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { SettingsService } from "../settings/settings.service.js";
import {
  companyCurrency,
  companyHeader,
  dateOnly,
  isoDate,
  isoDateTime,
  m,
  OPEN_INVOICE_STATUSES,
  saleBalanceAfter,
  rate,
  resolveRate,
  resolveTreasuryAccount,
  todayIso,
  todayUtc,
  userLabels,
  type TreasuryAccountRef,
} from "./common.js";
import { activeMethodOf } from "./payment-methods.service.js";
import { recordMovement } from "./treasury.service.js";

/**
 * Paiements hors comptoir : encaissement des ventes à crédit d'un client,
 * décaissement des factures fournisseurs.
 *
 * Tout tient dans une transaction : le paiement, ses imputations, la mise à
 * jour des ventes ou des factures et le mouvement de trésorerie. Un paiement
 * confirmé ne change plus (le déclencheur SQL le garantit) et ne disparaît
 * jamais — il s'annule, et l'annulation écrit ses propres contreparties.
 */

const paymentSelect = {
  id: true, number: true, receiptNumber: true, direction: true, partyType: true, status: true, paidAt: true,
  currency: true, exchangeRate: true, amount: true, amountBase: true, unallocatedAmount: true, isAdvance: true,
  reference: true, notes: true, createdById: true, approvedById: true, approvedAt: true, cancelledAt: true, cancelReason: true,
  cashAccountId: true, bankAccountId: true, createdAt: true, updatedAt: true,
  customer: { select: { id: true, code: true, name: true, address: true, city: true, phone: true, email: true, taxNumber: true } },
  supplier: { select: { id: true, code: true, name: true, currency: true } },
  paymentMethod: { select: { id: true, code: true, name: true, kind: true, providerName: true, requiresReference: true } },
  cashAccount: { select: { id: true, code: true, name: true, currency: true } },
  bankAccount: { select: { id: true, code: true, bankName: true, accountNumber: true, currency: true } },
  allocations: {
    select: {
      id: true, amount: true, createdAt: true, saleId: true, supplierInvoiceId: true,
      sale: { select: { id: true, number: true, invoiceNumber: true, total: true, balance: true, paymentStatus: true, dueDate: true } },
      supplierInvoice: { select: { id: true, number: true, supplierInvoiceNumber: true, total: true, balance: true, status: true, dueDate: true } },
    },
    orderBy: { createdAt: "asc" },
  },
} satisfies Prisma.PaymentSelect;

type PaymentRow = Prisma.PaymentGetPayload<{ select: typeof paymentSelect }>;

export function shapePayment(row: PaymentRow, names?: Map<string, string>) {
  const allocated = money.sum(row.allocations.map((a) => m(a.amount)));
  return {
    id: row.id,
    number: row.number,
    receiptNumber: row.receiptNumber,
    direction: row.direction,
    partyType: row.partyType,
    status: row.status,
    paidAt: row.paidAt.toISOString(),
    paidOn: isoDate(row.paidAt)!,
    currency: row.currency,
    exchangeRate: rate(row.exchangeRate),
    amount: m(row.amount),
    amountBase: m(row.amountBase),
    allocatedAmount: allocated,
    unallocatedAmount: m(row.unallocatedAmount),
    isAdvance: row.isAdvance,
    reference: row.reference,
    notes: row.notes,
    partyName: row.customer?.name ?? row.supplier?.name ?? null,
    customer: row.customer,
    supplier: row.supplier,
    paymentMethod: row.paymentMethod,
    cashAccountId: row.cashAccountId,
    cashAccount: row.cashAccount,
    bankAccountId: row.bankAccountId,
    bankAccount: row.bankAccount ? { ...row.bankAccount, name: `${row.bankAccount.bankName} — ${row.bankAccount.accountNumber}` } : null,
    createdById: row.createdById,
    createdByName: names?.get(row.createdById ?? "") ?? null,
    approvedById: row.approvedById,
    approvedByName: names?.get(row.approvedById ?? "") ?? null,
    approvedAt: isoDateTime(row.approvedAt),
    cancelledAt: isoDateTime(row.cancelledAt),
    cancelReason: row.cancelReason,
    createdAt: row.createdAt.toISOString(),
    allocations: row.allocations.map((a) => ({
      id: a.id,
      amount: m(a.amount),
      saleId: a.saleId,
      supplierInvoiceId: a.supplierInvoiceId,
      documentNumber: a.sale?.invoiceNumber ?? a.sale?.number ?? a.supplierInvoice?.number ?? null,
      supplierDocumentNumber: a.supplierInvoice?.supplierInvoiceNumber ?? null,
      documentTotal: m(a.sale?.total ?? a.supplierInvoice?.total),
      documentBalance: m(a.sale?.balance ?? a.supplierInvoice?.balance),
      documentStatus: a.sale?.paymentStatus ?? a.supplierInvoice?.status ?? null,
      dueDate: isoDate(a.sale?.dueDate ?? a.supplierInvoice?.dueDate),
      createdAt: a.createdAt.toISOString(),
    })),
  };
}

export type PaymentView = ReturnType<typeof shapePayment>;

interface ResolvedAllocation {
  saleId: string | null;
  supplierInvoiceId: string | null;
  amount: string;
  number: string;
}

@Injectable()
export class PaymentsService {
  constructor(
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
  ) {}

  private async load(db: DbClient, tenantId: string, id: string): Promise<PaymentRow> {
    const row = await db.payment.findFirst({ where: { id, tenantId }, select: paymentSelect });
    if (!row) throw new NotFoundError("Paiement");
    return row;
  }

  // ---------------------------------------------------------------------------
  // Lecture
  // ---------------------------------------------------------------------------

  private listWhere(actor: RequestActor, query: ListPaymentsQuery): Prisma.PaymentWhereInput {
    return {
      tenantId: actor.tenantId,
      ...(query.direction ? { direction: query.direction } : {}),
      ...(query.partyType ? { partyType: query.partyType } : {}),
      ...(query.customerId ? { customerId: query.customerId } : {}),
      ...(query.supplierId ? { supplierId: query.supplierId } : {}),
      ...(query.paymentMethodId ? { paymentMethodId: query.paymentMethodId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.cashAccountId ? { cashAccountId: query.cashAccountId } : {}),
      ...(query.bankAccountId ? { bankAccountId: query.bankAccountId } : {}),
      ...(query.from || query.to
        ? { paidAt: { ...(query.from ? { gte: dateOnly(query.from) } : {}), ...(query.to ? { lt: new Date(dateOnly(query.to).getTime() + 86_400_000) } : {}) } }
        : {}),
      ...(query.q
        ? {
            OR: [
              { number: { contains: query.q, mode: "insensitive" } },
              { receiptNumber: { contains: query.q, mode: "insensitive" } },
              { reference: { contains: query.q, mode: "insensitive" } },
              { customer: { name: { contains: query.q, mode: "insensitive" } } },
              { supplier: { name: { contains: query.q, mode: "insensitive" } } },
            ],
          }
        : {}),
    };
  }

  async list(actor: RequestActor, query: ListPaymentsQuery) {
    const where = this.listWhere(actor, query);
    const [rows, total, sums] = await Promise.all([
      prisma.payment.findMany({ where, select: paymentSelect, orderBy: { paidAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.payment.count({ where }),
      prisma.payment.groupBy({ by: ["direction"], where: { ...where, status: "CONFIRMED" }, _sum: { amountBase: true } }),
    ]);
    const names = await userLabels(prisma, rows.flatMap((r) => [r.createdById, r.approvedById]));
    return {
      data: rows.map((row) => shapePayment(row, names)),
      total,
      totalIn: m(sums.find((s) => s.direction === "IN")?._sum.amountBase),
      totalOut: m(sums.find((s) => s.direction === "OUT")?._sum.amountBase),
    };
  }

  async get(actor: RequestActor, id: string) {
    const row = await this.load(prisma, actor.tenantId, id);
    return shapePayment(row, await userLabels(prisma, [row.createdById, row.approvedById]));
  }

  /** Les ventes à crédit ouvertes d'un client, ou les factures ouvertes d'un fournisseur. */
  async openDocuments(actor: RequestActor, party: { customerId?: string; supplierId?: string }) {
    if (party.customerId) {
      const [rows, currency] = await Promise.all([
        prisma.sale.findMany({
          where: { tenantId: actor.tenantId, customerId: party.customerId, status: "COMPLETED", balance: { gt: 0 } },
          select: { id: true, number: true, invoiceNumber: true, soldAt: true, dueDate: true, total: true, amountPaid: true, returnedAmount: true, balance: true, paymentStatus: true },
          orderBy: [{ dueDate: "asc" }, { soldAt: "asc" }],
          take: 200,
        }),
        companyCurrency(prisma, actor.tenantId),
      ]);
      return rows.map((row) => ({
        id: row.id, number: row.invoiceNumber ?? row.number, issueDate: isoDate(row.soldAt)!, dueDate: isoDate(row.dueDate ?? row.soldAt)!, currency,
        total: m(row.total), amountPaid: m(row.amountPaid), creditApplied: m(row.returnedAmount), balance: m(row.balance), status: row.paymentStatus,
      }));
    }
    if (party.supplierId) {
      const rows = await prisma.supplierInvoice.findMany({
        where: { tenantId: actor.tenantId, supplierId: party.supplierId, status: { in: [...OPEN_INVOICE_STATUSES] } },
        select: { id: true, number: true, supplierInvoiceNumber: true, issueDate: true, dueDate: true, currency: true, total: true, amountPaid: true, balance: true, status: true },
        orderBy: { dueDate: "asc" },
        take: 200,
      });
      return rows.map((row) => ({
        id: row.id, number: row.number, supplierInvoiceNumber: row.supplierInvoiceNumber, issueDate: isoDate(row.issueDate)!, dueDate: isoDate(row.dueDate)!,
        currency: row.currency, total: m(row.total), amountPaid: m(row.amountPaid), creditApplied: money.zero, balance: m(row.balance), status: row.status,
      }));
    }
    return [];
  }

  // ---------------------------------------------------------------------------
  // Contrôles communs
  // ---------------------------------------------------------------------------

  /**
   * La règle du §36 : aucune imputation ne dépasse le solde de sa facture, et
   * leur somme ne dépasse pas le paiement. Refusée, la transaction entière est
   * annulée — rien n'est écrit.
   */
  private async resolveCustomerAllocations(
    tx: TxClient,
    tenantId: string,
    customerId: string,
    currency: string,
    amount: string,
    lines: Array<{ saleId: string; amount: string }>,
  ): Promise<ResolvedAllocation[]> {
    const base = await companyCurrency(tx, tenantId);
    if (lines.length > 0 && currency !== base) {
      throw new BusinessRuleError(`Les ventes sont en ${base}, le paiement en ${currency}`, "BUSINESS_RULE", { messageKey: "errors.paymentCurrencyMismatch", messageParams: { document: base, payment: currency } });
    }
    const resolved: ResolvedAllocation[] = [];
    let running = money.zero;
    for (const line of lines) {
      const sale = await tx.sale.findFirst({ where: { id: line.saleId, tenantId }, select: { id: true, number: true, customerId: true, status: true, balance: true } });
      if (!sale) throw new NotFoundError("Vente");
      if (sale.customerId !== customerId) throw new BusinessRuleError(`La vente ${sale.number} n'appartient pas à ce client`, "BUSINESS_RULE", { messageKey: "errors.invoiceCustomerMismatch" });
      if (sale.status !== "COMPLETED" || !money.isPositive(m(sale.balance))) {
        throw new BusinessRuleError(`La vente ${sale.number} n'a pas de solde à régler`, "BUSINESS_RULE", { messageKey: "errors.invoiceNotOpen" });
      }
      const value = money.normalize(line.amount);
      if (money.greaterThan(value, m(sale.balance))) {
        throw new ConflictError(`Imputation ${value} au-delà du solde ${m(sale.balance)} de la vente ${sale.number}`, "PAYMENT_EXCEEDS_BALANCE");
      }
      running = money.add(running, value);
      resolved.push({ saleId: sale.id, supplierInvoiceId: null, amount: value, number: sale.number });
    }
    if (money.greaterThan(running, amount)) {
      throw new ConflictError(`Imputations ${running} au-delà du montant encaissé ${amount}`, "PAYMENT_EXCEEDS_BALANCE");
    }
    return resolved;
  }

  private async resolveSupplierAllocations(
    tx: TxClient,
    tenantId: string,
    supplierId: string,
    currency: string,
    amount: string,
    lines: Array<{ supplierInvoiceId: string; amount: string }>,
  ): Promise<ResolvedAllocation[]> {
    const resolved: ResolvedAllocation[] = [];
    let running = money.zero;
    for (const line of lines) {
      const invoice = await tx.supplierInvoice.findFirst({ where: { id: line.supplierInvoiceId, tenantId }, select: { id: true, number: true, supplierId: true, status: true, currency: true, balance: true } });
      if (!invoice) throw new NotFoundError("Facture fournisseur");
      if (invoice.supplierId !== supplierId) throw new BusinessRuleError(`La facture ${invoice.number} n'appartient pas à ce fournisseur`, "BUSINESS_RULE", { messageKey: "errors.supplierInvoiceMismatch" });
      if (!OPEN_INVOICE_STATUSES.includes(invoice.status as (typeof OPEN_INVOICE_STATUSES)[number])) {
        throw new BusinessRuleError(`La facture ${invoice.number} est ${invoice.status} : elle n'a pas de solde à régler`, "BUSINESS_RULE", { messageKey: "errors.invoiceNotOpen" });
      }
      if (invoice.currency !== currency) throw new BusinessRuleError(`La facture ${invoice.number} est en ${invoice.currency}, le paiement en ${currency}`, "BUSINESS_RULE", { messageKey: "errors.paymentCurrencyMismatch", messageParams: { document: invoice.currency, payment: currency } });
      const value = money.normalize(line.amount);
      if (money.greaterThan(value, m(invoice.balance))) {
        throw new ConflictError(`Imputation ${value} au-delà du solde ${m(invoice.balance)} de la facture ${invoice.number}`, "PAYMENT_EXCEEDS_BALANCE");
      }
      running = money.add(running, value);
      resolved.push({ saleId: null, supplierInvoiceId: invoice.id, amount: value, number: invoice.number });
    }
    if (money.greaterThan(running, amount)) {
      throw new ConflictError(`Imputations ${running} au-delà du montant décaissé ${amount}`, "PAYMENT_EXCEEDS_BALANCE");
    }
    return resolved;
  }

  /**
   * Le statut d'une facture après règlement. Le montant peut être négatif —
   * une annulation reprend son imputation : la facture redevient alors échue ou
   * émise selon sa date, elle ne reste pas payée.
   */
  private statusAfter(balance: string, amountPaid: string, dueDate: Date): string {
    if (money.isZero(balance)) return "PAID";
    if (money.isPositive(amountPaid)) return "PARTIALLY_PAID";
    return dueDate < todayUtc() ? "OVERDUE" : "ISSUED";
  }

  /** Impute un montant (négatif : une reprise) sur une vente à crédit et recalcule son solde. */
  private async applyToSale(tx: TxClient, saleId: string, amount: string): Promise<{ number: string; balance: string; status: string }> {
    const sale = await tx.sale.findUniqueOrThrow({ where: { id: saleId }, select: { number: true, total: true, amountPaid: true, returnedAmount: true } });
    const next = saleBalanceAfter({ total: m(sale.total), returnedAmount: m(sale.returnedAmount), amountPaid: money.add(m(sale.amountPaid), amount) });
    await tx.sale.update({ where: { id: saleId }, data: { amountPaid: next.amountPaid, balance: next.balance, paymentStatus: next.paymentStatus } });
    return { number: sale.number, balance: next.balance, status: next.paymentStatus };
  }

  private async applyToSupplierInvoice(tx: TxClient, invoiceId: string, amount: string): Promise<{ number: string; balance: string; status: string }> {
    const invoice = await tx.supplierInvoice.findUniqueOrThrow({ where: { id: invoiceId }, select: { number: true, status: true, total: true, amountPaid: true, dueDate: true } });
    const amountPaid = money.add(m(invoice.amountPaid), amount);
    const balance = money.subtract(m(invoice.total), amountPaid);
    const status = this.statusAfter(balance, amountPaid, invoice.dueDate);
    await tx.supplierInvoice.update({ where: { id: invoiceId }, data: { amountPaid, balance, status } });
    return { number: invoice.number, balance, status };
  }

  /** Le compte, le taux et le montant en devise société, communs aux deux sens. */
  private async prepare(
    tx: TxClient,
    actor: RequestActor,
    input: { paymentMethodId: string; cashAccountId?: string | null; bankAccountId?: string | null; currency: string; exchangeRate?: string; amount: string; paidAt?: string; reference?: string | null },
  ): Promise<{ method: Awaited<ReturnType<typeof activeMethodOf>>; treasury: TreasuryAccountRef; exchangeRate: string; amountBase: string; paidAt: Date }> {
    const method = await activeMethodOf(tx, actor.tenantId, input.paymentMethodId);
    const treasury = await resolveTreasuryAccount(tx, actor.tenantId, method, { cashAccountId: input.cashAccountId, bankAccountId: input.bankAccountId });
    if (treasury.currency !== input.currency) {
      throw new BusinessRuleError(`${treasury.name} tient ses comptes en ${treasury.currency}, le paiement est en ${input.currency}`, "BUSINESS_RULE", { messageKey: "errors.treasuryCurrencyMismatch", messageParams: { account: treasury.currency, payment: input.currency } });
    }
    if (method.requiresReference && !input.reference?.trim()) {
      throw new BusinessRuleError(`Le mode ${method.name} exige une référence de transaction`, "BUSINESS_RULE", { messageKey: "errors.referenceRequired", messageParams: { method: method.name } });
    }
    const paidOn = input.paidAt ?? todayIso();
    const exchangeRate = await resolveRate(tx, actor.tenantId, input.currency, input.exchangeRate, paidOn);
    return { method, treasury, exchangeRate, amountBase: money.convert(input.amount, exchangeRate), paidAt: dateOnly(paidOn) };
  }

  // ---------------------------------------------------------------------------
  // Encaissement client
  // ---------------------------------------------------------------------------

  async receive(actor: RequestActor, input: CreateCustomerPaymentInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const customer = await tx.customer.findFirst({ where: { id: input.customerId, tenantId: actor.tenantId, deletedAt: null }, select: { id: true, code: true, name: true } });
      if (!customer) throw new NotFoundError("Client");
      const { method, treasury, exchangeRate, amountBase, paidAt } = await this.prepare(tx, actor, input);
      const amount = money.normalize(input.amount);
      const allocations = await this.resolveCustomerAllocations(tx, actor.tenantId, customer.id, input.currency, amount, input.allocations);
      const allocated = money.sum(allocations.map((a) => a.amount));
      const unallocated = money.subtract(amount, allocated);

      if (money.isPositive(unallocated) && !(await this.settings.getBoolean(tx, actor.tenantId, "finance.allowAdvancePayment"))) {
        throw new BusinessRuleError(`Reste non imputé ${unallocated} : les avances ne sont pas autorisées`, "BUSINESS_RULE", { messageKey: "errors.advanceNotAllowed", messageParams: { amount: unallocated } });
      }

      const number = await nextDocumentNumber(tx, actor.tenantId, "PAYMENT");
      const receiptNumber = await nextDocumentNumber(tx, actor.tenantId, "RECEIPT");
      const created = await tx.payment.create({
        data: {
          tenantId: actor.tenantId, customerId: customer.id, paymentMethodId: method.id,
          cashAccountId: treasury.kind === "CASH" ? treasury.id : null,
          bankAccountId: treasury.kind === "BANK" ? treasury.id : null,
          number, receiptNumber, direction: "IN", partyType: "CUSTOMER", status: "CONFIRMED", paidAt,
          currency: input.currency, exchangeRate, amount, amountBase,
          unallocatedAmount: unallocated, isAdvance: money.isPositive(unallocated),
          reference: input.reference ?? null, notes: input.notes ?? null, createdById: actor.id,
          allocations: { create: allocations.map((a) => ({ saleId: a.saleId, amount: a.amount })) },
        },
        select: paymentSelect,
      });

      const touched: Array<{ number: string; balance: string; status: string; amount: string }> = [];
      for (const allocation of allocations) {
        const result = await this.applyToSale(tx, allocation.saleId!, allocation.amount);
        touched.push({ ...result, amount: allocation.amount });
      }

      await recordMovement(tx, {
        tenantId: actor.tenantId, userId: actor.id, kind: treasury.kind, accountId: treasury.id, direction: "IN", movementType: "PAYMENT",
        amount, movementDate: paidAt, description: `Encaissement ${customer.name} — ${method.name}`,
        referenceType: "PAYMENT", referenceId: created.id, referenceNumber: number,
      });

      await recordAudit(tx, auditor, {
        action: "PAYMENT", module: "finance", entityType: "payment", entityId: created.id,
        summary: `Encaissement ${number} de ${amount} ${input.currency} — ${customer.name} (${method.name}, ${treasury.name}), reçu ${receiptNumber}${touched.length ? `, imputé sur ${touched.map((t) => `${t.number} (${t.amount}, solde ${t.balance})`).join(", ")}` : ""}${money.isPositive(unallocated) ? `, avance ${unallocated}` : ""}`,
        after: { number, receiptNumber, amount, amountBase, currency: input.currency, exchangeRate, method: method.code, treasury: { kind: treasury.kind, code: treasury.code }, allocations: touched, unallocated },
      });

      return shapePayment(await this.load(tx, actor.tenantId, created.id));
    });
  }

  // ---------------------------------------------------------------------------
  // Décaissement fournisseur
  // ---------------------------------------------------------------------------

  async pay(actor: RequestActor, input: CreateSupplierPaymentInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const supplier = await tx.supplier.findFirst({ where: { id: input.supplierId, tenantId: actor.tenantId, deletedAt: null }, select: { id: true, code: true, name: true, status: true } });
      if (!supplier) throw new NotFoundError("Fournisseur");
      if (supplier.status === "BLOCKED") throw new BusinessRuleError(`Le fournisseur ${supplier.name} est bloqué`, "BUSINESS_RULE", { messageKey: "errors.supplierBlocked", messageParams: { supplier: supplier.name } });
      const { method, treasury, exchangeRate, amountBase, paidAt } = await this.prepare(tx, actor, input);
      const amount = money.normalize(input.amount);
      const allocations = await this.resolveSupplierAllocations(tx, actor.tenantId, supplier.id, input.currency, amount, input.allocations);
      const allocated = money.sum(allocations.map((a) => a.amount));
      const unallocated = money.subtract(amount, allocated);
      if (money.isPositive(unallocated) && !(await this.settings.getBoolean(tx, actor.tenantId, "finance.allowAdvancePayment"))) {
        throw new BusinessRuleError(`Reste non imputé ${unallocated} : les avances ne sont pas autorisées`, "BUSINESS_RULE", { messageKey: "errors.advanceNotAllowed", messageParams: { amount: unallocated } });
      }

      const threshold = await this.settings.getMoney(tx, actor.tenantId, "finance.paymentApprovalThreshold");
      const needsApproval = money.greaterThan(amountBase, threshold);

      const number = await nextDocumentNumber(tx, actor.tenantId, "PAYMENT");
      const created = await tx.payment.create({
        data: {
          tenantId: actor.tenantId, supplierId: supplier.id, paymentMethodId: method.id,
          cashAccountId: treasury.kind === "CASH" ? treasury.id : null,
          bankAccountId: treasury.kind === "BANK" ? treasury.id : null,
          number, direction: "OUT", partyType: "SUPPLIER", status: needsApproval ? "PENDING_APPROVAL" : "CONFIRMED", paidAt,
          currency: input.currency, exchangeRate, amount, amountBase,
          unallocatedAmount: unallocated, isAdvance: money.isPositive(unallocated),
          reference: input.reference ?? null, notes: input.notes ?? null, createdById: actor.id,
          // Les imputations sont enregistrées d'emblée : elles disent ce que le
          // paiement veut régler. Les soldes ne bougent qu'à la confirmation.
          allocations: { create: allocations.map((a) => ({ supplierInvoiceId: a.supplierInvoiceId, amount: a.amount })) },
        },
        select: paymentSelect,
      });

      if (needsApproval) {
        const base = await companyCurrency(tx, actor.tenantId);
        await recordAudit(tx, auditor, {
          action: "STATUS_CHANGE", module: "finance", entityType: "payment", entityId: created.id,
          summary: `Décaissement ${number} de ${amount} ${input.currency} (${amountBase} en devise société) en attente d'autorisation : au-delà du seuil ${threshold}`,
          after: { number, status: "PENDING_APPROVAL", amount, amountBase, threshold, supplier: supplier.code, allocations: allocations.map((a) => ({ number: a.number, amount: a.amount })) },
        });
        await this.notifications.notify(tx, {
          tenantId: actor.tenantId, permission: "payments.approve", type: "APPROVAL_PENDING", severity: "warning",
          title: `Décaissement ${number} à autoriser`,
          body: `${supplier.name} — ${formatMoney(amount, { currency: input.currency })} (${formatMoney(amountBase, { currency: base })} en devise de la pharmacie, seuil ${formatMoney(threshold, { currency: base })})`,
          link: `/finance/paiements?id=${created.id}`, entityType: "payment", entityId: created.id, dedupKey: `APPROVAL_PENDING:payment:${created.id}`,
        });
        return shapePayment(await this.load(tx, actor.tenantId, created.id));
      }

      await this.settle(tx, actor, created.id, auditor, { approved: false });
      return shapePayment(await this.load(tx, actor.tenantId, created.id));
    });
  }

  /**
   * Exécute un décaissement : imputations sur les factures fournisseurs,
   * mouvement de trésorerie et écriture. Appelé à la création sous le seuil et
   * à l'autorisation au-delà.
   */
  private async settle(tx: TxClient, actor: RequestActor, paymentId: string, auditor: AuditActor, options: { approved: boolean }) {
    const payment = await this.load(tx, actor.tenantId, paymentId);
    const supplier = payment.supplier!;
    const treasuryKind = payment.cashAccountId ? "CASH" : "BANK";
    const treasuryId = payment.cashAccountId ?? payment.bankAccountId!;
    const treasuryName = payment.cashAccount?.name ?? (payment.bankAccount ? `${payment.bankAccount.bankName} — ${payment.bankAccount.accountNumber}` : "");
    const amount = m(payment.amount);

    const touched: Array<{ number: string; balance: string; status: string; amount: string }> = [];
    let allocated = money.zero;
    for (const allocation of payment.allocations) {
      if (!allocation.supplierInvoiceId) continue;
      // Le solde a pu bouger entre la demande et l'autorisation : on revérifie.
      const invoice = await tx.supplierInvoice.findUniqueOrThrow({ where: { id: allocation.supplierInvoiceId }, select: { number: true, status: true, balance: true } });
      if (money.greaterThan(m(allocation.amount), m(invoice.balance))) {
        throw new ConflictError(`Imputation ${m(allocation.amount)} au-delà du solde ${m(invoice.balance)} de la facture ${invoice.number}`, "PAYMENT_EXCEEDS_BALANCE");
      }
      const result = await this.applyToSupplierInvoice(tx, allocation.supplierInvoiceId, m(allocation.amount));
      allocated = money.add(allocated, m(allocation.amount));
      touched.push({ ...result, amount: m(allocation.amount) });
    }

    await recordMovement(tx, {
      tenantId: actor.tenantId, userId: actor.id, kind: treasuryKind, accountId: treasuryId, direction: "OUT", movementType: "PAYMENT",
      amount, movementDate: payment.paidAt, description: `Décaissement ${supplier.name} — ${payment.paymentMethod.name}`,
      referenceType: "PAYMENT", referenceId: payment.id, referenceNumber: payment.number,
    });

    await tx.payment.update({
      where: { id: payment.id },
      data: { status: "CONFIRMED", ...(options.approved ? { approvedById: actor.id, approvedAt: new Date() } : {}) },
    });

    await recordAudit(tx, auditor, {
      action: options.approved ? "APPROVE" : "PAYMENT", module: "finance", entityType: "payment", entityId: payment.id,
      summary: `Décaissement ${payment.number} de ${amount} ${payment.currency} — ${supplier.name} (${payment.paymentMethod.name}, ${treasuryName})${options.approved ? " autorisé et exécuté" : ""}${touched.length ? `, imputé sur ${touched.map((t) => `${t.number} (${t.amount}, solde ${t.balance})`).join(", ")}` : ""}`,
      before: options.approved ? { status: "PENDING_APPROVAL" } : undefined,
      after: { number: payment.number, status: "CONFIRMED", amount, amountBase: m(payment.amountBase), allocations: touched, unallocated: m(payment.unallocatedAmount), approvedById: options.approved ? actor.id : null },
    });
  }

  /** Autorisation d'un décaissement : l'approbateur n'est jamais le demandeur. */
  async approve(actor: RequestActor, id: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const payment = await this.load(tx, actor.tenantId, id);
      if (payment.status !== "PENDING_APPROVAL") throw new BusinessRuleError(`Le paiement ${payment.number} est ${payment.status}`, "BUSINESS_RULE", { messageKey: "errors.invalidPaymentStatus", messageParams: { status: payment.status } });
      if (payment.createdById === actor.id && !actor.security.isTenantAdmin) {
        throw new BusinessRuleError("Le demandeur ne peut pas autoriser son propre décaissement", "BUSINESS_RULE", { messageKey: "errors.selfApproval" });
      }
      await this.settle(tx, actor, id, auditor, { approved: true });
      if (payment.createdById && payment.createdById !== actor.id) {
        await this.notifications.notify(tx, {
          tenantId: actor.tenantId, userIds: [payment.createdById], type: "PAYMENT_RECEIVED",
          title: `Décaissement ${payment.number} autorisé`, body: `${payment.supplier?.name ?? ""} — ${formatMoney(m(payment.amount), { currency: payment.currency })}`,
          link: `/finance/paiements?id=${id}`, entityType: "payment", entityId: id,
        });
      }
      return shapePayment(await this.load(tx, actor.tenantId, id));
    });
  }

  async reject(actor: RequestActor, id: string, reason: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const payment = await this.load(tx, actor.tenantId, id);
      if (payment.status !== "PENDING_APPROVAL") throw new BusinessRuleError(`Le paiement ${payment.number} est ${payment.status}`, "BUSINESS_RULE", { messageKey: "errors.invalidPaymentStatus", messageParams: { status: payment.status } });
      await tx.paymentAllocation.deleteMany({ where: { paymentId: id } });
      await tx.payment.update({ where: { id }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: reason, approvedById: actor.id, unallocatedAmount: m(payment.amount), isAdvance: false } });
      await recordAudit(tx, auditor, {
        action: "REJECT", module: "finance", entityType: "payment", entityId: id,
        summary: `Décaissement ${payment.number} refusé — ${reason}`,
        before: { status: "PENDING_APPROVAL" }, after: { status: "CANCELLED", reason, rejectedById: actor.id },
      });
      if (payment.createdById && payment.createdById !== actor.id) {
        await this.notifications.notify(tx, {
          tenantId: actor.tenantId, userIds: [payment.createdById], type: "PAYMENT_RECEIVED", severity: "warning",
          title: `Décaissement ${payment.number} refusé`, body: reason, link: `/finance/paiements?id=${id}`, entityType: "payment", entityId: id,
        });
      }
      return shapePayment(await this.load(tx, actor.tenantId, id));
    });
  }

  // ---------------------------------------------------------------------------
  // Imputation différée d'une avance
  // ---------------------------------------------------------------------------

  async allocate(actor: RequestActor, id: string, input: AllocatePaymentInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const payment = await this.load(tx, actor.tenantId, id);
      if (payment.status !== "CONFIRMED") throw new BusinessRuleError(`Le paiement ${payment.number} est ${payment.status}`, "BUSINESS_RULE", { messageKey: "errors.invalidPaymentStatus", messageParams: { status: payment.status } });
      const available = m(payment.unallocatedAmount);
      if (!money.isPositive(available)) throw new BusinessRuleError(`Le paiement ${payment.number} est entièrement imputé`, "BUSINESS_RULE", { messageKey: "errors.paymentFullyAllocated" });

      const isCustomer = payment.direction === "IN";
      const lines = input.allocations.map((line) => ({ saleId: line.saleId ?? null, supplierInvoiceId: line.supplierInvoiceId ?? null, amount: money.normalize(line.amount) }));
      if (isCustomer && lines.some((l) => !l.saleId)) throw new BusinessRuleError("Un encaissement s'impute sur des ventes à crédit", "BUSINESS_RULE", { messageKey: "errors.allocationTargetMismatch" });
      if (!isCustomer && lines.some((l) => !l.supplierInvoiceId)) throw new BusinessRuleError("Un décaissement s'impute sur des factures fournisseurs", "BUSINESS_RULE", { messageKey: "errors.allocationTargetMismatch" });

      const resolved = isCustomer
        ? await this.resolveCustomerAllocations(tx, actor.tenantId, payment.customer!.id, payment.currency, available, lines.map((l) => ({ saleId: l.saleId!, amount: l.amount })))
        : await this.resolveSupplierAllocations(tx, actor.tenantId, payment.supplier!.id, payment.currency, available, lines.map((l) => ({ supplierInvoiceId: l.supplierInvoiceId!, amount: l.amount })));
      const total = money.sum(resolved.map((r) => r.amount));

      const touched: Array<{ number: string; balance: string; status: string; amount: string }> = [];
      for (const allocation of resolved) {
        await tx.paymentAllocation.create({ data: { paymentId: id, saleId: allocation.saleId, supplierInvoiceId: allocation.supplierInvoiceId, amount: allocation.amount } });
        const result = allocation.saleId
          ? await this.applyToSale(tx, allocation.saleId, allocation.amount)
          : await this.applyToSupplierInvoice(tx, allocation.supplierInvoiceId!, allocation.amount);
        touched.push({ ...result, amount: allocation.amount });
      }

      const remaining = money.subtract(available, total);
      await tx.payment.update({ where: { id }, data: { unallocatedAmount: remaining, isAdvance: money.isPositive(remaining) } });

      await recordAudit(tx, auditor, {
        action: "PAYMENT", module: "finance", entityType: "payment", entityId: id,
        summary: `Avance ${payment.number} imputée : ${total} sur ${touched.map((t) => `${t.number} (${t.amount}, solde ${t.balance})`).join(", ")} ; reste ${remaining}`,
        before: { unallocatedAmount: available }, after: { unallocatedAmount: remaining, allocations: touched },
      });
      return shapePayment(await this.load(tx, actor.tenantId, id));
    });
  }

  // ---------------------------------------------------------------------------
  // Annulation : rien n'est supprimé, tout est contre-passé
  // ---------------------------------------------------------------------------

  async cancel(actor: RequestActor, id: string, reason: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const payment = await this.load(tx, actor.tenantId, id);
      if (payment.status !== "CONFIRMED") throw new BusinessRuleError(`Le paiement ${payment.number} est ${payment.status}`, "BUSINESS_RULE", { messageKey: "errors.invalidPaymentStatus", messageParams: { status: payment.status } });

      const movements = await tx.treasuryMovement.findMany({ where: { tenantId: actor.tenantId, referenceType: "PAYMENT", referenceId: id }, select: { id: true, reconciledAt: true, direction: true, amount: true, cashAccountId: true, bankAccountId: true } });
      const reconciled = movements.filter((mv) => mv.reconciledAt);
      if (reconciled.length > 0) {
        throw new BusinessRuleError(`Le paiement ${payment.number} porte un mouvement rapproché : il ne s'annule plus`, "BUSINESS_RULE", { messageKey: "errors.paymentReconciled" });
      }

      // Les imputations reviennent aux factures.
      const restored: Array<{ number: string; balance: string; status: string; amount: string }> = [];
      for (const allocation of payment.allocations) {
        const amount = money.negate(m(allocation.amount));
        const result = allocation.saleId
          ? await this.applyToSale(tx, allocation.saleId, amount)
          : await this.applyToSupplierInvoice(tx, allocation.supplierInvoiceId!, amount);
        restored.push({ ...result, amount: m(allocation.amount) });
      }
      await tx.paymentAllocation.deleteMany({ where: { paymentId: id } });

      // Un mouvement de trésorerie ne s'efface pas : on écrit son contraire.
      for (const movement of movements) {
        await recordMovement(tx, {
          tenantId: actor.tenantId, userId: actor.id,
          kind: movement.cashAccountId ? "CASH" : "BANK",
          accountId: movement.cashAccountId ?? movement.bankAccountId!,
          direction: movement.direction === "IN" ? "OUT" : "IN",
          movementType: "PAYMENT", amount: m(movement.amount),
          description: `Annulation du paiement ${payment.number} — ${reason}`,
          referenceType: "PAYMENT", referenceId: id, referenceNumber: payment.number,
        });
      }


      await tx.payment.update({ where: { id }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: reason, unallocatedAmount: money.zero, isAdvance: false } });
      await recordAudit(tx, auditor, {
        action: "CANCEL", module: "finance", entityType: "payment", entityId: id,
        summary: `Paiement ${payment.number} annulé — ${reason} : ${restored.length} imputation(s) reprise(s), ${movements.length} contre-mouvement(s)`,
        before: { status: "CONFIRMED", allocations: payment.allocations.map((a) => m(a.amount)) },
        after: { status: "CANCELLED", reason, restored },
      });
      return shapePayment(await this.load(tx, actor.tenantId, id));
    });
  }

  // ---------------------------------------------------------------------------
  // Reçu et export
  // ---------------------------------------------------------------------------

  /** Les données du reçu imprimable : le client le rend en français ou en arabe. */
  async receipt(actor: RequestActor, id: string, auditor: AuditActor) {
    const payment = shapePayment(await this.load(prisma, actor.tenantId, id));
    const company = await companyHeader(prisma, actor.tenantId);
    const settings = {
      documentFooter: company.receiptFooter ?? "",
      dateFormat: String(await this.settings.get(prisma, actor.tenantId, "general.dateFormat")),
    };
    await transaction((tx) => recordAudit(tx, auditor, { action: "PRINT", module: "finance", entityType: "payment", entityId: id, summary: `Reçu ${payment.receiptNumber ?? payment.number} imprimé` }));
    return { company, settings, payment };
  }

  async export(actor: RequestActor, query: ExportPaymentsQuery, auditor: AuditActor): Promise<{ fileName: string; contentType: string; body: Buffer }> {
    const rows = await prisma.payment.findMany({ where: this.listWhere(actor, query), select: paymentSelect, orderBy: { paidAt: "desc" }, take: 20_000 });
    const columns = [
      ["number", "Numéro"], ["receiptNumber", "Reçu"], ["paidOn", "Date"], ["direction", "Sens"], ["party", "Partie"],
      ["method", "Mode"], ["account", "Compte"], ["currency", "Devise"], ["amount", "Montant"], ["amountBase", "Montant en devise société"],
      ["allocated", "Imputé"], ["unallocated", "Non imputé"], ["reference", "Référence"], ["status", "Statut"],
    ] as const;
    const records = rows.map((row) => {
      const view = shapePayment(row);
      return {
        number: view.number,
        receiptNumber: view.receiptNumber ?? "",
        paidOn: view.paidOn,
        direction: view.direction === "IN" ? "Encaissement" : "Décaissement",
        party: view.partyName ?? "",
        method: view.paymentMethod.name,
        account: view.cashAccount?.name ?? view.bankAccount?.name ?? "",
        currency: view.currency,
        amount: view.amount,
        amountBase: view.amountBase,
        allocated: view.allocatedAmount,
        unallocated: view.unallocatedAmount,
        reference: view.reference ?? "",
        status: view.status,
      };
    });

    const stamp = new Date().toISOString().slice(0, 10);
    let body: Buffer;
    let contentType: string;
    let fileName: string;
    if (query.format === "pdf") {
      const file = await exportTablePdf(actor, `paiements-${stamp}`, {
        title: "Paiements",
        meta: [],
        columns: [
          { header: "Numéro", width: 13 }, { header: "Reçu", width: 12 }, { header: "Date", width: 8, type: "date" }, { header: "Sens", width: 10 },
          { header: "Partie", width: 20 }, { header: "Mode", width: 11 }, { header: "Compte", width: 13 }, { header: "Devise", width: 6 },
          { header: "Montant", width: 12, type: "money" }, { header: "Imputé", width: 12, type: "money" }, { header: "Non imputé", width: 12, type: "money" },
          { header: "Référence", width: 12 }, { header: "Statut", width: 9, type: "code" },
        ],
        rows: records.map((r) => [r.number, r.receiptNumber, r.paidOn, r.direction, r.party, r.method, r.account, r.currency, r.amount, r.allocated, r.unallocated, r.reference, r.status]),
      });
      body = file.buffer;
      contentType = file.contentType;
      fileName = file.fileName;
    } else if (query.format === "csv") {
      const escape = (v: string) => (/[";\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
      const lines = [columns.map(([, l]) => escape(l)).join(";"), ...records.map((r) => columns.map(([key]) => escape(String(r[key] ?? ""))).join(";"))];
      body = Buffer.from(`\uFEFF${lines.join("\r\n")}`, "utf8");
      contentType = "text/csv; charset=utf-8";
      fileName = `paiements-${stamp}.csv`;
    } else {
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet("Paiements");
      sheet.columns = columns.map(([key, header]) => ({ key, header, width: Math.max(12, header.length + 4) }));
      sheet.getRow(1).font = { bold: true };
      for (const record of records) sheet.addRow(record);
      body = Buffer.from(await workbook.xlsx.writeBuffer());
      contentType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
      fileName = `paiements-${stamp}.xlsx`;
    }
    await transaction((tx) => recordAudit(tx, auditor, { action: "EXPORT", module: "finance", entityType: "payment", summary: `Export ${query.format.toUpperCase()} de ${rows.length} paiement(s)` }));
    return { fileName, contentType, body };
  }

  /** Le sens sortant exige les droits des dettes fournisseurs. */
  assertCanDisburse(actor: RequestActor): void {
    if (actor.security.isTenantAdmin) return;
    if (!actor.security.permissions.includes("payables.create")) {
      throw new ForbiddenError("Le décaissement fournisseur exige la permission « Créer — Dettes fournisseurs »");
    }
  }
}
