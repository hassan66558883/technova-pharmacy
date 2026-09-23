import { Injectable } from "@nestjs/common";
import {
  money,
  quantity,
  type CreatePortalOrderInput,
  type PortalCatalogueQuery,
  type PortalDocumentsQuery,
  type PortalListQuery,
  type PortalStatementQuery,
} from "@medpharma/shared";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient } from "../../core/db.js";
import { BusinessRuleError, ForbiddenError, NotFoundError } from "../../core/errors.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { computeCustomerBalance } from "../customers/customers.service.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { InvoicesService } from "../sales/invoices.service.js";
import { SalesOrdersService } from "../sales/orders.service.js";
import { PricingService } from "../sales/pricing.service.js";

/**
 * Portail client (§10 phase mobilité, §27 rôle Utilisateur Client).
 *
 * Un compte du portail est un utilisateur rattaché à un client. **Aucune route
 * n'accepte d'identifiant de client** : le périmètre vient de `actor.customerId`
 * et de rien d'autre. Un compte qui demande la commande d'un autre client reçoit
 * un 404 — il n'apprend même pas qu'elle existe.
 *
 * Ce que le portail ne montre jamais : les coûts d'achat, les lots, les marges,
 * la quantité exacte en stock. « Disponible » ou « indisponible » suffit à passer
 * commande, et ne révèle pas l'état du dépôt.
 */

const dec = (value: { toString(): string } | null | undefined): string => money.normalize(value === null || value === undefined ? "0" : String(value));
const qty = (value: { toString(): string } | null | undefined): string => quantity.normalize(value === null || value === undefined ? "0" : String(value));
const day = (value: Date | null | undefined): string | null => (value ? value.toISOString().slice(0, 10) : null);
const stamp = (value: Date | null | undefined): string | null => (value ? value.toISOString() : null);

/** L'adresse d'une livraison est figée en JSON dans une colonne texte ; illisible, elle reste une adresse. */
function parseAddress(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return { label: null, address: raw, city: null, country: null, phone: null, contactName: null };
  }
}

const orderSelect = {
  id: true, number: true, status: true, orderDate: true, requestedDeliveryAt: true, paymentMode: true, customerReference: true,
  currency: true, subtotal: true, discountTotal: true, taxTotal: true, total: true, notes: true, createdAt: true,
  deliveryAddress: { select: { label: true, address: true, city: true, phone: true, contactName: true } },
  items: {
    orderBy: { id: "asc" as const },
    select: {
      id: true, quantity: true, deliveredQuantity: true, unitPrice: true, discountPercent: true, taxRatePercent: true, lineTotal: true, notes: true,
      product: { select: { id: true, code: true, name: true, nameAr: true, unit: { select: { symbol: true } } } },
    },
  },
  deliveries: { select: { id: true, number: true, status: true, plannedAt: true, deliveredAt: true }, orderBy: { createdAt: "asc" as const } },
  invoices: { select: { id: true, number: true, status: true, total: true, balance: true }, orderBy: { createdAt: "asc" as const } },
} satisfies Prisma.SalesOrderSelect;

/** Une livraison vue du portail : pas de lot, pas de coût — le client suit son colis, pas notre stock. */
const deliverySelect = {
  id: true, number: true, status: true, plannedAt: true, shippedAt: true, deliveredAt: true, packages: true, notes: true,
  addressSnapshot: true, qrToken: true, podRecipientName: true, podAt: true, podComment: true, podSignatureUrl: true, podPhotoUrl: true,
  failedReason: true, createdAt: true,
  salesOrder: { select: { id: true, number: true } },
  driver: { select: { name: true, phone: true } },
  items: {
    orderBy: { id: "asc" as const },
    select: { id: true, quantity: true, deliveredQuantity: true, product: { select: { code: true, name: true, nameAr: true, unit: { select: { symbol: true } } } } },
  },
} satisfies Prisma.DeliverySelect;

const invoiceSelect = {
  id: true, number: true, status: true, issueDate: true, dueDate: true, paymentMode: true, currency: true,
  subtotal: true, discountTotal: true, taxTotal: true, total: true, amountPaid: true, creditApplied: true, balance: true, notes: true, createdAt: true,
  salesOrder: { select: { id: true, number: true } },
} satisfies Prisma.InvoiceSelect;

@Injectable()
export class PortalService {
  constructor(
    private readonly pricing: PricingService,
    private readonly orders: SalesOrdersService,
    private readonly invoices: InvoicesService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * Le seul point d'entrée du périmètre. Un compte interne — sans `customerId`
   * — n'a rien à faire sur le portail, quelles que soient ses permissions.
   */
  private customerIdOf(actor: RequestActor): string {
    if (!actor.customerId) {
      throw new ForbiddenError("Le portail est réservé aux comptes rattachés à un client");
    }
    return actor.customerId;
  }

  private async customerOf(db: DbClient, actor: RequestActor) {
    const customerId = this.customerIdOf(actor);
    const customer = await db.customer.findFirst({
      where: { id: customerId, companyId: actor.companyId, deletedAt: null },
      select: {
        id: true, code: true, name: true, legalName: true, customerType: true, contactName: true, phone: true, email: true,
        address: true, city: true, country: true, taxNumber: true, currency: true, allowCredit: true, paymentTermDays: true,
        discountPercent: true, creditLimit: true, status: true,
        salesRep: { select: { id: true, fullName: true, email: true, phone: true } },
        addresses: { select: { id: true, label: true, address: true, city: true, phone: true, contactName: true, isDefault: true }, orderBy: [{ isDefault: "desc" }, { label: "asc" }] },
      },
    });
    if (!customer) throw new NotFoundError("Client");
    return customer;
  }

  // ---------------------------------------------------------------------------
  // Ma fiche
  // ---------------------------------------------------------------------------

  async me(actor: RequestActor) {
    const customer = await this.customerOf(prisma, actor);
    const balance = await computeCustomerBalance(prisma, customer.id);
    const [pendingOrders, openDeliveries, overdueInvoices] = await Promise.all([
      prisma.salesOrder.count({ where: { customerId: customer.id, status: { in: ["DRAFT", "PENDING_CREDIT", "CONFIRMED", "RESERVED", "PICKING"] } } }),
      prisma.delivery.count({ where: { customerId: customer.id, status: { in: ["PREPARING", "READY", "SHIPPED", "IN_TRANSIT"] } } }),
      prisma.invoice.count({ where: { customerId: customer.id, status: "OVERDUE" } }),
    ]);
    return {
      customer: {
        ...customer,
        creditLimit: dec(customer.creditLimit),
        discountPercent: Number(customer.discountPercent.toString()).toFixed(2),
      },
      balance,
      counters: { pendingOrders, openDeliveries, overdueInvoices },
    };
  }

  // ---------------------------------------------------------------------------
  // Catalogue : les prix du client, la disponibilité sans la quantité
  // ---------------------------------------------------------------------------

  async catalogue(actor: RequestActor, query: PortalCatalogueQuery) {
    const customer = await this.customerOf(prisma, actor);
    const where: Prisma.ProductWhereInput = {
      companyId: actor.companyId,
      deletedAt: null,
      status: "ACTIVE",
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      ...(query.q
        ? {
            OR: [
              { name: { contains: query.q, mode: "insensitive" } },
              { nameAr: { contains: query.q, mode: "insensitive" } },
              { genericName: { contains: query.q, mode: "insensitive" } },
              { code: { contains: query.q, mode: "insensitive" } },
              { barcode: { contains: query.q, mode: "insensitive" } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.product.findMany({
        where,
        select: {
          id: true, code: true, name: true, nameAr: true, genericName: true, form: true, dosage: true, packaging: true, imageUrl: true,
          category: { select: { id: true, name: true, nameAr: true } },
          brand: { select: { name: true } },
          unit: { select: { symbol: true } },
        },
        orderBy: { name: "asc" },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      prisma.product.count({ where }),
    ]);

    const availability = await this.availability(actor.companyId, rows.map((r) => r.id));
    const priced = [];
    for (const product of rows) {
      const quote = await this.pricing.priceFor(prisma, { companyId: actor.companyId, customerId: customer.id, productId: product.id, quantity: "1" });
      priced.push({
        ...product,
        unitPrice: quote.unitPrice,
        discountPercent: quote.discountPercent,
        taxRatePercent: quote.taxRatePercent,
        /** Disponible ou non : la quantité exacte du dépôt ne regarde pas le client. */
        available: availability.has(product.id),
        currency: customer.currency,
      });
    }
    return { data: priced, total };
  }

  /** Les produits dont au moins un entrepôt actif a du disponible (physique moins réservé). */
  private async availability(companyId: string, productIds: string[]): Promise<Set<string>> {
    if (productIds.length === 0) return new Set();
    const levels = await prisma.stockLevel.findMany({
      where: { companyId, productId: { in: productIds }, warehouse: { status: "ACTIVE", deletedAt: null } },
      select: { productId: true, quantityOnHand: true, quantityReserved: true },
    });
    const totals = new Map<string, string>();
    for (const level of levels) {
      const free = quantity.subtract(qty(level.quantityOnHand), qty(level.quantityReserved));
      totals.set(level.productId, quantity.add(totals.get(level.productId) ?? quantity.zero, free));
    }
    return new Set([...totals].filter(([, value]) => quantity.isPositive(value)).map(([id]) => id));
  }

  // ---------------------------------------------------------------------------
  // Commandes
  // ---------------------------------------------------------------------------

  async listOrders(actor: RequestActor, query: PortalListQuery) {
    const customerId = this.customerIdOf(actor);
    const where: Prisma.SalesOrderWhereInput = {
      companyId: actor.companyId,
      customerId,
      ...(query.from || query.to
        ? { orderDate: { ...(query.from ? { gte: new Date(`${query.from}T00:00:00.000Z`) } : {}), ...(query.to ? { lte: new Date(`${query.to}T00:00:00.000Z`) } : {}) } }
        : {}),
      ...(query.q ? { OR: [{ number: { contains: query.q, mode: "insensitive" } }, { customerReference: { contains: query.q, mode: "insensitive" } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.salesOrder.findMany({ where, select: orderSelect, orderBy: { createdAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.salesOrder.count({ where }),
    ]);
    return { data: rows.map((row) => this.shapeOrder(row)), total };
  }

  async getOrder(actor: RequestActor, id: string) {
    const customerId = this.customerIdOf(actor);
    const row = await prisma.salesOrder.findFirst({ where: { id, companyId: actor.companyId, customerId }, select: orderSelect });
    if (!row) throw new NotFoundError("Commande");
    return this.shapeOrder(row);
  }

  private shapeOrder(row: Prisma.SalesOrderGetPayload<{ select: typeof orderSelect }>) {
    return {
      id: row.id,
      number: row.number,
      status: row.status,
      orderDate: day(row.orderDate)!,
      requestedDeliveryAt: day(row.requestedDeliveryAt),
      paymentMode: row.paymentMode,
      customerReference: row.customerReference,
      currency: row.currency,
      subtotal: dec(row.subtotal),
      discountTotal: dec(row.discountTotal),
      taxTotal: dec(row.taxTotal),
      total: dec(row.total),
      notes: row.notes,
      createdAt: row.createdAt.toISOString(),
      deliveryAddress: row.deliveryAddress,
      items: row.items.map((item) => ({
        id: item.id,
        productId: item.product.id,
        productCode: item.product.code,
        productName: item.product.name,
        productNameAr: item.product.nameAr,
        unitSymbol: item.product.unit?.symbol ?? null,
        quantity: qty(item.quantity),
        deliveredQuantity: qty(item.deliveredQuantity),
        unitPrice: dec(item.unitPrice),
        discountPercent: Number(item.discountPercent.toString()).toFixed(2),
        taxRatePercent: Number(item.taxRatePercent.toString()).toFixed(2),
        lineTotal: dec(item.lineTotal),
        notes: item.notes,
      })),
      deliveries: row.deliveries.map((d) => ({ ...d, plannedAt: day(d.plannedAt), deliveredAt: stamp(d.deliveredAt) })),
      invoices: row.invoices.map((i) => ({ ...i, total: dec(i.total), balance: dec(i.balance) })),
    };
  }

  /**
   * Une commande du portail naît DRAFT : elle attend le commercial. Le client
   * ne choisit ni son entrepôt, ni ses prix, ni son mode de paiement — le
   * serveur prend l'entrepôt principal, la tarification du client et son
   * autorisation de crédit. Le commercial est prévenu dans la même transaction.
   */
  async createOrder(actor: RequestActor, input: CreatePortalOrderInput, auditor: AuditActor) {
    const customer = await this.customerOf(prisma, actor);
    return transaction(async (tx) => {
      const warehouse =
        (await tx.warehouse.findFirst({ where: { companyId: actor.companyId, deletedAt: null, status: "ACTIVE", isMain: true }, select: { id: true } })) ??
        (await tx.warehouse.findFirst({ where: { companyId: actor.companyId, deletedAt: null, status: "ACTIVE" }, orderBy: { code: "asc" }, select: { id: true } }));
      if (!warehouse) {
        throw new BusinessRuleError("Aucun entrepôt actif ne peut servir cette commande", "BUSINESS_RULE", { messageKey: "portal.errors.noWarehouse" });
      }
      if (input.deliveryAddressId && !customer.addresses.some((a) => a.id === input.deliveryAddressId)) {
        throw new NotFoundError("Adresse de livraison");
      }

      const priced = await this.pricing.prepareLines(tx, { companyId: actor.companyId, customerId: customer.id, lines: input.items.map((i) => ({ productId: i.productId, quantity: i.quantity, notes: i.notes ?? null })) });
      const order = await this.orders.createInTx(
        tx,
        actor,
        {
          customerId: customer.id,
          warehouseId: warehouse.id,
          deliveryAddressId: input.deliveryAddressId ?? customer.addresses.find((a) => a.isDefault)?.id ?? null,
          paymentMode: customer.allowCredit ? "CREDIT" : "CASH",
          requestedDeliveryAt: input.requestedDeliveryAt ?? null,
          customerReference: input.customerReference ?? null,
          notes: input.notes ?? null,
          salesRepId: customer.salesRep?.id ?? null,
          lines: priced.map((l) => ({ productId: l.productId, quantity: l.quantity, unitPrice: l.unitPrice, discountPercent: l.discountPercent, taxRatePercent: l.taxRatePercent, promotionCode: l.promotionCode, notes: l.notes })),
        },
        auditor,
      );

      await this.notifications.notify(tx, {
        companyId: actor.companyId,
        ...(customer.salesRep?.id ? { userIds: [customer.salesRep.id] } : { permission: "sales_orders.create" }),
        type: "SYSTEM",
        severity: "info",
        title: "Nouvelle commande du portail",
        body: `${customer.name} a déposé la commande ${order.number} (${order.total}) depuis le portail client.`,
        link: `/ventes/commandes?id=${order.id}`,
        entityType: "sales_order",
        entityId: order.id,
      });

      return order;
    });
  }

  // ---------------------------------------------------------------------------
  // Livraisons
  // ---------------------------------------------------------------------------

  async listDeliveries(actor: RequestActor, query: PortalListQuery) {
    const customerId = this.customerIdOf(actor);
    const where: Prisma.DeliveryWhereInput = {
      companyId: actor.companyId,
      customerId,
      ...(query.q ? { OR: [{ number: { contains: query.q, mode: "insensitive" } }, { salesOrder: { number: { contains: query.q, mode: "insensitive" } } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.delivery.findMany({ where, select: deliverySelect, orderBy: { createdAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.delivery.count({ where }),
    ]);
    return { data: rows.map((row) => this.shapeDelivery(row)), total };
  }

  async getDelivery(actor: RequestActor, id: string) {
    const customerId = this.customerIdOf(actor);
    const row = await prisma.delivery.findFirst({ where: { id, companyId: actor.companyId, customerId }, select: deliverySelect });
    if (!row) throw new NotFoundError("Livraison");
    return this.shapeDelivery(row);
  }

  private shapeDelivery(row: Prisma.DeliveryGetPayload<{ select: typeof deliverySelect }>) {
    return {
      id: row.id,
      number: row.number,
      status: row.status,
      plannedAt: day(row.plannedAt),
      shippedAt: stamp(row.shippedAt),
      deliveredAt: stamp(row.deliveredAt),
      packages: row.packages,
      notes: row.notes,
      failedReason: row.failedReason,
      address: parseAddress(row.addressSnapshot),
      qrToken: row.qrToken,
      driver: row.driver,
      salesOrder: row.salesOrder,
      proof: {
        recipientName: row.podRecipientName,
        at: stamp(row.podAt),
        comment: row.podComment,
        signatureUrl: row.podSignatureUrl,
        photoUrl: row.podPhotoUrl,
      },
      items: row.items.map((item) => ({
        id: item.id,
        productCode: item.product.code,
        productName: item.product.name,
        productNameAr: item.product.nameAr,
        unitSymbol: item.product.unit?.symbol ?? null,
        quantity: qty(item.quantity),
        deliveredQuantity: qty(item.deliveredQuantity),
      })),
      createdAt: row.createdAt.toISOString(),
    };
  }

  // ---------------------------------------------------------------------------
  // Factures et relevé
  // ---------------------------------------------------------------------------

  async listInvoices(actor: RequestActor, query: PortalListQuery) {
    const customerId = this.customerIdOf(actor);
    const where: Prisma.InvoiceWhereInput = {
      companyId: actor.companyId,
      customerId,
      // Une facture brouillon n'existe pas encore pour le client.
      status: { not: "DRAFT" },
      ...(query.from || query.to
        ? { issueDate: { ...(query.from ? { gte: new Date(`${query.from}T00:00:00.000Z`) } : {}), ...(query.to ? { lte: new Date(`${query.to}T00:00:00.000Z`) } : {}) } }
        : {}),
      ...(query.q ? { number: { contains: query.q, mode: "insensitive" } } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.invoice.findMany({ where, select: invoiceSelect, orderBy: { issueDate: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.invoice.count({ where }),
    ]);
    return { data: rows.map((row) => this.shapeInvoice(row)), total };
  }

  private shapeInvoice(row: Prisma.InvoiceGetPayload<{ select: typeof invoiceSelect }>) {
    return {
      id: row.id,
      number: row.number,
      status: row.status,
      issueDate: day(row.issueDate)!,
      dueDate: day(row.dueDate)!,
      paymentMode: row.paymentMode,
      currency: row.currency,
      subtotal: dec(row.subtotal),
      discountTotal: dec(row.discountTotal),
      taxTotal: dec(row.taxTotal),
      total: dec(row.total),
      amountPaid: dec(row.amountPaid),
      creditApplied: dec(row.creditApplied),
      balance: dec(row.balance),
      notes: row.notes,
      salesOrder: row.salesOrder,
    };
  }

  /** Le document imprimable d'une facture, après vérification qu'elle appartient bien au client. */
  async invoiceDocument(actor: RequestActor, id: string, auditor: AuditActor) {
    const customerId = this.customerIdOf(actor);
    const invoice = await prisma.invoice.findFirst({ where: { id, companyId: actor.companyId, customerId, status: { not: "DRAFT" } }, select: { id: true } });
    if (!invoice) throw new NotFoundError("Facture");
    return this.invoices.document(actor, id, auditor);
  }

  /**
   * L'état de compte (§10) : factures, avoirs, paiements sur la période, et le
   * solde au sens du contrôle de crédit — celui qui décide si une commande
   * passe.
   */
  async statement(actor: RequestActor, query: PortalStatementQuery) {
    const customer = await this.customerOf(prisma, actor);
    const from = query.from ? new Date(`${query.from}T00:00:00.000Z`) : null;
    const to = query.to ? new Date(`${query.to}T00:00:00.000Z`) : null;
    const range = from || to ? { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } : undefined;

    const [invoices, creditNotes, payments, balance] = await Promise.all([
      prisma.invoice.findMany({
        where: { companyId: actor.companyId, customerId: customer.id, status: { not: "DRAFT" }, ...(range ? { issueDate: range } : {}) },
        select: { id: true, number: true, status: true, issueDate: true, dueDate: true, total: true, amountPaid: true, creditApplied: true, balance: true, currency: true },
        orderBy: { issueDate: "asc" },
        take: 1000,
      }),
      prisma.creditNote.findMany({
        where: { companyId: actor.companyId, customerId: customer.id, status: { not: "DRAFT" }, ...(range ? { issueDate: range } : {}) },
        select: { id: true, number: true, status: true, issueDate: true, total: true, amountApplied: true, reason: true, currency: true },
        orderBy: { issueDate: "asc" },
        take: 1000,
      }),
      prisma.payment.findMany({
        where: { companyId: actor.companyId, customerId: customer.id, direction: "IN", status: "CONFIRMED", ...(range ? { paidAt: range } : {}) },
        select: { id: true, number: true, receiptNumber: true, paidAt: true, amount: true, currency: true, reference: true, paymentMethod: { select: { name: true } } },
        orderBy: { paidAt: "asc" },
        take: 1000,
      }),
      computeCustomerBalance(prisma, customer.id),
    ]);

    const invoiced = money.sum(invoices.map((i) => dec(i.total)));
    const credited = money.sum(creditNotes.map((c) => dec(c.total)));
    const paid = money.sum(payments.map((p) => dec(p.amount)));

    return {
      customer: { id: customer.id, code: customer.code, name: customer.name, currency: customer.currency },
      period: { from: query.from ?? null, to: query.to ?? null },
      invoices: invoices.map((i) => ({ ...i, issueDate: day(i.issueDate)!, dueDate: day(i.dueDate)!, total: dec(i.total), amountPaid: dec(i.amountPaid), creditApplied: dec(i.creditApplied), balance: dec(i.balance) })),
      creditNotes: creditNotes.map((c) => ({ ...c, issueDate: day(c.issueDate)!, total: dec(c.total), amountApplied: dec(c.amountApplied) })),
      payments: payments.map((p) => ({ id: p.id, number: p.receiptNumber ?? p.number, paidAt: stamp(p.paidAt)!, amount: dec(p.amount), currency: p.currency, reference: p.reference, method: p.paymentMethod.name })),
      totals: { invoiced, credited, paid, balance: balance.balance, overdue: balance.overdue, available: balance.available, creditLimit: balance.creditLimit },
    };
  }

  // ---------------------------------------------------------------------------
  // Documents : la liste unifiée de tout ce que le client peut relire
  // ---------------------------------------------------------------------------

  async documents(actor: RequestActor, query: PortalDocumentsQuery) {
    const customer = await this.customerOf(prisma, actor);
    const from = query.from ? new Date(`${query.from}T00:00:00.000Z`) : null;
    const to = query.to ? new Date(`${query.to}T23:59:59.999Z`) : null;
    const within = (value: Date): boolean => (!from || value >= from) && (!to || value <= to);
    const wanted = (kind: string): boolean => !query.kind || query.kind === kind;

    const [quotations, orders, deliveries, invoices, creditNotes] = await Promise.all([
      wanted("quotation") ? prisma.salesQuotation.findMany({ where: { companyId: actor.companyId, customerId: customer.id }, select: { id: true, number: true, status: true, quoteDate: true, total: true, currency: true }, orderBy: { quoteDate: "desc" }, take: 200 }) : [],
      wanted("order") ? prisma.salesOrder.findMany({ where: { companyId: actor.companyId, customerId: customer.id }, select: { id: true, number: true, status: true, orderDate: true, total: true, currency: true }, orderBy: { orderDate: "desc" }, take: 200 }) : [],
      wanted("delivery") ? prisma.delivery.findMany({ where: { companyId: actor.companyId, customerId: customer.id }, select: { id: true, number: true, status: true, createdAt: true }, orderBy: { createdAt: "desc" }, take: 200 }) : [],
      wanted("invoice") ? prisma.invoice.findMany({ where: { companyId: actor.companyId, customerId: customer.id, status: { not: "DRAFT" } }, select: { id: true, number: true, status: true, issueDate: true, total: true, currency: true }, orderBy: { issueDate: "desc" }, take: 200 }) : [],
      wanted("credit-note") ? prisma.creditNote.findMany({ where: { companyId: actor.companyId, customerId: customer.id, status: { not: "DRAFT" } }, select: { id: true, number: true, status: true, issueDate: true, total: true, currency: true }, orderBy: { issueDate: "desc" }, take: 200 }) : [],
    ]);

    const rows = [
      ...quotations.map((r) => ({ kind: "quotation" as const, id: r.id, number: r.number, status: r.status, date: r.quoteDate, total: dec(r.total), currency: r.currency })),
      ...orders.map((r) => ({ kind: "order" as const, id: r.id, number: r.number, status: r.status, date: r.orderDate, total: dec(r.total), currency: r.currency })),
      ...deliveries.map((r) => ({ kind: "delivery" as const, id: r.id, number: r.number, status: r.status, date: r.createdAt, total: null, currency: customer.currency })),
      ...invoices.map((r) => ({ kind: "invoice" as const, id: r.id, number: r.number, status: r.status, date: r.issueDate, total: dec(r.total), currency: r.currency })),
      ...creditNotes.map((r) => ({ kind: "credit-note" as const, id: r.id, number: r.number, status: r.status, date: r.issueDate, total: dec(r.total), currency: r.currency })),
    ]
      .filter((row) => within(row.date))
      .sort((a, b) => b.date.getTime() - a.date.getTime());

    return rows.map((row) => ({ ...row, date: day(row.date)! }));
  }
}
