import { Injectable } from "@nestjs/common";
import { IMPORT_SHIPMENT_STATUSES, money, quantity, type AdvanceImportShipmentInput, type CreateImportShipmentInput, type ImportDocumentInput, type LandedCostInput, type LandedCostAllocationMethod, type ListImportShipmentsQuery, type UpdateImportShipmentInput } from "@medpharma/shared";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient } from "../../core/db.js";
import { BusinessRuleError, NotFoundError } from "../../core/errors.js";
import { nextDocumentNumber } from "../../core/numbering.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { SettingsService } from "../settings/settings.service.js";
import { companyCurrency, dateOnly, m, productSelect, productsOf, q, rate, resolveRate, shapeProduct, supplierOf, toDate, userLabels } from "./common.js";

/**
 * Dossiers d'importation et coût rendu (§15). Le dossier suit la marchandise
 * du fournisseur étranger jusqu'à l'entrepôt ; ses frais, saisis dans leur
 * devise, sont répartis sur les lignes sans perdre un centime, et le coût
 * rendu unitaire qui en résulte est celui qui entre en stock.
 */

const COST_COLUMNS: Record<string, "freightCost" | "insuranceCost" | "customsDuty" | "clearanceCost" | "transportCost" | "otherCosts"> = {
  FREIGHT: "freightCost", INSURANCE: "insuranceCost", CUSTOMS: "customsDuty", CLEARANCE: "clearanceCost", TRANSPORT: "transportCost", OTHER: "otherCosts",
};

const shipmentSelect = {
  id: true, number: true, status: true, proformaInvoiceRef: true, commercialInvoiceRef: true, packingListRef: true, billOfLadingRef: true, containerNumber: true, transportMode: true, departurePort: true, arrivalPort: true,
  shippedAt: true, arrivedAt: true, clearedAt: true, receivedAt: true, currency: true, exchangeRate: true, goodsValue: true, goodsValueBase: true, freightCost: true, insuranceCost: true, customsDuty: true, clearanceCost: true, transportCost: true, otherCosts: true,
  totalLandedCost: true, allocationMethod: true, costsAllocated: true, notes: true, createdById: true, createdAt: true, updatedAt: true,
  supplier: { select: { id: true, code: true, name: true, currency: true } },
  purchaseOrder: { select: { id: true, number: true, status: true, warehouseId: true } },
  items: { select: { id: true, productId: true, purchaseOrderItemId: true, quantity: true, unitPrice: true, weightKg: true, allocatedCost: true, landedUnitCost: true, product: productSelect }, orderBy: { id: "asc" as const } },
  landedCosts: { select: { id: true, costType: true, description: true, currency: true, exchangeRate: true, amountOriginal: true, amount: true, invoiceRef: true, supplierName: true, createdAt: true }, orderBy: { createdAt: "asc" as const } },
  documents: { select: { id: true, type: true, title: true, reference: true, fileUrl: true, notes: true, createdAt: true }, orderBy: { createdAt: "asc" as const } },
  receipts: { select: { id: true, number: true, status: true } },
} satisfies Prisma.ImportShipmentSelect;

type ShipmentRow = Prisma.ImportShipmentGetPayload<{ select: typeof shipmentSelect }>;

function shape(row: ShipmentRow, baseCurrency: string, names: Map<string, string>) {
  const exchangeRate = rate(row.exchangeRate);
  const totalCosts = money.add(m(row.freightCost), m(row.insuranceCost), m(row.customsDuty), m(row.clearanceCost), m(row.transportCost), m(row.otherCosts));
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    proformaInvoiceRef: row.proformaInvoiceRef,
    commercialInvoiceRef: row.commercialInvoiceRef,
    packingListRef: row.packingListRef,
    billOfLadingRef: row.billOfLadingRef,
    containerNumber: row.containerNumber,
    transportMode: row.transportMode,
    departurePort: row.departurePort,
    arrivalPort: row.arrivalPort,
    shippedAt: dateOnly(row.shippedAt),
    arrivedAt: dateOnly(row.arrivedAt),
    clearedAt: dateOnly(row.clearedAt),
    receivedAt: dateOnly(row.receivedAt),
    currency: row.currency,
    exchangeRate,
    baseCurrency,
    goodsValue: m(row.goodsValue),
    goodsValueBase: m(row.goodsValueBase),
    freightCost: m(row.freightCost),
    insuranceCost: m(row.insuranceCost),
    customsDuty: m(row.customsDuty),
    clearanceCost: m(row.clearanceCost),
    transportCost: m(row.transportCost),
    otherCosts: m(row.otherCosts),
    totalCosts,
    totalLandedCost: m(row.totalLandedCost),
    allocationMethod: row.allocationMethod,
    costsAllocated: row.costsAllocated,
    notes: row.notes,
    createdById: row.createdById,
    createdByName: row.createdById ? (names.get(row.createdById) ?? null) : null,
    createdAt: row.createdAt.toISOString(),
    supplier: row.supplier,
    purchaseOrder: row.purchaseOrder,
    receipts: row.receipts,
    items: row.items.map((i) => {
      const lineValue = money.multiply(m(i.unitPrice), q(i.quantity));
      return {
        id: i.id,
        productId: i.productId,
        product: shapeProduct(i.product),
        purchaseOrderItemId: i.purchaseOrderItemId,
        quantity: q(i.quantity),
        unitPrice: m(i.unitPrice),
        unitPriceBase: money.convert(m(i.unitPrice), exchangeRate),
        lineValue,
        lineValueBase: money.convert(lineValue, exchangeRate),
        weightKg: i.weightKg === null ? null : q(i.weightKg),
        allocatedCost: m(i.allocatedCost),
        landedUnitCost: m(i.landedUnitCost),
        landedTotal: money.multiply(m(i.landedUnitCost), q(i.quantity)),
      };
    }),
    landedCosts: row.landedCosts.map((c) => ({ ...c, exchangeRate: rate(c.exchangeRate), amountOriginal: m(c.amountOriginal), amount: m(c.amount), createdAt: c.createdAt.toISOString() })),
    documents: row.documents.map((d) => ({ ...d, createdAt: d.createdAt.toISOString() })),
  };
}

@Injectable()
export class ImportsService {
  constructor(private readonly settings: SettingsService) {}

  private async load(db: DbClient, companyId: string, id: string): Promise<ShipmentRow> {
    const row = await db.importShipment.findFirst({ where: { id, companyId }, select: shipmentSelect });
    if (!row) throw new NotFoundError("Dossier d'importation");
    return row;
  }

  private async shaped(db: DbClient, companyId: string, row: ShipmentRow) {
    return shape(row, await companyCurrency(db, companyId), await userLabels(db, [row.createdById]));
  }

  async list(actor: RequestActor, query: ListImportShipmentsQuery) {
    const where: Prisma.ImportShipmentWhereInput = {
      companyId: actor.companyId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.supplierId ? { supplierId: query.supplierId } : {}),
      ...(query.q ? { OR: [{ number: { contains: query.q, mode: "insensitive" } }, { containerNumber: { contains: query.q, mode: "insensitive" } }, { billOfLadingRef: { contains: query.q, mode: "insensitive" } }, { supplier: { name: { contains: query.q, mode: "insensitive" } } }] } : {}),
    };
    const [rows, total, base] = await Promise.all([
      prisma.importShipment.findMany({ where, select: shipmentSelect, orderBy: { createdAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.importShipment.count({ where }),
      companyCurrency(prisma, actor.companyId),
    ]);
    const names = await userLabels(prisma, rows.map((r) => r.createdById));
    return { data: rows.map((r) => shape(r, base, names)), total };
  }

  async get(actor: RequestActor, id: string) {
    return this.shaped(prisma, actor.companyId, await this.load(prisma, actor.companyId, id));
  }

  private fieldsData(input: Partial<CreateImportShipmentInput>) {
    const keys = ["proformaInvoiceRef", "commercialInvoiceRef", "packingListRef", "billOfLadingRef", "containerNumber", "transportMode", "departurePort", "arrivalPort", "notes"] as const;
    const out: Record<string, unknown> = {};
    for (const key of keys) if (input[key] !== undefined) out[key] = input[key];
    return out;
  }

  private async goodsTotals(tx: DbClient, shipmentId: string, exchangeRate: string) {
    const items = await tx.importShipmentItem.findMany({ where: { shipmentId }, select: { quantity: true, unitPrice: true } });
    const goodsValue = money.sum(items.map((i) => money.multiply(m(i.unitPrice), q(i.quantity))));
    return { goodsValue, goodsValueBase: money.convert(goodsValue, exchangeRate) };
  }

  async create(actor: RequestActor, input: CreateImportShipmentInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const supplier = await supplierOf(tx, actor.companyId, input.supplierId);
      let items = (input.items ?? []).map((i) => ({ productId: i.productId, purchaseOrderItemId: i.purchaseOrderItemId ?? null, quantity: quantity.normalize(i.quantity), unitPrice: money.normalize(i.unitPrice), weightKg: i.weightKg ? quantity.normalize(i.weightKg) : null }));
      let currency: string = input.currency;
      let exchangeRate = input.exchangeRate ? rate(input.exchangeRate) : null;
      let order: { id: string; number: string } | null = null;
      if (input.purchaseOrderId) {
        const found = await tx.purchaseOrder.findFirst({ where: { id: input.purchaseOrderId, companyId: actor.companyId }, select: { id: true, number: true, status: true, supplierId: true, currency: true, exchangeRate: true, items: { select: { id: true, productId: true, quantity: true, unitPrice: true, discountPercent: true } } } });
        if (!found) throw new NotFoundError("Bon de commande");
        if (found.supplierId !== supplier.id) throw new BusinessRuleError("La commande appartient à un autre fournisseur", "BUSINESS_RULE", { messageKey: "errors.supplierMismatch" });
        if (!["APPROVED", "SENT", "PARTIALLY_RECEIVED"].includes(found.status)) throw new BusinessRuleError(`Le bon de commande ${found.number} est ${found.status}`, "BUSINESS_RULE", { messageKey: "errors.invalidStatus", messageParams: { status: found.status } });
        order = found;
        if (!input.currency || input.currency === found.currency) {
          currency = found.currency;
          exchangeRate ??= rate(found.exchangeRate);
        }
        if (items.length === 0) {
          items = found.items.map((i) => {
            const unit = m(i.unitPrice);
            return { productId: i.productId, purchaseOrderItemId: i.id, quantity: q(i.quantity), unitPrice: money.subtract(unit, money.percentage(unit, m(i.discountPercent))), weightKg: null };
          });
        }
      }
      if (items.length === 0) throw new BusinessRuleError("Un dossier d'importation exige au moins une ligne", "BUSINESS_RULE", { messageKey: "errors.noLines" });
      await productsOf(tx, actor.companyId, items.map((i) => i.productId));
      exchangeRate = await resolveRate(tx, actor.companyId, currency, exchangeRate);
      const allocationMethod = input.allocationMethod ?? (await this.settings.get<string>(tx, actor.companyId, "procurement.defaultLandedCostMethod"));
      const goodsValue = money.sum(items.map((i) => money.multiply(i.unitPrice, i.quantity)));
      const goodsValueBase = money.convert(goodsValue, exchangeRate);
      const number = await nextDocumentNumber(tx, actor.companyId, "IMPORT_SHIPMENT");
      const created = await tx.importShipment.create({
        data: {
          companyId: actor.companyId, supplierId: supplier.id, purchaseOrderId: order?.id ?? null, number, status: "DRAFT", ...this.fieldsData(input), transportMode: input.transportMode,
          currency, exchangeRate, goodsValue, goodsValueBase, totalLandedCost: goodsValueBase, allocationMethod, createdById: actor.id, items: { create: items },
        },
        select: shipmentSelect,
      });
      await recordAudit(tx, auditor, { action: "CREATE", module: "procurement", entityType: "import_shipment", entityId: created.id, summary: `Dossier d'importation ${number} ouvert pour ${supplier.name} : ${goodsValue} ${currency} (taux ${exchangeRate})${order ? ` sur ${order.number}` : ""}`, after: { number, currency, exchangeRate, goodsValue, goodsValueBase, allocationMethod, items } });
      return this.shaped(tx, actor.companyId, created);
    });
  }

  async update(actor: RequestActor, id: string, input: UpdateImportShipmentInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.companyId, id);
      if (["RECEIVED", "CLOSED", "CANCELLED"].includes(row.status)) throw new BusinessRuleError(`Le dossier ${row.number} est ${row.status}`, "BUSINESS_RULE", { messageKey: "errors.invalidStatus", messageParams: { status: row.status } });
      const touchesValues = Boolean(input.items || input.currency || input.exchangeRate);
      if (row.costsAllocated && touchesValues) throw new BusinessRuleError(`Les frais du dossier ${row.number} sont répartis : annulez la répartition avant de modifier les lignes ou le taux`, "BUSINESS_RULE", { messageKey: "errors.costsLocked" });
      if (input.supplierId) await supplierOf(tx, actor.companyId, input.supplierId);
      const currency = input.currency ?? row.currency;
      const exchangeRate = input.exchangeRate ? rate(input.exchangeRate) : currency === row.currency ? rate(row.exchangeRate) : await resolveRate(tx, actor.companyId, currency);
      const items = input.items ? input.items.map((i) => ({ productId: i.productId, purchaseOrderItemId: i.purchaseOrderItemId ?? null, quantity: quantity.normalize(i.quantity), unitPrice: money.normalize(i.unitPrice), weightKg: i.weightKg ? quantity.normalize(i.weightKg) : null })) : null;
      if (items) await productsOf(tx, actor.companyId, items.map((i) => i.productId));
      await tx.importShipment.update({
        where: { id },
        data: { ...this.fieldsData(input), ...(input.supplierId ? { supplierId: input.supplierId } : {}), ...(input.allocationMethod ? { allocationMethod: input.allocationMethod } : {}), currency, exchangeRate, ...(items ? { items: { deleteMany: {}, create: items } } : {}) },
      });
      const totals = await this.goodsTotals(tx, id, exchangeRate);
      const updated = await tx.importShipment.update({ where: { id }, data: { ...totals, totalLandedCost: money.add(totals.goodsValueBase, m(row.freightCost), m(row.insuranceCost), m(row.customsDuty), m(row.clearanceCost), m(row.transportCost), m(row.otherCosts)) }, select: shipmentSelect });
      await recordAudit(tx, auditor, { action: "UPDATE", module: "procurement", entityType: "import_shipment", entityId: id, summary: `Dossier d'importation ${row.number} modifié`, before: { currency: row.currency, exchangeRate: rate(row.exchangeRate), goodsValue: m(row.goodsValue) }, after: { ...input, currency, exchangeRate, ...totals } });
      return this.shaped(tx, actor.companyId, updated);
    });
  }

  /** Avancement : DRAFT → ORDERED → SHIPPED → AT_PORT → CUSTOMS → CLEARED → RECEIVED → CLOSED, chaque étape datée ; CANCELLED tant que rien n'est reçu. */
  async advance(actor: RequestActor, id: string, input: AdvanceImportShipmentInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.companyId, id);
      const sequence = IMPORT_SHIPMENT_STATUSES.filter((s) => s !== "CANCELLED");
      const from = sequence.indexOf(row.status as (typeof sequence)[number]);
      const to = sequence.indexOf(input.status as (typeof sequence)[number]);
      if (input.status === "CANCELLED") {
        if (["RECEIVED", "CLOSED", "CANCELLED"].includes(row.status) || row.receipts.some((r) => r.status !== "CANCELLED")) throw new BusinessRuleError(`Le dossier ${row.number} ne peut plus être annulé`, "BUSINESS_RULE", { messageKey: "errors.invalidStatus", messageParams: { status: row.status } });
      } else {
        if (from < 0 || to !== from + 1) throw new BusinessRuleError(`Transition ${row.status} → ${input.status} refusée pour le dossier ${row.number}`, "BUSINESS_RULE", { messageKey: "errors.invalidShipmentTransition", messageParams: { from: row.status, to: input.status } });
        if (input.status === "RECEIVED" && !row.receipts.some((r) => ["RECEIVED", "IN_QUALITY_CONTROL", "COMPLETED"].includes(r.status))) throw new BusinessRuleError(`Le dossier ${row.number} passe RECEIVED par la réception de marchandise`, "BUSINESS_RULE", { messageKey: "errors.shipmentReceivedViaReceipt" });
        if (input.status === "CLEARED" && !row.costsAllocated) throw new BusinessRuleError(`Répartissez les frais du dossier ${row.number} avant le dédouanement`, "BUSINESS_RULE", { messageKey: "errors.costsNotAllocated" });
      }
      const date = toDate(input.date) ?? new Date();
      const dated: Prisma.ImportShipmentUpdateInput = input.status === "SHIPPED" ? { shippedAt: date } : input.status === "AT_PORT" ? { arrivedAt: date } : input.status === "CLEARED" ? { clearedAt: date } : input.status === "RECEIVED" ? { receivedAt: date } : {};
      const updated = await tx.importShipment.update({ where: { id }, data: { status: input.status, ...dated, ...(input.reason ? { notes: [row.notes, `${input.status} : ${input.reason}`].filter(Boolean).join("\n") } : {}) }, select: shipmentSelect });
      await recordAudit(tx, auditor, { action: input.status === "CANCELLED" ? "CANCEL" : "STATUS_CHANGE", module: "procurement", entityType: "import_shipment", entityId: id, summary: `Dossier d'importation ${row.number} : ${row.status} → ${input.status}${input.reason ? ` — ${input.reason}` : ""}`, before: { status: row.status }, after: { status: input.status, date: dateOnly(date) } });
      return this.shaped(tx, actor.companyId, updated);
    });
  }

  private assertCostsEditable(row: ShipmentRow) {
    if (row.costsAllocated) throw new BusinessRuleError(`Les frais du dossier ${row.number} sont répartis et verrouillés`, "BUSINESS_RULE", { messageKey: "errors.costsLocked" });
    if (["RECEIVED", "CLOSED", "CANCELLED"].includes(row.status)) throw new BusinessRuleError(`Le dossier ${row.number} est ${row.status}`, "BUSINESS_RULE", { messageKey: "errors.invalidStatus", messageParams: { status: row.status } });
  }

  /** Recalcule les totaux par type de frais et le coût rendu total depuis `landed_costs`. */
  private async refreshCostTotals(tx: DbClient, shipmentId: string) {
    const costs = await tx.landedCost.findMany({ where: { shipmentId }, select: { costType: true, amount: true } });
    const totals: Record<string, string> = { freightCost: money.zero, insuranceCost: money.zero, customsDuty: money.zero, clearanceCost: money.zero, transportCost: money.zero, otherCosts: money.zero };
    for (const c of costs) {
      const column = COST_COLUMNS[c.costType] ?? "otherCosts";
      totals[column] = money.add(totals[column]!, m(c.amount));
    }
    const shipment = await tx.importShipment.findUniqueOrThrow({ where: { id: shipmentId }, select: { goodsValueBase: true } });
    const totalCosts = money.sum(Object.values(totals));
    return tx.importShipment.update({ where: { id: shipmentId }, data: { ...totals, totalLandedCost: money.add(m(shipment.goodsValueBase), totalCosts) }, select: shipmentSelect });
  }

  async addCost(actor: RequestActor, id: string, input: LandedCostInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.companyId, id);
      this.assertCostsEditable(row);
      const exchangeRate = await resolveRate(tx, actor.companyId, input.currency, input.exchangeRate);
      const amountOriginal = money.normalize(input.amountOriginal);
      const amount = money.convert(amountOriginal, exchangeRate);
      const cost = await tx.landedCost.create({ data: { shipmentId: id, costType: input.costType, description: input.description ?? null, currency: input.currency, exchangeRate, amountOriginal, amount, invoiceRef: input.invoiceRef ?? null, supplierName: input.supplierName ?? null, createdById: actor.id }, select: { id: true } });
      const updated = await this.refreshCostTotals(tx, id);
      await recordAudit(tx, auditor, { action: "CREATE", module: "procurement", entityType: "landed_cost", entityId: cost.id, summary: `Frais ${input.costType} ajouté au dossier ${row.number} : ${amountOriginal} ${input.currency} (${amount} en devise société)`, after: { shipmentId: id, ...input, exchangeRate, amount } });
      return this.shaped(tx, actor.companyId, updated);
    });
  }

  async removeCost(actor: RequestActor, id: string, costId: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.companyId, id);
      this.assertCostsEditable(row);
      const cost = row.landedCosts.find((c) => c.id === costId);
      if (!cost) throw new NotFoundError("Frais");
      await tx.landedCost.delete({ where: { id: costId } });
      const updated = await this.refreshCostTotals(tx, id);
      await recordAudit(tx, auditor, { action: "DELETE", module: "procurement", entityType: "landed_cost", entityId: costId, summary: `Frais ${cost.costType} retiré du dossier ${row.number} (${m(cost.amount)})`, before: { costType: cost.costType, amount: m(cost.amount), amountOriginal: m(cost.amountOriginal), currency: cost.currency } });
      return this.shaped(tx, actor.companyId, updated);
    });
  }

  /** Le détail du calcul du coût rendu (§15), qu'il soit déjà réparti ou simulé. */
  async landedCostDetail(actor: RequestActor, id: string, method?: LandedCostAllocationMethod) {
    const row = await this.load(prisma, actor.companyId, id);
    const base = await companyCurrency(prisma, actor.companyId);
    const allocationMethod = (method ?? row.allocationMethod) as LandedCostAllocationMethod;
    const exchangeRate = rate(row.exchangeRate);
    const totalCosts = money.sum(row.landedCosts.map((c) => m(c.amount)));
    const weights = this.weights(row, allocationMethod);
    const parts = money.allocate(totalCosts, weights.values);
    const lines = row.items.map((item, index) => {
      const qty = q(item.quantity);
      const lineValue = money.multiply(m(item.unitPrice), qty);
      const lineValueBase = money.convert(lineValue, exchangeRate);
      const allocated = row.costsAllocated ? m(item.allocatedCost) : parts[index]!;
      const landedTotal = money.add(lineValueBase, allocated);
      return { itemId: item.id, product: shapeProduct(item.product), quantity: qty, unitPrice: m(item.unitPrice), lineValue, lineValueBase, weight: weights.values[index]!, allocatedCost: allocated, landedTotal, landedUnitCost: row.costsAllocated ? m(item.landedUnitCost) : money.divide(landedTotal, qty) };
    });
    return {
      shipment: { id: row.id, number: row.number, status: row.status, currency: row.currency, exchangeRate, baseCurrency: base, costsAllocated: row.costsAllocated },
      allocationMethod, weightBasis: weights.basis, weightMissing: weights.missing,
      goodsValue: m(row.goodsValue), goodsValueBase: money.convert(m(row.goodsValue), exchangeRate),
      costs: row.landedCosts.map((c) => ({ id: c.id, costType: c.costType, description: c.description, currency: c.currency, exchangeRate: rate(c.exchangeRate), amountOriginal: m(c.amountOriginal), amount: m(c.amount) })),
      totalCosts, totalLandedCost: money.add(money.convert(m(row.goodsValue), exchangeRate), totalCosts), allocatedSum: money.sum(lines.map((l) => l.allocatedCost)), lines,
    };
  }

  private weights(row: ShipmentRow, method: LandedCostAllocationMethod): { values: string[]; basis: string; missing: boolean } {
    const exchangeRate = rate(row.exchangeRate);
    if (method === "QUANTITY") return { values: row.items.map((i) => q(i.quantity)), basis: "quantity", missing: false };
    if (method === "WEIGHT") {
      const missing = row.items.some((i) => i.weightKg === null || !quantity.isPositive(q(i.weightKg)));
      return { values: row.items.map((i) => (i.weightKg === null ? quantity.zero : q(i.weightKg))), basis: "weightKg", missing };
    }
    return { values: row.items.map((i) => money.convert(money.multiply(m(i.unitPrice), q(i.quantity)), exchangeRate)), basis: "valueBase", missing: false };
  }

  /** Répartit tous les frais sur les lignes et verrouille : chaque part est écrite, la somme des parts vaut le total des frais. */
  async allocate(actor: RequestActor, id: string, method: LandedCostAllocationMethod | undefined, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.companyId, id);
      if (row.costsAllocated) throw new BusinessRuleError(`Les frais du dossier ${row.number} sont déjà répartis`, "BUSINESS_RULE", { messageKey: "errors.costsLocked" });
      if (["RECEIVED", "CLOSED", "CANCELLED"].includes(row.status)) throw new BusinessRuleError(`Le dossier ${row.number} est ${row.status}`, "BUSINESS_RULE", { messageKey: "errors.invalidStatus", messageParams: { status: row.status } });
      if (row.items.length === 0) throw new BusinessRuleError("Aucune ligne sur laquelle répartir", "BUSINESS_RULE", { messageKey: "errors.noLines" });
      const allocationMethod = (method ?? row.allocationMethod) as LandedCostAllocationMethod;
      const weights = this.weights(row, allocationMethod);
      if (weights.missing) throw new BusinessRuleError("La répartition au poids exige un poids sur chaque ligne", "BUSINESS_RULE", { messageKey: "errors.weightMissing" });
      const exchangeRate = rate(row.exchangeRate);
      const totalCosts = money.sum(row.landedCosts.map((c) => m(c.amount)));
      const parts = money.allocate(totalCosts, weights.values);
      const detail: Array<{ itemId: string; allocatedCost: string; landedUnitCost: string }> = [];
      for (const [index, item] of row.items.entries()) {
        const qty = q(item.quantity);
        const lineValueBase = money.convert(money.multiply(m(item.unitPrice), qty), exchangeRate);
        const allocatedCost = parts[index]!;
        const landedUnitCost = money.divide(money.add(lineValueBase, allocatedCost), qty);
        await tx.importShipmentItem.update({ where: { id: item.id }, data: { allocatedCost, landedUnitCost } });
        detail.push({ itemId: item.id, allocatedCost, landedUnitCost });
      }
      const goodsValueBase = money.convert(m(row.goodsValue), exchangeRate);
      const updated = await tx.importShipment.update({ where: { id }, data: { allocationMethod, costsAllocated: true, goodsValueBase, totalLandedCost: money.add(goodsValueBase, totalCosts) }, select: shipmentSelect });
      await recordAudit(tx, auditor, { action: "STOCK_ADJUST", module: "procurement", entityType: "import_shipment", entityId: id, summary: `Frais du dossier ${row.number} répartis (${allocationMethod}) : ${totalCosts} sur ${row.items.length} ligne(s), coût rendu total ${money.add(goodsValueBase, totalCosts)}`, before: { costsAllocated: false }, after: { costsAllocated: true, allocationMethod, totalCosts, detail } });
      return this.shaped(tx, actor.companyId, updated);
    });
  }

  async unallocate(actor: RequestActor, id: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.companyId, id);
      if (!row.costsAllocated) throw new BusinessRuleError(`Les frais du dossier ${row.number} ne sont pas répartis`, "BUSINESS_RULE", { messageKey: "errors.costsNotAllocated" });
      if (["RECEIVED", "CLOSED", "CANCELLED"].includes(row.status) || row.receipts.some((r) => r.status !== "CANCELLED")) throw new BusinessRuleError(`Le dossier ${row.number} a été réceptionné : la répartition est définitive`, "BUSINESS_RULE", { messageKey: "errors.allocationFinal" });
      await tx.importShipmentItem.updateMany({ where: { shipmentId: id }, data: { allocatedCost: money.zero, landedUnitCost: money.zero } });
      const updated = await tx.importShipment.update({ where: { id }, data: { costsAllocated: false }, select: shipmentSelect });
      await recordAudit(tx, auditor, { action: "STOCK_ADJUST", module: "procurement", entityType: "import_shipment", entityId: id, summary: `Répartition des frais du dossier ${row.number} annulée`, before: { costsAllocated: true }, after: { costsAllocated: false } });
      return this.shaped(tx, actor.companyId, updated);
    });
  }

  async addDocument(actor: RequestActor, id: string, input: ImportDocumentInput, fileUrl: string | null, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.companyId, id);
      const doc = await tx.importDocument.create({ data: { shipmentId: id, type: input.type, title: input.title, reference: input.reference ?? null, fileUrl, notes: input.notes ?? null, createdById: actor.id }, select: { id: true } });
      await recordAudit(tx, auditor, { action: "CREATE", module: "procurement", entityType: "import_document", entityId: doc.id, summary: `Document ${input.type} « ${input.title} » ajouté au dossier ${row.number}`, after: { shipmentId: id, ...input, fileUrl } });
      return this.shaped(tx, actor.companyId, await this.load(tx, actor.companyId, id));
    });
  }

  async removeDocument(actor: RequestActor, id: string, documentId: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.companyId, id);
      const doc = row.documents.find((d) => d.id === documentId);
      if (!doc) throw new NotFoundError("Document");
      await tx.importDocument.delete({ where: { id: documentId } });
      await recordAudit(tx, auditor, { action: "DELETE", module: "procurement", entityType: "import_document", entityId: documentId, summary: `Document « ${doc.title} » retiré du dossier ${row.number}`, before: { type: doc.type, title: doc.title, fileUrl: doc.fileUrl } });
      return this.shaped(tx, actor.companyId, await this.load(tx, actor.companyId, id));
    });
  }
}
