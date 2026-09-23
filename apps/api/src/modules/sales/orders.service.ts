import { Injectable } from "@nestjs/common";
import { money, quantity, type CreateSalesOrderInput, type ListSalesOrdersQuery, type UpdateSalesOrderInput } from "@medpharma/shared";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient, type TxClient } from "../../core/db.js";
import { BusinessRuleError, NotFoundError } from "../../core/errors.js";
import { nextDocumentNumber } from "../../core/numbering.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { SettingsService } from "../settings/settings.service.js";
import { StockService } from "../stock/stock.service.js";
import { PricingService } from "./pricing.service.js";
import { customerExposure } from "./sales-overview.js";
import { assertCustomerCanTrade, companyHeader, customerOf, dateOnly, invalidStatus, isoDate, isoDateTime, lineAmounts, m, pct, q, restrictedSalesRep, salesRepScope, sumTotals, today, warehouseOf, type DocumentTotals } from "./sales-shared.js";

/**
 * Commandes clients (§19, §37).
 *
 * La confirmation est UNE transaction : client actif, contrôle de crédit,
 * réservation FEFO lot par lot via le service de stock. Si une ligne manque
 * et que les livraisons partielles sont interdites, tout est annulé — aucune
 * réservation ne survit à un refus.
 */

/** Statuts sur lesquels une commande à crédit pèse encore sur l'exposition du client. */
export const OPEN_CREDIT_ORDER_STATUSES = ["CONFIRMED", "RESERVED", "PICKING", "PARTIALLY_DELIVERED", "DELIVERED"] as const;
/** Statuts « en attente » du tableau de bord. */
export const PENDING_ORDER_STATUSES = ["DRAFT", "PENDING_CREDIT", "CONFIRMED", "RESERVED", "PICKING"] as const;

const orderSelect = {
  id: true, number: true, status: true, orderDate: true, requestedDeliveryAt: true, paymentMode: true, customerReference: true, currency: true,
  subtotal: true, discountTotal: true, taxTotal: true, total: true, notes: true, creditCheckStatus: true, creditApprovedById: true, creditApprovedAt: true, creditNote: true,
  confirmedById: true, confirmedAt: true, reservedAt: true, cancelledAt: true, cancelReason: true, createdById: true, quotationId: true, salesRepId: true, createdAt: true, updatedAt: true,
  customer: { select: { id: true, code: true, name: true, legalName: true, customerType: true, address: true, city: true, phone: true, email: true, taxNumber: true, allowCredit: true, creditLimit: true, paymentTermDays: true, status: true } },
  warehouse: { select: { id: true, code: true, name: true } },
  deliveryAddress: { select: { id: true, label: true, address: true, city: true, phone: true, contactName: true } },
  salesRep: { select: { id: true, fullName: true } },
  quotation: { select: { id: true, number: true } },
  items: {
    select: {
      id: true, productId: true, quantity: true, reservedQuantity: true, deliveredQuantity: true, invoicedQuantity: true, unitPrice: true, discountPercent: true, taxRatePercent: true, lineTotal: true, promotionCode: true, notes: true,
      product: { select: { code: true, name: true, nameAr: true, requiresBatch: true, unit: { select: { symbol: true } } } },
      allocations: { select: { id: true, batchId: true, locationId: true, quantity: true, deliveredQuantity: true, unitCost: true, status: true, batch: { select: { batchNumber: true, expiresAt: true } }, location: { select: { code: true } } }, orderBy: { createdAt: "asc" } },
    },
    orderBy: { id: "asc" },
  },
  deliveries: { select: { id: true, number: true, status: true }, orderBy: { createdAt: "asc" } },
  invoices: { select: { id: true, number: true, status: true, total: true }, orderBy: { createdAt: "asc" } },
} satisfies Prisma.SalesOrderSelect;

type OrderRow = Prisma.SalesOrderGetPayload<{ select: typeof orderSelect }>;

export function shapeOrder(row: OrderRow) {
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    orderDate: isoDate(row.orderDate)!,
    requestedDeliveryAt: isoDate(row.requestedDeliveryAt),
    paymentMode: row.paymentMode,
    customerReference: row.customerReference,
    currency: row.currency,
    subtotal: m(row.subtotal),
    discountTotal: m(row.discountTotal),
    taxTotal: m(row.taxTotal),
    total: m(row.total),
    notes: row.notes,
    creditCheckStatus: row.creditCheckStatus,
    creditApprovedById: row.creditApprovedById,
    creditApprovedAt: isoDateTime(row.creditApprovedAt),
    creditNote: row.creditNote,
    confirmedById: row.confirmedById,
    confirmedAt: isoDateTime(row.confirmedAt),
    reservedAt: isoDateTime(row.reservedAt),
    cancelledAt: isoDateTime(row.cancelledAt),
    cancelReason: row.cancelReason,
    createdById: row.createdById,
    salesRepId: row.salesRepId,
    salesRep: row.salesRep,
    quotation: row.quotation,
    customer: { ...row.customer, creditLimit: m(row.customer.creditLimit) },
    warehouse: row.warehouse,
    deliveryAddress: row.deliveryAddress,
    deliveries: row.deliveries,
    invoices: row.invoices.map((i) => ({ ...i, total: m(i.total) })),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    items: row.items.map((i) => ({
      id: i.id,
      productId: i.productId,
      productCode: i.product.code,
      productName: i.product.name,
      productNameAr: i.product.nameAr,
      unitSymbol: i.product.unit?.symbol ?? null,
      quantity: q(i.quantity),
      reservedQuantity: q(i.reservedQuantity),
      deliveredQuantity: q(i.deliveredQuantity),
      invoicedQuantity: q(i.invoicedQuantity),
      unitPrice: m(i.unitPrice),
      discountPercent: pct(i.discountPercent),
      taxRatePercent: pct(i.taxRatePercent),
      lineTotal: m(i.lineTotal),
      promotionCode: i.promotionCode,
      notes: i.notes,
      allocations: i.allocations.map((a) => ({
        id: a.id,
        batchId: a.batchId,
        batchNumber: a.batch.batchNumber,
        expiresAt: isoDate(a.batch.expiresAt)!,
        locationId: a.locationId,
        locationCode: a.location?.code ?? null,
        quantity: q(a.quantity),
        deliveredQuantity: q(a.deliveredQuantity),
        unitCost: m(a.unitCost),
        status: a.status,
      })),
    })),
  };
}

export type SalesOrderView = ReturnType<typeof shapeOrder>;

/** Une ligne déjà valorisée (convertie d'un devis, ou préparée par la tarification). */
export interface OrderLineData {
  productId: string;
  quantity: string;
  unitPrice: string;
  discountPercent: string;
  taxRatePercent: string;
  promotionCode: string | null;
  notes: string | null;
}

export interface CreateOrderData {
  customerId: string;
  warehouseId: string;
  deliveryAddressId: string | null;
  paymentMode: "CASH" | "CREDIT";
  requestedDeliveryAt: string | null;
  customerReference: string | null;
  notes: string | null;
  quotationId?: string | null;
  salesRepId?: string | null;
  lines: OrderLineData[];
}

@Injectable()
export class SalesOrdersService {
  constructor(
    private readonly stock: StockService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
    private readonly pricing: PricingService,
  ) {}

  private async load(db: DbClient, actor: RequestActor, id: string): Promise<OrderRow> {
    const row = await db.salesOrder.findFirst({ where: { id, companyId: actor.companyId, ...salesRepScope(actor) }, select: orderSelect });
    if (!row) throw new NotFoundError("Commande");
    return row;
  }

  async list(actor: RequestActor, query: ListSalesOrdersQuery) {
    const where: Prisma.SalesOrderWhereInput = {
      companyId: actor.companyId,
      ...salesRepScope(actor),
      ...(query.status ? { status: query.status } : {}),
      ...(query.pendingCredit ? { status: "PENDING_CREDIT" } : {}),
      ...(query.customerId ? { customerId: query.customerId } : {}),
      ...(query.warehouseId ? { warehouseId: query.warehouseId } : {}),
      ...(query.paymentMode ? { paymentMode: query.paymentMode } : {}),
      ...(query.from || query.to ? { orderDate: { ...(query.from ? { gte: dateOnly(query.from) } : {}), ...(query.to ? { lte: dateOnly(query.to) } : {}) } } : {}),
      ...(query.q ? { OR: [{ number: { contains: query.q, mode: "insensitive" } }, { customerReference: { contains: query.q, mode: "insensitive" } }, { customer: { name: { contains: query.q, mode: "insensitive" } } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.salesOrder.findMany({ where, select: orderSelect, orderBy: { createdAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.salesOrder.count({ where }),
    ]);
    return { data: rows.map(shapeOrder), total };
  }

  async get(actor: RequestActor, id: string) {
    return shapeOrder(await this.load(prisma, actor, id));
  }

  // ---------------------------------------------------------------------------
  // Création et modification (brouillon)
  // ---------------------------------------------------------------------------

  private async resolveAddress(db: DbClient, customerId: string, addressId: string | null | undefined): Promise<string | null> {
    if (!addressId) return null;
    const address = await db.customerAddress.findFirst({ where: { id: addressId, customerId }, select: { id: true } });
    if (!address) throw new NotFoundError("Adresse de livraison");
    return address.id;
  }

  /** Crée une commande brouillon à partir de lignes déjà valorisées ; partagé avec la conversion d'un devis. */
  async createInTx(tx: TxClient, actor: RequestActor, input: CreateOrderData, auditor: AuditActor): Promise<SalesOrderView> {
    const customer = await customerOf(tx, actor, input.customerId);
    assertCustomerCanTrade(customer);
    const warehouse = await warehouseOf(tx, actor.companyId, input.warehouseId);
    const deliveryAddressId = await this.resolveAddress(tx, customer.id, input.deliveryAddressId);
    const amounts = input.lines.map((l) => lineAmounts(l));
    const totals = sumTotals(amounts);
    const number = await nextDocumentNumber(tx, actor.companyId, "SALES_ORDER");
    const created = await tx.salesOrder.create({
      data: {
        companyId: actor.companyId, customerId: customer.id, warehouseId: warehouse.id, quotationId: input.quotationId ?? null, deliveryAddressId,
        salesRepId: input.salesRepId ?? restrictedSalesRep(actor) ?? customer.salesRepId ?? null,
        number, status: "DRAFT", orderDate: today(), requestedDeliveryAt: input.requestedDeliveryAt ? dateOnly(input.requestedDeliveryAt) : null,
        paymentMode: input.paymentMode, customerReference: input.customerReference, currency: customer.currency, ...totals, notes: input.notes, createdById: actor.id,
        items: { create: input.lines.map((l, index) => ({ productId: l.productId, quantity: l.quantity, unitPrice: l.unitPrice, discountPercent: l.discountPercent, taxRatePercent: l.taxRatePercent, lineTotal: amounts[index]!.net, promotionCode: l.promotionCode, notes: l.notes })) },
      },
      select: orderSelect,
    });
    await recordAudit(tx, auditor, { action: "CREATE", module: "sales", entityType: "sales_order", entityId: created.id, summary: `Commande ${number} créée pour ${customer.name} (${input.paymentMode}) : ${input.lines.length} ligne(s), total ${totals.total}`, after: { number, customerId: customer.id, warehouseId: warehouse.id, paymentMode: input.paymentMode, ...totals, lines: input.lines.length } });
    return shapeOrder(created);
  }

  async create(actor: RequestActor, input: CreateSalesOrderInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const lines = await this.pricing.prepareLines(tx, { companyId: actor.companyId, customerId: input.customerId, lines: input.items });
      return this.createInTx(tx, actor, {
        customerId: input.customerId, warehouseId: input.warehouseId, deliveryAddressId: input.deliveryAddressId ?? null, paymentMode: input.paymentMode,
        requestedDeliveryAt: input.requestedDeliveryAt ?? null, customerReference: input.customerReference ?? null, notes: input.notes ?? null,
        lines: lines.map((l) => ({ productId: l.productId, quantity: l.quantity, unitPrice: l.unitPrice, discountPercent: l.discountPercent, taxRatePercent: l.taxRatePercent, promotionCode: l.promotionCode, notes: l.notes })),
      }, auditor);
    });
  }

  async update(actor: RequestActor, id: string, input: UpdateSalesOrderInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await this.load(tx, actor, id);
      if (before.status !== "DRAFT") throw invalidStatus("La commande", before.number, before.status, "errors.invalidOrderStatus");
      const customerId = input.customerId ?? before.customer.id;
      const customer = await customerOf(tx, actor, customerId);
      if (input.warehouseId) await warehouseOf(tx, actor.companyId, input.warehouseId);
      const deliveryAddressId = input.deliveryAddressId !== undefined ? await this.resolveAddress(tx, customerId, input.deliveryAddressId) : undefined;
      let totals: Partial<DocumentTotals> = {};
      if (input.items) {
        const lines = await this.pricing.prepareLines(tx, { companyId: actor.companyId, customerId, lines: input.items });
        totals = sumTotals(lines.map((l) => l.amounts));
        await tx.salesOrderItem.deleteMany({ where: { orderId: id } });
        await tx.salesOrderItem.createMany({ data: lines.map((l) => ({ orderId: id, productId: l.productId, quantity: l.quantity, unitPrice: l.unitPrice, discountPercent: l.discountPercent, taxRatePercent: l.taxRatePercent, lineTotal: l.amounts.net, promotionCode: l.promotionCode, notes: l.notes })) });
      }
      const after = await tx.salesOrder.update({
        where: { id },
        data: {
          ...totals,
          ...(input.customerId ? { customerId, currency: customer.currency } : {}),
          ...(input.warehouseId ? { warehouseId: input.warehouseId } : {}),
          ...(deliveryAddressId !== undefined ? { deliveryAddressId } : {}),
          ...(input.paymentMode ? { paymentMode: input.paymentMode } : {}),
          ...(input.requestedDeliveryAt !== undefined ? { requestedDeliveryAt: input.requestedDeliveryAt ? dateOnly(input.requestedDeliveryAt) : null } : {}),
          ...(input.customerReference !== undefined ? { customerReference: input.customerReference } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
        },
        select: orderSelect,
      });
      await recordAudit(tx, auditor, { action: "UPDATE", module: "sales", entityType: "sales_order", entityId: id, summary: `Commande ${after.number} modifiée : total ${m(after.total)}`, before: { total: m(before.total), paymentMode: before.paymentMode, lines: before.items.length }, after: { total: m(after.total), paymentMode: after.paymentMode, lines: after.items.length } });
      return shapeOrder(after);
    });
  }

  // ---------------------------------------------------------------------------
  // Confirmation : crédit puis réservation FEFO, dans la même transaction
  // ---------------------------------------------------------------------------

  /** Réserve chaque ligne en FEFO ; lève INSUFFICIENT_STOCK (et annule tout) si le manque n'est pas toléré. */
  private async reserveLines(tx: TxClient, actor: RequestActor, order: OrderRow): Promise<{ reservedAny: boolean; shortfalls: Array<{ productName: string; shortfall: string }> }> {
    const allowPartial = await this.settings.getBoolean(tx, actor.companyId, "sales.allowPartialDelivery");
    let reservedAny = false;
    const shortfalls: Array<{ productName: string; shortfall: string }> = [];
    for (const item of order.items) {
      const wanted = quantity.subtract(q(item.quantity), q(item.reservedQuantity));
      if (!quantity.isPositive(wanted)) continue;
      const fefo = await this.stock.allocateFefo(tx, { companyId: actor.companyId, warehouseId: order.warehouse.id, productId: item.productId, quantity: wanted });
      if (quantity.isPositive(fefo.shortfall)) {
        if (!allowPartial) {
          throw new BusinessRuleError(`Stock insuffisant pour ${item.product.name} dans ${order.warehouse.name} : manque ${fefo.shortfall}`, "INSUFFICIENT_STOCK", {
            messageKey: "errors.insufficientStock",
            messageParams: { product: item.product.name, available: quantity.subtract(wanted, fefo.shortfall), requested: wanted },
          });
        }
        shortfalls.push({ productName: item.product.name, shortfall: fefo.shortfall });
      }
      let reserved = quantity.zero;
      for (const allocation of fefo.allocations) {
        await this.stock.reserve(tx, {
          companyId: actor.companyId, userId: actor.id, warehouseId: order.warehouse.id, productId: item.productId, batchId: allocation.batchId, locationId: allocation.locationId,
          quantity: allocation.quantity, referenceType: "SALES_ORDER", referenceId: order.id, referenceNumber: order.number,
        });
        if (allocation.batchId) {
          await tx.salesOrderAllocation.create({ data: { orderItemId: item.id, batchId: allocation.batchId, locationId: allocation.locationId, quantity: allocation.quantity, unitCost: allocation.unitCost, status: "RESERVED" } });
        }
        reserved = quantity.add(reserved, allocation.quantity);
      }
      if (quantity.isPositive(reserved)) {
        reservedAny = true;
        await tx.salesOrderItem.update({ where: { id: item.id }, data: { reservedQuantity: quantity.add(q(item.reservedQuantity), reserved) } });
      }
    }
    return { reservedAny, shortfalls };
  }

  /** Après le crédit : réservation, statut RESERVED (ou CONFIRMED si rien à réserver), audit. */
  private async completeConfirmation(tx: TxClient, actor: RequestActor, order: OrderRow, auditor: AuditActor, creditData: Prisma.SalesOrderUpdateInput, summaryPrefix: string): Promise<SalesOrderView> {
    const { reservedAny, shortfalls } = await this.reserveLines(tx, actor, order);
    const now = new Date();
    const status = reservedAny ? "RESERVED" : "CONFIRMED";
    const updated = await tx.salesOrder.update({
      where: { id: order.id },
      data: { status, confirmedById: order.confirmedById ?? actor.id, confirmedAt: order.confirmedAt ?? now, reservedAt: reservedAny ? now : null, ...creditData },
      select: orderSelect,
    });
    const reservedLines = updated.items.filter((i) => quantity.isPositive(q(i.reservedQuantity))).length;
    await recordAudit(tx, auditor, {
      action: "STATUS_CHANGE", module: "sales", entityType: "sales_order", entityId: order.id,
      summary: `${summaryPrefix} : ${order.status} → ${status}, ${reservedLines} ligne(s) réservée(s) en FEFO${shortfalls.length ? `, ${shortfalls.length} reliquat(s)` : ""}`,
      before: { status: order.status }, after: { status, reservedLines, shortfalls, allocations: updated.items.flatMap((i) => i.allocations.map((a) => ({ product: i.product.code, batch: a.batch.batchNumber, quantity: q(a.quantity) }))) },
    });
    return shapeOrder(updated);
  }

  async confirm(actor: RequestActor, id: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const order = await this.load(tx, actor, id);
      if (order.status !== "DRAFT") throw invalidStatus("La commande", order.number, order.status, "errors.invalidOrderStatus");
      assertCustomerCanTrade(order.customer);
      if (order.items.length === 0) throw new BusinessRuleError("Une commande sans ligne ne se confirme pas", "BUSINESS_RULE", { messageKey: "errors.orderWithoutLines" });

      // Contrôle de crédit (§19) : exposition = impayés + commandes à crédit ouvertes + cette commande.
      if (order.paymentMode === "CREDIT" && (await this.settings.getBoolean(tx, actor.companyId, "sales.creditControlEnabled"))) {
        if (!order.customer.allowCredit) throw new BusinessRuleError(`Le client ${order.customer.name} n'est pas autorisé à acheter à crédit`, "BUSINESS_RULE", { messageKey: "errors.creditNotAllowed", messageParams: { customer: order.customer.name } });
        const exposure = await customerExposure(tx, order.customer.id, { excludeOrderId: order.id });
        const projected = money.add(exposure.unpaid, exposure.openCreditOrders, m(order.total));
        const creditLimit = m(order.customer.creditLimit);
        if (money.greaterThan(projected, creditLimit)) {
          const pending = await tx.salesOrder.update({ where: { id }, data: { status: "PENDING_CREDIT", creditCheckStatus: "PENDING", creditNote: `Exposition ${projected} > limite ${creditLimit}` }, select: orderSelect });
          await recordAudit(tx, auditor, {
            action: "STATUS_CHANGE", module: "sales", entityType: "sales_order", entityId: id,
            summary: `Commande ${order.number} en attente de validation crédit : exposition ${projected} > limite ${creditLimit}`,
            before: { status: order.status }, after: { status: "PENDING_CREDIT", exposure, projected, creditLimit },
          });
          await this.notifications.notify(tx, {
            companyId: actor.companyId, permission: "sales_orders.approve", type: "APPROVAL_PENDING", severity: "warning",
            title: `Commande ${order.number} : validation crédit requise`,
            body: `${order.customer.name} — exposition ${projected} pour une limite de ${creditLimit}`,
            link: `/ventes/commandes?id=${id}`, entityType: "sales_order", entityId: id, dedupKey: `APPROVAL_PENDING:sales_order:${id}`,
          });
          return shapeOrder(pending);
        }
      }
      return this.completeConfirmation(tx, actor, order, auditor, { creditCheckStatus: "NOT_REQUIRED" }, `Commande ${order.number} confirmée`);
    });
  }

  async approveCredit(actor: RequestActor, id: string, note: string | null, auditor: AuditActor) {
    return transaction(async (tx) => {
      const order = await this.load(tx, actor, id);
      if (order.status !== "PENDING_CREDIT") throw invalidStatus("La commande", order.number, order.status, "errors.invalidOrderStatus");
      if (order.createdById === actor.id && !actor.security.isSuperAdmin) throw new BusinessRuleError("Le créateur d'une commande ne peut pas valider son propre crédit", "BUSINESS_RULE", { messageKey: "errors.selfCreditApproval" });
      assertCustomerCanTrade(order.customer);
      return this.completeConfirmation(tx, actor, order, auditor, { creditCheckStatus: "APPROVED", creditApprovedById: actor.id, creditApprovedAt: new Date(), creditNote: note ?? order.creditNote }, `Commande ${order.number} : crédit approuvé`);
    });
  }

  async rejectCredit(actor: RequestActor, id: string, reason: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const order = await this.load(tx, actor, id);
      if (order.status !== "PENDING_CREDIT") throw invalidStatus("La commande", order.number, order.status, "errors.invalidOrderStatus");
      const updated = await tx.salesOrder.update({ where: { id }, data: { status: "DRAFT", creditCheckStatus: "REJECTED", creditApprovedById: actor.id, creditApprovedAt: new Date(), creditNote: reason }, select: orderSelect });
      await recordAudit(tx, auditor, { action: "REJECT", module: "sales", entityType: "sales_order", entityId: id, summary: `Commande ${order.number} : crédit refusé — ${reason}`, before: { status: order.status }, after: { status: "DRAFT", creditCheckStatus: "REJECTED", reason } });
      return shapeOrder(updated);
    });
  }

  // ---------------------------------------------------------------------------
  // Libération, annulation, clôture
  // ---------------------------------------------------------------------------

  /** Rend au stock tout ce que la commande réserve encore ; les allocations passent RELEASED. */
  private async releaseLines(tx: TxClient, actor: RequestActor, order: OrderRow, reason: string): Promise<number> {
    let released = 0;
    for (const item of order.items) {
      let stillReserved = q(item.reservedQuantity);
      for (const allocation of item.allocations) {
        if (allocation.status !== "RESERVED") continue;
        const remaining = quantity.subtract(q(allocation.quantity), q(allocation.deliveredQuantity));
        if (quantity.isPositive(remaining)) {
          await this.stock.releaseReservation(tx, { companyId: actor.companyId, userId: actor.id, warehouseId: order.warehouse.id, productId: item.productId, batchId: allocation.batchId, locationId: allocation.locationId, quantity: remaining, referenceType: "SALES_ORDER", referenceId: order.id, referenceNumber: order.number, reason });
          stillReserved = quantity.subtract(stillReserved, remaining);
          released += 1;
        }
        await tx.salesOrderAllocation.update({ where: { id: allocation.id }, data: { status: "RELEASED" } });
      }
      if (quantity.isPositive(stillReserved)) {
        // Réservation sans lot (produit non loté).
        await this.stock.releaseReservation(tx, { companyId: actor.companyId, userId: actor.id, warehouseId: order.warehouse.id, productId: item.productId, batchId: null, quantity: stillReserved, referenceType: "SALES_ORDER", referenceId: order.id, referenceNumber: order.number, reason });
        released += 1;
      }
      if (quantity.isPositive(q(item.reservedQuantity))) await tx.salesOrderItem.update({ where: { id: item.id }, data: { reservedQuantity: quantity.zero } });
    }
    return released;
  }

  async release(actor: RequestActor, id: string, reason: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const order = await this.load(tx, actor, id);
      if (!["RESERVED", "CONFIRMED", "PICKING"].includes(order.status)) throw invalidStatus("La commande", order.number, order.status, "errors.invalidOrderStatus");
      const released = await this.releaseLines(tx, actor, order, reason);
      const updated = await tx.salesOrder.update({ where: { id }, data: { status: "CONFIRMED", reservedAt: null }, select: orderSelect });
      await recordAudit(tx, auditor, { action: "STOCK_MOVE", module: "sales", entityType: "sales_order", entityId: id, summary: `Commande ${order.number} : ${released} réservation(s) libérée(s) — ${reason}`, before: { status: order.status }, after: { status: "CONFIRMED", released, reason } });
      return shapeOrder(updated);
    });
  }

  async cancel(actor: RequestActor, id: string, reason: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const order = await this.load(tx, actor, id);
      if (!["DRAFT", "PENDING_CREDIT", "CONFIRMED", "RESERVED", "PICKING"].includes(order.status)) throw invalidStatus("La commande", order.number, order.status, "errors.invalidOrderStatus");
      if (order.deliveries.some((d) => !["CANCELLED", "FAILED"].includes(d.status)) || order.items.some((i) => quantity.isPositive(q(i.deliveredQuantity)))) {
        throw new BusinessRuleError(`La commande ${order.number} a déjà une livraison`, "BUSINESS_RULE", { messageKey: "errors.orderAlreadyDelivered" });
      }
      const released = await this.releaseLines(tx, actor, order, reason);
      const updated = await tx.salesOrder.update({ where: { id }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: reason }, select: orderSelect });
      await recordAudit(tx, auditor, { action: "CANCEL", module: "sales", entityType: "sales_order", entityId: id, summary: `Commande ${order.number} annulée — ${reason}${released ? ` (${released} réservation(s) libérée(s))` : ""}`, before: { status: order.status }, after: { status: "CANCELLED", reason, released } });
      return shapeOrder(updated);
    });
  }

  async close(actor: RequestActor, id: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const order = await this.load(tx, actor, id);
      if (!["DELIVERED", "INVOICED", "PARTIALLY_DELIVERED"].includes(order.status)) throw invalidStatus("La commande", order.number, order.status, "errors.invalidOrderStatus");
      const released = await this.releaseLines(tx, actor, order, "clôture de la commande");
      const updated = await tx.salesOrder.update({ where: { id }, data: { status: "CLOSED" }, select: orderSelect });
      await recordAudit(tx, auditor, { action: "STATUS_CHANGE", module: "sales", entityType: "sales_order", entityId: id, summary: `Commande ${order.number} clôturée${released ? ` (${released} reliquat(s) libéré(s))` : ""}`, before: { status: order.status }, after: { status: "CLOSED" } });
      return shapeOrder(updated);
    });
  }

  // ---------------------------------------------------------------------------
  // Contrat avec les livraisons et la facturation
  // ---------------------------------------------------------------------------

  /**
   * Recalcule le statut de livraison à partir des lignes (`deliveredQuantity`).
   * À appeler par le module livraisons, dans sa transaction, après avoir mis
   * à jour les lignes et les allocations : DELIVERED quand tout est livré,
   * PARTIALLY_DELIVERED dès qu'une quantité l'est. Ne touche pas aux commandes
   * déjà facturées, clôturées ou annulées. Renvoie le statut résultant.
   */
  async markDelivered(tx: TxClient, orderId: string): Promise<string> {
    const order = await tx.salesOrder.findUnique({ where: { id: orderId }, select: { id: true, status: true, items: { select: { quantity: true, deliveredQuantity: true } } } });
    if (!order) throw new NotFoundError("Commande");
    if (!["CONFIRMED", "RESERVED", "PICKING", "PARTIALLY_DELIVERED", "DELIVERED"].includes(order.status)) return order.status;
    const delivered = order.items.filter((i) => quantity.isPositive(q(i.deliveredQuantity)));
    const complete = order.items.length > 0 && order.items.every((i) => quantity.compare(q(i.deliveredQuantity), q(i.quantity)) >= 0);
    const status = complete ? "DELIVERED" : delivered.length > 0 ? "PARTIALLY_DELIVERED" : order.status;
    if (status !== order.status) await tx.salesOrder.update({ where: { id: orderId }, data: { status } });
    return status;
  }

  /** Marque les quantités facturées ; INVOICED quand toute la commande l'est. Appelé par la facturation. */
  async markInvoiced(tx: TxClient, orderId: string, invoiced: Array<{ productId: string; quantity: string }>, direction: 1 | -1 = 1): Promise<string> {
    const order = await tx.salesOrder.findUnique({ where: { id: orderId }, select: { id: true, status: true, items: { select: { id: true, productId: true, quantity: true, invoicedQuantity: true }, orderBy: { id: "asc" } } } });
    if (!order) throw new NotFoundError("Commande");
    const remaining = new Map(invoiced.map((i) => [i.productId, quantity.normalize(i.quantity)]));
    for (const item of order.items) {
      const left = remaining.get(item.productId);
      if (!left || !quantity.isPositive(left)) continue;
      const room = direction === 1 ? quantity.subtract(q(item.quantity), q(item.invoicedQuantity)) : q(item.invoicedQuantity);
      const take = quantity.min(left, quantity.isPositive(room) ? room : quantity.zero);
      if (!quantity.isPositive(take)) continue;
      await tx.salesOrderItem.update({ where: { id: item.id }, data: { invoicedQuantity: direction === 1 ? quantity.add(q(item.invoicedQuantity), take) : quantity.subtract(q(item.invoicedQuantity), take) } });
      remaining.set(item.productId, quantity.subtract(left, take));
    }
    const after = await tx.salesOrderItem.findMany({ where: { orderId }, select: { quantity: true, invoicedQuantity: true } });
    const fullyInvoiced = after.length > 0 && after.every((i) => quantity.compare(q(i.invoicedQuantity), q(i.quantity)) >= 0);
    let status = order.status;
    if (fullyInvoiced && ["CONFIRMED", "RESERVED", "PICKING", "PARTIALLY_DELIVERED", "DELIVERED"].includes(order.status)) status = "INVOICED";
    else if (!fullyInvoiced && order.status === "INVOICED") status = "DELIVERED";
    if (status !== order.status) await tx.salesOrder.update({ where: { id: orderId }, data: { status } });
    return status;
  }

  async document(actor: RequestActor, id: string, auditor: AuditActor) {
    const order = shapeOrder(await this.load(prisma, actor, id));
    const company = await companyHeader(prisma, actor.companyId);
    const settings = { taxLabel: String(await this.settings.get(prisma, actor.companyId, "sales.taxLabel")), documentFooter: String(await this.settings.get(prisma, actor.companyId, "general.documentFooter")) };
    await transaction((tx) => recordAudit(tx, auditor, { action: "PRINT", module: "sales", entityType: "sales_order", entityId: id, summary: `Bon de commande ${order.number} imprimé` }));
    return { company, settings, order };
  }
}
