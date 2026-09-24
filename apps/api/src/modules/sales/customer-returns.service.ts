import { Injectable } from "@nestjs/common";
import { money, quantity, type CreateCustomerReturnInput, type ListCustomerReturnsQuery } from "@technova/shared";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import { assertBranchAccess, branchWhere } from "../../core/branches.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient, type TxClient } from "../../core/db.js";
import { BusinessRuleError, NotFoundError, ValidationError } from "../../core/errors.js";
import { nextDocumentNumber } from "../../core/numbering.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { saleBalanceAfter } from "../finance/common.js";
import { activeMethodOf } from "../finance/payment-methods.service.js";
import { recordMovement } from "../finance/treasury.service.js";
import { isoDate } from "../stock/fefo.js";
import { StockService } from "../stock/stock.service.js";
import { treasuryTargetOf } from "./sales.service.js";

/**
 * Retours clients (§15) : client → pharmacie, sur une vente d'origine et ses
 * lots. REQUESTED → APPROVED | REJECTED | CANCELLED. Rien ne bouge avant
 * l'approbation ; l'approbation fait tout d'un coup : le lot revient (et ressort
 * en perte s'il est abîmé ou périmé), la vente porte ce qui a été rendu, ce que
 * le client doit baisse d'abord, et seul le surplus lui est remboursé.
 */

const returnSelect = {
  id: true, number: true, status: true, reason: true, totalValue: true, refundAmount: true, notes: true, approvedAt: true, rejectedReason: true, createdAt: true, branchId: true,
  requestedById: true, approvedById: true,
  branch: { select: { id: true, code: true, name: true } },
  warehouse: { select: { id: true, code: true, name: true } },
  sale: { select: { id: true, number: true, soldAt: true, total: true, balance: true, amountPaid: true, returnedAmount: true, status: true } },
  customer: { select: { id: true, code: true, name: true } },
  refundMethod: { select: { id: true, code: true, name: true, kind: true } },
  items: {
    select: {
      id: true, saleItemId: true, productId: true, batchId: true, quantity: true, unitPrice: true, lineTotal: true, condition: true, reason: true,
      product: { select: { code: true, name: true } },
      batch: { select: { batchNumber: true, expiresAt: true } },
    },
    orderBy: { id: "asc" },
  },
} satisfies Prisma.CustomerReturnSelect;

type ReturnRow = Prisma.CustomerReturnGetPayload<{ select: typeof returnSelect }>;

const m = (v: Prisma.Decimal | string) => money.normalize(String(v));
const q = (v: Prisma.Decimal | string) => quantity.normalize(String(v));

function shape(row: ReturnRow) {
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    reason: row.reason,
    notes: row.notes,
    totalValue: m(row.totalValue),
    refundAmount: m(row.refundAmount),
    refundMethod: row.refundMethod,
    rejectedReason: row.rejectedReason,
    approvedAt: row.approvedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    requestedById: row.requestedById,
    approvedById: row.approvedById,
    branch: row.branch,
    warehouse: row.warehouse,
    customer: row.customer,
    sale: { id: row.sale.id, number: row.sale.number, soldAt: row.sale.soldAt.toISOString(), status: row.sale.status, total: m(row.sale.total), balance: m(row.sale.balance), amountPaid: m(row.sale.amountPaid), returnedAmount: m(row.sale.returnedAmount) },
    items: row.items.map((i) => ({
      id: i.id,
      saleItemId: i.saleItemId,
      productId: i.productId,
      productCode: i.product.code,
      productName: i.product.name,
      batchId: i.batchId,
      batchNumber: i.batch.batchNumber,
      expiresAt: isoDate(i.batch.expiresAt),
      quantity: q(i.quantity),
      unitPrice: m(i.unitPrice),
      lineTotal: m(i.lineTotal),
      condition: i.condition,
      reason: i.reason,
    })),
  };
}

export type CustomerReturnView = ReturnType<typeof shape>;

/** Ce qui peut encore revenir d'un lot vendu : vendu − déjà retourné − déjà demandé (retours en attente). */
async function pendingByBatchLine(db: DbClient, saleId: string, excludeReturnId?: string): Promise<Map<string, string>> {
  const pending = await db.customerReturnItem.findMany({
    where: { return: { saleId, status: "REQUESTED", ...(excludeReturnId ? { id: { not: excludeReturnId } } : {}) } },
    select: { saleItemId: true, batchId: true, quantity: true },
  });
  const map = new Map<string, string>();
  for (const p of pending) {
    const key = `${p.saleItemId}:${p.batchId}`;
    map.set(key, quantity.add(map.get(key) ?? quantity.zero, q(p.quantity)));
  }
  return map;
}

@Injectable()
export class CustomerReturnsService {
  constructor(private readonly stock: StockService) {}

  async list(actor: RequestActor, query: ListCustomerReturnsQuery) {
    const where: Prisma.CustomerReturnWhereInput = {
      tenantId: actor.tenantId,
      ...branchWhere(actor, query.branchId),
      ...(query.saleId ? { saleId: query.saleId } : {}),
      ...(query.customerId ? { customerId: query.customerId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.from || query.to
        ? { createdAt: { ...(query.from ? { gte: new Date(`${query.from}T00:00:00.000Z`) } : {}), ...(query.to ? { lt: new Date(new Date(`${query.to}T00:00:00.000Z`).getTime() + 86_400_000) } : {}) } }
        : {}),
      ...(query.q
        ? { OR: [{ number: { contains: query.q, mode: "insensitive" } }, { sale: { number: { contains: query.q, mode: "insensitive" } } }, { customer: { name: { contains: query.q, mode: "insensitive" } } }] }
        : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.customerReturn.findMany({ where, select: returnSelect, orderBy: { createdAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.customerReturn.count({ where }),
    ]);
    return { data: rows.map(shape), total };
  }

  private async load(db: DbClient, actor: RequestActor, id: string) {
    const row = await db.customerReturn.findFirst({ where: { id, tenantId: actor.tenantId }, select: returnSelect });
    if (!row) throw new NotFoundError("Retour client");
    assertBranchAccess(actor, row.branchId);
    return row;
  }

  async get(actor: RequestActor, id: string) {
    return shape(await this.load(prisma, actor, id));
  }

  /** Les lots d'une vente et ce qui peut encore en revenir : l'écran de saisie s'en sert. */
  async returnable(actor: RequestActor, saleId: string) {
    const sale = await prisma.sale.findFirst({
      where: { id: saleId, tenantId: actor.tenantId },
      select: {
        id: true, number: true, status: true, branchId: true, soldAt: true, total: true, balance: true, amountPaid: true, returnedAmount: true,
        customer: { select: { id: true, code: true, name: true } },
        walkInName: true,
        items: {
          select: {
            id: true, quantity: true, lineTotal: true,
            product: { select: { id: true, code: true, name: true } },
            batches: { select: { id: true, batchId: true, quantity: true, returnedQuantity: true, batch: { select: { batchNumber: true, expiresAt: true } } } },
          },
        },
      },
    });
    if (!sale) throw new NotFoundError("Vente");
    assertBranchAccess(actor, sale.branchId);
    const pending = await pendingByBatchLine(prisma, sale.id);
    return {
      id: sale.id,
      number: sale.number,
      status: sale.status,
      soldAt: sale.soldAt.toISOString(),
      customer: sale.customer,
      walkInName: sale.walkInName,
      total: m(sale.total),
      balance: m(sale.balance),
      amountPaid: m(sale.amountPaid),
      returnedAmount: m(sale.returnedAmount),
      lines: sale.items.flatMap((item) =>
        item.batches.map((b) => {
          const pend = pending.get(`${item.id}:${b.batchId}`) ?? quantity.zero;
          const left = quantity.subtract(quantity.subtract(q(b.quantity), q(b.returnedQuantity)), pend);
          return {
            saleItemBatchId: b.id,
            productId: item.product.id,
            productCode: item.product.code,
            productName: item.product.name,
            batchNumber: b.batch.batchNumber,
            expiresAt: isoDate(b.batch.expiresAt),
            sold: q(b.quantity),
            returned: q(b.returnedQuantity),
            pending: pend,
            returnable: quantity.isPositive(left) ? left : quantity.zero,
            unitPrice: money.divide(m(item.lineTotal), q(item.quantity)),
          };
        }),
      ),
    };
  }

  async create(actor: RequestActor, input: CreateCustomerReturnInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM sales WHERE id = ${input.saleId}::uuid FOR UPDATE`;
      const sale = await tx.sale.findFirst({ where: { id: input.saleId, tenantId: actor.tenantId }, select: { id: true, number: true, status: true, branchId: true, warehouseId: true, customerId: true } });
      if (!sale) throw new NotFoundError("Vente");
      assertBranchAccess(actor, sale.branchId);
      if (sale.status !== "COMPLETED") throw new BusinessRuleError(`La vente ${sale.number} est annulée`, "BUSINESS_RULE", { messageKey: "errors.saleCancelled", messageParams: { sale: sale.number } });
      const lines = await this.priceLines(tx, sale.id, input.items);
      const totalValue = money.sum(lines.map((l) => l.lineTotal));
      const number = await nextDocumentNumber(tx, actor.tenantId, "CUSTOMER_RETURN");
      const created = await tx.customerReturn.create({
        data: {
          tenantId: actor.tenantId, branchId: sale.branchId, warehouseId: sale.warehouseId, saleId: sale.id, customerId: sale.customerId,
          number, reason: input.reason, notes: input.notes ?? null, totalValue, requestedById: actor.id,
          items: { create: lines.map((l) => ({ tenantId: actor.tenantId, saleItemId: l.saleItemId, productId: l.productId, batchId: l.batchId, quantity: l.quantity, unitPrice: l.unitPrice, lineTotal: l.lineTotal, condition: l.condition, reason: l.reason })) },
        },
        select: { id: true },
      });
      await recordAudit(tx, auditor, { action: "CREATE", module: "customer_returns", entityType: "customer_return", entityId: created.id, summary: `Retour ${number} demandé sur ${sale.number} : ${totalValue}`, after: { totalValue, lines: lines.length, reason: input.reason } });
      return shape(await this.load(tx, actor, created.id));
    });
  }

  /**
   * Valorise les lignes au prix net payé (total de ligne ÷ quantité). Quand un
   * retour vide une ligne de vente, sa valeur est le reste exact de la ligne :
   * l'arrondi ne peut pas faire rendre un centime de plus que payé.
   */
  private async priceLines(tx: TxClient, saleId: string, items: CreateCustomerReturnInput["items"], excludeReturnId?: string) {
    const batchLines = await tx.saleItemBatch.findMany({
      where: { id: { in: items.map((i) => i.saleItemBatchId) }, saleItem: { saleId } },
      select: { id: true, batchId: true, quantity: true, returnedQuantity: true, saleItem: { select: { id: true, productId: true, quantity: true, returnedQuantity: true, lineTotal: true, product: { select: { name: true } } } } },
    });
    const pending = await pendingByBatchLine(tx, saleId, excludeReturnId);
    const approvedValue = new Map<string, string>();
    for (const r of await tx.customerReturnItem.findMany({ where: { return: { saleId, status: "APPROVED" } }, select: { saleItemId: true, lineTotal: true } })) {
      approvedValue.set(r.saleItemId, money.add(approvedValue.get(r.saleItemId) ?? money.zero, m(r.lineTotal)));
    }
    return items.map((item, index) => {
      const line = batchLines.find((b) => b.id === item.saleItemBatchId);
      if (!line) throw new ValidationError("Ce lot n'appartient pas à la vente", [{ path: `body.items.${index}.saleItemBatchId`, message: "Lot hors vente" }]);
      const qty = quantity.normalize(item.quantity);
      const left = quantity.subtract(quantity.subtract(q(line.quantity), q(line.returnedQuantity)), pending.get(`${line.saleItem.id}:${line.batchId}`) ?? quantity.zero);
      if (quantity.compare(qty, left) > 0) {
        throw new BusinessRuleError(`${line.saleItem.product.name} : ${left} au plus peut encore revenir de ce lot`, "BUSINESS_RULE", {
          messageKey: "errors.returnExceedsSold",
          messageParams: { product: line.saleItem.product.name, returnable: quantity.isPositive(left) ? left : quantity.zero },
        });
      }
      const unitPrice = money.divide(m(line.saleItem.lineTotal), q(line.saleItem.quantity));
      const emptiesItem = quantity.compare(quantity.add(q(line.saleItem.returnedQuantity), qty), q(line.saleItem.quantity)) === 0;
      const lineTotal = emptiesItem ? money.subtract(m(line.saleItem.lineTotal), approvedValue.get(line.saleItem.id) ?? money.zero) : money.min(money.multiply(unitPrice, qty), m(line.saleItem.lineTotal));
      return { saleItemId: line.saleItem.id, productId: line.saleItem.productId, batchId: line.batchId, saleItemBatchId: line.id, quantity: qty, unitPrice, lineTotal, condition: item.condition, reason: item.reason ?? null };
    });
  }

  async approve(actor: RequestActor, id: string, refundMethodId: string | null | undefined, auditor: AuditActor) {
    return transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM customer_returns WHERE id = ${id}::uuid FOR UPDATE`;
      const row = await this.load(tx, actor, id);
      if (row.status !== "REQUESTED") throw new BusinessRuleError(`Le retour ${row.number} n'est plus en attente`, "BUSINESS_RULE", { messageKey: "errors.returnNotRequested", messageParams: { number: row.number } });
      await tx.$queryRaw`SELECT id FROM sales WHERE id = ${row.sale.id}::uuid FOR UPDATE`;
      const sale = await tx.sale.findUniqueOrThrow({
        where: { id: row.sale.id },
        select: { id: true, number: true, status: true, total: true, amountPaid: true, returnedAmount: true, balance: true, register: { select: { cashAccountId: true } } },
      });
      if (sale.status !== "COMPLETED") throw new BusinessRuleError(`La vente ${sale.number} est annulée`, "BUSINESS_RULE", { messageKey: "errors.saleCancelled", messageParams: { sale: sale.number } });

      // Revalide au moment d'agir : un autre retour a pu être approuvé entre-temps.
      const lines = await this.priceLines(
        tx,
        sale.id,
        await Promise.all(
          row.items.map(async (i) => {
            const line = await tx.saleItemBatch.findFirstOrThrow({ where: { saleItemId: i.saleItemId, batchId: i.batchId }, select: { id: true } });
            return { saleItemBatchId: line.id, quantity: q(i.quantity), condition: i.condition as "RESALABLE" | "DAMAGED" | "EXPIRED", reason: i.reason };
          }),
        ),
        id,
      );
      const totalValue = money.sum(lines.map((l) => l.lineTotal));

      // Argent : ce qui est dû baisse d'abord ; seul le surplus est rendu.
      const balanceBefore = m(sale.balance);
      const refundAmount = money.greaterThan(totalValue, balanceBefore) ? money.subtract(totalValue, balanceBefore) : money.zero;
      let refundMethod: Awaited<ReturnType<typeof activeMethodOf>> | null = null;
      if (money.isPositive(refundAmount)) {
        if (!refundMethodId) {
          throw new BusinessRuleError(`Remboursement de ${refundAmount} : choisissez le mode de remboursement`, "VALIDATION_ERROR", { messageKey: "errors.refundMethodRequired", messageParams: { amount: refundAmount } });
        }
        refundMethod = await activeMethodOf(tx, actor.tenantId, refundMethodId);
      }
      const returnedAmount = money.add(m(sale.returnedAmount), totalValue);
      const amountPaid = money.subtract(m(sale.amountPaid), refundAmount);
      const after = saleBalanceAfter({ total: m(sale.total), returnedAmount, amountPaid });

      // Stock : le lot revient ; abîmé ou périmé, il ressort aussitôt en perte, tracé.
      for (const line of lines) {
        const common = { tenantId: actor.tenantId, userId: actor.id, warehouseId: row.warehouse.id, productId: line.productId, batchId: line.batchId, unitCost: null, referenceType: "CUSTOMER_RETURN", referenceId: id, referenceNumber: row.number } as const;
        await this.stock.applyMovement(tx, { ...common, transactionType: "CUSTOMER_RETURN", quantity: line.quantity, reason: line.reason ?? row.reason });
        if (line.condition !== "RESALABLE") {
          await this.stock.applyMovement(tx, { ...common, transactionType: line.condition === "EXPIRED" ? "EXPIRY" : "DAMAGE", quantity: `-${line.quantity}`, reason: `Retour ${row.number} : ${line.condition === "EXPIRED" ? "périmé" : "abîmé"}` });
        }
        await tx.saleItemBatch.update({ where: { id: line.saleItemBatchId }, data: { returnedQuantity: { increment: line.quantity } } });
        await tx.saleItem.update({ where: { id: line.saleItemId }, data: { returnedQuantity: { increment: line.quantity } } });
      }

      await tx.sale.update({ where: { id: sale.id }, data: { returnedAmount, amountPaid: after.amountPaid, balance: after.balance, paymentStatus: after.paymentStatus } });
      if (refundMethod) {
        const target = treasuryTargetOf(refundMethod, sale.register?.cashAccountId ?? null);
        if (target) {
          await recordMovement(tx, {
            tenantId: actor.tenantId, userId: actor.id, kind: target.kind, accountId: target.accountId, direction: "OUT", movementType: "REFUND", amount: refundAmount,
            description: `Retour ${row.number} sur ${sale.number} — ${refundMethod.name}`, referenceType: "CUSTOMER_RETURN", referenceId: id, referenceNumber: row.number,
          });
        }
      }
      await tx.customerReturn.update({
        where: { id },
        data: { status: "APPROVED", approvedById: actor.id, approvedAt: new Date(), totalValue, refundAmount, refundMethodId: refundMethod?.id ?? null },
      });
      await recordAudit(tx, auditor, {
        action: "APPROVE", module: "customer_returns", entityType: "customer_return", entityId: id,
        summary: `Retour ${row.number} approuvé : ${totalValue}${money.isPositive(refundAmount) ? `, ${refundAmount} remboursé` : ""}`,
        before: { status: "REQUESTED", saleBalance: balanceBefore }, after: { status: "APPROVED", totalValue, refundAmount, saleBalance: after.balance },
      });
      return shape(await this.load(tx, actor, id));
    });
  }

  async reject(actor: RequestActor, id: string, reason: string, auditor: AuditActor) {
    return this.close(actor, id, "REJECTED", reason, auditor);
  }

  async cancel(actor: RequestActor, id: string, reason: string, auditor: AuditActor) {
    return this.close(actor, id, "CANCELLED", reason, auditor);
  }

  private async close(actor: RequestActor, id: string, status: "REJECTED" | "CANCELLED", reason: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM customer_returns WHERE id = ${id}::uuid FOR UPDATE`;
      const row = await this.load(tx, actor, id);
      if (row.status !== "REQUESTED") throw new BusinessRuleError(`Le retour ${row.number} n'est plus en attente`, "BUSINESS_RULE", { messageKey: "errors.returnNotRequested", messageParams: { number: row.number } });
      await tx.customerReturn.update({ where: { id }, data: { status, rejectedReason: reason } });
      await recordAudit(tx, auditor, {
        action: status === "REJECTED" ? "REJECT" : "CANCEL", module: "customer_returns", entityType: "customer_return", entityId: id,
        summary: `Retour ${row.number} ${status === "REJECTED" ? "rejeté" : "annulé"} : ${reason}`, before: { status: "REQUESTED" }, after: { status, reason },
      });
      return shape(await this.load(tx, actor, id));
    });
  }
}
