import { Injectable } from "@nestjs/common";
import type { CreatePaymentMethodInput, ListPaymentMethodsQuery, UpdatePaymentMethodInput } from "@technova/shared";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient } from "../../core/db.js";
import { BusinessRuleError, NotFoundError } from "../../core/errors.js";
// Import de valeur : `Prisma.DbNull` est la seule façon d'effacer une colonne Json.
import { Prisma } from "../../generated/prisma/client.js";
import { bankAccountOf, cashAccountOf, pct } from "./common.js";

/**
 * Modes de paiement (§24).
 *
 * L'architecture est configurable : espèces, virement, chèque, Mobile Money,
 * carte, autre. Le fournisseur d'un Mobile Money et ses paramètres sont des
 * données (`providerName`, `providerConfig`) — jamais du code. Un mode lié à une
 * caisse ou à une banque évite à l'opérateur de choisir le compte à chaque
 * encaissement.
 */

const methodSelect = {
  id: true, code: true, name: true, kind: true, providerName: true, providerConfig: true, requiresReference: true, availableAtPos: true, sortOrder: true, feePercent: true, status: true,
  cashAccountId: true, bankAccountId: true, createdAt: true, updatedAt: true,
  cashAccount: { select: { id: true, code: true, name: true, currency: true } },
  bankAccount: { select: { id: true, code: true, bankName: true, accountNumber: true, currency: true } },
} satisfies Prisma.PaymentMethodSelect;

type MethodRow = Prisma.PaymentMethodGetPayload<{ select: typeof methodSelect }>;

export function shapePaymentMethod(row: MethodRow) {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    kind: row.kind,
    providerName: row.providerName,
    providerConfig: (row.providerConfig ?? null) as Record<string, unknown> | null,
    requiresReference: row.requiresReference,
    availableAtPos: row.availableAtPos,
    sortOrder: row.sortOrder,
    feePercent: pct(row.feePercent),
    status: row.status,
    cashAccountId: row.cashAccountId,
    cashAccount: row.cashAccount,
    bankAccountId: row.bankAccountId,
    bankAccount: row.bankAccount ? { ...row.bankAccount, name: `${row.bankAccount.bankName} — ${row.bankAccount.accountNumber}` } : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export type PaymentMethodView = ReturnType<typeof shapePaymentMethod>;

@Injectable()
export class PaymentMethodsService {
  async list(actor: RequestActor, query: ListPaymentMethodsQuery) {
    const where: Prisma.PaymentMethodWhereInput = {
      tenantId: actor.tenantId,
      ...(query.kind ? { kind: query.kind } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.q ? { OR: [{ code: { contains: query.q, mode: "insensitive" } }, { name: { contains: query.q, mode: "insensitive" } }, { providerName: { contains: query.q, mode: "insensitive" } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.paymentMethod.findMany({ where, select: methodSelect, orderBy: [{ sortOrder: "asc" }, { code: "asc" }], skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.paymentMethod.count({ where }),
    ]);
    return { data: rows.map(shapePaymentMethod), total };
  }

  async get(actor: RequestActor, id: string) {
    return shapePaymentMethod(await loadMethod(prisma, actor.tenantId, id));
  }

  /** Un mode va vers une caisse ou vers une banque, jamais vers les deux. */
  private async checkAccounts(db: DbClient, tenantId: string, input: { cashAccountId?: string | null; bankAccountId?: string | null }) {
    if (input.cashAccountId && input.bankAccountId) {
      throw new BusinessRuleError("Un mode de paiement pointe vers une caisse ou vers une banque, jamais les deux", "BUSINESS_RULE", { messageKey: "errors.oneTreasuryAccount" });
    }
    if (input.cashAccountId) await cashAccountOf(db, tenantId, input.cashAccountId);
    if (input.bankAccountId) await bankAccountOf(db, tenantId, input.bankAccountId);
  }

  async create(actor: RequestActor, input: CreatePaymentMethodInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      await this.checkAccounts(tx, actor.tenantId, input);
      const created = await tx.paymentMethod.create({
        data: {
          tenantId: actor.tenantId, code: input.code, name: input.name, kind: input.kind,
          providerName: input.providerName ?? null, providerConfig: (input.providerConfig ?? undefined) as Prisma.InputJsonValue | undefined,
          requiresReference: input.requiresReference, availableAtPos: input.availableAtPos, sortOrder: input.sortOrder, feePercent: input.feePercent, status: input.status,
          cashAccountId: input.cashAccountId ?? null, bankAccountId: input.bankAccountId ?? null,
        },
        select: methodSelect,
      });
      await recordAudit(tx, auditor, { action: "CREATE", module: "finance", entityType: "payment_method", entityId: created.id, summary: `Mode de paiement ${created.code} — ${created.name} (${created.kind}) créé`, after: shapePaymentMethod(created) });
      return shapePaymentMethod(created);
    });
  }

  async update(actor: RequestActor, id: string, input: UpdatePaymentMethodInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await loadMethod(tx, actor.tenantId, id);
      await this.checkAccounts(tx, actor.tenantId, {
        cashAccountId: input.cashAccountId !== undefined ? input.cashAccountId : before.cashAccountId,
        bankAccountId: input.bankAccountId !== undefined ? input.bankAccountId : before.bankAccountId,
      });
      const after = await tx.paymentMethod.update({
        where: { id },
        data: {
          ...(input.code !== undefined ? { code: input.code } : {}),
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.kind !== undefined ? { kind: input.kind } : {}),
          ...(input.providerName !== undefined ? { providerName: input.providerName } : {}),
          ...(input.providerConfig !== undefined ? { providerConfig: (input.providerConfig ?? Prisma.DbNull) as Prisma.InputJsonValue } : {}),
          ...(input.requiresReference !== undefined ? { requiresReference: input.requiresReference } : {}),
          ...(input.availableAtPos !== undefined ? { availableAtPos: input.availableAtPos } : {}),
          ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
          ...(input.feePercent !== undefined ? { feePercent: input.feePercent } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.cashAccountId !== undefined ? { cashAccountId: input.cashAccountId } : {}),
          ...(input.bankAccountId !== undefined ? { bankAccountId: input.bankAccountId } : {}),
        },
        select: methodSelect,
      });
      await recordAudit(tx, auditor, { action: "UPDATE", module: "finance", entityType: "payment_method", entityId: id, summary: `Mode de paiement ${after.code} modifié`, before: shapePaymentMethod(before), after: shapePaymentMethod(after) });
      return shapePaymentMethod(after);
    });
  }

  /** Un mode déjà utilisé se désactive, il ne se supprime pas. */
  async remove(actor: RequestActor, id: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const method = await loadMethod(tx, actor.tenantId, id);
      const used = await tx.payment.count({ where: { paymentMethodId: id } });
      if (used > 0) throw new BusinessRuleError(`Le mode ${method.code} porte ${used} paiement(s) : désactivez-le au lieu de le supprimer`, "BUSINESS_RULE", { messageKey: "errors.paymentMethodInUse", messageParams: { count: used } });
      await tx.paymentMethod.delete({ where: { id } });
      await recordAudit(tx, auditor, { action: "DELETE", module: "finance", entityType: "payment_method", entityId: id, summary: `Mode de paiement ${method.code} supprimé`, before: shapePaymentMethod(method) });
      return { id };
    });
  }
}

async function loadMethod(db: DbClient, tenantId: string, id: string): Promise<MethodRow> {
  const row = await db.paymentMethod.findFirst({ where: { id, tenantId }, select: methodSelect });
  if (!row) throw new NotFoundError("Mode de paiement");
  return row;
}

/** Le mode tel que les paiements en ont besoin : actif, avec son compte et ses exigences. */
export async function activeMethodOf(db: DbClient, tenantId: string, id: string): Promise<MethodRow> {
  const method = await loadMethod(db, tenantId, id);
  if (method.status !== "ACTIVE") throw new BusinessRuleError(`Le mode de paiement ${method.name} est inactif`, "BUSINESS_RULE", { messageKey: "errors.paymentMethodInactive", messageParams: { method: method.name } });
  return method;
}
