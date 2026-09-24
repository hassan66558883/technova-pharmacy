import { Injectable } from "@nestjs/common";
import {
  money,
  type ClosePosSessionInput,
  type CreateCashRegisterInput,
  type ListCashRegistersQuery,
  type ListPosSessionsQuery,
  type OpenPosSessionInput,
  type UpdateCashRegisterInput,
} from "@technova/shared";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import { assertBranchAccess, branchWhere } from "../../core/branches.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient, type TxClient } from "../../core/db.js";
import { BusinessRuleError, ConflictError, NotFoundError } from "../../core/errors.js";
import { nextDocumentNumber } from "../../core/numbering.js";
import type { Prisma } from "../../generated/prisma/client.js";

/**
 * Postes de caisse et sessions (§13). Une caisse vend depuis un entrepôt de son
 * agence ; une session s'ouvre avec un fond et se clôt par un comptage. L'écart
 * entre espèces attendues et comptées reste écrit, jamais corrigé en silence.
 */

const registerSelect = {
  id: true, code: true, name: true, status: true, branchId: true, warehouseId: true, cashAccountId: true, createdAt: true,
  branch: { select: { id: true, code: true, name: true } },
  warehouse: { select: { id: true, code: true, name: true } },
  cashAccount: { select: { id: true, code: true, name: true } },
  sessions: { where: { status: "OPEN" }, select: { id: true, number: true, openedAt: true, openedBy: { select: { id: true, fullName: true } } }, take: 1 },
} satisfies Prisma.CashRegisterSelect;

type RegisterRow = Prisma.CashRegisterGetPayload<{ select: typeof registerSelect }>;

function shapeRegister(row: RegisterRow) {
  const open = row.sessions[0];
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    status: row.status,
    branch: row.branch,
    warehouse: row.warehouse,
    cashAccount: row.cashAccount,
    openSession: open ? { id: open.id, number: open.number, openedAt: open.openedAt.toISOString(), openedBy: open.openedBy } : null,
    createdAt: row.createdAt.toISOString(),
  };
}

const sessionSelect = {
  id: true, number: true, status: true, openedAt: true, openingFloat: true, closedAt: true, expectedCash: true, countedCash: true, cashDifference: true, closingNotes: true, branchId: true,
  register: { select: { id: true, code: true, name: true, warehouseId: true } },
  branch: { select: { id: true, code: true, name: true } },
  openedBy: { select: { id: true, fullName: true } },
  closedById: true,
} satisfies Prisma.PosSessionSelect;

type SessionRow = Prisma.PosSessionGetPayload<{ select: typeof sessionSelect }>;

const m = (value: Prisma.Decimal | string | null | undefined) => (value === null || value === undefined ? null : money.normalize(String(value)));

/**
 * Ce que la session a encaissé, mode par mode, sur ses ventes non annulées.
 * Les espèces attendues = fond + encaissements en espèces : la monnaie rendue
 * n'y entre pas, un encaissement est déjà le montant imputé à la vente.
 */
export async function sessionTotals(db: DbClient, sessionId: string, openingFloat: string) {
  // Séquentiel : `db` peut être une transaction, dont la connexion est unique.
  const sales = await db.sale.aggregate({ where: { sessionId, status: "COMPLETED" }, _count: true, _sum: { total: true, balance: true } });
  const cancelled = await db.sale.count({ where: { sessionId, status: "CANCELLED" } });
  const byMethod = await db.salePayment.groupBy({ by: ["paymentMethodId"], where: { sale: { sessionId, status: "COMPLETED" } }, _sum: { amount: true }, _count: true });
  const methods = byMethod.length
    ? await db.paymentMethod.findMany({ where: { id: { in: byMethod.map((b) => b.paymentMethodId) } }, select: { id: true, code: true, name: true, kind: true } })
    : [];
  const payments = byMethod.map((b) => {
    const method = methods.find((x) => x.id === b.paymentMethodId);
    return { paymentMethodId: b.paymentMethodId, code: method?.code ?? "", name: method?.name ?? "", kind: method?.kind ?? "OTHER", count: b._count, amount: money.normalize(String(b._sum.amount ?? "0")) };
  });
  const cashIn = money.sum(payments.filter((p) => p.kind === "CASH").map((p) => p.amount));
  return {
    salesCount: sales._count,
    cancelledCount: cancelled,
    salesTotal: money.normalize(String(sales._sum.total ?? "0")),
    creditTotal: money.normalize(String(sales._sum.balance ?? "0")),
    payments,
    cashIn,
    expectedCash: money.add(openingFloat, cashIn),
  };
}

@Injectable()
export class PosService {
  // ---------------------------------------------------------------------------
  // Postes de caisse
  // ---------------------------------------------------------------------------

  async registers(actor: RequestActor, query: ListCashRegistersQuery) {
    const rows = await prisma.cashRegister.findMany({
      where: { tenantId: actor.tenantId, ...branchWhere(actor, query.branchId), ...(query.includeInactive ? {} : { status: "ACTIVE" }) },
      select: registerSelect,
      orderBy: [{ branch: { name: "asc" } }, { code: "asc" }],
    });
    return rows.map(shapeRegister);
  }

  async register(actor: RequestActor, id: string) {
    const row = await prisma.cashRegister.findFirst({ where: { id, tenantId: actor.tenantId }, select: registerSelect });
    if (!row) throw new NotFoundError("Caisse");
    assertBranchAccess(actor, row.branchId);
    return shapeRegister(row);
  }

  /** L'entrepôt et le tiroir d'une caisse appartiennent à son agence. */
  private async assertRegisterLinks(tx: TxClient, tenantId: string, branchId: string, warehouseId: string, cashAccountId: string | null | undefined) {
    const warehouse = await tx.warehouse.findFirst({ where: { id: warehouseId, tenantId, deletedAt: null }, select: { branchId: true, status: true, name: true } });
    if (!warehouse) throw new NotFoundError("Entrepôt");
    if (warehouse.branchId !== branchId) {
      throw new BusinessRuleError(`L'entrepôt ${warehouse.name} n'appartient pas à l'agence de la caisse`, "BUSINESS_RULE", { messageKey: "errors.registerWarehouseBranch" });
    }
    if (cashAccountId) {
      const account = await tx.cashAccount.findFirst({ where: { id: cashAccountId, tenantId }, select: { branchId: true, status: true, name: true } });
      if (!account) throw new NotFoundError("Caisse de trésorerie");
      if (account.branchId && account.branchId !== branchId) {
        throw new BusinessRuleError(`Le tiroir ${account.name} appartient à une autre agence`, "BUSINESS_RULE", { messageKey: "errors.registerCashAccountBranch" });
      }
    }
  }

  async createRegister(actor: RequestActor, input: CreateCashRegisterInput, auditor: AuditActor) {
    assertBranchAccess(actor, input.branchId);
    return transaction(async (tx) => {
      await this.assertRegisterLinks(tx, actor.tenantId, input.branchId, input.warehouseId, input.cashAccountId);
      const code = input.code.toUpperCase();
      if (await tx.cashRegister.findFirst({ where: { tenantId: actor.tenantId, code }, select: { id: true } })) {
        throw new ConflictError(`Le code de caisse ${code} existe déjà`, "DUPLICATE");
      }
      const created = await tx.cashRegister.create({
        data: { tenantId: actor.tenantId, branchId: input.branchId, warehouseId: input.warehouseId, cashAccountId: input.cashAccountId ?? null, code, name: input.name },
        select: registerSelect,
      });
      await recordAudit(tx, auditor, { action: "CREATE", module: "pos", entityType: "cash_register", entityId: created.id, summary: `Caisse ${code} créée`, after: { code, name: input.name, warehouseId: input.warehouseId } });
      return shapeRegister(created);
    });
  }

  async updateRegister(actor: RequestActor, id: string, input: UpdateCashRegisterInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await tx.cashRegister.findFirst({ where: { id, tenantId: actor.tenantId }, select: registerSelect });
      if (!before) throw new NotFoundError("Caisse");
      assertBranchAccess(actor, before.branchId);
      if (input.status === "INACTIVE" && before.sessions.length) {
        throw new BusinessRuleError("Clôturez la session ouverte avant de désactiver la caisse", "BUSINESS_RULE", { messageKey: "errors.registerHasOpenSession" });
      }
      if (input.warehouseId && input.warehouseId !== before.warehouseId && before.sessions.length) {
        throw new BusinessRuleError("Clôturez la session ouverte avant de changer d'entrepôt", "BUSINESS_RULE", { messageKey: "errors.registerHasOpenSession" });
      }
      await this.assertRegisterLinks(tx, actor.tenantId, before.branchId, input.warehouseId ?? before.warehouseId, input.cashAccountId);
      const updated = await tx.cashRegister.update({
        where: { id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.warehouseId !== undefined ? { warehouseId: input.warehouseId } : {}),
          ...(input.cashAccountId !== undefined ? { cashAccountId: input.cashAccountId } : {}),
        },
        select: registerSelect,
      });
      await recordAudit(tx, auditor, {
        action: "UPDATE", module: "pos", entityType: "cash_register", entityId: id, summary: `Caisse ${before.code} modifiée`,
        before: { name: before.name, status: before.status, warehouseId: before.warehouseId, cashAccountId: before.cashAccountId },
        after: { name: updated.name, status: updated.status, warehouseId: updated.warehouseId, cashAccountId: updated.cashAccountId },
      });
      return shapeRegister(updated);
    });
  }

  // ---------------------------------------------------------------------------
  // Sessions
  // ---------------------------------------------------------------------------

  private async shapeSession(db: DbClient, row: SessionRow) {
    const openingFloat = money.normalize(String(row.openingFloat));
    const totals = await sessionTotals(db, row.id, openingFloat);
    return {
      id: row.id,
      number: row.number,
      status: row.status,
      register: { id: row.register.id, code: row.register.code, name: row.register.name },
      branch: row.branch,
      openedBy: row.openedBy,
      openedAt: row.openedAt.toISOString(),
      openingFloat,
      closedAt: row.closedAt?.toISOString() ?? null,
      closedById: row.closedById,
      expectedCash: m(row.expectedCash) ?? totals.expectedCash,
      countedCash: m(row.countedCash),
      cashDifference: m(row.cashDifference),
      closingNotes: row.closingNotes,
      totals,
    };
  }

  async sessions(actor: RequestActor, query: ListPosSessionsQuery) {
    const where: Prisma.PosSessionWhereInput = {
      tenantId: actor.tenantId,
      ...branchWhere(actor, query.branchId),
      ...(query.registerId ? { registerId: query.registerId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.from || query.to
        ? { openedAt: { ...(query.from ? { gte: new Date(`${query.from}T00:00:00.000Z`) } : {}), ...(query.to ? { lt: new Date(new Date(`${query.to}T00:00:00.000Z`).getTime() + 86_400_000) } : {}) } }
        : {}),
      ...(query.q ? { number: { contains: query.q, mode: "insensitive" } } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.posSession.findMany({ where, select: sessionSelect, orderBy: { openedAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.posSession.count({ where }),
    ]);
    const data = [];
    for (const row of rows) data.push(await this.shapeSession(prisma, row));
    return { data, total };
  }

  async session(actor: RequestActor, id: string) {
    const row = await prisma.posSession.findFirst({ where: { id, tenantId: actor.tenantId }, select: sessionSelect });
    if (!row) throw new NotFoundError("Session de caisse");
    assertBranchAccess(actor, row.branchId);
    return this.shapeSession(prisma, row);
  }

  /** La session ouverte d'une caisse, ou null. */
  async currentSession(actor: RequestActor, registerId: string) {
    const register = await prisma.cashRegister.findFirst({ where: { id: registerId, tenantId: actor.tenantId }, select: { branchId: true } });
    if (!register) throw new NotFoundError("Caisse");
    assertBranchAccess(actor, register.branchId);
    const row = await prisma.posSession.findFirst({ where: { registerId, status: "OPEN" }, select: sessionSelect });
    return row ? this.shapeSession(prisma, row) : null;
  }

  async open(actor: RequestActor, input: OpenPosSessionInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const register = await tx.cashRegister.findFirst({ where: { id: input.registerId, tenantId: actor.tenantId }, select: { id: true, code: true, status: true, branchId: true } });
      if (!register) throw new NotFoundError("Caisse");
      assertBranchAccess(actor, register.branchId);
      if (register.status !== "ACTIVE") throw new BusinessRuleError(`La caisse ${register.code} est inactive`, "BUSINESS_RULE", { messageKey: "errors.registerInactive", messageParams: { register: register.code } });
      // Verrou de la caisse : deux ouvertures simultanées se sérialisent, l'index unique fait le reste.
      await tx.$queryRaw`SELECT id FROM cash_registers WHERE id = ${register.id}::uuid FOR UPDATE`;
      const already = await tx.posSession.findFirst({ where: { registerId: register.id, status: "OPEN" }, select: { number: true } });
      if (already) {
        throw new BusinessRuleError(`La caisse ${register.code} a déjà une session ouverte (${already.number})`, "CONFLICT", { messageKey: "errors.sessionAlreadyOpen", messageParams: { register: register.code, session: already.number } });
      }
      const number = await nextDocumentNumber(tx, actor.tenantId, "POS_SESSION");
      const created = await tx.posSession.create({
        data: { tenantId: actor.tenantId, branchId: register.branchId, registerId: register.id, openedById: actor.id, number, openingFloat: money.normalize(input.openingFloat) },
        select: sessionSelect,
      });
      await recordAudit(tx, auditor, { action: "CREATE", module: "pos", entityType: "pos_session", entityId: created.id, summary: `Session ${number} ouverte sur ${register.code}`, after: { openingFloat: input.openingFloat } });
      return this.shapeSession(tx, created);
    });
  }

  async close(actor: RequestActor, id: string, input: ClosePosSessionInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM pos_sessions WHERE id = ${id}::uuid FOR UPDATE`;
      const row = await tx.posSession.findFirst({ where: { id, tenantId: actor.tenantId }, select: sessionSelect });
      if (!row) throw new NotFoundError("Session de caisse");
      assertBranchAccess(actor, row.branchId);
      if (row.status !== "OPEN") throw new BusinessRuleError(`La session ${row.number} est déjà close`, "BUSINESS_RULE", { messageKey: "errors.sessionClosed", messageParams: { session: row.number } });
      const totals = await sessionTotals(tx, id, money.normalize(String(row.openingFloat)));
      const countedCash = money.normalize(input.countedCash);
      const cashDifference = money.subtract(countedCash, totals.expectedCash);
      const closed = await tx.posSession.update({
        where: { id },
        data: { status: "CLOSED", closedAt: new Date(), closedById: actor.id, expectedCash: totals.expectedCash, countedCash, cashDifference, closingNotes: input.closingNotes ?? null },
        select: sessionSelect,
      });
      await recordAudit(tx, auditor, {
        action: "STATUS_CHANGE", module: "pos", entityType: "pos_session", entityId: id,
        summary: money.isZero(cashDifference) ? `Session ${row.number} clôturée sans écart` : `Session ${row.number} clôturée avec un écart de ${cashDifference}`,
        before: { status: "OPEN" },
        after: { status: "CLOSED", expectedCash: totals.expectedCash, countedCash, cashDifference },
      });
      return this.shapeSession(tx, closed);
    });
  }
}
