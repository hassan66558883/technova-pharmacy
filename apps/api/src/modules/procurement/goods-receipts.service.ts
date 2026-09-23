import { Injectable } from "@nestjs/common";
import { money, quantity, type BatchStatus, type CreateGoodsReceiptInput, type ListGoodsReceiptsQuery, type QualityControlInput } from "@medpharma/shared";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient, type TxClient } from "../../core/db.js";
import { BusinessRuleError, NotFoundError } from "../../core/errors.js";
import { nextDocumentNumber } from "../../core/numbering.js";
import type { Prisma } from "../../generated/prisma/client.js";
// Fonctions sans injection : la réception écrit ses écritures sans dépendre du module comptabilité (§25).
import { postGoodsReceiptEntry, postSupplierInvoiceEntry } from "../accounting/postings.js";
import { StockService } from "../stock/stock.service.js";
import { addDays, companyCurrency, dateOnly, m, productSelect, productsOf, q, rate, shapeProduct, supplierOf, toDate, userLabels, warehouseOf } from "./common.js";
import { PurchaseOrdersService, unitCostBase } from "./purchase-orders.service.js";

/**
 * Réceptions (§14) : depuis une commande, depuis un dossier d'importation
 * dédouané ou libre. La réception crée les lots et les mouvements d'entrée ;
 * le contrôle qualité libère ou bloque chaque lot, sort la casse vers la zone
 * endommagés et déclenche la facture fournisseur.
 */

const receiptSelect = {
  id: true, number: true, status: true, receivedAt: true, receivedById: true, deliveryNoteRef: true, invoiceRef: true, qcStatus: true, qcById: true, qcAt: true, qcNotes: true, totalValue: true, notes: true, createdById: true, createdAt: true, updatedAt: true,
  supplier: { select: { id: true, code: true, name: true, currency: true, paymentTermDays: true } },
  warehouse: { select: { id: true, code: true, name: true } },
  purchaseOrder: { select: { id: true, number: true, status: true, currency: true, exchangeRate: true, paymentTermDays: true } },
  importShipment: { select: { id: true, number: true, status: true, currency: true, exchangeRate: true } },
  items: {
    select: {
      id: true, productId: true, purchaseOrderItemId: true, batchId: true, locationId: true, batchNumber: true, expiresAt: true, manufacturedAt: true, quantityExpected: true, quantityReceived: true, quantityAccepted: true, quantityRejected: true, unitCost: true, qcResult: true, rejectReason: true, notes: true,
      product: productSelect, batch: { select: { id: true, batchNumber: true, status: true } }, location: { select: { id: true, code: true } },
      purchaseOrderItem: { select: { id: true, unitPrice: true, discountPercent: true, taxRatePercent: true } },
    },
    orderBy: { id: "asc" as const },
  },
  supplierInvoices: { select: { id: true, number: true, status: true, total: true, currency: true, dueDate: true } },
} satisfies Prisma.GoodsReceiptSelect;

type ReceiptRow = Prisma.GoodsReceiptGetPayload<{ select: typeof receiptSelect }>;

function shape(row: ReceiptRow, names: Map<string, string>) {
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    receivedAt: row.receivedAt?.toISOString() ?? null,
    receivedById: row.receivedById,
    receivedByName: row.receivedById ? (names.get(row.receivedById) ?? null) : null,
    deliveryNoteRef: row.deliveryNoteRef,
    invoiceRef: row.invoiceRef,
    qcStatus: row.qcStatus,
    qcById: row.qcById,
    qcByName: row.qcById ? (names.get(row.qcById) ?? null) : null,
    qcAt: row.qcAt?.toISOString() ?? null,
    qcNotes: row.qcNotes,
    totalValue: m(row.totalValue),
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
    supplier: row.supplier,
    warehouse: row.warehouse,
    purchaseOrder: row.purchaseOrder ? { id: row.purchaseOrder.id, number: row.purchaseOrder.number, status: row.purchaseOrder.status, currency: row.purchaseOrder.currency, exchangeRate: rate(row.purchaseOrder.exchangeRate) } : null,
    importShipment: row.importShipment ? { id: row.importShipment.id, number: row.importShipment.number, status: row.importShipment.status } : null,
    supplierInvoices: row.supplierInvoices.map((i) => ({ ...i, total: m(i.total), dueDate: dateOnly(i.dueDate) })),
    items: row.items.map((i) => ({
      id: i.id,
      productId: i.productId,
      product: shapeProduct(i.product),
      purchaseOrderItemId: i.purchaseOrderItemId,
      batchId: i.batchId,
      batchStatus: i.batch?.status ?? null,
      locationId: i.locationId,
      locationCode: i.location?.code ?? null,
      batchNumber: i.batchNumber,
      expiresAt: dateOnly(i.expiresAt),
      manufacturedAt: dateOnly(i.manufacturedAt),
      quantityExpected: q(i.quantityExpected),
      quantityReceived: q(i.quantityReceived),
      quantityAccepted: q(i.quantityAccepted),
      quantityRejected: q(i.quantityRejected),
      unitCost: m(i.unitCost),
      lineValue: money.multiply(m(i.unitCost), q(i.quantityReceived)),
      qcResult: i.qcResult,
      rejectReason: i.rejectReason,
      notes: i.notes,
    })),
  };
}

@Injectable()
export class GoodsReceiptsService {
  constructor(
    private readonly stock: StockService,
    private readonly orders: PurchaseOrdersService,
  ) {}

  private async load(db: DbClient, companyId: string, id: string): Promise<ReceiptRow> {
    const row = await db.goodsReceipt.findFirst({ where: { id, companyId }, select: receiptSelect });
    if (!row) throw new NotFoundError("Réception");
    return row;
  }

  private async shaped(db: DbClient, row: ReceiptRow) {
    return shape(row, await userLabels(db, [row.receivedById, row.qcById]));
  }

  async list(actor: RequestActor, query: ListGoodsReceiptsQuery) {
    const where: Prisma.GoodsReceiptWhereInput = {
      companyId: actor.companyId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.supplierId ? { supplierId: query.supplierId } : {}),
      ...(query.warehouseId ? { warehouseId: query.warehouseId } : {}),
      ...(query.purchaseOrderId ? { purchaseOrderId: query.purchaseOrderId } : {}),
      ...(query.from || query.to ? { createdAt: { ...(query.from ? { gte: toDate(query.from)! } : {}), ...(query.to ? { lt: new Date(toDate(query.to)!.getTime() + 86_400_000) } : {}) } } : {}),
      ...(query.q ? { OR: [{ number: { contains: query.q, mode: "insensitive" } }, { deliveryNoteRef: { contains: query.q, mode: "insensitive" } }, { supplier: { name: { contains: query.q, mode: "insensitive" } } }, { purchaseOrder: { number: { contains: query.q, mode: "insensitive" } } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.goodsReceipt.findMany({ where, select: receiptSelect, orderBy: { createdAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.goodsReceipt.count({ where }),
    ]);
    const names = await userLabels(prisma, rows.flatMap((r) => [r.receivedById, r.qcById]));
    return { data: rows.map((r) => shape(r, names)), total };
  }

  async get(actor: RequestActor, id: string) {
    return this.shaped(prisma, await this.load(prisma, actor.companyId, id));
  }

  /** Le brouillon de réception : lignes attendues depuis la commande ou le dossier, coût unitaire figé à la source. */
  async create(actor: RequestActor, input: CreateGoodsReceiptInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      let supplierId = input.supplierId ?? null;
      let warehouseId = input.warehouseId ?? null;
      let orderItems: Array<{ id: string; productId: string; quantity: string; receivedQuantity: string; unitCostBase: string }> = [];
      let shipmentItems: Array<{ productId: string; quantity: string; landedUnitCost: string }> = [];
      let order: { id: string; number: string } | null = null;
      let shipment: { id: string; number: string } | null = null;

      if (input.importShipmentId) {
        const found = await tx.importShipment.findFirst({ where: { id: input.importShipmentId, companyId: actor.companyId }, select: { id: true, number: true, status: true, supplierId: true, purchaseOrderId: true, costsAllocated: true, items: { select: { productId: true, quantity: true, landedUnitCost: true } }, purchaseOrder: { select: { warehouseId: true } } } });
        if (!found) throw new NotFoundError("Dossier d'importation");
        if (found.status !== "CLEARED") throw new BusinessRuleError(`Le dossier ${found.number} n'est pas dédouané (${found.status})`, "BUSINESS_RULE", { messageKey: "errors.shipmentNotCleared" });
        if (!found.costsAllocated) throw new BusinessRuleError(`Les frais du dossier ${found.number} ne sont pas encore répartis`, "BUSINESS_RULE", { messageKey: "errors.costsNotAllocated" });
        shipment = found;
        supplierId ??= found.supplierId;
        warehouseId ??= found.purchaseOrder?.warehouseId ?? null;
        shipmentItems = found.items.map((i) => ({ productId: i.productId, quantity: q(i.quantity), landedUnitCost: m(i.landedUnitCost) }));
        if (found.purchaseOrderId && !input.purchaseOrderId) input = { ...input, purchaseOrderId: found.purchaseOrderId };
      }
      if (input.purchaseOrderId) {
        const found = await tx.purchaseOrder.findFirst({ where: { id: input.purchaseOrderId, companyId: actor.companyId }, select: { id: true, number: true, status: true, supplierId: true, warehouseId: true, exchangeRate: true, items: { select: { id: true, productId: true, quantity: true, receivedQuantity: true, unitPrice: true, discountPercent: true } } } });
        if (!found) throw new NotFoundError("Bon de commande");
        if (!["SENT", "PARTIALLY_RECEIVED"].includes(found.status)) throw new BusinessRuleError(`Le bon de commande ${found.number} est ${found.status} : il ne peut pas être réceptionné`, "BUSINESS_RULE", { messageKey: "errors.orderNotReceivable" });
        order = found;
        supplierId ??= found.supplierId;
        warehouseId ??= found.warehouseId;
        if (supplierId !== found.supplierId) throw new BusinessRuleError("Le fournisseur ne correspond pas à la commande", "BUSINESS_RULE", { messageKey: "errors.supplierMismatch" });
        const orderRate = rate(found.exchangeRate);
        orderItems = found.items.map((i) => ({ id: i.id, productId: i.productId, quantity: q(i.quantity), receivedQuantity: q(i.receivedQuantity), unitCostBase: unitCostBase(i, orderRate) }));
      }
      if (!supplierId || !warehouseId) throw new BusinessRuleError("Une réception libre exige un fournisseur et un entrepôt", "BUSINESS_RULE", { messageKey: "errors.receiptNeedsSupplier" });
      const supplier = await supplierOf(tx, actor.companyId, supplierId);
      const warehouse = await warehouseOf(tx, actor.companyId, warehouseId);
      await productsOf(tx, actor.companyId, input.items.map((i) => i.productId));

      const items = input.items.map((line) => {
        let purchaseOrderItemId: string | null = null;
        let expected = quantity.zero;
        let unitCost = line.unitCost ? money.normalize(line.unitCost) : null;
        if (order) {
          const orderItem = line.purchaseOrderItemId ? orderItems.find((o) => o.id === line.purchaseOrderItemId) : orderItems.find((o) => o.productId === line.productId && quantity.compare(o.receivedQuantity, o.quantity) < 0);
          if (!orderItem || orderItem.productId !== line.productId) throw new BusinessRuleError("Une ligne ne correspond à aucune ligne restante de la commande", "BUSINESS_RULE", { messageKey: "errors.receiptLineNotInOrder" });
          purchaseOrderItemId = orderItem.id;
          expected = quantity.subtract(orderItem.quantity, orderItem.receivedQuantity);
          unitCost = orderItem.unitCostBase;
        }
        if (shipment) {
          const shipmentItem = shipmentItems.find((s) => s.productId === line.productId);
          if (!shipmentItem) throw new BusinessRuleError("Une ligne ne figure pas dans le dossier d'importation", "BUSINESS_RULE", { messageKey: "errors.receiptLineNotInShipment" });
          if (!order) expected = shipmentItem.quantity;
          unitCost = shipmentItem.landedUnitCost;
        }
        if (line.locationId) {
          /* vérifié à la réception par le service de stock ; ici seulement conservé */
        }
        return {
          productId: line.productId, purchaseOrderItemId, locationId: line.locationId ?? null, batchNumber: line.batchNumber.trim(), expiresAt: toDate(line.expiresAt)!, manufacturedAt: toDate(line.manufacturedAt),
          quantityExpected: expected, quantityReceived: quantity.normalize(line.quantityReceived), unitCost: unitCost ?? money.zero, notes: line.notes ?? null,
        };
      });
      const totalValue = money.sum(items.map((i) => money.multiply(i.unitCost, i.quantityReceived)));
      const number = await nextDocumentNumber(tx, actor.companyId, "GOODS_RECEIPT");
      const created = await tx.goodsReceipt.create({
        data: {
          companyId: actor.companyId, supplierId: supplier.id, warehouseId: warehouse.id, purchaseOrderId: order?.id ?? null, importShipmentId: shipment?.id ?? null, number, status: "DRAFT",
          deliveryNoteRef: input.deliveryNoteRef ?? null, invoiceRef: input.invoiceRef ?? null, notes: input.notes ?? null, totalValue, createdById: actor.id, items: { create: items },
        },
        select: receiptSelect,
      });
      await recordAudit(tx, auditor, { action: "CREATE", module: "procurement", entityType: "goods_receipt", entityId: created.id, summary: `Réception ${number} préparée (${supplier.name} → ${warehouse.name}, ${items.length} ligne(s), valeur ${totalValue})${order ? ` sur ${order.number}` : ""}${shipment ? ` depuis ${shipment.number}` : ""}`, after: { number, purchaseOrderId: order?.id ?? null, importShipmentId: shipment?.id ?? null, totalValue, items: items.map((i) => ({ productId: i.productId, batchNumber: i.batchNumber, quantityReceived: i.quantityReceived, unitCost: i.unitCost })) } });
      return this.shaped(tx, created);
    });
  }

  /** La réception physique : lots créés (quarantaine selon le paramètre), mouvements PURCHASE_RECEIPT, commande mise à jour. */
  async receive(actor: RequestActor, id: string, notes: string | null | undefined, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.companyId, id);
      if (row.status !== "DRAFT") throw new BusinessRuleError(`La réception ${row.number} est ${row.status}`, "BUSINESS_RULE", { messageKey: "errors.invalidStatus", messageParams: { status: row.status } });
      const created: Array<{ itemId: string; batchId: string; batchNumber: string; status: string; quantity: string }> = [];
      for (const item of row.items) {
        const batch = await this.stock.createBatch(tx, {
          companyId: actor.companyId, userId: actor.id, productId: item.productId, batchNumber: item.batchNumber, expiresAt: dateOnly(item.expiresAt)!, manufacturedAt: dateOnly(item.manufacturedAt),
          supplierId: row.supplier.id, unitCost: m(item.unitCost), receivedQuantity: q(item.quantityReceived), sourceType: "GOODS_RECEIPT", sourceId: row.id,
        }, auditor);
        await this.stock.applyMovement(tx, {
          companyId: actor.companyId, userId: actor.id, warehouseId: row.warehouse.id, productId: item.productId, batchId: batch.id, locationId: item.locationId,
          transactionType: "PURCHASE_RECEIPT", quantity: q(item.quantityReceived), unitCost: m(item.unitCost), referenceType: "GOODS_RECEIPT", referenceId: row.id, referenceNumber: row.number, notes: item.notes,
        });
        await tx.goodsReceiptItem.update({ where: { id: item.id }, data: { batchId: batch.id } });
        created.push({ itemId: item.id, batchId: batch.id, batchNumber: batch.batchNumber, status: batch.status, quantity: q(item.quantityReceived) });
      }
      let orderState: { number: string; status: string } | null = null;
      if (row.purchaseOrder) {
        orderState = await this.orders.applyReceipt(tx, actor.companyId, row.purchaseOrder.id, row.items.filter((i) => i.purchaseOrderItemId).map((i) => ({ purchaseOrderItemId: i.purchaseOrderItemId!, quantity: q(i.quantityReceived) })));
      }
      if (row.importShipment) await tx.importShipment.update({ where: { id: row.importShipment.id }, data: { status: "RECEIVED", receivedAt: new Date() } });
      const updated = await tx.goodsReceipt.update({ where: { id }, data: { status: "RECEIVED", receivedAt: new Date(), receivedById: actor.id, ...(notes !== undefined ? { notes } : {}) }, select: receiptSelect });
      await recordAudit(tx, auditor, {
        action: "STOCK_MOVE", module: "procurement", entityType: "goods_receipt", entityId: id,
        summary: `Réception ${row.number} enregistrée : ${created.length} lot(s) créé(s) dans ${row.warehouse.name}${orderState ? ` ; commande ${orderState.number} → ${orderState.status}` : ""}`,
        before: { status: "DRAFT" }, after: { status: "RECEIVED", batches: created, order: orderState },
      });
      return this.shaped(tx, updated);
    });
  }

  private async damagedLocation(tx: DbClient, warehouseId: string): Promise<string | null> {
    const location = await tx.warehouseLocation.findFirst({ where: { warehouseId, zone: { zoneType: "DAMAGED" } }, select: { id: true } });
    return location?.id ?? null;
  }

  private async transition(tx: TxClient, actor: RequestActor, batchId: string, to: BatchStatus, options: { reason?: string | null; notes?: string | null }, auditor: AuditActor, withSecurity = true) {
    return this.stock.setBatchStatus(tx, { companyId: actor.companyId, userId: actor.id, ...(withSecurity ? { security: actor.security } : {}) }, batchId, to, options, auditor);
  }

  /**
   * Contrôle qualité ligne par ligne. Un lot accepté est libéré ; un lot refusé
   * en totalité est bloqué avec son motif ; un refus partiel libère le lot et
   * sort la quantité refusée en DAMAGE vers la zone endommagés.
   */
  async qualityControl(actor: RequestActor, id: string, input: QualityControlInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.companyId, id);
      if (!["RECEIVED", "IN_QUALITY_CONTROL"].includes(row.status)) throw new BusinessRuleError(`La réception ${row.number} est ${row.status} : le contrôle qualité exige une réception enregistrée`, "BUSINESS_RULE", { messageKey: "errors.receiptNotReceived" });
      const byId = new Map(row.items.map((i) => [i.id, i]));
      for (const line of input.items) if (!byId.has(line.itemId)) throw new NotFoundError("Ligne de réception");
      if (input.items.length !== row.items.length) throw new BusinessRuleError("Chaque ligne de la réception doit être contrôlée", "BUSINESS_RULE", { messageKey: "errors.qcAllLines" });
      const damagedLocation = await this.damagedLocation(tx, row.warehouse.id);

      let accepted = 0;
      let rejected = 0;
      let partial = 0;
      let acceptedValue = money.zero;
      const results: Array<{ itemId: string; batchNumber: string; result: string; accepted: string; rejected: string }> = [];
      for (const line of input.items) {
        const item = byId.get(line.itemId)!;
        if (!item.batchId) throw new BusinessRuleError(`La ligne ${item.batchNumber} n'a pas de lot`, "BUSINESS_RULE", { messageKey: "errors.receiptNotReceived" });
        const qa = quantity.normalize(line.quantityAccepted);
        const qr = quantity.normalize(line.quantityRejected);
        const received = q(item.quantityReceived);
        if (quantity.compare(quantity.add(qa, qr), received) !== 0) throw new BusinessRuleError(`Ligne ${item.batchNumber} : accepté ${qa} + refusé ${qr} ≠ reçu ${received}`, "BUSINESS_RULE", { messageKey: "errors.qcQuantities", messageParams: { batch: item.batchNumber, received } });
        const reason = line.rejectReason?.trim() || null;
        if (quantity.isPositive(qr) && !reason) throw new BusinessRuleError(`Ligne ${item.batchNumber} : un motif de refus est obligatoire`, "BUSINESS_RULE", { messageKey: "errors.rejectReasonRequired", messageParams: { batch: item.batchNumber } });

        const batch = await tx.inventoryBatch.findFirstOrThrow({ where: { id: item.batchId }, select: { status: true } });
        let status = batch.status as BatchStatus;
        const fullyRejected = !quantity.isPositive(qa);
        if (status === "RECEIVED" || status === "QUARANTINE") {
          await this.transition(tx, actor, item.batchId, "QUALITY_CONTROL", { notes: line.notes }, auditor, false);
          status = "QUALITY_CONTROL";
        }
        if (fullyRejected) {
          if (status !== "BLOCKED") await this.transition(tx, actor, item.batchId, "BLOCKED", { reason, notes: line.notes }, auditor);
        } else {
          if (status !== "RELEASED") await this.transition(tx, actor, item.batchId, "RELEASED", { notes: line.notes }, auditor);
          if (quantity.isPositive(qr)) {
            await this.stock.applyMovement(tx, {
              companyId: actor.companyId, userId: actor.id, warehouseId: row.warehouse.id, productId: item.productId, batchId: item.batchId, locationId: item.locationId, destinationLocationId: damagedLocation,
              transactionType: "DAMAGE", quantity: quantity.subtract(quantity.zero, qr), unitCost: m(item.unitCost), referenceType: "GOODS_RECEIPT", referenceId: row.id, referenceNumber: row.number, reason: `Contrôle qualité : ${reason}`,
            });
          }
        }
        const result = fullyRejected ? "REJECTED" : quantity.isPositive(qr) ? "PARTIAL" : "ACCEPTED";
        if (result === "ACCEPTED") accepted += 1;
        else if (result === "REJECTED") rejected += 1;
        else partial += 1;
        acceptedValue = money.add(acceptedValue, money.multiply(m(item.unitCost), qa));
        await tx.goodsReceiptItem.update({ where: { id: item.id }, data: { quantityAccepted: qa, quantityRejected: qr, rejectReason: reason, qcResult: result, ...(line.notes !== undefined ? { notes: line.notes } : {}) } });
        results.push({ itemId: item.id, batchNumber: item.batchNumber, result, accepted: qa, rejected: qr });
      }
      const qcStatus = rejected === row.items.length ? "FAILED" : accepted === row.items.length ? "PASSED" : "PARTIAL";
      const updated = await tx.goodsReceipt.update({ where: { id }, data: { status: "COMPLETED", qcStatus, qcById: actor.id, qcAt: new Date(), qcNotes: input.notes ?? null }, select: receiptSelect });
      await recordAudit(tx, auditor, {
        action: "STATUS_CHANGE", module: "procurement", entityType: "goods_receipt", entityId: id,
        summary: `Contrôle qualité de ${row.number} : ${qcStatus} (${accepted} acceptée(s), ${partial} partielle(s), ${rejected} refusée(s)), valeur acceptée ${acceptedValue}`,
        before: { status: row.status, qcStatus: row.qcStatus }, after: { status: "COMPLETED", qcStatus, acceptedValue, results },
      });

      // L'entrée en stock au bilan : 31 Stocks au débit, 601 Achats au crédit (§25).
      if (money.isPositive(acceptedValue)) {
        await postGoodsReceiptEntry(tx, {
          companyId: actor.companyId, userId: actor.id,
          receipt: { id: row.id, number: row.number, receivedAt: row.receivedAt ?? new Date(), value: acceptedValue, supplierName: row.supplier.name },
        });
      }
      const wantsInvoice = Boolean(row.invoiceRef) || input.createSupplierInvoice;
      if (wantsInvoice && money.isPositive(acceptedValue)) await this.createSupplierInvoice(tx, actor, updated, auditor);
      return this.shaped(tx, await this.load(tx, actor.companyId, id));
    });
  }

  /** La facture fournisseur, ISSUED, échéance selon le délai de paiement ; son règlement appartient à la finance. */
  private async createSupplierInvoice(tx: TxClient, actor: RequestActor, row: ReceiptRow, auditor: AuditActor) {
    const base = await companyCurrency(tx, actor.companyId);
    let currency = base;
    let exchangeRate = "1.000000";
    if (row.purchaseOrder) {
      currency = row.purchaseOrder.currency;
      exchangeRate = rate(row.purchaseOrder.exchangeRate);
    } else if (row.importShipment) {
      currency = row.importShipment.currency;
      exchangeRate = rate(row.importShipment.exchangeRate);
    }
    let subtotal = money.zero;
    let taxTotal = money.zero;
    const shipmentItems = row.importShipment ? await tx.importShipmentItem.findMany({ where: { shipmentId: row.importShipment.id }, select: { productId: true, unitPrice: true } }) : [];
    for (const item of row.items) {
      const qa = q(item.quantityAccepted);
      if (!quantity.isPositive(qa)) continue;
      if (item.purchaseOrderItem) {
        const unit = m(item.purchaseOrderItem.unitPrice);
        const net = money.subtract(unit, money.percentage(unit, m(item.purchaseOrderItem.discountPercent)));
        const lineNet = money.multiply(net, qa);
        subtotal = money.add(subtotal, lineNet);
        taxTotal = money.add(taxTotal, money.percentage(lineNet, m(item.purchaseOrderItem.taxRatePercent)));
      } else if (row.importShipment) {
        const shipmentItem = shipmentItems.find((s) => s.productId === item.productId);
        subtotal = money.add(subtotal, money.multiply(shipmentItem ? m(shipmentItem.unitPrice) : m(item.unitCost), qa));
      } else {
        subtotal = money.add(subtotal, money.multiply(m(item.unitCost), qa));
      }
    }
    const total = money.add(subtotal, taxTotal);
    const totalBase = money.convert(total, exchangeRate);
    const issueDate = new Date();
    const termDays = row.purchaseOrder?.paymentTermDays ?? row.supplier.paymentTermDays;
    const number = await nextDocumentNumber(tx, actor.companyId, "SUPPLIER_INVOICE");
    const invoice = await tx.supplierInvoice.create({
      data: {
        companyId: actor.companyId, supplierId: row.supplier.id, purchaseOrderId: row.purchaseOrder?.id ?? null, goodsReceiptId: row.id, number, supplierInvoiceNumber: row.invoiceRef, status: "ISSUED",
        issueDate, dueDate: addDays(issueDate, termDays), currency, exchangeRate, subtotal, taxTotal, total, totalBase, amountPaid: money.zero, balance: total, createdById: actor.id,
        notes: `Générée à la clôture du contrôle qualité de la réception ${row.number}`,
      },
      select: { id: true, dueDate: true },
    });
    // La dette au passif : 601 Achats et 445 TVA au débit, 401 Fournisseurs au crédit (§25).
    const entry = await postSupplierInvoiceEntry(tx, {
      companyId: actor.companyId, userId: actor.id,
      invoice: { id: invoice.id, number, issueDate, subtotal, taxTotal, total, totalBase, exchangeRate, supplierId: row.supplier.id, supplierName: row.supplier.name },
    });
    if (entry) await tx.supplierInvoice.update({ where: { id: invoice.id }, data: { journalEntryId: entry.id } });
    await recordAudit(tx, auditor, { action: "CREATE", module: "procurement", entityType: "supplier_invoice", entityId: invoice.id, summary: `Facture fournisseur ${number} émise pour ${row.supplier.name} : ${total} ${currency} (base ${totalBase}), échéance ${dateOnly(invoice.dueDate)}`, after: { number, goodsReceiptId: row.id, currency, exchangeRate, subtotal, taxTotal, total, totalBase, dueDate: dateOnly(invoice.dueDate), supplierInvoiceNumber: row.invoiceRef, journalEntry: entry?.number ?? null } });
    return invoice;
  }

  async cancel(actor: RequestActor, id: string, reason: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.companyId, id);
      if (row.status !== "DRAFT") throw new BusinessRuleError(`La réception ${row.number} est ${row.status} : seule une réception non enregistrée s'annule`, "BUSINESS_RULE", { messageKey: "errors.receiptAlreadyReceived" });
      const updated = await tx.goodsReceipt.update({ where: { id }, data: { status: "CANCELLED", notes: [row.notes, `Annulation : ${reason}`].filter(Boolean).join("\n") }, select: receiptSelect });
      await recordAudit(tx, auditor, { action: "CANCEL", module: "procurement", entityType: "goods_receipt", entityId: id, summary: `Réception ${row.number} annulée : ${reason}`, before: { status: "DRAFT" }, after: { status: "CANCELLED", reason } });
      return this.shaped(tx, updated);
    });
  }
}
