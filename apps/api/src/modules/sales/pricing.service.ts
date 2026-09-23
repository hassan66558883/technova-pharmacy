import { Injectable } from "@nestjs/common";
import { money, quantity, type CreatePriceListInput, type CreatePromotionInput, type ListPriceListsQuery, type ListPromotionsQuery, type SalesLineInput, type UpdatePriceListInput, type UpdatePromotionInput } from "@medpharma/shared";
import { diffFields, recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient } from "../../core/db.js";
import { BusinessRuleError, NotFoundError } from "../../core/errors.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { SettingsService } from "../settings/settings.service.js";
import { dateOnly, isoDate, lineAmounts, m, pct, productOf, q, today, type LineAmounts } from "./sales-shared.js";

/**
 * Tarification (§19) : le prix unitaire vient de la liste de prix du client
 * (palier `minQuantity` ≤ quantité), sinon du prix de vente du produit ; la
 * remise est la promotion active la plus favorable (produit, catégorie, type
 * de client), sinon la remise de base du client ; la taxe est celle du produit,
 * sinon le taux par défaut si la taxe est activée. Chaque valeur dit d'où elle vient.
 */

export interface PriceQuote {
  unitPrice: string;
  priceSource: "PRICE_LIST" | "PRODUCT";
  priceList: { id: string; code: string; name: string; minQuantity: string } | null;
  discountPercent: string;
  discountSource: "PROMOTION" | "CUSTOMER" | "NONE";
  promotion: { id: string; code: string; name: string; discountType: string; value: string } | null;
  taxRatePercent: string;
  taxSource: "PRODUCT" | "DEFAULT" | "NONE";
}

export interface PreparedSalesLine {
  productId: string;
  productName: string;
  quantity: string;
  unitPrice: string;
  discountPercent: string;
  taxRatePercent: string;
  promotionCode: string | null;
  notes: string | null;
  amounts: LineAmounts;
}

const priceListSelect = {
  id: true, code: true, name: true, currency: true, status: true, createdAt: true, updatedAt: true,
  items: { select: { id: true, productId: true, unitPrice: true, minQuantity: true, product: { select: { code: true, name: true, salePrice: true } } }, orderBy: [{ product: { name: "asc" } }, { minQuantity: "asc" }] },
  _count: { select: { customers: true } },
} satisfies Prisma.PriceListSelect;

type PriceListRow = Prisma.PriceListGetPayload<{ select: typeof priceListSelect }>;

const promotionSelect = {
  id: true, code: true, name: true, discountType: true, value: true, customerType: true, minQuantity: true, startsAt: true, endsAt: true, status: true, createdAt: true, updatedAt: true,
  product: { select: { id: true, code: true, name: true } },
  category: { select: { id: true, code: true, name: true } },
} satisfies Prisma.PromotionSelect;

type PromotionRow = Prisma.PromotionGetPayload<{ select: typeof promotionSelect }>;

function shapePriceList(row: PriceListRow) {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    currency: row.currency,
    status: row.status,
    customerCount: row._count.customers,
    createdAt: row.createdAt.toISOString(),
    items: row.items.map((i) => ({ id: i.id, productId: i.productId, productCode: i.product.code, productName: i.product.name, salePrice: m(i.product.salePrice), unitPrice: m(i.unitPrice), minQuantity: q(i.minQuantity) })),
  };
}

function shapePromotion(row: PromotionRow) {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    discountType: row.discountType,
    value: m(row.value),
    customerType: row.customerType,
    minQuantity: q(row.minQuantity),
    startsAt: isoDate(row.startsAt)!,
    endsAt: isoDate(row.endsAt)!,
    status: row.status,
    product: row.product,
    category: row.category,
    createdAt: row.createdAt.toISOString(),
  };
}

@Injectable()
export class PricingService {
  constructor(private readonly settings: SettingsService) {}

  // ---------------------------------------------------------------------------
  // Le cœur : le prix d'un produit pour un client
  // ---------------------------------------------------------------------------

  async priceFor(db: DbClient, input: { companyId: string; customerId: string; productId: string; quantity: string; date?: Date }): Promise<PriceQuote> {
    const qty = quantity.normalize(input.quantity);
    const date = input.date ?? today();
    const [customer, product] = await Promise.all([
      db.customer.findFirst({ where: { id: input.customerId, companyId: input.companyId, deletedAt: null }, select: { customerType: true, discountPercent: true, priceListId: true, priceList: { select: { id: true, code: true, name: true, status: true } } } }),
      productOf(db, input.companyId, input.productId),
    ]);
    if (!customer) throw new NotFoundError("Client");

    // Prix : palier de la liste du client, sinon prix de vente du produit.
    let unitPrice = m(product.salePrice);
    let priceSource: PriceQuote["priceSource"] = "PRODUCT";
    let priceList: PriceQuote["priceList"] = null;
    if (customer.priceList && customer.priceList.status === "ACTIVE") {
      const tier = await db.priceListItem.findFirst({
        where: { priceListId: customer.priceList.id, productId: input.productId, minQuantity: { lte: qty } },
        orderBy: { minQuantity: "desc" },
        select: { unitPrice: true, minQuantity: true },
      });
      if (tier) {
        unitPrice = m(tier.unitPrice);
        priceSource = "PRICE_LIST";
        priceList = { id: customer.priceList.id, code: customer.priceList.code, name: customer.priceList.name, minQuantity: q(tier.minQuantity) };
      }
    }

    // Remise : la promotion active la plus favorable, sinon la remise de base du client.
    const promotions = await db.promotion.findMany({
      where: {
        companyId: input.companyId,
        status: "ACTIVE",
        startsAt: { lte: date },
        endsAt: { gte: date },
        minQuantity: { lte: qty },
        AND: [
          { OR: [{ productId: null }, { productId: input.productId }] },
          { OR: [{ categoryId: null }, ...(product.categoryId ? [{ categoryId: product.categoryId }] : [])] },
          { OR: [{ customerType: null }, { customerType: customer.customerType }] },
        ],
      },
      select: { id: true, code: true, name: true, discountType: true, value: true },
    });
    let discountPercent = pct(customer.discountPercent);
    let discountSource: PriceQuote["discountSource"] = money.isPositive(discountPercent) ? "CUSTOMER" : "NONE";
    let promotion: PriceQuote["promotion"] = null;
    for (const promo of promotions) {
      const value = m(promo.value);
      // Une remise en montant est ramenée en % du prix unitaire pour être comparée et stockée.
      const asPercent = promo.discountType === "PERCENT" ? pct(value) : money.isPositive(unitPrice) ? pct(Math.min(100, (Number(value) / Number(unitPrice)) * 100)) : "0.00";
      if (money.greaterThan(asPercent, discountPercent)) {
        discountPercent = asPercent;
        discountSource = "PROMOTION";
        promotion = { id: promo.id, code: promo.code, name: promo.name, discountType: promo.discountType, value };
      }
    }

    // Taxe : celle du produit, sinon le taux par défaut si la taxe est activée.
    let taxRatePercent = "0.00";
    let taxSource: PriceQuote["taxSource"] = "NONE";
    if (product.taxRate) {
      taxRatePercent = pct(product.taxRate.ratePercent);
      taxSource = "PRODUCT";
    } else if (await this.settings.getBoolean(db, input.companyId, "sales.taxEnabled")) {
      taxRatePercent = pct(await this.settings.getMoney(db, input.companyId, "sales.defaultTaxRate"));
      taxSource = "DEFAULT";
    }

    return { unitPrice, priceSource, priceList, discountPercent, discountSource, promotion, taxRatePercent, taxSource };
  }

  /**
   * Valorise les lignes d'un devis ou d'une commande : prix et remise proposés
   * quand ils manquent, remise plafonnée à `sales.maxDiscountPercent` quand
   * elle est saisie (sauf si la promotion elle-même la dépasse).
   */
  async prepareLines(db: DbClient, input: { companyId: string; customerId: string; lines: SalesLineInput[]; date?: Date }): Promise<PreparedSalesLine[]> {
    const maxDiscount = await this.settings.getNumber(db, input.companyId, "sales.maxDiscountPercent");
    const prepared: PreparedSalesLine[] = [];
    for (const [index, line] of input.lines.entries()) {
      const product = await productOf(db, input.companyId, line.productId);
      const quote = await this.priceFor(db, { companyId: input.companyId, customerId: input.customerId, productId: line.productId, quantity: line.quantity, date: input.date });
      const unitPrice = line.unitPrice !== undefined ? money.normalize(line.unitPrice) : quote.unitPrice;
      const discountPercent = line.discountPercent !== undefined ? pct(line.discountPercent) : quote.discountPercent;
      if (Number(discountPercent) > maxDiscount && money.greaterThan(discountPercent, quote.discountPercent)) {
        throw new BusinessRuleError(`Ligne ${index + 1} : remise ${discountPercent} % au-delà du plafond ${maxDiscount} %`, "BUSINESS_RULE", {
          messageKey: "errors.discountRequiresApproval",
          messageParams: { line: index + 1, discount: discountPercent, max: maxDiscount },
        });
      }
      const qty = quantity.normalize(line.quantity);
      prepared.push({
        productId: line.productId,
        productName: product.name,
        quantity: qty,
        unitPrice,
        discountPercent,
        taxRatePercent: quote.taxRatePercent,
        promotionCode: money.equals(discountPercent, quote.discountPercent) && quote.promotion ? quote.promotion.code : null,
        notes: line.notes ?? null,
        amounts: lineAmounts({ quantity: qty, unitPrice, discountPercent, taxRatePercent: quote.taxRatePercent }),
      });
    }
    return prepared;
  }

  async simulate(actor: RequestActor, input: { customerId: string; productId: string; quantity: string; date?: string }) {
    const quote = await this.priceFor(prisma, { companyId: actor.companyId, customerId: input.customerId, productId: input.productId, quantity: input.quantity, date: input.date ? dateOnly(input.date) : undefined });
    return { ...quote, quantity: quantity.normalize(input.quantity), amounts: lineAmounts({ quantity: input.quantity, unitPrice: quote.unitPrice, discountPercent: quote.discountPercent, taxRatePercent: quote.taxRatePercent }) };
  }

  // ---------------------------------------------------------------------------
  // Listes de prix
  // ---------------------------------------------------------------------------

  async listPriceLists(actor: RequestActor, query: ListPriceListsQuery) {
    const where: Prisma.PriceListWhereInput = {
      companyId: actor.companyId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.q ? { OR: [{ code: { contains: query.q, mode: "insensitive" } }, { name: { contains: query.q, mode: "insensitive" } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.priceList.findMany({ where, select: priceListSelect, orderBy: { name: "asc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.priceList.count({ where }),
    ]);
    return { data: rows.map(shapePriceList), total };
  }

  async getPriceList(actor: RequestActor, id: string) {
    const row = await prisma.priceList.findFirst({ where: { id, companyId: actor.companyId }, select: priceListSelect });
    if (!row) throw new NotFoundError("Liste de prix");
    return shapePriceList(row);
  }

  private async assertProducts(db: DbClient, companyId: string, items: Array<{ productId: string }>): Promise<void> {
    const ids = [...new Set(items.map((i) => i.productId))];
    if (ids.length === 0) return;
    const count = await db.product.count({ where: { id: { in: ids }, companyId, deletedAt: null } });
    if (count !== ids.length) throw new NotFoundError("Produit");
  }

  async createPriceList(actor: RequestActor, input: CreatePriceListInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const duplicate = await tx.priceList.findFirst({ where: { companyId: actor.companyId, code: input.code }, select: { id: true } });
      if (duplicate) throw new BusinessRuleError(`La liste de prix ${input.code} existe déjà`, "DUPLICATE", { messageKey: "errors.duplicate" });
      await this.assertProducts(tx, actor.companyId, input.items);
      const created = await tx.priceList.create({
        data: {
          companyId: actor.companyId, code: input.code, name: input.name, currency: input.currency, status: input.status,
          items: { create: input.items.map((i) => ({ productId: i.productId, unitPrice: money.normalize(i.unitPrice), minQuantity: quantity.normalize(i.minQuantity) })) },
        },
        select: priceListSelect,
      });
      await recordAudit(tx, auditor, { action: "CREATE", module: "sales", entityType: "price_list", entityId: created.id, summary: `Liste de prix ${created.code} — ${created.name} créée (${created.items.length} ligne(s))`, after: { code: created.code, name: created.name, status: created.status, items: created.items.length } });
      return shapePriceList(created);
    });
  }

  async updatePriceList(actor: RequestActor, id: string, input: UpdatePriceListInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await tx.priceList.findFirst({ where: { id, companyId: actor.companyId }, select: priceListSelect });
      if (!before) throw new NotFoundError("Liste de prix");
      if (input.code && input.code !== before.code) {
        const duplicate = await tx.priceList.findFirst({ where: { companyId: actor.companyId, code: input.code, NOT: { id } }, select: { id: true } });
        if (duplicate) throw new BusinessRuleError(`La liste de prix ${input.code} existe déjà`, "DUPLICATE", { messageKey: "errors.duplicate" });
      }
      if (input.items) {
        await this.assertProducts(tx, actor.companyId, input.items);
        await tx.priceListItem.deleteMany({ where: { priceListId: id } });
      }
      const after = await tx.priceList.update({
        where: { id },
        data: {
          ...(input.code !== undefined ? { code: input.code } : {}),
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.currency !== undefined ? { currency: input.currency } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.items ? { items: { create: input.items.map((i) => ({ productId: i.productId, unitPrice: money.normalize(i.unitPrice), minQuantity: quantity.normalize(i.minQuantity) })) } } : {}),
        },
        select: priceListSelect,
      });
      const flat = (r: PriceListRow) => ({ code: r.code, name: r.name, currency: r.currency, status: r.status, items: r.items.map((i) => `${i.product.code}:${q(i.minQuantity)}:${m(i.unitPrice)}`) });
      await recordAudit(tx, auditor, { action: "UPDATE", module: "sales", entityType: "price_list", entityId: id, summary: `Liste de prix ${after.code} modifiée`, ...diffFields(flat(before), flat(after)) });
      return shapePriceList(after);
    });
  }

  // ---------------------------------------------------------------------------
  // Promotions
  // ---------------------------------------------------------------------------

  async listPromotions(actor: RequestActor, query: ListPromotionsQuery) {
    const on = query.activeOn ? dateOnly(query.activeOn) : null;
    const where: Prisma.PromotionWhereInput = {
      companyId: actor.companyId,
      ...(query.status ? { status: query.status } : {}),
      ...(on ? { startsAt: { lte: on }, endsAt: { gte: on } } : {}),
      ...(query.q ? { OR: [{ code: { contains: query.q, mode: "insensitive" } }, { name: { contains: query.q, mode: "insensitive" } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.promotion.findMany({ where, select: promotionSelect, orderBy: [{ endsAt: "desc" }, { name: "asc" }], skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.promotion.count({ where }),
    ]);
    return { data: rows.map(shapePromotion), total };
  }

  private async assertPromotionTargets(db: DbClient, companyId: string, input: { productId?: string | null; categoryId?: string | null }): Promise<void> {
    if (input.productId && !(await db.product.findFirst({ where: { id: input.productId, companyId, deletedAt: null }, select: { id: true } }))) throw new NotFoundError("Produit");
    if (input.categoryId && !(await db.productCategory.findFirst({ where: { id: input.categoryId, companyId }, select: { id: true } }))) throw new NotFoundError("Catégorie");
  }

  async createPromotion(actor: RequestActor, input: CreatePromotionInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const duplicate = await tx.promotion.findFirst({ where: { companyId: actor.companyId, code: input.code }, select: { id: true } });
      if (duplicate) throw new BusinessRuleError(`La promotion ${input.code} existe déjà`, "DUPLICATE", { messageKey: "errors.duplicate" });
      await this.assertPromotionTargets(tx, actor.companyId, input);
      const created = await tx.promotion.create({
        data: {
          companyId: actor.companyId, code: input.code, name: input.name, discountType: input.discountType, value: money.normalize(input.value),
          productId: input.productId ?? null, categoryId: input.categoryId ?? null, customerType: input.customerType ?? null, minQuantity: quantity.normalize(input.minQuantity),
          startsAt: dateOnly(input.startsAt), endsAt: dateOnly(input.endsAt), status: input.status,
        },
        select: promotionSelect,
      });
      const shaped = shapePromotion(created);
      await recordAudit(tx, auditor, { action: "CREATE", module: "sales", entityType: "promotion", entityId: created.id, summary: `Promotion ${created.code} — ${created.name} créée (${shaped.value}${created.discountType === "PERCENT" ? " %" : ""}, du ${shaped.startsAt} au ${shaped.endsAt})`, after: shaped });
      return shaped;
    });
  }

  async updatePromotion(actor: RequestActor, id: string, input: UpdatePromotionInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await tx.promotion.findFirst({ where: { id, companyId: actor.companyId }, select: promotionSelect });
      if (!before) throw new NotFoundError("Promotion");
      await this.assertPromotionTargets(tx, actor.companyId, input);
      const after = await tx.promotion.update({
        where: { id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.discountType !== undefined ? { discountType: input.discountType } : {}),
          ...(input.value !== undefined ? { value: money.normalize(input.value) } : {}),
          ...(input.productId !== undefined ? { productId: input.productId } : {}),
          ...(input.categoryId !== undefined ? { categoryId: input.categoryId } : {}),
          ...(input.customerType !== undefined ? { customerType: input.customerType } : {}),
          ...(input.minQuantity !== undefined ? { minQuantity: quantity.normalize(input.minQuantity) } : {}),
          ...(input.startsAt !== undefined ? { startsAt: dateOnly(input.startsAt) } : {}),
          ...(input.endsAt !== undefined ? { endsAt: dateOnly(input.endsAt) } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
        },
        select: promotionSelect,
      });
      const shapedBefore = shapePromotion(before);
      const shapedAfter = shapePromotion(after);
      await recordAudit(tx, auditor, { action: "UPDATE", module: "sales", entityType: "promotion", entityId: id, summary: `Promotion ${after.code} modifiée`, ...diffFields(shapedBefore as unknown as Record<string, unknown>, shapedAfter as unknown as Record<string, unknown>) });
      return shapedAfter;
    });
  }
}
