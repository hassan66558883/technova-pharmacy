import { Injectable } from "@nestjs/common";
import { money, quantity, type CreateSaleInput, type ListSalesQuery, type PosProductSearchQuery } from "@technova/shared";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import { assertBranchAccess, branchWhere } from "../../core/branches.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient, type TxClient } from "../../core/db.js";
import { BusinessRuleError, NotFoundError } from "../../core/errors.js";
import { nextDocumentNumber } from "../../core/numbering.js";
import { hasPermission } from "../../core/permissions.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { computeCustomerBalance } from "../customers/customers.service.js";
import { companyHeader } from "../finance/common.js";
import { activeMethodOf } from "../finance/payment-methods.service.js";
import { recordMovement } from "../finance/treasury.service.js";
import { SettingsService } from "../settings/settings.service.js";
import { dayOffset, isoDate, type FefoAllocation } from "../stock/fefo.js";
import { StockService } from "../stock/stock.service.js";

/**
 * La vente au comptoir (§13). Le client n'envoie que des produits, des
 * quantités et des encaissements : le prix, la remise plafonnée, la taxe, les
 * lots (FEFO) et le coût sont décidés ici, dans une seule transaction. Une
 * vente validée est figée par la base ; elle ne se supprime pas, elle s'annule
 * — et l'annulation remet le stock et rend l'argent par des mouvements écrits.
 */

const saleSelect = {
  id: true, number: true, invoiceNumber: true, invoicedAt: true, walkInName: true, status: true, paymentStatus: true, soldAt: true,
  subtotal: true, discountTotal: true, taxTotal: true, total: true, costTotal: true, amountPaid: true, returnedAmount: true, balance: true, amountTendered: true, changeGiven: true,
  dueDate: true, notes: true, cancelledAt: true, cancelReason: true, branchId: true, sessionId: true,
  branch: { select: { id: true, code: true, name: true, address: true, phone: true } },
  warehouse: { select: { id: true, code: true, name: true } },
  register: { select: { id: true, code: true, name: true } },
  session: { select: { id: true, number: true, status: true } },
  customer: { select: { id: true, code: true, name: true, phone: true } },
  prescription: { select: { id: true, number: true, patientName: true, doctorName: true } },
  soldBy: { select: { id: true, fullName: true } },
  cancelledById: true,
  items: {
    select: {
      id: true, productId: true, quantity: true, unitPrice: true, discountPercent: true, discountAmount: true, taxRatePercent: true, taxAmount: true, lineTotal: true, unitCost: true, returnedQuantity: true, prescriptionItemId: true,
      product: { select: { code: true, name: true, unit: { select: { symbol: true } } } },
      batches: { select: { id: true, batchId: true, quantity: true, returnedQuantity: true, batch: { select: { batchNumber: true, expiresAt: true } } } },
    },
    orderBy: { id: "asc" },
  },
  payments: { select: { id: true, amount: true, reference: true, receivedAt: true, paymentMethod: { select: { id: true, code: true, name: true, kind: true } } } },
} satisfies Prisma.SaleSelect;

type SaleRow = Prisma.SaleGetPayload<{ select: typeof saleSelect }>;

const m = (v: Prisma.Decimal | string | null | undefined) => money.normalize(v === null || v === undefined ? "0" : String(v));
const q = (v: Prisma.Decimal | string | null | undefined) => quantity.normalize(v === null || v === undefined ? "0" : String(v));

function shapeSale(row: SaleRow) {
  return {
    id: row.id,
    number: row.number,
    invoiceNumber: row.invoiceNumber,
    invoicedAt: row.invoicedAt?.toISOString() ?? null,
    status: row.status,
    paymentStatus: row.paymentStatus,
    soldAt: row.soldAt.toISOString(),
    branch: row.branch,
    warehouse: row.warehouse,
    register: row.register,
    session: row.session,
    customer: row.customer,
    walkInName: row.walkInName,
    prescription: row.prescription,
    soldBy: row.soldBy,
    subtotal: m(row.subtotal),
    discountTotal: m(row.discountTotal),
    taxTotal: m(row.taxTotal),
    total: m(row.total),
    costTotal: m(row.costTotal),
    amountPaid: m(row.amountPaid),
    returnedAmount: m(row.returnedAmount),
    balance: m(row.balance),
    amountTendered: m(row.amountTendered),
    changeGiven: m(row.changeGiven),
    dueDate: row.dueDate ? isoDate(row.dueDate) : null,
    notes: row.notes,
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
    cancelledById: row.cancelledById,
    cancelReason: row.cancelReason,
    items: row.items.map((i) => ({
      id: i.id,
      productId: i.productId,
      productCode: i.product.code,
      productName: i.product.name,
      unit: i.product.unit?.symbol ?? null,
      quantity: q(i.quantity),
      unitPrice: m(i.unitPrice),
      discountPercent: Number(i.discountPercent).toFixed(2),
      discountAmount: m(i.discountAmount),
      taxRatePercent: Number(i.taxRatePercent).toFixed(2),
      taxAmount: m(i.taxAmount),
      lineTotal: m(i.lineTotal),
      unitCost: m(i.unitCost),
      returnedQuantity: q(i.returnedQuantity),
      prescriptionItemId: i.prescriptionItemId,
      batches: i.batches.map((b) => ({ id: b.id, batchId: b.batchId, batchNumber: b.batch.batchNumber, expiresAt: isoDate(b.batch.expiresAt), quantity: q(b.quantity), returnedQuantity: q(b.returnedQuantity) })),
    })),
    payments: row.payments.map((p) => ({ id: p.id, amount: m(p.amount), reference: p.reference, receivedAt: p.receivedAt.toISOString(), method: p.paymentMethod })),
  };
}

export type SaleView = ReturnType<typeof shapeSale>;

interface PricedLine {
  productId: string;
  productName: string;
  quantity: string;
  unitPrice: string;
  discountPercent: string;
  discountAmount: string;
  taxRatePercent: string;
  taxAmount: string;
  gross: string;
  lineTotal: string;
  unitCost: string;
  cost: string;
  prescriptionItemId: string | null;
  allocations: FefoAllocation[];
}

/**
 * Le prix d'une ligne : brut, remise, taxe. Prix TTC : la taxe est extraite du
 * net (net × taux / (100 + taux)) ; prix HT : elle s'y ajoute.
 */
export function priceLine(input: { unitPrice: string; quantity: string; discountPercent: string; taxRatePercent: string; pricesIncludeTax: boolean }) {
  const gross = money.multiply(input.unitPrice, input.quantity);
  const discountAmount = money.percentage(gross, input.discountPercent);
  const net = money.subtract(gross, discountAmount);
  const rate = input.taxRatePercent;
  let taxAmount = money.zero;
  let lineTotal = net;
  if (Number(rate) > 0) {
    if (input.pricesIncludeTax) {
      const exclusive = money.divide(money.multiply(net, "100"), money.add("100", rate));
      taxAmount = money.subtract(net, exclusive);
    } else {
      taxAmount = money.percentage(net, rate);
      lineTotal = money.add(net, taxAmount);
    }
  }
  return { gross, discountAmount, taxAmount, lineTotal };
}

export type TreasuryTarget = { kind: "CASH" | "BANK"; accountId: string } | null;

/** Où va l'argent d'un encaissement au comptoir : le tiroir de la caisse pour les espèces, sinon le compte du mode. */
export function treasuryTargetOf(method: { kind: string; cashAccountId: string | null; bankAccountId: string | null }, registerCashAccountId: string | null): TreasuryTarget {
  if (method.kind === "CASH" && registerCashAccountId) return { kind: "CASH", accountId: registerCashAccountId };
  if (method.cashAccountId) return { kind: "CASH", accountId: method.cashAccountId };
  if (method.bankAccountId) return { kind: "BANK", accountId: method.bankAccountId };
  return null;
}

function prescriptionStatusOf(items: Array<{ quantityPrescribed: string; quantityDispensed: string }>): "OPEN" | "PARTIALLY_DISPENSED" | "DISPENSED" {
  if (items.every((i) => quantity.compare(i.quantityDispensed, i.quantityPrescribed) >= 0)) return "DISPENSED";
  if (items.some((i) => quantity.isPositive(i.quantityDispensed))) return "PARTIALLY_DISPENSED";
  return "OPEN";
}

@Injectable()
export class SalesService {
  constructor(
    private readonly stock: StockService,
    private readonly settings: SettingsService,
  ) {}

  private async registerOf(db: DbClient, actor: RequestActor, registerId: string) {
    const register = await db.cashRegister.findFirst({
      where: { id: registerId, tenantId: actor.tenantId },
      select: { id: true, code: true, status: true, branchId: true, warehouseId: true, cashAccountId: true },
    });
    if (!register) throw new NotFoundError("Caisse");
    assertBranchAccess(actor, register.branchId);
    return register;
  }

  // ---------------------------------------------------------------------------
  // Recherche au comptoir
  // ---------------------------------------------------------------------------

  /** Produits vendables depuis l'entrepôt de la caisse : prix, taxe, disponible FEFO, expiration la plus proche. */
  async searchProducts(actor: RequestActor, query: PosProductSearchQuery) {
    const register = await this.registerOf(prisma, actor, query.registerId);
    const term = query.q;
    const products = await prisma.product.findMany({
      where: {
        tenantId: actor.tenantId,
        deletedAt: null,
        status: "ACTIVE",
        OR: [
          { name: { contains: term, mode: "insensitive" } },
          { genericName: { contains: term, mode: "insensitive" } },
          { code: { equals: term, mode: "insensitive" } },
          { internalCode: { equals: term, mode: "insensitive" } },
          { barcode: term },
          { alternateBarcodes: { has: term } },
        ],
      },
      select: {
        id: true, code: true, name: true, genericName: true, barcode: true, salePrice: true, maxDiscountPercent: true, requiresPrescription: true, isControlled: true, form: true, dosage: true,
        unit: { select: { symbol: true } },
        taxRate: { select: { ratePercent: true, status: true } },
      },
      orderBy: { name: "asc" },
      take: query.limit,
    });
    const [taxEnabled, defaultTaxRate, minDays, pricesIncludeTax] = await Promise.all([
      this.settings.getBoolean(prisma, actor.tenantId, "pos.taxEnabled"),
      this.settings.getMoney(prisma, actor.tenantId, "pos.defaultTaxRate"),
      this.settings.getNumber(prisma, actor.tenantId, "stock.minSellableShelfLifeDays"),
      this.settings.getBoolean(prisma, actor.tenantId, "pos.pricesIncludeTax"),
    ]);
    const cutoff = dayOffset(minDays);
    const levels = products.length
      ? await prisma.stockLevel.findMany({
          where: {
            warehouseId: register.warehouseId,
            productId: { in: products.map((p) => p.id) },
            quantityOnHand: { gt: 0 },
            OR: [{ batchId: null }, { batch: { status: "RELEASED", expiresAt: { gte: cutoff } } }],
          },
          select: { productId: true, quantityOnHand: true, quantityReserved: true, batch: { select: { expiresAt: true } } },
        })
      : [];
    return products.map((p) => {
      const own = levels.filter((l) => l.productId === p.id);
      const available = own.reduce((sum, l) => quantity.add(sum, quantity.subtract(q(l.quantityOnHand), q(l.quantityReserved))), quantity.zero);
      const expiries = own.map((l) => l.batch?.expiresAt).filter((d): d is Date => Boolean(d)).sort((a, b) => a.getTime() - b.getTime());
      return {
        id: p.id,
        code: p.code,
        name: p.name,
        genericName: p.genericName,
        barcode: p.barcode,
        form: p.form,
        dosage: p.dosage,
        unit: p.unit?.symbol ?? null,
        salePrice: m(p.salePrice),
        maxDiscountPercent: Number(p.maxDiscountPercent).toFixed(2),
        taxRatePercent: taxEnabled ? (p.taxRate && p.taxRate.status === "ACTIVE" ? Number(p.taxRate.ratePercent).toFixed(2) : Number(defaultTaxRate).toFixed(2)) : "0.00",
        pricesIncludeTax,
        requiresPrescription: p.requiresPrescription,
        isControlled: p.isControlled,
        available,
        nearestExpiry: expiries[0] ? isoDate(expiries[0]) : null,
      };
    });
  }

  // ---------------------------------------------------------------------------
  // Lecture
  // ---------------------------------------------------------------------------

  async list(actor: RequestActor, query: ListSalesQuery) {
    const where: Prisma.SaleWhereInput = {
      tenantId: actor.tenantId,
      ...branchWhere(actor, query.branchId),
      ...(query.sessionId ? { sessionId: query.sessionId } : {}),
      ...(query.customerId ? { customerId: query.customerId } : {}),
      ...(query.soldById ? { soldById: query.soldById } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.paymentStatus ? { paymentStatus: query.paymentStatus } : {}),
      ...(query.from || query.to
        ? { soldAt: { ...(query.from ? { gte: new Date(`${query.from}T00:00:00.000Z`) } : {}), ...(query.to ? { lt: new Date(new Date(`${query.to}T00:00:00.000Z`).getTime() + 86_400_000) } : {}) } }
        : {}),
      ...(query.q
        ? {
            OR: [
              { number: { contains: query.q, mode: "insensitive" } },
              { invoiceNumber: { contains: query.q, mode: "insensitive" } },
              { walkInName: { contains: query.q, mode: "insensitive" } },
              { customer: { name: { contains: query.q, mode: "insensitive" } } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.sale.findMany({ where, select: saleSelect, orderBy: { soldAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.sale.count({ where }),
    ]);
    return { data: rows.map(shapeSale), total };
  }

  private async load(db: DbClient, actor: RequestActor, id: string) {
    const row = await db.sale.findFirst({ where: { id, tenantId: actor.tenantId }, select: saleSelect });
    if (!row) throw new NotFoundError("Vente");
    assertBranchAccess(actor, row.branchId);
    return row;
  }

  async get(actor: RequestActor, id: string) {
    return shapeSale(await this.load(prisma, actor, id));
  }

  /** Ce qu'il faut pour imprimer le ticket ou la facture : l'en-tête de la pharmacie, le libellé de taxe, la vente. */
  async document(actor: RequestActor, id: string) {
    const sale = shapeSale(await this.load(prisma, actor, id));
    const [company, taxLabel, pricesIncludeTax] = await Promise.all([
      companyHeader(prisma, actor.tenantId),
      this.settings.get<string>(prisma, actor.tenantId, "pos.taxLabel"),
      this.settings.getBoolean(prisma, actor.tenantId, "pos.pricesIncludeTax"),
    ]);
    return { company, settings: { taxLabel, pricesIncludeTax }, sale };
  }

  // ---------------------------------------------------------------------------
  // Vente
  // ---------------------------------------------------------------------------

  async create(actor: RequestActor, input: CreateSaleInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const tenantId = actor.tenantId;
      const register = await this.registerOf(tx, actor, input.registerId);
      if (register.status !== "ACTIVE") throw new BusinessRuleError(`La caisse ${register.code} est inactive`, "BUSINESS_RULE", { messageKey: "errors.registerInactive", messageParams: { register: register.code } });

      // Dans une transaction, une requête à la fois : la connexion est unique.
      const requireSession = await this.settings.getBoolean(tx, tenantId, "pos.requireSession");
      const taxEnabled = await this.settings.getBoolean(tx, tenantId, "pos.taxEnabled");
      const defaultTaxRate = await this.settings.getMoney(tx, tenantId, "pos.defaultTaxRate");
      const pricesIncludeTax = await this.settings.getBoolean(tx, tenantId, "pos.pricesIncludeTax");
      const maxDiscount = await this.settings.getNumber(tx, tenantId, "pos.maxDiscountPercent");
      const allowCreditSales = await this.settings.getBoolean(tx, tenantId, "pos.allowCreditSales");
      const receiptPrefix = await this.settings.get<string>(tx, tenantId, "pos.receiptNumberPrefix");
      const invoicePrefix = await this.settings.get<string>(tx, tenantId, "pos.invoiceNumberPrefix");

      // La session : verrou partagé, pour qu'une clôture ne passe pas au milieu de la vente.
      const openSession = await tx.posSession.findFirst({ where: { registerId: register.id, status: "OPEN" }, select: { id: true } });
      if (openSession) {
        const locked = await tx.$queryRaw<Array<{ status: string }>>`SELECT status FROM pos_sessions WHERE id = ${openSession.id}::uuid FOR SHARE`;
        if (locked[0]?.status !== "OPEN") throw new BusinessRuleError("La session de caisse vient d'être clôturée", "BUSINESS_RULE", { messageKey: "errors.sessionRequired" });
      } else if (requireSession) {
        throw new BusinessRuleError(`Ouvrez une session sur la caisse ${register.code} avant de vendre`, "BUSINESS_RULE", { messageKey: "errors.sessionRequired", messageParams: { register: register.code } });
      }

      // Ordonnance
      const prescription = input.prescriptionId
        ? await tx.prescription.findFirst({
            where: { id: input.prescriptionId, tenantId },
            select: { id: true, number: true, status: true, branchId: true, customerId: true, validUntil: true, items: { select: { id: true, productId: true, medicationName: true, quantityPrescribed: true, quantityDispensed: true } } },
          })
        : null;
      if (input.prescriptionId) {
        if (!actor.features.includes("PRESCRIPTIONS")) {
          throw new BusinessRuleError("Les ordonnances ne sont pas incluses dans votre abonnement", "FEATURE_NOT_IN_PLAN", { messageKey: "errors.featureNotInPlan", messageParams: { feature: "PRESCRIPTIONS" } });
        }
        if (!prescription) throw new NotFoundError("Ordonnance");
        assertBranchAccess(actor, prescription.branchId);
        if (prescription.status !== "OPEN" && prescription.status !== "PARTIALLY_DISPENSED") {
          throw new BusinessRuleError(`L'ordonnance ${prescription.number} n'est plus délivrable`, "PRESCRIPTION_REQUIRED", { messageKey: "errors.prescriptionNotDispensable", messageParams: { prescription: prescription.number } });
        }
        if (prescription.validUntil && prescription.validUntil < dayOffset(0)) {
          throw new BusinessRuleError(`L'ordonnance ${prescription.number} a expiré`, "PRESCRIPTION_REQUIRED", { messageKey: "errors.prescriptionExpired", messageParams: { prescription: prescription.number } });
        }
      }

      // Client
      const customerId = input.customerId ?? prescription?.customerId ?? null;
      const customer = customerId
        ? await tx.customer.findFirst({ where: { id: customerId, tenantId, deletedAt: null }, select: { id: true, name: true, status: true, allowCredit: true, paymentTermDays: true, discountPercent: true } })
        : null;
      if (customerId && !customer) throw new NotFoundError("Client");
      if (customer && customer.status !== "ACTIVE") {
        throw new BusinessRuleError(`Le client ${customer.name} est ${customer.status === "BLOCKED" ? "bloqué" : "inactif"}`, "BUSINESS_RULE", { messageKey: "errors.customerNotActive", messageParams: { customer: customer.name } });
      }

      // Lignes : prix, remise plafonnée, taxe, lots FEFO
      const products = await tx.product.findMany({
        where: { id: { in: input.items.map((i) => i.productId) }, tenantId, deletedAt: null },
        select: { id: true, name: true, status: true, salePrice: true, maxDiscountPercent: true, requiresPrescription: true, taxRate: { select: { ratePercent: true, status: true } } },
      });
      const canDiscount = hasPermission(actor.security, "pos.discount");
      const canDispense = hasPermission(actor.security, "prescriptions.dispense");
      const dispensedNow = new Map<string, string>();
      const lines: PricedLine[] = [];

      for (const item of input.items) {
        const product = products.find((p) => p.id === item.productId);
        if (!product) throw new NotFoundError("Produit");
        if (product.status !== "ACTIVE") throw new BusinessRuleError(`Le produit ${product.name} est inactif`, "BUSINESS_RULE", { messageKey: "errors.productInactive", messageParams: { product: product.name } });
        const qty = quantity.normalize(item.quantity);

        // Remise : jamais au-delà du plafond du produit ; au-delà du plafond du comptoir, il faut le droit.
        const discountPercent = Number(item.discountPercent ?? customer?.discountPercent ?? 0).toFixed(2);
        const productCap = Number(product.maxDiscountPercent);
        if (productCap > 0 && Number(discountPercent) > productCap) {
          throw new BusinessRuleError(`Remise maximale pour ${product.name} : ${productCap} %`, "BUSINESS_RULE", { messageKey: "errors.discountAboveProductCap", messageParams: { product: product.name, max: productCap } });
        }
        if (!canDiscount && Number(discountPercent) > maxDiscount) {
          throw new BusinessRuleError(`Une remise au-delà de ${maxDiscount} % demande l'autorisation d'accorder une remise`, "APPROVAL_REQUIRED", { messageKey: "errors.discountNeedsApproval", messageParams: { max: maxDiscount } });
        }

        // Ordonnance : le produit prescrit se délivre sur une ligne d'ordonnance, dans la quantité restante.
        let prescriptionItemId: string | null = null;
        if (item.prescriptionItemId) {
          const pi = prescription?.items.find((x) => x.id === item.prescriptionItemId);
          if (!pi) throw new BusinessRuleError("Cette ligne d'ordonnance n'appartient pas à l'ordonnance de la vente", "PRESCRIPTION_REQUIRED", { messageKey: "errors.prescriptionLineMismatch" });
          if (pi.productId && pi.productId !== product.id) {
            throw new BusinessRuleError(`${product.name} n'est pas le produit prescrit (${pi.medicationName})`, "PRESCRIPTION_REQUIRED", { messageKey: "errors.prescriptionProductMismatch", messageParams: { product: product.name, medication: pi.medicationName } });
          }
          const remaining = quantity.subtract(quantity.subtract(q(pi.quantityPrescribed), q(pi.quantityDispensed)), dispensedNow.get(pi.id) ?? quantity.zero);
          if (quantity.compare(qty, remaining) > 0) {
            throw new BusinessRuleError(`${pi.medicationName} : il reste ${remaining} à délivrer sur l'ordonnance`, "PRESCRIPTION_REQUIRED", { messageKey: "errors.prescriptionQuantityExceeded", messageParams: { medication: pi.medicationName, remaining } });
          }
          dispensedNow.set(pi.id, quantity.add(dispensedNow.get(pi.id) ?? quantity.zero, qty));
          prescriptionItemId = pi.id;
        } else if (product.requiresPrescription && (actor.features.includes("PRESCRIPTIONS") || !canDispense)) {
          // Avec le module d'ordonnances, un produit sur ordonnance se rattache toujours à une ligne ;
          // sans lui, seul un pharmacien (délivrance) peut l'attester.
          throw new BusinessRuleError(`${product.name} ne se délivre que sur ordonnance`, "PRESCRIPTION_REQUIRED", { messageKey: "errors.prescriptionRequired", messageParams: { product: product.name } });
        }

        const taxRatePercent = taxEnabled ? Number(product.taxRate && product.taxRate.status === "ACTIVE" ? product.taxRate.ratePercent : defaultTaxRate).toFixed(2) : "0.00";
        const unitPrice = m(product.salePrice);
        const priced = priceLine({ unitPrice, quantity: qty, discountPercent, taxRatePercent, pricesIncludeTax });

        const fefo = await this.stock.allocateFefo(tx, { tenantId, warehouseId: register.warehouseId, productId: product.id, quantity: qty });
        if (quantity.isPositive(fefo.shortfall)) {
          const available = quantity.subtract(qty, fefo.shortfall);
          throw new BusinessRuleError(`Stock vendable insuffisant pour ${product.name} : disponible ${available}, demandé ${qty}`, "INSUFFICIENT_STOCK", {
            messageKey: "errors.insufficientStock",
            messageParams: { product: product.name, available, requested: qty },
          });
        }
        const cost = money.sum(fefo.allocations.map((a) => money.multiply(a.unitCost, a.quantity)));
        lines.push({
          productId: product.id,
          productName: product.name,
          quantity: qty,
          unitPrice,
          discountPercent,
          discountAmount: priced.discountAmount,
          taxRatePercent,
          taxAmount: priced.taxAmount,
          gross: priced.gross,
          lineTotal: priced.lineTotal,
          unitCost: money.divide(cost, qty),
          cost,
          prescriptionItemId,
          allocations: fefo.allocations,
        });
      }

      const subtotal = money.sum(lines.map((l) => l.gross));
      const discountTotal = money.sum(lines.map((l) => l.discountAmount));
      const taxTotal = money.sum(lines.map((l) => l.taxAmount));
      const total = money.sum(lines.map((l) => l.lineTotal));
      const costTotal = money.sum(lines.map((l) => l.cost));

      // Encaissements
      const methods = [];
      for (const payment of input.payments) {
        const method = await activeMethodOf(tx, tenantId, payment.paymentMethodId);
        if (!method.availableAtPos) throw new BusinessRuleError(`Le mode ${method.name} n'est pas proposé au comptoir`, "BUSINESS_RULE", { messageKey: "errors.paymentMethodNotAtPos", messageParams: { method: method.name } });
        if (method.requiresReference && !payment.reference) {
          throw new BusinessRuleError(`Le mode ${method.name} exige une référence de transaction`, "VALIDATION_ERROR", { messageKey: "errors.paymentReferenceRequired", messageParams: { method: method.name } });
        }
        methods.push({ payment, method });
      }
      const amountPaid = money.sum(input.payments.map((p) => p.amount));
      if (money.greaterThan(amountPaid, total)) {
        throw new BusinessRuleError(`Encaissé ${amountPaid} pour un total de ${total} : saisissez les espèces remises pour rendre la monnaie`, "PAYMENT_EXCEEDS_BALANCE", {
          messageKey: "errors.salePaymentExceedsTotal",
          messageParams: { paid: amountPaid, total },
        });
      }
      const cashPaid = money.sum(methods.filter((x) => x.method.kind === "CASH").map((x) => x.payment.amount));
      let amountTendered = cashPaid;
      let changeGiven = money.zero;
      if (input.amountTendered !== undefined && money.isPositive(cashPaid)) {
        if (money.lessThan(input.amountTendered, cashPaid)) {
          throw new BusinessRuleError(`Espèces remises (${input.amountTendered}) inférieures à la part en espèces (${cashPaid})`, "VALIDATION_ERROR", { messageKey: "errors.tenderedBelowCash", messageParams: { tendered: input.amountTendered, cash: cashPaid } });
        }
        amountTendered = money.normalize(input.amountTendered);
        changeGiven = money.subtract(amountTendered, cashPaid);
      }

      // Crédit : ce qui reste dû n'existe que pour un client habilité, dans sa limite.
      const balance = money.subtract(total, amountPaid);
      let dueDate: Date | null = null;
      if (money.isPositive(balance)) {
        if (!actor.features.includes("CUSTOMER_CREDIT")) {
          throw new BusinessRuleError("La vente à crédit n'est pas incluse dans votre abonnement", "FEATURE_NOT_IN_PLAN", { messageKey: "errors.featureNotInPlan", messageParams: { feature: "CUSTOMER_CREDIT" } });
        }
        if (!allowCreditSales) throw new BusinessRuleError("La vente à crédit est désactivée dans les paramètres", "BUSINESS_RULE", { messageKey: "errors.creditSalesDisabled" });
        if (!hasPermission(actor.security, "pos.credit")) {
          throw new BusinessRuleError(`Reste ${balance} à encaisser : la vente à crédit demande une autorisation`, "APPROVAL_REQUIRED", { messageKey: "errors.creditNeedsPermission", messageParams: { balance } });
        }
        if (!customer) throw new BusinessRuleError(`Reste ${balance} à encaisser : une vente à crédit exige un client enregistré`, "BUSINESS_RULE", { messageKey: "errors.creditNeedsCustomer", messageParams: { balance } });
        if (!customer.allowCredit) throw new BusinessRuleError(`Le client ${customer.name} n'est pas autorisé au crédit`, "BUSINESS_RULE", { messageKey: "errors.customerNoCredit", messageParams: { customer: customer.name } });
        await tx.$queryRaw`SELECT id FROM customers WHERE id = ${customer.id}::uuid FOR UPDATE`;
        const position = await computeCustomerBalance(tx, tenantId, customer.id);
        if (money.greaterThan(balance, position.available)) {
          throw new BusinessRuleError(`Limite de crédit dépassée pour ${customer.name} : disponible ${position.available}, demandé ${balance}`, "CREDIT_LIMIT_EXCEEDED", {
            messageKey: "errors.creditLimitExceeded",
            messageParams: { customer: customer.name, available: position.available, requested: balance },
          });
        }
        dueDate = dayOffset(customer.paymentTermDays);
      }
      const paymentStatus = money.isPositive(balance) ? (money.isPositive(amountPaid) ? "PARTIALLY_PAID" : "UNPAID") : "PAID";

      // Écriture
      const number = await nextDocumentNumber(tx, tenantId, "SALE", { prefix: receiptPrefix });
      const invoiceNumber = input.withInvoice ? await nextDocumentNumber(tx, tenantId, "INVOICE", { prefix: invoicePrefix }) : null;
      const sale = await tx.sale.create({
        data: {
          tenantId,
          branchId: register.branchId,
          warehouseId: register.warehouseId,
          registerId: register.id,
          sessionId: openSession?.id ?? null,
          customerId: customer?.id ?? null,
          prescriptionId: prescription?.id ?? null,
          soldById: actor.id,
          number,
          invoiceNumber,
          invoicedAt: invoiceNumber ? new Date() : null,
          walkInName: customer ? null : (input.walkInName ?? null),
          paymentStatus,
          subtotal,
          discountTotal,
          taxTotal,
          total,
          costTotal,
          amountPaid,
          balance,
          amountTendered,
          changeGiven,
          dueDate,
          notes: input.notes ?? null,
        },
        select: { id: true },
      });

      for (const line of lines) {
        const saleItem = await tx.saleItem.create({
          data: {
            tenantId,
            saleId: sale.id,
            productId: line.productId,
            prescriptionItemId: line.prescriptionItemId,
            quantity: line.quantity,
            unitPrice: line.unitPrice,
            discountPercent: line.discountPercent,
            discountAmount: line.discountAmount,
            taxRatePercent: line.taxRatePercent,
            taxAmount: line.taxAmount,
            lineTotal: line.lineTotal,
            unitCost: line.unitCost,
          },
          select: { id: true },
        });
        for (const allocation of line.allocations) {
          await this.stock.applyMovement(tx, {
            tenantId,
            userId: actor.id,
            warehouseId: register.warehouseId,
            productId: line.productId,
            batchId: allocation.batchId,
            locationId: allocation.locationId,
            transactionType: "SALE",
            quantity: `-${allocation.quantity}`,
            unitCost: allocation.unitCost,
            referenceType: "SALE",
            referenceId: sale.id,
            referenceNumber: number,
          });
          if (allocation.batchId) {
            await tx.saleItemBatch.create({ data: { tenantId, saleItemId: saleItem.id, batchId: allocation.batchId, quantity: allocation.quantity, unitCost: allocation.unitCost } });
          }
        }
      }

      for (const { payment, method } of methods) {
        await tx.salePayment.create({ data: { tenantId, saleId: sale.id, paymentMethodId: method.id, amount: money.normalize(payment.amount), reference: payment.reference ?? null } });
        const target = treasuryTargetOf(method, register.cashAccountId);
        if (target) {
          await recordMovement(tx, {
            tenantId, userId: actor.id, kind: target.kind, accountId: target.accountId, direction: "IN", movementType: "SALE", amount: payment.amount,
            description: `Vente ${number} — ${method.name}`, referenceType: "SALE", referenceId: sale.id, referenceNumber: number,
          });
        }
      }

      if (prescription && dispensedNow.size) await this.applyDispensing(tx, prescription.id, dispensedNow, 1);

      await recordAudit(tx, auditor, {
        action: "SALE", module: "pos", entityType: "sale", entityId: sale.id,
        summary: `Vente ${number} : ${total}${money.isPositive(balance) ? ` dont ${balance} à crédit` : ""}`,
        after: { total, amountPaid, balance, lines: lines.length, customerId: customer?.id ?? null, prescriptionId: prescription?.id ?? null },
      });
      return shapeSale(await this.load(tx, actor, sale.id));
    });
  }

  /** Ajoute (sign = 1) ou retire (sign = −1) des quantités délivrées, puis recalcule le statut de l'ordonnance. */
  private async applyDispensing(tx: TxClient, prescriptionId: string, quantities: Map<string, string>, sign: 1 | -1) {
    for (const [itemId, qty] of quantities) {
      const item = await tx.prescriptionItem.findUniqueOrThrow({ where: { id: itemId }, select: { quantityDispensed: true } });
      const next = sign === 1 ? quantity.add(q(item.quantityDispensed), qty) : quantity.subtract(q(item.quantityDispensed), qty);
      await tx.prescriptionItem.update({ where: { id: itemId }, data: { quantityDispensed: quantity.isPositive(next) ? next : quantity.zero } });
    }
    const items = await tx.prescriptionItem.findMany({ where: { prescriptionId }, select: { quantityPrescribed: true, quantityDispensed: true } });
    const status = prescriptionStatusOf(items.map((i) => ({ quantityPrescribed: q(i.quantityPrescribed), quantityDispensed: q(i.quantityDispensed) })));
    await tx.prescription.update({ where: { id: prescriptionId }, data: { status } });
  }

  // ---------------------------------------------------------------------------
  // Facture, annulation
  // ---------------------------------------------------------------------------

  /** Attribue un numéro de facture à un ticket ; une fois attribué, il ne change plus. */
  async invoice(actor: RequestActor, id: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM sales WHERE id = ${id}::uuid FOR UPDATE`;
      const row = await this.load(tx, actor, id);
      if (row.invoiceNumber) return shapeSale(row);
      if (row.status === "CANCELLED") throw new BusinessRuleError(`La vente ${row.number} est annulée`, "BUSINESS_RULE", { messageKey: "errors.saleCancelled", messageParams: { sale: row.number } });
      const prefix = await this.settings.get<string>(tx, actor.tenantId, "pos.invoiceNumberPrefix");
      const invoiceNumber = await nextDocumentNumber(tx, actor.tenantId, "INVOICE", { prefix });
      await tx.sale.update({ where: { id }, data: { invoiceNumber, invoicedAt: new Date() } });
      await recordAudit(tx, auditor, { action: "UPDATE", module: "sales", entityType: "sale", entityId: id, summary: `Facture ${invoiceNumber} attribuée à ${row.number}`, after: { invoiceNumber } });
      return shapeSale(await this.load(tx, actor, id));
    });
  }

  /**
   * Annule une vente : le stock revient lot par lot, l'argent ressort du compte
   * où il était entré, les quantités délivrées d'ordonnance sont rendues.
   * Hors délai ou après clôture de la session, il faut le droit d'approuver.
   */
  async cancel(actor: RequestActor, id: string, reason: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM sales WHERE id = ${id}::uuid FOR UPDATE`;
      const row = await this.load(tx, actor, id);
      if (row.status === "CANCELLED") throw new BusinessRuleError(`La vente ${row.number} est déjà annulée`, "BUSINESS_RULE", { messageKey: "errors.saleCancelled", messageParams: { sale: row.number } });

      const returns = await tx.customerReturn.count({ where: { saleId: id, status: { in: ["REQUESTED", "APPROVED"] } } });
      if (returns) throw new BusinessRuleError(`La vente ${row.number} a des retours : elle ne s'annule plus`, "BUSINESS_RULE", { messageKey: "errors.saleHasReturns", messageParams: { sale: row.number } });
      const allocations = await tx.paymentAllocation.count({ where: { saleId: id, payment: { status: { not: "CANCELLED" } } } });
      if (allocations) {
        throw new BusinessRuleError(`Des règlements sont imputés sur ${row.number} : annulez-les d'abord`, "BUSINESS_RULE", { messageKey: "errors.saleHasPayments", messageParams: { sale: row.number } });
      }

      const windowHours = await this.settings.getNumber(tx, actor.tenantId, "pos.cancelWindowHours");
      const ageHours = (Date.now() - new Date(row.soldAt).getTime()) / 3_600_000;
      const needsApproval = ageHours > windowHours || row.session?.status === "CLOSED";
      if (needsApproval && !hasPermission(actor.security, "sales.approve")) {
        throw new BusinessRuleError(
          row.session?.status === "CLOSED" ? `La session de ${row.number} est close : l'annulation demande une approbation` : `Le délai d'annulation (${windowHours} h) est dépassé : l'annulation demande une approbation`,
          "APPROVAL_REQUIRED",
          { messageKey: "errors.saleCancelNeedsApproval", messageParams: { sale: row.number, hours: windowHours } },
        );
      }

      // Stock : chaque lot revient ; la part sans lot (produit non loté) revient sans lot.
      for (const item of row.items) {
        let fromBatches = quantity.zero;
        for (const b of item.batches) {
          fromBatches = quantity.add(fromBatches, q(b.quantity));
          await this.stock.applyMovement(tx, {
            tenantId: actor.tenantId, userId: actor.id, warehouseId: row.warehouse.id, productId: item.productId, batchId: b.batchId,
            transactionType: "SALE_CANCELLATION", quantity: q(b.quantity), unitCost: m(item.unitCost),
            referenceType: "SALE", referenceId: id, referenceNumber: row.number, reason,
          });
        }
        const rest = quantity.subtract(q(item.quantity), fromBatches);
        if (quantity.isPositive(rest)) {
          await this.stock.applyMovement(tx, {
            tenantId: actor.tenantId, userId: actor.id, warehouseId: row.warehouse.id, productId: item.productId, batchId: null,
            transactionType: "SALE_CANCELLATION", quantity: rest, unitCost: m(item.unitCost),
            referenceType: "SALE", referenceId: id, referenceNumber: row.number, reason,
          });
        }
      }

      // Argent : il ressort du compte où il est entré.
      const register = row.register ? await tx.cashRegister.findUnique({ where: { id: row.register.id }, select: { cashAccountId: true } }) : null;
      for (const payment of row.payments) {
        const method = await tx.paymentMethod.findUniqueOrThrow({ where: { id: payment.paymentMethod.id }, select: { kind: true, cashAccountId: true, bankAccountId: true, name: true } });
        const target = treasuryTargetOf(method, register?.cashAccountId ?? null);
        if (target) {
          await recordMovement(tx, {
            tenantId: actor.tenantId, userId: actor.id, kind: target.kind, accountId: target.accountId, direction: "OUT", movementType: "REFUND", amount: m(payment.amount),
            description: `Annulation ${row.number} — ${method.name}`, referenceType: "SALE", referenceId: id, referenceNumber: row.number,
          });
        }
      }

      if (row.prescription) {
        const quantities = new Map<string, string>();
        for (const item of row.items) if (item.prescriptionItemId) quantities.set(item.prescriptionItemId, quantity.add(quantities.get(item.prescriptionItemId) ?? quantity.zero, q(item.quantity)));
        if (quantities.size) await this.applyDispensing(tx, row.prescription.id, quantities, -1);
      }

      await tx.sale.update({ where: { id }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelledById: actor.id, cancelReason: reason } });
      await recordAudit(tx, auditor, {
        action: "CANCEL", module: "sales", entityType: "sale", entityId: id, summary: `Vente ${row.number} annulée : ${reason}`,
        before: { status: row.status, total: m(row.total) }, after: { status: "CANCELLED", reason, approvalUsed: needsApproval },
      });
      return shapeSale(await this.load(tx, actor, id));
    });
  }
}
