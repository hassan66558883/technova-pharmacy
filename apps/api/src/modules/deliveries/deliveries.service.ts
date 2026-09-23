import { Injectable } from "@nestjs/common";
import QRCode from "qrcode";
import {
  money,
  quantity,
  type AssignDeliveryInput,
  type CancelDeliveryInput,
  type CreateDeliveryFromOrderInput,
  type DeliverDeliveryInput,
  type DriverRouteQuery,
  type FailDeliveryInput,
  type ListDeliveriesQuery,
  type PrepareDeliveryInput,
  type ReturnDeliveryInput,
} from "@medpharma/shared";
import { env } from "../../config/env.js";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient, type TxClient } from "../../core/db.js";
import { BusinessRuleError, ForbiddenError, NotFoundError } from "../../core/errors.js";
import { nextDocumentNumber } from "../../core/numbering.js";
import { hasPermission } from "../../core/permissions.js";
import { Prisma } from "../../generated/prisma/client.js";
import { dayOffset, isoDate } from "../stock/fefo.js";
import { StockService } from "../stock/stock.service.js";

/**
 * Bons de livraison (§21, §43). Une livraison naît d'une commande réservée :
 * ses lignes sont les allocations (lot, emplacement, quantité) que la vente a
 * posées. L'expédition sort le stock lot par lot en consommant la réservation ;
 * ce qui ne part pas — livraison partielle, échec, retour — revient en stock
 * par un mouvement, jamais par une correction de quantité.
 *
 * Contrat avec le module ventes (lecture / écriture) :
 *  - `sales_orders` : lu (status, customer, warehouse, delivery_address) ;
 *    écrit `status` seulement vers PARTIALLY_DELIVERED, DELIVERED, ou retour
 *    à RESERVED quand tout est revenu.
 *  - `sales_order_items` : écrit `delivered_quantity` (Σ des lignes livrées).
 *  - `sales_order_allocations` : lu (RESERVED) ; écrit `delivered_quantity`
 *    et `status` (RESERVED ⇄ DELIVERED, RELEASED si le lot n'est plus réservable).
 */

const OPEN: readonly string[] = ["PREPARING", "READY", "SHIPPED", "IN_TRANSIT"];
const OUT: readonly string[] = ["SHIPPED", "IN_TRANSIT"];
const ORDER_TOUCHABLE: readonly string[] = ["CONFIRMED", "RESERVED", "PICKING", "PARTIALLY_DELIVERED", "DELIVERED"];

const deliverySelect = {
  id: true, number: true, status: true, addressSnapshot: true, routeName: true, routeOrder: true, plannedAt: true, notes: true, packages: true,
  preparedById: true, preparedAt: true, packedAt: true, shippedAt: true, deliveredAt: true, failedReason: true, cancelledAt: true, cancelReason: true,
  qrToken: true, podRecipientName: true, podSignatureUrl: true, podPhotoUrl: true, podAt: true, podComment: true, podLatitude: true, podLongitude: true,
  createdById: true, createdAt: true, updatedAt: true, salesOrderId: true, customerId: true, warehouseId: true, driverId: true, vehicleId: true,
  salesOrder: { select: { id: true, number: true, status: true, paymentMode: true, customerReference: true } },
  customer: { select: { id: true, code: true, name: true, phone: true, address: true, city: true, country: true, contactName: true } },
  warehouse: { select: { id: true, code: true, name: true } },
  driver: { select: { id: true, name: true, phone: true, userId: true } },
  vehicle: { select: { id: true, plateNumber: true, model: true, refrigerated: true } },
  items: {
    orderBy: [{ location: { code: "asc" } }, { product: { name: "asc" } }],
    select: {
      id: true, salesOrderItemId: true, productId: true, batchId: true, locationId: true, quantity: true, pickedQuantity: true, deliveredQuantity: true, unitCost: true,
      product: { select: { code: true, name: true, unit: { select: { symbol: true } } } },
      batch: { select: { batchNumber: true, expiresAt: true, status: true } },
      location: { select: { code: true } },
    },
  },
} satisfies Prisma.DeliverySelect;

type DeliveryRow = Prisma.DeliveryGetPayload<{ select: typeof deliverySelect }>;

export interface AddressSnapshot {
  label: string | null;
  address: string | null;
  city: string | null;
  country: string | null;
  phone: string | null;
  contactName: string | null;
  latitude: string | null;
  longitude: string | null;
}

function q(value: Prisma.Decimal | string | number | null | undefined): string {
  return quantity.normalize(value === null || value === undefined ? "0" : String(value));
}

function m(value: Prisma.Decimal | string | number | null | undefined): string {
  return money.normalize(value === null || value === undefined ? "0" : String(value));
}

function neg(value: string): string {
  return quantity.subtract(quantity.zero, value);
}

function dateOnly(value: string | null | undefined): Date | null {
  return value ? new Date(`${value}T00:00:00.000Z`) : null;
}

function parseSnapshot(raw: string | null): AddressSnapshot | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<AddressSnapshot>;
    return { label: parsed.label ?? null, address: parsed.address ?? null, city: parsed.city ?? null, country: parsed.country ?? null, phone: parsed.phone ?? null, contactName: parsed.contactName ?? null, latitude: parsed.latitude ?? null, longitude: parsed.longitude ?? null };
  } catch {
    return { label: null, address: raw, city: null, country: null, phone: null, contactName: null, latitude: null, longitude: null };
  }
}

function shapeItem(item: DeliveryRow["items"][number]) {
  return {
    id: item.id,
    salesOrderItemId: item.salesOrderItemId,
    productId: item.productId,
    productCode: item.product.code,
    productName: item.product.name,
    unitSymbol: item.product.unit?.symbol ?? null,
    batchId: item.batchId,
    batchNumber: item.batch.batchNumber,
    batchExpiresAt: isoDate(item.batch.expiresAt),
    batchStatus: item.batch.status,
    locationId: item.locationId,
    locationCode: item.location?.code ?? null,
    quantity: q(item.quantity),
    pickedQuantity: q(item.pickedQuantity),
    deliveredQuantity: q(item.deliveredQuantity),
    unitCost: m(item.unitCost),
  };
}

export function shapeDelivery(row: DeliveryRow) {
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    salesOrderId: row.salesOrderId,
    salesOrder: row.salesOrder,
    customerId: row.customerId,
    customer: row.customer,
    warehouse: row.warehouse,
    address: parseSnapshot(row.addressSnapshot),
    driver: row.driver ? { id: row.driver.id, name: row.driver.name, phone: row.driver.phone } : null,
    vehicle: row.vehicle,
    routeName: row.routeName,
    routeOrder: row.routeOrder,
    plannedAt: row.plannedAt ? isoDate(row.plannedAt) : null,
    notes: row.notes,
    packages: row.packages,
    preparedById: row.preparedById,
    preparedAt: row.preparedAt?.toISOString() ?? null,
    packedAt: row.packedAt?.toISOString() ?? null,
    shippedAt: row.shippedAt?.toISOString() ?? null,
    deliveredAt: row.deliveredAt?.toISOString() ?? null,
    failedReason: row.failedReason,
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
    cancelReason: row.cancelReason,
    qrToken: row.qrToken,
    pod: row.podAt
      ? {
          recipientName: row.podRecipientName,
          signatureUrl: row.podSignatureUrl,
          photoUrl: row.podPhotoUrl,
          at: row.podAt.toISOString(),
          comment: row.podComment,
          latitude: row.podLatitude === null ? null : String(row.podLatitude),
          longitude: row.podLongitude === null ? null : String(row.podLongitude),
        }
      : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    totalQuantity: row.items.reduce((sum, i) => quantity.add(sum, q(i.quantity)), quantity.zero),
    items: row.items.map(shapeItem),
  };
}

export type DeliveryView = ReturnType<typeof shapeDelivery>;

@Injectable()
export class DeliveriesService {
  constructor(private readonly stock: StockService) {}

  // ---------------------------------------------------------------------------
  // Portée et chargement
  // ---------------------------------------------------------------------------

  /**
   * Un chauffeur (rôle DRIVER ou compte lié à un chauffeur, sans
   * `deliveries.create`) ne voit que les livraisons qui lui sont affectées.
   */
  private async scope(db: DbClient, actor: RequestActor): Promise<Prisma.DeliveryWhereInput> {
    if (hasPermission(actor.security, "deliveries.create")) return {};
    const isDriver = actor.security.roles.some((r) => r.code === "DRIVER") || Boolean(await db.driver.findFirst({ where: { userId: actor.id }, select: { id: true } }));
    return isDriver ? { driver: { userId: actor.id } } : {};
  }

  private async load(db: DbClient, actor: RequestActor, id: string): Promise<DeliveryRow> {
    const row = await db.delivery.findFirst({ where: { id, companyId: actor.companyId, ...(await this.scope(db, actor)) }, select: deliverySelect });
    if (!row) throw new NotFoundError("Livraison");
    return row;
  }

  private expectStatus(row: DeliveryRow, allowed: readonly string[], messageKey = "errors.invalidDeliveryStatus"): void {
    if (!allowed.includes(row.status)) {
      throw new BusinessRuleError(`La livraison ${row.number} est ${row.status} : action impossible`, "BUSINESS_RULE", { messageKey, messageParams: { status: row.status } });
    }
  }

  // ---------------------------------------------------------------------------
  // Lectures
  // ---------------------------------------------------------------------------

  async list(actor: RequestActor, query: ListDeliveriesQuery) {
    const where: Prisma.DeliveryWhereInput = {
      companyId: actor.companyId,
      ...(await this.scope(prisma, actor)),
      ...(query.status ? { status: query.status } : {}),
      ...(query.driverId ? { driverId: query.driverId } : {}),
      ...(query.customerId ? { customerId: query.customerId } : {}),
      ...(query.warehouseId ? { warehouseId: query.warehouseId } : {}),
      ...(query.salesOrderId ? { salesOrderId: query.salesOrderId } : {}),
      ...(query.from || query.to ? { createdAt: { ...(query.from ? { gte: dateOnly(query.from)! } : {}), ...(query.to ? { lt: dayOffset(1, dateOnly(query.to)!) } : {}) } } : {}),
      ...(query.q ? { OR: [{ number: { contains: query.q, mode: "insensitive" } }, { customer: { name: { contains: query.q, mode: "insensitive" } } }, { salesOrder: { number: { contains: query.q, mode: "insensitive" } } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.delivery.findMany({ where, select: deliverySelect, orderBy: { createdAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.delivery.count({ where }),
    ]);
    return { data: rows.map(shapeDelivery), total };
  }

  async get(actor: RequestActor, id: string) {
    return shapeDelivery(await this.load(prisma, actor, id));
  }

  /** La tournée d'un chauffeur : ses livraisons du jour (ou toutes celles ouvertes), dans l'ordre de route. */
  async route(actor: RequestActor, query: DriverRouteQuery) {
    const scope = await this.scope(prisma, actor);
    let driverFilter: Prisma.DeliveryWhereInput = {};
    if (Object.keys(scope).length === 0) {
      if (query.driverId) driverFilter = { driverId: query.driverId };
      else {
        const own = await prisma.driver.findFirst({ where: { companyId: actor.companyId, userId: actor.id }, select: { id: true } });
        driverFilter = own ? { driverId: own.id } : { driverId: { not: null } };
      }
    }
    const day = dateOnly(query.date ?? null);
    const rows = await prisma.delivery.findMany({
      where: {
        companyId: actor.companyId,
        ...scope,
        ...driverFilter,
        status: { not: "CANCELLED" },
        ...(day ? { OR: [{ plannedAt: day }, { plannedAt: null, status: { in: [...OPEN] } }] } : { status: { in: [...OPEN] } }),
      },
      select: deliverySelect,
      orderBy: [{ routeOrder: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
      take: 200,
    });
    const driver = query.driverId ? await prisma.driver.findFirst({ where: { id: query.driverId, companyId: actor.companyId }, select: { id: true, name: true, phone: true } }) : await prisma.driver.findFirst({ where: { companyId: actor.companyId, userId: actor.id }, select: { id: true, name: true, phone: true } });
    return { driver, date: day ? isoDate(day) : null, deliveries: rows.map(shapeDelivery) };
  }

  /** Vérification publique par le client final (§43) : jamais de prix, jamais de lots. */
  async verify(qrToken: string) {
    const row = await prisma.delivery.findFirst({
      where: { qrToken },
      select: { number: true, status: true, plannedAt: true, shippedAt: true, deliveredAt: true, podRecipientName: true, customer: { select: { name: true } }, company: { select: { name: true } }, _count: { select: { items: true } } },
    });
    if (!row) throw new NotFoundError("Livraison");
    return {
      number: row.number,
      status: row.status,
      companyName: row.company.name,
      customerName: row.customer.name,
      plannedAt: row.plannedAt ? isoDate(row.plannedAt) : null,
      shippedAt: row.shippedAt?.toISOString() ?? null,
      deliveredAt: row.deliveredAt?.toISOString() ?? null,
      recipientName: row.podRecipientName,
      itemCount: row._count.items,
    };
  }

  verificationUrl(qrToken: string): string {
    return `${env.FRONTEND_URL.replace(/\/$/, "")}/verification/${qrToken}`;
  }

  /** Données d'impression : bon de livraison, liste de préparation, liste d'emballage. */
  async document(actor: RequestActor, id: string, kind: "delivery-note" | "picking-list" | "packing-list") {
    const row = await this.load(prisma, actor, id);
    const company = await prisma.company.findUniqueOrThrow({ where: { id: actor.companyId }, select: { name: true, legalName: true, logoUrl: true, address: true, city: true, country: true, phone: true, email: true, licenseNumber: true } });
    const preparedBy = row.preparedById ? await prisma.user.findFirst({ where: { id: row.preparedById }, select: { fullName: true } }) : null;
    return { kind, company, preparedBy: preparedBy?.fullName ?? null, verificationUrl: this.verificationUrl(row.qrToken), delivery: shapeDelivery(row) };
  }

  async qrSvg(actor: RequestActor, id: string): Promise<string> {
    const row = await this.load(prisma, actor, id);
    return QRCode.toString(this.verificationUrl(row.qrToken), { type: "svg", errorCorrectionLevel: "M", margin: 1 });
  }

  // ---------------------------------------------------------------------------
  // Création depuis une commande réservée
  // ---------------------------------------------------------------------------

  async createFromOrder(actor: RequestActor, orderId: string, input: CreateDeliveryFromOrderInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const order = await tx.salesOrder.findFirst({
        where: { id: orderId, companyId: actor.companyId },
        select: {
          id: true, number: true, status: true, customerId: true, warehouseId: true, deliveryAddressId: true,
          customer: { select: { id: true, name: true, address: true, city: true, country: true, phone: true, contactName: true } },
          items: { select: { id: true, productId: true, quantity: true, allocations: { where: { status: "RESERVED" }, orderBy: { createdAt: "asc" }, select: { id: true, batchId: true, locationId: true, quantity: true, deliveredQuantity: true, unitCost: true, batch: { select: { unitCost: true } } } } } },
        },
      });
      if (!order) throw new NotFoundError("Commande");
      if (!["RESERVED", "CONFIRMED", "PARTIALLY_DELIVERED", "PICKING"].includes(order.status)) {
        throw new BusinessRuleError(`La commande ${order.number} est ${order.status} : elle ne peut pas être livrée`, "BUSINESS_RULE", { messageKey: "errors.orderNotDeliverable", messageParams: { status: order.status } });
      }

      // Ce que des livraisons encore en préparation réclament déjà sur chaque (ligne, lot, emplacement).
      const claimed = new Map<string, string>();
      const open = await tx.deliveryItem.findMany({ where: { delivery: { salesOrderId: order.id, status: { in: ["PREPARING", "READY"] } } }, select: { salesOrderItemId: true, batchId: true, locationId: true, quantity: true } });
      for (const item of open) {
        const key = `${item.salesOrderItemId}:${item.batchId}:${item.locationId ?? ""}`;
        claimed.set(key, quantity.add(claimed.get(key) ?? quantity.zero, q(item.quantity)));
      }

      const requested = input.items ? new Map(input.items.map((i) => [i.allocationId, quantity.normalize(i.quantity)])) : null;
      const lines: Prisma.DeliveryItemCreateWithoutDeliveryInput[] = [];
      const summary: Array<{ allocationId: string; quantity: string }> = [];
      for (const item of order.items) {
        for (const allocation of item.allocations) {
          const key = `${item.id}:${allocation.batchId}:${allocation.locationId ?? ""}`;
          const remaining = quantity.subtract(quantity.subtract(q(allocation.quantity), q(allocation.deliveredQuantity)), claimed.get(key) ?? quantity.zero);
          if (!quantity.isPositive(remaining)) {
            if (requested?.has(allocation.id)) throw new BusinessRuleError("Cette allocation est déjà entièrement livrée ou en préparation", "BUSINESS_RULE", { messageKey: "errors.deliveryQuantityExceedsReserved" });
            continue;
          }
          let take = remaining;
          if (requested) {
            const wanted = requested.get(allocation.id);
            if (!wanted) continue;
            if (quantity.compare(wanted, remaining) > 0) {
              throw new BusinessRuleError(`Quantité demandée ${wanted} supérieure au reliquat réservé ${remaining}`, "BUSINESS_RULE", { messageKey: "errors.deliveryQuantityExceedsReserved", messageParams: { requested: wanted, available: remaining } });
            }
            take = wanted;
            requested.delete(allocation.id);
          }
          const unitCost = money.isZero(m(allocation.unitCost)) ? m(allocation.batch.unitCost) : m(allocation.unitCost);
          lines.push({ salesOrderItem: { connect: { id: item.id } }, product: { connect: { id: item.productId } }, batch: { connect: { id: allocation.batchId } }, ...(allocation.locationId ? { location: { connect: { id: allocation.locationId } } } : {}), quantity: take, unitCost });
          summary.push({ allocationId: allocation.id, quantity: take });
          claimed.set(key, quantity.add(claimed.get(key) ?? quantity.zero, take));
        }
      }
      if (requested?.size) throw new NotFoundError("Allocation");
      if (lines.length === 0) throw new BusinessRuleError(`La commande ${order.number} n'a aucune allocation réservée à livrer`, "BUSINESS_RULE", { messageKey: "errors.deliveryNothingToDeliver" });

      const snapshot = await this.snapshotAddress(tx, order, input.deliveryAddressId ?? null);
      const number = await nextDocumentNumber(tx, actor.companyId, "DELIVERY");
      const created = await tx.delivery.create({
        data: {
          companyId: actor.companyId, salesOrderId: order.id, customerId: order.customerId, warehouseId: order.warehouseId, deliveryAddressId: snapshot.addressId,
          number, status: "PREPARING", addressSnapshot: JSON.stringify(snapshot.address), plannedAt: dateOnly(input.plannedAt), notes: input.notes ?? null,
          preparedById: actor.id, createdById: actor.id, items: { create: lines },
        },
        select: deliverySelect,
      });
      await recordAudit(tx, auditor, {
        action: "CREATE", module: "deliveries", entityType: "delivery", entityId: created.id,
        summary: `Bon de livraison ${number} créé depuis ${order.number} : ${lines.length} ligne(s)`,
        after: { number, salesOrderId: order.id, partial: Boolean(input.items), lines: summary },
      });
      return shapeDelivery(created);
    });
  }

  /** L'adresse figée : celle choisie, sinon celle de la commande, sinon l'adresse par défaut du client, sinon sa fiche. */
  private async snapshotAddress(
    tx: TxClient,
    order: { customerId: string; deliveryAddressId: string | null; customer: { name: string; address: string | null; city: string | null; country: string | null; phone: string | null; contactName: string | null } },
    chosenId: string | null,
  ): Promise<{ addressId: string | null; address: AddressSnapshot }> {
    const addressId = chosenId ?? order.deliveryAddressId;
    const row = addressId
      ? await tx.customerAddress.findFirst({ where: { id: addressId, customerId: order.customerId } })
      : await tx.customerAddress.findFirst({ where: { customerId: order.customerId }, orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }] });
    if (chosenId && !row) throw new NotFoundError("Adresse de livraison");
    if (row) {
      return {
        addressId: row.id,
        address: { label: row.label, address: row.address, city: row.city, country: row.country, phone: row.phone ?? order.customer.phone, contactName: row.contactName ?? order.customer.contactName, latitude: row.latitude === null ? null : String(row.latitude), longitude: row.longitude === null ? null : String(row.longitude) },
      };
    }
    return { addressId: null, address: { label: null, address: order.customer.address, city: order.customer.city, country: order.customer.country, phone: order.customer.phone, contactName: order.customer.contactName, latitude: null, longitude: null } };
  }

  // ---------------------------------------------------------------------------
  // Affectation et préparation
  // ---------------------------------------------------------------------------

  async assign(actor: RequestActor, id: string, input: AssignDeliveryInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor, id);
      this.expectStatus(row, ["PREPARING", "READY"]);
      if (input.driverId) {
        const driver = await tx.driver.findFirst({ where: { id: input.driverId, companyId: actor.companyId }, select: { status: true, name: true } });
        if (!driver) throw new NotFoundError("Chauffeur");
        if (driver.status !== "ACTIVE") throw new BusinessRuleError(`Le chauffeur ${driver.name} est inactif`, "BUSINESS_RULE", { messageKey: "errors.driverInactive" });
      }
      if (input.vehicleId) {
        const vehicle = await tx.vehicle.findFirst({ where: { id: input.vehicleId, companyId: actor.companyId }, select: { status: true, plateNumber: true } });
        if (!vehicle) throw new NotFoundError("Véhicule");
        if (vehicle.status !== "ACTIVE") throw new BusinessRuleError(`Le véhicule ${vehicle.plateNumber} n'est pas disponible (${vehicle.status})`, "BUSINESS_RULE", { messageKey: "errors.vehicleUnavailable", messageParams: { status: vehicle.status } });
      }
      const updated = await tx.delivery.update({
        where: { id },
        data: {
          ...(input.driverId !== undefined ? { driverId: input.driverId } : {}),
          ...(input.vehicleId !== undefined ? { vehicleId: input.vehicleId } : {}),
          ...(input.routeName !== undefined ? { routeName: input.routeName } : {}),
          ...(input.routeOrder !== undefined ? { routeOrder: input.routeOrder } : {}),
          ...(input.plannedAt !== undefined ? { plannedAt: dateOnly(input.plannedAt) } : {}),
        },
        select: deliverySelect,
      });
      await recordAudit(tx, auditor, {
        action: "UPDATE", module: "deliveries", entityType: "delivery", entityId: id,
        summary: `Livraison ${row.number} affectée${updated.driver ? ` à ${updated.driver.name}` : ""}${updated.vehicle ? ` (${updated.vehicle.plateNumber})` : ""}`,
        before: { driverId: row.driverId, vehicleId: row.vehicleId, routeName: row.routeName, routeOrder: row.routeOrder },
        after: { driverId: updated.driverId, vehicleId: updated.vehicleId, routeName: updated.routeName, routeOrder: updated.routeOrder },
      });
      return shapeDelivery(updated);
    });
  }

  /**
   * Liste de préparation validée. Une ligne préparée en dessous de sa quantité
   * est ramenée à ce qui a été préparé : le manque reste réservé sur la commande.
   */
  async prepare(actor: RequestActor, id: string, input: PrepareDeliveryInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor, id);
      this.expectStatus(row, ["PREPARING"]);
      const picked = new Map(input.items.map((i) => [i.itemId, quantity.normalize(i.pickedQuantity)]));
      for (const itemId of picked.keys()) if (!row.items.some((i) => i.id === itemId)) throw new NotFoundError("Ligne de livraison");
      const changes: Array<{ itemId: string; product: string; quantity: string; picked: string }> = [];
      let remaining = 0;
      for (const item of row.items) {
        const expected = q(item.quantity);
        const got = picked.get(item.id) ?? expected;
        if (quantity.compare(got, expected) > 0) throw new BusinessRuleError(`Quantité préparée supérieure à la quantité prévue pour ${item.product.name}`, "BUSINESS_RULE", { messageKey: "errors.pickedExceedsPlanned" });
        if (!quantity.isPositive(got)) {
          await tx.deliveryItem.delete({ where: { id: item.id } });
        } else {
          await tx.deliveryItem.update({ where: { id: item.id }, data: { pickedQuantity: got, quantity: got } });
          remaining += 1;
        }
        changes.push({ itemId: item.id, product: item.product.name, quantity: expected, picked: got });
      }
      if (remaining === 0) throw new BusinessRuleError("Aucune ligne préparée : rien à expédier", "BUSINESS_RULE", { messageKey: "errors.deliveryNothingPicked" });
      const updated = await tx.delivery.update({ where: { id }, data: { status: "READY", preparedById: actor.id, preparedAt: new Date(), packedAt: new Date(), packages: input.packages ?? row.packages }, select: deliverySelect });
      await recordAudit(tx, auditor, { action: "STATUS_CHANGE", module: "deliveries", entityType: "delivery", entityId: id, summary: `Livraison ${row.number} préparée : ${remaining} ligne(s), ${updated.packages ?? "?"} colis`, before: { status: row.status }, after: { status: "READY", packages: updated.packages, lines: changes } });
      return shapeDelivery(updated);
    });
  }

  // ---------------------------------------------------------------------------
  // Expédition : le stock sort, la réservation est consommée
  // ---------------------------------------------------------------------------

  async ship(actor: RequestActor, id: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor, id);
      this.expectStatus(row, ["READY"]);
      const movements: Array<{ itemId: string; batchId: string; quantity: string; transactionId: string }> = [];
      for (const item of row.items) {
        const qty = q(item.quantity);
        const movement = await this.stock.applyMovement(tx, {
          companyId: actor.companyId, userId: actor.id, warehouseId: row.warehouseId, productId: item.productId, batchId: item.batchId, locationId: item.locationId,
          transactionType: "SALE", quantity: neg(qty), unitCost: m(item.unitCost), consumeReservation: true, referenceType: "DELIVERY", referenceId: row.id, referenceNumber: row.number,
        });
        await this.consumeAllocations(tx, item, qty);
        movements.push({ itemId: item.id, batchId: item.batchId, quantity: qty, transactionId: movement.transactionId });
      }
      const updated = await tx.delivery.update({ where: { id }, data: { status: "SHIPPED", shippedAt: new Date() }, select: deliverySelect });
      await recordAudit(tx, auditor, { action: "STOCK_MOVE", module: "deliveries", entityType: "delivery", entityId: id, summary: `Livraison ${row.number} expédiée depuis ${row.warehouse.name} : ${movements.length} sortie(s)`, before: { status: row.status }, after: { status: "SHIPPED", movements } });
      return shapeDelivery(updated);
    });
  }

  /** Impute une quantité expédiée sur les allocations réservées de la ligne (même lot, même emplacement), la plus ancienne d'abord. */
  private async consumeAllocations(tx: TxClient, item: DeliveryRow["items"][number], qty: string): Promise<void> {
    const allocations = await tx.salesOrderAllocation.findMany({ where: { orderItemId: item.salesOrderItemId, batchId: item.batchId, locationId: item.locationId, status: "RESERVED" }, orderBy: { createdAt: "asc" } });
    let remaining = qty;
    for (const allocation of allocations) {
      if (!quantity.isPositive(remaining)) break;
      const open = quantity.subtract(q(allocation.quantity), q(allocation.deliveredQuantity));
      if (!quantity.isPositive(open)) continue;
      const take = quantity.min(open, remaining);
      const delivered = quantity.add(q(allocation.deliveredQuantity), take);
      await tx.salesOrderAllocation.update({ where: { id: allocation.id }, data: { deliveredQuantity: delivered, status: quantity.compare(delivered, q(allocation.quantity)) >= 0 ? "DELIVERED" : "RESERVED" } });
      remaining = quantity.subtract(remaining, take);
    }
    if (quantity.isPositive(remaining)) {
      throw new BusinessRuleError(`Aucune allocation réservée ne couvre ${remaining} de ${item.product.name} sur le lot ${item.batch.batchNumber}`, "BUSINESS_RULE", { messageKey: "errors.deliveryAllocationMismatch", messageParams: { product: item.product.name } });
    }
  }

  async markInTransit(actor: RequestActor, id: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor, id);
      this.expectStatus(row, ["SHIPPED"]);
      const updated = await tx.delivery.update({ where: { id }, data: { status: "IN_TRANSIT" }, select: deliverySelect });
      await recordAudit(tx, auditor, { action: "STATUS_CHANGE", module: "deliveries", entityType: "delivery", entityId: id, summary: `Livraison ${row.number} en transit`, before: { status: row.status }, after: { status: "IN_TRANSIT" } });
      return shapeDelivery(updated);
    });
  }

  // ---------------------------------------------------------------------------
  // Retour en stock (partiel, échec, retour)
  // ---------------------------------------------------------------------------

  /**
   * Une quantité qui n'a pas quitté le camion revient en stock sur le même lot
   * et le même emplacement (CUSTOMER_RETURN), l'allocation redevient RESERVED
   * et la réservation est reprise — sauf si le lot n'est plus réservable :
   * l'allocation est alors RELEASED et la vente devra ré-allouer.
   */
  private async bringBack(tx: TxClient, actor: RequestActor, row: DeliveryRow, item: DeliveryRow["items"][number], qty: string, reason: string, rereserve: boolean) {
    await this.stock.applyMovement(tx, {
      companyId: actor.companyId, userId: actor.id, warehouseId: row.warehouseId, productId: item.productId, batchId: item.batchId, locationId: item.locationId,
      transactionType: "CUSTOMER_RETURN", quantity: qty, unitCost: m(item.unitCost), referenceType: "DELIVERY", referenceId: row.id, referenceNumber: row.number, reason,
    });
    let reserved = false;
    if (rereserve) {
      try {
        await this.stock.reserve(tx, { companyId: actor.companyId, userId: actor.id, warehouseId: row.warehouseId, productId: item.productId, batchId: item.batchId, locationId: item.locationId, quantity: qty, referenceType: "DELIVERY", referenceId: row.id, referenceNumber: row.number, reason });
        reserved = true;
      } catch (error) {
        if (!(error instanceof BusinessRuleError)) throw error;
      }
    }
    const allocations = await tx.salesOrderAllocation.findMany({ where: { orderItemId: item.salesOrderItemId, batchId: item.batchId, locationId: item.locationId, deliveredQuantity: { gt: 0 } }, orderBy: { createdAt: "desc" } });
    let remaining = qty;
    for (const allocation of allocations) {
      if (!quantity.isPositive(remaining)) break;
      const give = quantity.min(q(allocation.deliveredQuantity), remaining);
      await tx.salesOrderAllocation.update({ where: { id: allocation.id }, data: { deliveredQuantity: quantity.subtract(q(allocation.deliveredQuantity), give), status: reserved ? "RESERVED" : "RELEASED" } });
      remaining = quantity.subtract(remaining, give);
    }
    return { quantity: qty, reserved };
  }

  /** Recalcule `delivered_quantity` des lignes de commande et le statut de la commande à partir des livraisons. */
  private async recalculateOrder(tx: TxClient, orderId: string): Promise<string | null> {
    const order = await tx.salesOrder.findUnique({ where: { id: orderId }, select: { id: true, status: true, items: { select: { id: true, quantity: true } } } });
    if (!order) return null;
    const delivered = await tx.deliveryItem.groupBy({ by: ["salesOrderItemId"], where: { delivery: { salesOrderId: orderId, status: { in: ["DELIVERED", "PARTIALLY_DELIVERED"] } } }, _sum: { deliveredQuantity: true } });
    const byItem = new Map(delivered.map((d) => [d.salesOrderItemId, q(d._sum.deliveredQuantity)]));
    let all = order.items.length > 0;
    let any = false;
    for (const item of order.items) {
      const total = quantity.min(byItem.get(item.id) ?? quantity.zero, q(item.quantity));
      await tx.salesOrderItem.update({ where: { id: item.id }, data: { deliveredQuantity: total } });
      if (quantity.isPositive(total)) any = true;
      if (quantity.compare(total, q(item.quantity)) < 0) all = false;
    }
    if (!ORDER_TOUCHABLE.includes(order.status)) return order.status;
    const next = all ? "DELIVERED" : any ? "PARTIALLY_DELIVERED" : ["PARTIALLY_DELIVERED", "DELIVERED"].includes(order.status) ? "RESERVED" : order.status;
    if (next !== order.status) await tx.salesOrder.update({ where: { id: orderId }, data: { status: next } });
    return next;
  }

  // ---------------------------------------------------------------------------
  // Preuve de livraison
  // ---------------------------------------------------------------------------

  async deliver(actor: RequestActor, id: string, input: DeliverDeliveryInput, files: { signatureUrl: string | null; photoUrl: string | null }, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor, id);
      this.expectStatus(row, OUT, "errors.deliveryNotShipped");
      const wanted = new Map(input.items.map((i) => [i.itemId, quantity.normalize(i.deliveredQuantity)]));
      for (const itemId of wanted.keys()) if (!row.items.some((i) => i.id === itemId)) throw new NotFoundError("Ligne de livraison");
      const lines: Array<{ itemId: string; product: string; shipped: string; delivered: string; returned: string }> = [];
      let complete = true;
      for (const item of row.items) {
        const shipped = q(item.quantity);
        const delivered = wanted.get(item.id) ?? shipped;
        if (quantity.compare(delivered, shipped) > 0) throw new BusinessRuleError(`Quantité livrée supérieure à la quantité expédiée pour ${item.product.name}`, "BUSINESS_RULE", { messageKey: "errors.deliveredExceedsShipped" });
        const returned = quantity.subtract(shipped, delivered);
        if (quantity.isPositive(returned)) {
          complete = false;
          await this.bringBack(tx, actor, row, item, returned, `Non livré sur ${row.number} : ${item.product.name}`, true);
        }
        await tx.deliveryItem.update({ where: { id: item.id }, data: { deliveredQuantity: delivered } });
        lines.push({ itemId: item.id, product: item.product.name, shipped, delivered, returned });
      }
      const now = new Date();
      const status = complete ? "DELIVERED" : "PARTIALLY_DELIVERED";
      const updated = await tx.delivery.update({
        where: { id },
        data: {
          status, deliveredAt: now, podAt: now, podRecipientName: input.podRecipientName, podComment: input.podComment ?? null,
          podLatitude: input.podLatitude ?? null, podLongitude: input.podLongitude ?? null, podSignatureUrl: files.signatureUrl, podPhotoUrl: files.photoUrl,
        },
        select: deliverySelect,
      });
      const orderStatus = await this.recalculateOrder(tx, row.salesOrderId);
      await recordAudit(tx, auditor, {
        action: "STATUS_CHANGE", module: "deliveries", entityType: "delivery", entityId: id,
        summary: `Livraison ${row.number} ${complete ? "livrée" : "partiellement livrée"} à ${input.podRecipientName}`,
        before: { status: row.status }, after: { status, recipient: input.podRecipientName, signature: Boolean(files.signatureUrl), photo: Boolean(files.photoUrl), latitude: input.podLatitude ?? null, longitude: input.podLongitude ?? null, lines, orderStatus },
      });
      return shapeDelivery(updated);
    });
  }

  async fail(actor: RequestActor, id: string, input: FailDeliveryInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor, id);
      this.expectStatus(row, OUT, "errors.deliveryNotShipped");
      const restocked: Array<{ itemId: string; quantity: string; reserved: boolean }> = [];
      if (input.restock) {
        for (const item of row.items) {
          const back = await this.bringBack(tx, actor, row, item, q(item.quantity), `Échec de livraison ${row.number} : ${input.reason}`, true);
          restocked.push({ itemId: item.id, ...back });
        }
      }
      const updated = await tx.delivery.update({ where: { id }, data: { status: "FAILED", failedReason: input.reason }, select: deliverySelect });
      const orderStatus = await this.recalculateOrder(tx, row.salesOrderId);
      await recordAudit(tx, auditor, { action: "STATUS_CHANGE", module: "deliveries", entityType: "delivery", entityId: id, summary: `Livraison ${row.number} échouée : ${input.reason}${input.restock ? ` — ${restocked.length} ligne(s) remise(s) en stock` : " — marchandise non remise en stock"}`, before: { status: row.status }, after: { status: "FAILED", reason: input.reason, restock: input.restock, restocked, orderStatus } });
      return shapeDelivery(updated);
    });
  }

  async markReturned(actor: RequestActor, id: string, input: ReturnDeliveryInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor, id);
      this.expectStatus(row, [...OUT, "DELIVERED", "PARTIALLY_DELIVERED"], "errors.deliveryNotShipped");
      const restocked: Array<{ itemId: string; quantity: string; reserved: boolean }> = [];
      for (const item of row.items) {
        const out = OUT.includes(row.status) ? q(item.quantity) : q(item.deliveredQuantity);
        if (input.restock && quantity.isPositive(out)) {
          const back = await this.bringBack(tx, actor, row, item, out, `Retour de livraison ${row.number} : ${input.reason}`, true);
          restocked.push({ itemId: item.id, ...back });
        }
        await tx.deliveryItem.update({ where: { id: item.id }, data: { deliveredQuantity: quantity.zero } });
      }
      const updated = await tx.delivery.update({ where: { id }, data: { status: "RETURNED", notes: [row.notes, `Retour : ${input.reason}`].filter(Boolean).join("\n") }, select: deliverySelect });
      const orderStatus = await this.recalculateOrder(tx, row.salesOrderId);
      await recordAudit(tx, auditor, { action: "STATUS_CHANGE", module: "deliveries", entityType: "delivery", entityId: id, summary: `Livraison ${row.number} retournée : ${input.reason}`, before: { status: row.status }, after: { status: "RETURNED", reason: input.reason, restock: input.restock, restocked, orderStatus } });
      return shapeDelivery(updated);
    });
  }

  /** Annulation avant expédition seulement : rien n'est sorti, les allocations restent réservées. */
  async cancel(actor: RequestActor, id: string, input: CancelDeliveryInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor, id);
      this.expectStatus(row, ["PREPARING", "READY"], "errors.deliveryAlreadyShipped");
      const updated = await tx.delivery.update({ where: { id }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: input.reason }, select: deliverySelect });
      await recordAudit(tx, auditor, { action: "CANCEL", module: "deliveries", entityType: "delivery", entityId: id, summary: `Livraison ${row.number} annulée : ${input.reason}`, before: { status: row.status }, after: { status: "CANCELLED", reason: input.reason } });
      return shapeDelivery(updated);
    });
  }

  /** Un chauffeur ne prouve que ses propres livraisons ; les autres acteurs passent par la permission. */
  async assertCanProve(actor: RequestActor, id: string): Promise<void> {
    if (hasPermission(actor.security, "deliveries.update")) return;
    const own = await prisma.delivery.findFirst({ where: { id, companyId: actor.companyId, driver: { userId: actor.id } }, select: { id: true } });
    if (!own) throw new ForbiddenError("Cette livraison ne vous est pas affectée");
  }
}
