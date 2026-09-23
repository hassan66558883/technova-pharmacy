import { Injectable } from "@nestjs/common";
import { money, quantity, type CreateTransferInput, type ListTransfersQuery, type ReceiveTransferInput } from "@medpharma/shared";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient, type TxClient } from "../../core/db.js";
import { BusinessRuleError, NotFoundError } from "../../core/errors.js";
import { nextDocumentNumber } from "../../core/numbering.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { isoDate } from "./fefo.js";
import { StockService } from "./stock.service.js";

/**
 * Transferts entre entrepôts (§16) : DRAFT → APPROVED → IN_TRANSIT → RECEIVED.
 * L'expédition sort le stock de l'origine lot par lot ; la réception l'entre
 * dans la destination avec le même lot. Ce qui n'arrive pas est un écart,
 * signalé et audité — jamais recréé en silence.
 */

const transferSelect = {
  id: true, number: true, status: true, notes: true, requestedById: true, approvedById: true, approvedAt: true, shippedById: true, shippedAt: true, receivedById: true, receivedAt: true,
  cancelledAt: true, cancelReason: true, createdAt: true, updatedAt: true,
  fromWarehouse: { select: { id: true, code: true, name: true } },
  toWarehouse: { select: { id: true, code: true, name: true } },
  items: {
    select: {
      id: true, productId: true, batchId: true, quantity: true, receivedQuantity: true, unitCost: true,
      product: { select: { code: true, name: true, unit: { select: { symbol: true } } } },
      batch: { select: { batchNumber: true, expiresAt: true, status: true } },
    },
  },
} satisfies Prisma.StockTransferSelect;

type TransferRow = Prisma.StockTransferGetPayload<{ select: typeof transferSelect }>;

function q(value: Prisma.Decimal | string): string {
  return quantity.normalize(String(value));
}

function shape(row: TransferRow) {
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    notes: row.notes,
    fromWarehouse: row.fromWarehouse,
    toWarehouse: row.toWarehouse,
    requestedById: row.requestedById,
    approvedById: row.approvedById,
    approvedAt: row.approvedAt?.toISOString() ?? null,
    shippedAt: row.shippedAt?.toISOString() ?? null,
    receivedAt: row.receivedAt?.toISOString() ?? null,
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
    cancelReason: row.cancelReason,
    createdAt: row.createdAt.toISOString(),
    totalValue: row.items.reduce((sum, i) => money.add(sum, money.multiply(String(i.unitCost), q(i.quantity))), money.zero),
    items: row.items.map((i) => ({
      id: i.id,
      productId: i.productId,
      productCode: i.product.code,
      productName: i.product.name,
      unitSymbol: i.product.unit?.symbol ?? null,
      batchId: i.batchId,
      batchNumber: i.batch?.batchNumber ?? null,
      batchExpiresAt: i.batch ? isoDate(i.batch.expiresAt) : null,
      quantity: q(i.quantity),
      receivedQuantity: q(i.receivedQuantity),
      unitCost: money.normalize(String(i.unitCost)),
    })),
  };
}

@Injectable()
export class TransfersService {
  constructor(private readonly stock: StockService) {}

  private async load(db: DbClient, companyId: string, id: string): Promise<TransferRow> {
    const row = await db.stockTransfer.findFirst({ where: { id, companyId }, select: transferSelect });
    if (!row) throw new NotFoundError("Transfert");
    return row;
  }

  private expectStatus(row: TransferRow, allowed: string[]): void {
    if (!allowed.includes(row.status)) {
      throw new BusinessRuleError(`Le transfert ${row.number} est ${row.status} : action impossible`, "BUSINESS_RULE", { messageKey: "errors.invalidTransferStatus", messageParams: { status: row.status } });
    }
  }

  async list(actor: RequestActor, query: ListTransfersQuery) {
    const where: Prisma.StockTransferWhereInput = {
      companyId: actor.companyId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.warehouseId ? { OR: [{ fromWarehouseId: query.warehouseId }, { toWarehouseId: query.warehouseId }] } : {}),
      ...(query.q ? { number: { contains: query.q, mode: "insensitive" } } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.stockTransfer.findMany({ where, select: transferSelect, orderBy: { createdAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.stockTransfer.count({ where }),
    ]);
    return { data: rows.map(shape), total };
  }

  async get(actor: RequestActor, id: string) {
    return shape(await this.load(prisma, actor.companyId, id));
  }

  async create(actor: RequestActor, input: CreateTransferInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const warehouses = await tx.warehouse.findMany({ where: { id: { in: [input.fromWarehouseId, input.toWarehouseId] }, companyId: actor.companyId, deletedAt: null, status: "ACTIVE" }, select: { id: true } });
      if (warehouses.length !== 2) throw new NotFoundError("Entrepôt");
      const items: Prisma.StockTransferItemCreateWithoutTransferInput[] = [];
      for (const item of input.items) {
        const product = await tx.product.findFirst({ where: { id: item.productId, companyId: actor.companyId, deletedAt: null }, select: { id: true, purchasePrice: true } });
        if (!product) throw new NotFoundError("Produit");
        let unitCost = money.normalize(String(product.purchasePrice));
        if (item.batchId) {
          const batch = await tx.inventoryBatch.findFirst({ where: { id: item.batchId, companyId: actor.companyId }, select: { productId: true, unitCost: true, status: true, batchNumber: true } });
          if (!batch) throw new NotFoundError("Lot");
          if (batch.productId !== item.productId) throw new BusinessRuleError("Ce lot n'appartient pas à ce produit", "BUSINESS_RULE", { messageKey: "errors.batchProductMismatch" });
          if (batch.status === "DESTROYED") throw new BusinessRuleError(`Le lot ${batch.batchNumber} est détruit`, "BLOCKED_STOCK", { messageKey: "errors.batchDestroyed" });
          unitCost = money.normalize(String(batch.unitCost));
        }
        items.push({ product: { connect: { id: item.productId } }, ...(item.batchId ? { batch: { connect: { id: item.batchId } } } : {}), quantity: quantity.normalize(item.quantity), unitCost });
      }
      const number = await nextDocumentNumber(tx, actor.companyId, "TRANSFER");
      const created = await tx.stockTransfer.create({
        data: { companyId: actor.companyId, fromWarehouseId: input.fromWarehouseId, toWarehouseId: input.toWarehouseId, number, status: "DRAFT", notes: input.notes ?? null, requestedById: actor.id, items: { create: items } },
        select: transferSelect,
      });
      await recordAudit(tx, auditor, {
        action: "CREATE", module: "stock", entityType: "stock_transfer", entityId: created.id,
        summary: `Transfert ${number} créé : ${created.fromWarehouse.name} → ${created.toWarehouse.name}, ${created.items.length} ligne(s)`,
        after: { number, fromWarehouseId: input.fromWarehouseId, toWarehouseId: input.toWarehouseId, items: input.items },
      });
      return shape(created);
    });
  }

  async approve(actor: RequestActor, id: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.companyId, id);
      this.expectStatus(row, ["DRAFT", "PENDING_APPROVAL"]);
      const updated = await tx.stockTransfer.update({ where: { id }, data: { status: "APPROVED", approvedById: actor.id, approvedAt: new Date() }, select: transferSelect });
      await recordAudit(tx, auditor, { action: "APPROVE", module: "stock", entityType: "stock_transfer", entityId: id, summary: `Transfert ${row.number} approuvé`, before: { status: row.status }, after: { status: "APPROVED" } });
      return shape(updated);
    });
  }

  /**
   * Expédie : sortie TRANSFER_OUT sur l'origine, lot par lot. Une ligne sans
   * lot est servie en FEFO et éclatée en autant de lignes que de lots.
   */
  async ship(actor: RequestActor, id: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.companyId, id);
      this.expectStatus(row, ["APPROVED"]);
      const movements: Array<{ productId: string; batchId: string | null; quantity: string }> = [];
      for (const item of row.items) {
        if (item.batchId) {
          await this.drain(tx, actor, row, item.productId, item.batchId, q(item.quantity));
          movements.push({ productId: item.productId, batchId: item.batchId, quantity: q(item.quantity) });
          continue;
        }
        const plan = await this.stock.allocateFefo(tx, { companyId: actor.companyId, warehouseId: row.fromWarehouse.id, productId: item.productId, quantity: q(item.quantity) });
        if (quantity.isPositive(plan.shortfall)) {
          throw new BusinessRuleError(`Stock insuffisant pour ${item.product.name} dans ${row.fromWarehouse.name} : manque ${plan.shortfall}`, "INSUFFICIENT_STOCK", {
            messageKey: "errors.insufficientStock", messageParams: { product: item.product.name, available: quantity.subtract(q(item.quantity), plan.shortfall), requested: q(item.quantity) },
          });
        }
        await tx.stockTransferItem.delete({ where: { id: item.id } });
        for (const allocation of plan.allocations) {
          await this.stock.applyMovement(tx, {
            companyId: actor.companyId, userId: actor.id, warehouseId: row.fromWarehouse.id, productId: item.productId, batchId: allocation.batchId, locationId: allocation.locationId,
            transactionType: "TRANSFER_OUT", quantity: quantity.subtract(quantity.zero, allocation.quantity), unitCost: allocation.unitCost, referenceType: "TRANSFER", referenceId: row.id, referenceNumber: row.number,
          });
          await tx.stockTransferItem.create({ data: { transferId: row.id, productId: item.productId, batchId: allocation.batchId, quantity: allocation.quantity, unitCost: allocation.unitCost } });
          movements.push({ productId: item.productId, batchId: allocation.batchId, quantity: allocation.quantity });
        }
      }
      const updated = await tx.stockTransfer.update({ where: { id }, data: { status: "IN_TRANSIT", shippedById: actor.id, shippedAt: new Date() }, select: transferSelect });
      await recordAudit(tx, auditor, {
        action: "STOCK_MOVE", module: "stock", entityType: "stock_transfer", entityId: id,
        summary: `Transfert ${row.number} expédié depuis ${row.fromWarehouse.name} : ${movements.length} sortie(s)`,
        before: { status: row.status }, after: { status: "IN_TRANSIT", movements },
      });
      return shape(updated);
    });
  }

  /** Sort la quantité d'un lot sur les lignes de stock de l'origine (tous emplacements), la plus fournie d'abord. */
  private async drain(tx: TxClient, actor: RequestActor, row: TransferRow, productId: string, batchId: string, needed: string): Promise<void> {
    const lines = await tx.stockLevel.findMany({ where: { companyId: actor.companyId, warehouseId: row.fromWarehouse.id, productId, batchId, quantityOnHand: { gt: 0 } }, select: { locationId: true, quantityOnHand: true, quantityReserved: true }, orderBy: { quantityOnHand: "desc" } });
    let remaining = needed;
    for (const line of lines) {
      if (!quantity.isPositive(remaining)) break;
      const available = quantity.subtract(q(line.quantityOnHand), q(line.quantityReserved));
      if (!quantity.isPositive(available)) continue;
      const take = quantity.min(available, remaining);
      await this.stock.applyMovement(tx, {
        companyId: actor.companyId, userId: actor.id, warehouseId: row.fromWarehouse.id, productId, batchId, locationId: line.locationId,
        transactionType: "TRANSFER_OUT", quantity: quantity.subtract(quantity.zero, take), referenceType: "TRANSFER", referenceId: row.id, referenceNumber: row.number,
      });
      remaining = quantity.subtract(remaining, take);
    }
    // Ce qui reste n'est pas disponible : le service de stock tranche (refus, ou négatif si l'entrepôt et le paramètre l'autorisent).
    if (quantity.isPositive(remaining)) {
      await this.stock.applyMovement(tx, {
        companyId: actor.companyId, userId: actor.id, warehouseId: row.fromWarehouse.id, productId, batchId, locationId: lines[0]?.locationId ?? null,
        transactionType: "TRANSFER_OUT", quantity: quantity.subtract(quantity.zero, remaining), referenceType: "TRANSFER", referenceId: row.id, referenceNumber: row.number,
      });
    }
  }

  async receive(actor: RequestActor, id: string, input: ReceiveTransferInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.companyId, id);
      this.expectStatus(row, ["IN_TRANSIT"]);
      const received = new Map(input.items.map((i) => [i.itemId, quantity.normalize(i.receivedQuantity)]));
      for (const itemId of received.keys()) if (!row.items.some((i) => i.id === itemId)) throw new NotFoundError("Ligne de transfert");
      const discrepancies: Array<{ itemId: string; product: string; batchNumber: string | null; shipped: string; received: string; missing: string }> = [];
      for (const item of row.items) {
        const shipped = q(item.quantity);
        const got = received.get(item.id) ?? shipped;
        if (quantity.compare(got, shipped) > 0) throw new BusinessRuleError(`Quantité reçue supérieure à la quantité expédiée pour ${item.product.name}`, "BUSINESS_RULE", { messageKey: "errors.receivedExceedsShipped" });
        if (quantity.isPositive(got)) {
          await this.stock.applyMovement(tx, {
            companyId: actor.companyId, userId: actor.id, warehouseId: row.toWarehouse.id, productId: item.productId, batchId: item.batchId, transactionType: "TRANSFER_IN", quantity: got,
            unitCost: money.normalize(String(item.unitCost)), referenceType: "TRANSFER", referenceId: row.id, referenceNumber: row.number, notes: input.notes ?? null,
          });
        }
        await tx.stockTransferItem.update({ where: { id: item.id }, data: { receivedQuantity: got } });
        const missing = quantity.subtract(shipped, got);
        if (quantity.isPositive(missing)) discrepancies.push({ itemId: item.id, product: item.product.name, batchNumber: item.batch?.batchNumber ?? null, shipped, received: got, missing });
      }
      const discrepancyNote = discrepancies.length ? `Écart de réception : ${discrepancies.map((d) => `${d.product}${d.batchNumber ? ` (${d.batchNumber})` : ""} −${d.missing}`).join(" ; ")}` : null;
      const notes = [row.notes, input.notes, discrepancyNote].filter(Boolean).join("\n") || null;
      const updated = await tx.stockTransfer.update({ where: { id }, data: { status: "RECEIVED", receivedById: actor.id, receivedAt: new Date(), notes }, select: transferSelect });
      await recordAudit(tx, auditor, {
        action: "STOCK_MOVE", module: "stock", entityType: "stock_transfer", entityId: id,
        summary: `Transfert ${row.number} reçu dans ${row.toWarehouse.name}${discrepancies.length ? ` avec ${discrepancies.length} écart(s)` : ""}`,
        before: { status: row.status }, after: { status: "RECEIVED", discrepancies },
      });
      return { ...shape(updated), discrepancies };
    });
  }

  async cancel(actor: RequestActor, id: string, reason: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.companyId, id);
      this.expectStatus(row, ["DRAFT", "PENDING_APPROVAL", "APPROVED"]);
      const updated = await tx.stockTransfer.update({ where: { id }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: reason }, select: transferSelect });
      await recordAudit(tx, auditor, { action: "CANCEL", module: "stock", entityType: "stock_transfer", entityId: id, summary: `Transfert ${row.number} annulé : ${reason}`, before: { status: row.status }, after: { status: "CANCELLED", reason } });
      return shape(updated);
    });
  }
}
