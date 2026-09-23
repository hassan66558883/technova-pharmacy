import { Injectable } from "@nestjs/common";
import {
  money,
  type CreateBankAccountInput,
  type CreateCashAccountInput,
  type ListTreasuryAccountsQuery,
  type ListTreasuryMovementsQuery,
  type ReconcileInput,
  type TreasuryAccountKind,
  type TreasuryEntryInput,
  type TreasuryMovementType,
  type TreasuryTransferInput,
  type UpdateBankAccountInput,
  type UpdateCashAccountInput,
} from "@medpharma/shared";
import { randomUUID } from "node:crypto";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient, type TxClient } from "../../core/db.js";
import { BusinessRuleError, NotFoundError } from "../../core/errors.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { dateOnly, isoDate, isoDateTime, m, todayUtc, treasuryAccountOf, treasuryBalance, userLabels } from "./common.js";

/**
 * Caisses et banques (§23).
 *
 * Un mouvement de trésorerie ne se modifie ni ne s'efface : le déclencheur
 * `treasury_movements_append_only` n'autorise qu'une chose après coup, poser le
 * rapprochement. Le solde n'est donc jamais une colonne — c'est la somme des
 * mouvements, toujours recalculée.
 */

const cashSelect = {
  id: true, code: true, name: true, currency: true, openingBalance: true, accountId: true, status: true, branchId: true, createdAt: true, updatedAt: true,
} satisfies Prisma.CashAccountSelect;

const bankSelect = {
  id: true, code: true, bankName: true, accountNumber: true, iban: true, swift: true, currency: true, openingBalance: true, accountId: true, status: true, createdAt: true, updatedAt: true,
} satisfies Prisma.BankAccountSelect;

const movementSelect = {
  id: true, direction: true, movementType: true, amount: true, movementDate: true, description: true,
  referenceType: true, referenceId: true, referenceNumber: true, reconciledAt: true, statementRef: true,
  cashAccountId: true, bankAccountId: true, createdById: true, createdAt: true,
} satisfies Prisma.TreasuryMovementSelect;

type CashRow = Prisma.CashAccountGetPayload<{ select: typeof cashSelect }>;
type BankRow = Prisma.BankAccountGetPayload<{ select: typeof bankSelect }>;
type MovementRow = Prisma.TreasuryMovementGetPayload<{ select: typeof movementSelect }>;

export function shapeMovement(row: MovementRow, createdBy?: string | null) {
  return {
    id: row.id,
    direction: row.direction,
    movementType: row.movementType,
    amount: m(row.amount),
    /** Signé : une sortie pèse négativement dans un journal de caisse. */
    signedAmount: row.direction === "OUT" ? money.negate(m(row.amount)) : m(row.amount),
    movementDate: row.movementDate.toISOString(),
    description: row.description,
    referenceType: row.referenceType,
    referenceId: row.referenceId,
    referenceNumber: row.referenceNumber,
    reconciledAt: isoDateTime(row.reconciledAt),
    statementRef: row.statementRef,
    cashAccountId: row.cashAccountId,
    bankAccountId: row.bankAccountId,
    createdById: row.createdById,
    createdByName: createdBy ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export interface RecordMovementInput {
  companyId: string;
  userId: string | null;
  kind: TreasuryAccountKind;
  accountId: string;
  direction: "IN" | "OUT";
  movementType: TreasuryMovementType;
  amount: string;
  movementDate?: Date;
  description?: string | null;
  referenceType?: string | null;
  referenceId?: string | null;
  referenceNumber?: string | null;
}

/**
 * Écrit un mouvement. Le seul chemin : paiements, dépenses, transferts et
 * ouvertures passent tous ici, donc un solde ne peut pas bouger sans laisser
 * de ligne.
 */
export async function recordMovement(tx: TxClient, input: RecordMovementInput): Promise<MovementRow> {
  return tx.treasuryMovement.create({
    data: {
      companyId: input.companyId,
      cashAccountId: input.kind === "CASH" ? input.accountId : null,
      bankAccountId: input.kind === "BANK" ? input.accountId : null,
      direction: input.direction,
      movementType: input.movementType,
      amount: money.normalize(input.amount),
      movementDate: input.movementDate ?? new Date(),
      description: input.description ?? null,
      referenceType: input.referenceType ?? null,
      referenceId: input.referenceId ?? null,
      referenceNumber: input.referenceNumber ?? null,
      createdById: input.userId,
    },
    select: movementSelect,
  });
}

@Injectable()
export class TreasuryService {
  // ---------------------------------------------------------------------------
  // Caisses
  // ---------------------------------------------------------------------------

  private async shapeCash(db: DbClient, row: CashRow) {
    const balance = await treasuryBalance(db, "CASH", row.id, m(row.openingBalance));
    return {
      id: row.id, code: row.code, name: row.name, currency: row.currency, accountId: row.accountId, branchId: row.branchId, status: row.status,
      ...balance,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async shapeBank(db: DbClient, row: BankRow) {
    const balance = await treasuryBalance(db, "BANK", row.id, m(row.openingBalance));
    const unreconciled = await db.treasuryMovement.count({ where: { bankAccountId: row.id, reconciledAt: null, movementType: { not: "OPENING" } } });
    return {
      id: row.id, code: row.code, bankName: row.bankName, accountNumber: row.accountNumber, iban: row.iban, swift: row.swift,
      currency: row.currency, accountId: row.accountId, status: row.status,
      ...balance,
      unreconciled,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async listCash(actor: RequestActor, query: ListTreasuryAccountsQuery) {
    const where: Prisma.CashAccountWhereInput = {
      companyId: actor.companyId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.q ? { OR: [{ code: { contains: query.q, mode: "insensitive" } }, { name: { contains: query.q, mode: "insensitive" } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.cashAccount.findMany({ where, select: cashSelect, orderBy: { code: "asc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.cashAccount.count({ where }),
    ]);
    return { data: await Promise.all(rows.map((row) => this.shapeCash(prisma, row))), total };
  }

  async getCash(actor: RequestActor, id: string) {
    const row = await prisma.cashAccount.findFirst({ where: { id, companyId: actor.companyId }, select: cashSelect });
    if (!row) throw new NotFoundError("Caisse");
    return this.shapeCash(prisma, row);
  }

  async createCash(actor: RequestActor, input: CreateCashAccountInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const created = await tx.cashAccount.create({
        data: {
          companyId: actor.companyId, branchId: actor.branchId, code: input.code, name: input.name, currency: input.currency,
          openingBalance: money.normalize(input.openingBalance), accountId: input.accountId ?? null, status: input.status,
        },
        select: cashSelect,
      });
      // L'ouverture est un mouvement : un solde initial reste traçable.
      if (money.isPositive(m(created.openingBalance))) {
        await recordMovement(tx, {
          companyId: actor.companyId, userId: actor.id, kind: "CASH", accountId: created.id, direction: "IN", movementType: "OPENING",
          amount: m(created.openingBalance), description: `Solde d'ouverture de la caisse ${created.code}`, referenceType: "CASH_ACCOUNT", referenceId: created.id, referenceNumber: created.code,
        });
      }
      await recordAudit(tx, auditor, { action: "CREATE", module: "finance", entityType: "cash_account", entityId: created.id, summary: `Caisse ${created.code} — ${created.name} créée (ouverture ${m(created.openingBalance)} ${created.currency})`, after: { code: created.code, name: created.name, currency: created.currency, openingBalance: m(created.openingBalance) } });
      return this.shapeCash(tx, created);
    });
  }

  async updateCash(actor: RequestActor, id: string, input: UpdateCashAccountInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await tx.cashAccount.findFirst({ where: { id, companyId: actor.companyId }, select: cashSelect });
      if (!before) throw new NotFoundError("Caisse");
      const after = await tx.cashAccount.update({
        where: { id },
        data: {
          ...(input.code !== undefined ? { code: input.code } : {}),
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.accountId !== undefined ? { accountId: input.accountId } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
        },
        select: cashSelect,
      });
      await recordAudit(tx, auditor, { action: "UPDATE", module: "finance", entityType: "cash_account", entityId: id, summary: `Caisse ${after.code} modifiée`, before: { code: before.code, name: before.name, status: before.status }, after: { code: after.code, name: after.name, status: after.status } });
      return this.shapeCash(tx, after);
    });
  }

  // ---------------------------------------------------------------------------
  // Banques
  // ---------------------------------------------------------------------------

  async listBanks(actor: RequestActor, query: ListTreasuryAccountsQuery) {
    const where: Prisma.BankAccountWhereInput = {
      companyId: actor.companyId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.q ? { OR: [{ code: { contains: query.q, mode: "insensitive" } }, { bankName: { contains: query.q, mode: "insensitive" } }, { accountNumber: { contains: query.q, mode: "insensitive" } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.bankAccount.findMany({ where, select: bankSelect, orderBy: { code: "asc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.bankAccount.count({ where }),
    ]);
    return { data: await Promise.all(rows.map((row) => this.shapeBank(prisma, row))), total };
  }

  async getBank(actor: RequestActor, id: string) {
    const row = await prisma.bankAccount.findFirst({ where: { id, companyId: actor.companyId }, select: bankSelect });
    if (!row) throw new NotFoundError("Compte bancaire");
    return this.shapeBank(prisma, row);
  }

  async createBank(actor: RequestActor, input: CreateBankAccountInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const created = await tx.bankAccount.create({
        data: {
          companyId: actor.companyId, code: input.code, bankName: input.bankName, accountNumber: input.accountNumber,
          iban: input.iban ?? null, swift: input.swift ?? null, currency: input.currency,
          openingBalance: money.normalize(input.openingBalance), accountId: input.accountId ?? null, status: input.status,
        },
        select: bankSelect,
      });
      if (money.isPositive(m(created.openingBalance))) {
        await recordMovement(tx, {
          companyId: actor.companyId, userId: actor.id, kind: "BANK", accountId: created.id, direction: "IN", movementType: "OPENING",
          amount: m(created.openingBalance), description: `Solde d'ouverture du compte ${created.code}`, referenceType: "BANK_ACCOUNT", referenceId: created.id, referenceNumber: created.code,
        });
      }
      await recordAudit(tx, auditor, { action: "CREATE", module: "finance", entityType: "bank_account", entityId: created.id, summary: `Compte bancaire ${created.code} — ${created.bankName} créé (ouverture ${m(created.openingBalance)} ${created.currency})`, after: { code: created.code, bankName: created.bankName, accountNumber: created.accountNumber, currency: created.currency, openingBalance: m(created.openingBalance) } });
      return this.shapeBank(tx, created);
    });
  }

  async updateBank(actor: RequestActor, id: string, input: UpdateBankAccountInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await tx.bankAccount.findFirst({ where: { id, companyId: actor.companyId }, select: bankSelect });
      if (!before) throw new NotFoundError("Compte bancaire");
      const after = await tx.bankAccount.update({
        where: { id },
        data: {
          ...(input.code !== undefined ? { code: input.code } : {}),
          ...(input.bankName !== undefined ? { bankName: input.bankName } : {}),
          ...(input.accountNumber !== undefined ? { accountNumber: input.accountNumber } : {}),
          ...(input.iban !== undefined ? { iban: input.iban } : {}),
          ...(input.swift !== undefined ? { swift: input.swift } : {}),
          ...(input.accountId !== undefined ? { accountId: input.accountId } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
        },
        select: bankSelect,
      });
      await recordAudit(tx, auditor, { action: "UPDATE", module: "finance", entityType: "bank_account", entityId: id, summary: `Compte bancaire ${after.code} modifié`, before: { code: before.code, bankName: before.bankName, status: before.status }, after: { code: after.code, bankName: after.bankName, status: after.status } });
      return this.shapeBank(tx, after);
    });
  }

  // ---------------------------------------------------------------------------
  // Mouvements
  // ---------------------------------------------------------------------------

  async movements(actor: RequestActor, kind: TreasuryAccountKind, accountId: string, query: ListTreasuryMovementsQuery) {
    const account = await treasuryAccountOfAnyStatus(prisma, actor.companyId, kind, accountId);
    const where: Prisma.TreasuryMovementWhereInput = {
      companyId: actor.companyId,
      ...(kind === "CASH" ? { cashAccountId: accountId } : { bankAccountId: accountId }),
      ...(query.movementType ? { movementType: query.movementType } : {}),
      ...(query.direction ? { direction: query.direction } : {}),
      ...(query.reconciled === "true" ? { reconciledAt: { not: null } } : {}),
      ...(query.reconciled === "false" ? { reconciledAt: null } : {}),
      ...(query.from || query.to
        ? { movementDate: { ...(query.from ? { gte: dateOnly(query.from) } : {}), ...(query.to ? { lt: new Date(dateOnly(query.to).getTime() + 86_400_000) } : {}) } }
        : {}),
      ...(query.q ? { OR: [{ description: { contains: query.q, mode: "insensitive" } }, { referenceNumber: { contains: query.q, mode: "insensitive" } }, { statementRef: { contains: query.q, mode: "insensitive" } }] } : {}),
    };
    const [rows, total, sums] = await Promise.all([
      prisma.treasuryMovement.findMany({ where, select: movementSelect, orderBy: [{ movementDate: "desc" }, { createdAt: "desc" }], skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.treasuryMovement.count({ where }),
      prisma.treasuryMovement.groupBy({ by: ["direction"], where, _sum: { amount: true } }),
    ]);
    const names = await userLabels(prisma, rows.map((r) => r.createdById));
    const periodIn = m(sums.find((s) => s.direction === "IN")?._sum.amount);
    const periodOut = m(sums.find((s) => s.direction === "OUT")?._sum.amount);
    return {
      account,
      balance: await treasuryBalance(prisma, kind, accountId, account.openingBalance),
      periodIn,
      periodOut,
      periodNet: money.subtract(periodIn, periodOut),
      data: rows.map((row) => shapeMovement(row, names.get(row.createdById ?? ""))),
      total,
    };
  }

  // ---------------------------------------------------------------------------
  // Dépôts, retraits, transferts
  // ---------------------------------------------------------------------------

  private async entry(actor: RequestActor, kind: TreasuryAccountKind, accountId: string, input: TreasuryEntryInput, movementType: "DEPOSIT" | "WITHDRAWAL", auditor: AuditActor) {
    return transaction(async (tx) => {
      const account = await treasuryAccountOf(tx, actor.companyId, kind, accountId);
      const direction = movementType === "DEPOSIT" ? "IN" : "OUT";
      const opening = await openingBalanceOf(tx, kind, accountId);
      if (direction === "OUT") {
        const balance = await treasuryBalance(tx, kind, accountId, opening);
        if (money.greaterThan(input.amount, balance.balance)) {
          throw new BusinessRuleError(`Retrait ${input.amount} au-delà du solde ${balance.balance} de ${account.name}`, "BUSINESS_RULE", { messageKey: "errors.treasuryInsufficient", messageParams: { balance: balance.balance } });
        }
      }
      const movement = await recordMovement(tx, {
        companyId: actor.companyId, userId: actor.id, kind, accountId, direction, movementType, amount: input.amount,
        movementDate: input.movementDate ? dateOnly(input.movementDate) : new Date(),
        description: input.description ?? (movementType === "DEPOSIT" ? "Dépôt" : "Retrait"),
        referenceType: movementType, referenceNumber: input.reference ?? null,
      });
      await recordAudit(tx, auditor, {
        action: "PAYMENT", module: "finance", entityType: "treasury_movement", entityId: movement.id,
        summary: `${movementType === "DEPOSIT" ? "Dépôt" : "Retrait"} de ${m(movement.amount)} sur ${account.name}`,
        after: { kind, accountId, direction, movementType, amount: m(movement.amount), description: movement.description },
      });
      return { movement: shapeMovement(movement), balance: await treasuryBalance(tx, kind, accountId, opening) };
    });
  }

  deposit(actor: RequestActor, kind: TreasuryAccountKind, accountId: string, input: TreasuryEntryInput, auditor: AuditActor) {
    return this.entry(actor, kind, accountId, input, "DEPOSIT", auditor);
  }

  withdraw(actor: RequestActor, kind: TreasuryAccountKind, accountId: string, input: TreasuryEntryInput, auditor: AuditActor) {
    return this.entry(actor, kind, accountId, input, "WITHDRAWAL", auditor);
  }

  /**
   * Un transfert est deux mouvements TRANSFER liés par une même référence :
   * une sortie ici, une entrée là. Ils naissent et meurent ensemble — même
   * transaction, même référence.
   */
  async transfer(actor: RequestActor, input: TreasuryTransferInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const from = await treasuryAccountOf(tx, actor.companyId, input.fromKind, input.fromId);
      const to = await treasuryAccountOf(tx, actor.companyId, input.toKind, input.toId);
      if (from.currency !== to.currency) {
        throw new BusinessRuleError(`Transfert impossible entre ${from.currency} et ${to.currency}`, "BUSINESS_RULE", { messageKey: "errors.transferCurrencyMismatch", messageParams: { from: from.currency, to: to.currency } });
      }
      const fromOpening = await openingBalanceOf(tx, input.fromKind, input.fromId);
      const balance = await treasuryBalance(tx, input.fromKind, input.fromId, fromOpening);
      if (money.greaterThan(input.amount, balance.balance)) {
        throw new BusinessRuleError(`Transfert ${input.amount} au-delà du solde ${balance.balance} de ${from.name}`, "BUSINESS_RULE", { messageKey: "errors.treasuryInsufficient", messageParams: { balance: balance.balance } });
      }
      const reference = randomUUID();
      const movementDate = input.movementDate ? dateOnly(input.movementDate) : new Date();
      const description = input.description ?? `Transfert ${from.name} → ${to.name}`;
      const common = { companyId: actor.companyId, userId: actor.id, amount: input.amount, movementDate, description, referenceType: "TRANSFER", referenceId: reference, referenceNumber: `${from.code}→${to.code}` } as const;
      const out = await recordMovement(tx, { ...common, kind: input.fromKind, accountId: from.id, direction: "OUT", movementType: "TRANSFER" });
      const into = await recordMovement(tx, { ...common, kind: input.toKind, accountId: to.id, direction: "IN", movementType: "TRANSFER" });
      await recordAudit(tx, auditor, {
        action: "PAYMENT", module: "finance", entityType: "treasury_movement", entityId: reference,
        summary: `Transfert de ${m(out.amount)} ${from.currency} : ${from.name} → ${to.name}`,
        after: { reference, amount: m(out.amount), from: { kind: input.fromKind, id: from.id, name: from.name }, to: { kind: input.toKind, id: to.id, name: to.name }, movements: [out.id, into.id] },
      });
      return {
        reference,
        out: shapeMovement(out),
        in: shapeMovement(into),
        fromBalance: await treasuryBalance(tx, input.fromKind, from.id, fromOpening),
        toBalance: await treasuryBalance(tx, input.toKind, to.id, await openingBalanceOf(tx, input.toKind, to.id)),
      };
    });
  }

  /**
   * Rapprochement bancaire : les mouvements cochés reçoivent la référence du
   * relevé et l'horodatage. Le déclencheur append-only laisse passer ce seul
   * changement. L'écart avec le solde du relevé est renvoyé, jamais corrigé.
   */
  async reconcile(actor: RequestActor, bankAccountId: string, input: ReconcileInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const account = await treasuryAccountOf(tx, actor.companyId, "BANK", bankAccountId);
      const movements = await tx.treasuryMovement.findMany({
        where: { id: { in: input.movementIds }, companyId: actor.companyId, bankAccountId },
        select: { id: true, direction: true, amount: true, reconciledAt: true, movementDate: true },
      });
      if (movements.length !== input.movementIds.length) throw new NotFoundError("Mouvement de trésorerie");
      const already = movements.filter((mv) => mv.reconciledAt);
      if (already.length > 0) throw new BusinessRuleError(`${already.length} mouvement(s) déjà rapproché(s)`, "BUSINESS_RULE", { messageKey: "errors.alreadyReconciled", messageParams: { count: already.length } });

      const reconciledAt = new Date();
      for (const movement of movements) {
        await tx.treasuryMovement.update({ where: { id: movement.id }, data: { reconciledAt, statementRef: input.statementRef } });
      }
      const opening = await openingBalanceOf(tx, "BANK", bankAccountId);
      const asOf = input.statementDate ? new Date(dateOnly(input.statementDate).getTime() + 86_400_000 - 1) : undefined;
      const balance = await treasuryBalance(tx, "BANK", bankAccountId, opening, asOf);
      const reconciledTotal = money.subtract(
        money.sum(movements.filter((mv) => mv.direction === "IN").map((mv) => m(mv.amount))),
        money.sum(movements.filter((mv) => mv.direction === "OUT").map((mv) => m(mv.amount))),
      );
      const difference = input.statementBalance !== undefined ? money.subtract(input.statementBalance, balance.balance) : null;
      await recordAudit(tx, auditor, {
        action: "UPDATE", module: "finance", entityType: "bank_account", entityId: bankAccountId,
        summary: `Rapprochement ${input.statementRef} de ${account.name} : ${movements.length} mouvement(s), net ${reconciledTotal}${difference !== null ? `, écart ${difference}` : ""}`,
        after: { statementRef: input.statementRef, statementDate: input.statementDate ?? null, statementBalance: input.statementBalance ?? null, bookBalance: balance.balance, difference, movementIds: input.movementIds },
      });
      return {
        statementRef: input.statementRef,
        reconciled: movements.length,
        reconciledTotal,
        bookBalance: balance.balance,
        statementBalance: input.statementBalance ?? null,
        difference,
        /** Un écart non nul est signalé : le relevé et les livres ne disent pas la même chose. */
        matches: difference === null ? null : money.isZero(difference),
      };
    });
  }
}

/** Le solde d'ouverture d'un compte, sans passer par le service (helpers internes). */
async function openingBalanceOf(db: DbClient, kind: TreasuryAccountKind, id: string): Promise<string> {
  if (kind === "CASH") {
    const row = await db.cashAccount.findUnique({ where: { id }, select: { openingBalance: true } });
    return m(row?.openingBalance);
  }
  const row = await db.bankAccount.findUnique({ where: { id }, select: { openingBalance: true } });
  return m(row?.openingBalance);
}

/** Le compte tel qu'affiché dans un journal — un compte inactif garde son historique. */
async function treasuryAccountOfAnyStatus(db: DbClient, companyId: string, kind: TreasuryAccountKind, id: string) {
  if (kind === "CASH") {
    const row = await db.cashAccount.findFirst({ where: { id, companyId }, select: cashSelect });
    if (!row) throw new NotFoundError("Caisse");
    return { kind, id: row.id, code: row.code, name: row.name, currency: row.currency, status: row.status, openingBalance: m(row.openingBalance) };
  }
  const row = await db.bankAccount.findFirst({ where: { id, companyId }, select: bankSelect });
  if (!row) throw new NotFoundError("Compte bancaire");
  return { kind, id: row.id, code: row.code, name: `${row.bankName} — ${row.accountNumber}`, currency: row.currency, status: row.status, openingBalance: m(row.openingBalance) };
}

export { isoDate, todayUtc };
