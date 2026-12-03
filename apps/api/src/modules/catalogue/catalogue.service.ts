import { Injectable } from "@nestjs/common";
import type { CreateProductInput, ExportProductsQuery, ListProductsQuery, SetProductStatusInput, UpdateProductInput } from "@technova/shared";
import ExcelJS from "exceljs";
import { diffFields, recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient } from "../../core/db.js";
import { exportTablePdf } from "../../core/pdf/export-pdf.js";
import { BusinessRuleError, NotFoundError } from "../../core/errors.js";
import { assertWithinLimit } from "../../core/license.js";
import { nextDocumentNumber } from "../../core/numbering.js";
import type { Prisma } from "../../generated/prisma/client.js";

/**
 * Produits de pharmacie. Le code est alloué par la numérotation de la pharmacie
 * (PRD-2026-000001) et n'est jamais saisi ; le code-barres, la référence interne
 * et les codes-barres secondaires sont uniques parmi les produits vivants.
 */

const productSelect = {
  id: true,
  code: true,
  internalCode: true,
  barcode: true,
  alternateBarcodes: true,
  name: true,
  genericName: true,
  activeIngredient: true,
  brandId: true,
  categoryId: true,
  subcategoryId: true,
  manufacturerId: true,
  unitId: true,
  taxRateId: true,
  productType: true,
  form: true,
  dosage: true,
  packaging: true,
  packSize: true,
  requiresPrescription: true,
  isControlled: true,
  registrationNumber: true,
  purchasePrice: true,
  salePrice: true,
  maxDiscountPercent: true,
  minStock: true,
  maxStock: true,
  reorderPoint: true,
  storageCondition: true,
  storageTempMin: true,
  storageTempMax: true,
  storageNotes: true,
  requiresBatch: true,
  description: true,
  imageUrl: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  brand: { select: { id: true, code: true, name: true } },
  category: { select: { id: true, code: true, name: true } },
  subcategory: { select: { id: true, code: true, name: true } },
  manufacturer: { select: { id: true, code: true, name: true } },
  unit: { select: { id: true, code: true, name: true, symbol: true } },
  taxRate: { select: { id: true, code: true, name: true, ratePercent: true } },
} as const;

type ProductRow = Prisma.ProductGetPayload<{ select: typeof productSelect }>;

/** Les décimaux sortent en chaînes à échelle fixe (2 pour l'argent, 3 pour les quantités) : le client ne reçoit jamais un flottant. */
export function shapeProduct(row: ProductRow) {
  return {
    ...row,
    packSize: row.packSize.toFixed(3),
    purchasePrice: row.purchasePrice.toFixed(2),
    salePrice: row.salePrice.toFixed(2),
    maxDiscountPercent: row.maxDiscountPercent.toFixed(2),
    minStock: row.minStock.toFixed(3),
    maxStock: row.maxStock.toFixed(3),
    reorderPoint: row.reorderPoint.toFixed(3),
    storageTempMin: row.storageTempMin?.toFixed(1) ?? null,
    storageTempMax: row.storageTempMax?.toFixed(1) ?? null,
    taxRate: row.taxRate ? { ...row.taxRate, ratePercent: row.taxRate.ratePercent.toFixed(2) } : null,
  };
}
export type ProductView = ReturnType<typeof shapeProduct>;

/** Les champs qu'un diff d'audit compare — tout ce qui se modifie par le formulaire. */
function auditable(p: ProductRow): Record<string, unknown> {
  const shaped = shapeProduct(p);
  const { id: _id, code: _code, createdAt: _c, updatedAt: _u, brand: _b, category: _cat, subcategory: _sub, manufacturer: _m, unit: _un, taxRate: _t, imageUrl: _i, ...rest } = shaped;
  return rest;
}

const SORT_COLUMNS: Record<ListProductsQuery["sort"], Prisma.ProductOrderByWithRelationInput> = {
  name: { name: "asc" },
  code: { code: "asc" },
  salePrice: { salePrice: "asc" },
  purchasePrice: { purchasePrice: "asc" },
  createdAt: { createdAt: "asc" },
  updatedAt: { updatedAt: "asc" },
};

const yesNo = (value: boolean) => (value ? "Oui" : "Non");

const EXPORT_COLUMNS: Array<{ header: string; key: string; width: number; value: (p: ProductView) => string | number | boolean | null }> = [
  { header: "Code", key: "code", width: 20, value: (p) => p.code },
  { header: "Référence interne", key: "internalCode", width: 16, value: (p) => p.internalCode },
  { header: "Code-barres", key: "barcode", width: 18, value: (p) => p.barcode },
  { header: "Nom", key: "name", width: 36, value: (p) => p.name },
  { header: "DCI", key: "genericName", width: 30, value: (p) => p.genericName },
  { header: "Principe actif", key: "activeIngredient", width: 26, value: (p) => p.activeIngredient },
  { header: "Type", key: "productType", width: 14, value: (p) => p.productType },
  { header: "Catégorie", key: "category", width: 22, value: (p) => p.category?.name ?? null },
  { header: "Sous-catégorie", key: "subcategory", width: 22, value: (p) => p.subcategory?.name ?? null },
  { header: "Marque", key: "brand", width: 20, value: (p) => p.brand?.name ?? null },
  { header: "Fabricant", key: "manufacturer", width: 24, value: (p) => p.manufacturer?.name ?? null },
  { header: "Unité", key: "unit", width: 12, value: (p) => p.unit?.name ?? null },
  { header: "Forme", key: "form", width: 14, value: (p) => p.form },
  { header: "Dosage", key: "dosage", width: 12, value: (p) => p.dosage },
  { header: "Conditionnement", key: "packaging", width: 18, value: (p) => p.packaging },
  { header: "Unités par conditionnement", key: "packSize", width: 12, value: (p) => p.packSize },
  { header: "Ordonnance obligatoire", key: "requiresPrescription", width: 12, value: (p) => yesNo(p.requiresPrescription) },
  { header: "Prix d'achat", key: "purchasePrice", width: 14, value: (p) => p.purchasePrice },
  { header: "Prix de vente", key: "salePrice", width: 14, value: (p) => p.salePrice },
  { header: "Remise max. (%)", key: "maxDiscountPercent", width: 10, value: (p) => p.maxDiscountPercent },
  { header: "Taxe", key: "taxRate", width: 14, value: (p) => (p.taxRate ? `${p.taxRate.name} (${p.taxRate.ratePercent} %)` : null) },
  { header: "Stock minimal", key: "minStock", width: 12, value: (p) => p.minStock },
  { header: "Stock maximal", key: "maxStock", width: 12, value: (p) => p.maxStock },
  { header: "Seuil de réapprovisionnement", key: "reorderPoint", width: 14, value: (p) => p.reorderPoint },
  { header: "N° d'AMM", key: "registrationNumber", width: 20, value: (p) => p.registrationNumber },
  { header: "Conservation", key: "storageCondition", width: 14, value: (p) => p.storageCondition },
  { header: "Temp. min (°C)", key: "storageTempMin", width: 10, value: (p) => p.storageTempMin },
  { header: "Temp. max (°C)", key: "storageTempMax", width: 10, value: (p) => p.storageTempMax },
  { header: "Suivi par lot", key: "requiresBatch", width: 10, value: (p) => yesNo(p.requiresBatch) },
  { header: "Produit contrôlé", key: "isControlled", width: 10, value: (p) => yesNo(p.isControlled) },
  { header: "Statut", key: "status", width: 10, value: (p) => p.status },
];

function csvCell(value: string | number | boolean | null): string {
  if (value === null || value === undefined) return "";
  const text = String(value);
  return /[";\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

@Injectable()
export class CatalogueService {
  private whereFor(actor: RequestActor, query: Omit<ListProductsQuery, "page" | "pageSize" | "sort" | "order">): Prisma.ProductWhereInput {
    return {
      tenantId: actor.tenantId,
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.categoryId ? { OR: [{ categoryId: query.categoryId }, { subcategoryId: query.categoryId }] } : {}),
      ...(query.requiresPrescription ? { requiresPrescription: query.requiresPrescription === "true" } : {}),
      ...(query.brandId ? { brandId: query.brandId } : {}),
      ...(query.manufacturerId ? { manufacturerId: query.manufacturerId } : {}),
      ...(query.productType ? { productType: query.productType } : {}),
      ...(query.storageCondition ? { storageCondition: query.storageCondition } : {}),
      ...(query.q
        ? {
            AND: [
              {
                OR: [
                  { name: { contains: query.q, mode: "insensitive" } },
                  { genericName: { contains: query.q, mode: "insensitive" } },
                  { activeIngredient: { contains: query.q, mode: "insensitive" } },
                  { code: { contains: query.q, mode: "insensitive" } },
                  { internalCode: { contains: query.q, mode: "insensitive" } },
                  { barcode: { contains: query.q, mode: "insensitive" } },
                  { alternateBarcodes: { has: query.q } },
                ],
              },
            ],
          }
        : {}),
    };
  }

  private orderFor(query: Pick<ListProductsQuery, "sort" | "order">): Prisma.ProductOrderByWithRelationInput[] {
    const column = SORT_COLUMNS[query.sort];
    const [key] = Object.keys(column) as Array<keyof Prisma.ProductOrderByWithRelationInput>;
    return [{ [key as string]: query.order } as Prisma.ProductOrderByWithRelationInput, { id: "asc" }];
  }

  async list(actor: RequestActor, query: ListProductsQuery) {
    const where = this.whereFor(actor, query);
    const [rows, total] = await Promise.all([
      prisma.product.findMany({ where, select: productSelect, orderBy: this.orderFor(query), skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.product.count({ where }),
    ]);
    return { data: rows.map(shapeProduct), total };
  }

  async get(actor: RequestActor, id: string): Promise<ProductView> {
    const row = await prisma.product.findFirst({ where: { id, tenantId: actor.tenantId, deletedAt: null }, select: productSelect });
    if (!row) throw new NotFoundError("Produit");
    return shapeProduct(row);
  }

  /** Scan : code-barres principal, code-barres secondaire ou référence interne — le premier qui correspond. */
  async findByBarcode(actor: RequestActor, code: string): Promise<ProductView> {
    const row = await prisma.product.findFirst({
      where: { tenantId: actor.tenantId, deletedAt: null, OR: [{ barcode: code }, { alternateBarcodes: { has: code } }, { internalCode: code }] },
      select: productSelect,
      orderBy: [{ status: "asc" }, { createdAt: "asc" }],
    });
    if (!row) throw new NotFoundError("Produit");
    return shapeProduct(row);
  }

  /** Vérifie que chaque référence choisie appartient à la pharmacie et n'est pas archivée. */
  private async assertReferences(
    db: DbClient,
    actor: RequestActor,
    input: { brandId?: string | null; categoryId?: string | null; subcategoryId?: string | null; manufacturerId?: string | null; unitId?: string | null; taxRateId?: string | null },
    current?: { categoryId: string | null },
  ): Promise<void> {
    const tenantId = actor.tenantId;
    if (input.categoryId && !(await db.productCategory.findFirst({ where: { id: input.categoryId, tenantId, deletedAt: null }, select: { id: true } }))) throw new NotFoundError("Catégorie");
    if (input.subcategoryId) {
      const sub = await db.productCategory.findFirst({ where: { id: input.subcategoryId, tenantId, deletedAt: null }, select: { parentId: true } });
      if (!sub) throw new NotFoundError("Sous-catégorie");
      const category = input.categoryId !== undefined ? input.categoryId : (current?.categoryId ?? null);
      if (!sub.parentId || sub.parentId !== category) {
        throw new BusinessRuleError("La sous-catégorie doit appartenir à la catégorie choisie", "VALIDATION_ERROR", {
          messageKey: "catalogue.errors.subcategoryMismatch",
          details: [{ path: "body.subcategoryId", message: "Hors de la catégorie" }],
        });
      }
    }
    if (input.brandId && !(await db.brand.findFirst({ where: { id: input.brandId, tenantId, deletedAt: null }, select: { id: true } }))) throw new NotFoundError("Marque");
    if (input.manufacturerId && !(await db.manufacturer.findFirst({ where: { id: input.manufacturerId, tenantId, deletedAt: null }, select: { id: true } }))) throw new NotFoundError("Fabricant");
    if (input.unitId && !(await db.unit.findFirst({ where: { id: input.unitId, tenantId }, select: { id: true } }))) throw new NotFoundError("Unité");
    if (input.taxRateId && !(await db.taxRate.findFirst({ where: { id: input.taxRateId, tenantId }, select: { id: true } }))) throw new NotFoundError("Taux de taxe");
  }

  /**
   * Un code-barres (principal ou secondaire) ne désigne qu'un seul produit vivant.
   * L'index partiel de la base couvre le code principal ; les secondaires sont
   * vérifiés ici, dans la transaction.
   */
  private async assertBarcodesFree(db: DbClient, actor: RequestActor, codes: string[], excludeId?: string): Promise<void> {
    const unique = [...new Set(codes.filter(Boolean))];
    if (unique.length === 0) return;
    const clash = await db.product.findFirst({
      where: {
        tenantId: actor.tenantId,
        deletedAt: null,
        ...(excludeId ? { id: { not: excludeId } } : {}),
        OR: [{ barcode: { in: unique } }, { alternateBarcodes: { hasSome: unique } }],
      },
      select: { code: true, barcode: true, alternateBarcodes: true },
    });
    if (clash) {
      const taken = unique.find((c) => clash.barcode === c || clash.alternateBarcodes.includes(c)) ?? unique[0]!;
      throw new BusinessRuleError(`Le code-barres ${taken} est déjà utilisé par le produit ${clash.code}`, "DUPLICATE", {
        messageKey: "catalogue.errors.barcodeInUse",
        messageParams: { barcode: taken, product: clash.code },
        details: [{ path: "body.barcode", message: "Déjà utilisé" }],
      });
    }
  }

  async create(actor: RequestActor, input: CreateProductInput, auditor: AuditActor): Promise<ProductView> {
    return transaction(async (tx) => {
      await this.assertReferences(tx, actor, input);
      await this.assertBarcodesFree(tx, actor, [input.barcode ?? "", ...input.alternateBarcodes]);
      await assertWithinLimit(tx, actor.tenantId, "products");
      const code = await nextDocumentNumber(tx, actor.tenantId, "PRODUCT");
      const created = await tx.product.create({
        data: {
          tenantId: actor.tenantId,
          code,
          internalCode: input.internalCode ?? null,
          barcode: input.barcode ?? null,
          alternateBarcodes: input.alternateBarcodes,
          name: input.name,
          genericName: input.genericName ?? null,
          activeIngredient: input.activeIngredient ?? null,
          brandId: input.brandId ?? null,
          categoryId: input.categoryId ?? null,
          subcategoryId: input.subcategoryId ?? null,
          manufacturerId: input.manufacturerId ?? null,
          unitId: input.unitId ?? null,
          taxRateId: input.taxRateId ?? null,
          productType: input.productType,
          form: input.form ?? null,
          dosage: input.dosage ?? null,
          packaging: input.packaging ?? null,
          packSize: input.packSize,
          requiresPrescription: input.requiresPrescription || input.productType === "RX_MEDICINE",
          isControlled: input.isControlled,
          registrationNumber: input.registrationNumber ?? null,
          purchasePrice: input.purchasePrice,
          salePrice: input.salePrice,
          maxDiscountPercent: input.maxDiscountPercent,
          minStock: input.minStock,
          maxStock: input.maxStock,
          reorderPoint: input.reorderPoint,
          storageCondition: input.storageCondition,
          storageTempMin: input.storageTempMin ?? null,
          storageTempMax: input.storageTempMax ?? null,
          storageNotes: input.storageNotes ?? null,
          requiresBatch: input.requiresBatch,
          description: input.description ?? null,
          status: input.status,
          createdById: actor.id,
        },
        select: productSelect,
      });
      await recordAudit(tx, auditor, {
        action: "CREATE",
        module: "products",
        entityType: "product",
        entityId: created.id,
        summary: `Produit créé : ${created.code} — ${created.name}`,
        after: auditable(created),
      });
      return shapeProduct(created);
    });
  }

  async update(actor: RequestActor, id: string, input: UpdateProductInput, auditor: AuditActor): Promise<ProductView> {
    return transaction(async (tx) => {
      const before = await tx.product.findFirst({ where: { id, tenantId: actor.tenantId, deletedAt: null }, select: productSelect });
      if (!before) throw new NotFoundError("Produit");
      await this.assertReferences(tx, actor, input, { categoryId: before.categoryId });
      const nextBarcode = input.barcode !== undefined ? input.barcode : before.barcode;
      const nextAlternates = input.alternateBarcodes ?? before.alternateBarcodes;
      await this.assertBarcodesFree(tx, actor, [nextBarcode ?? "", ...nextAlternates], id);

      const data: Prisma.ProductUncheckedUpdateInput = { updatedById: actor.id };
      for (const [key, value] of Object.entries(input)) {
        if (value !== undefined) (data as Record<string, unknown>)[key] = value;
      }
      // Passer un produit en « sur ordonnance » coche l'ordonnance obligatoire.
      if (input.productType === "RX_MEDICINE") data.requiresPrescription = true;
      // Changer de catégorie sans préciser la sous-catégorie retire l'ancienne.
      if (input.categoryId !== undefined && input.subcategoryId === undefined && input.categoryId !== before.categoryId) data.subcategoryId = null;
      const after = await tx.product.update({ where: { id }, data, select: productSelect });
      await recordAudit(tx, auditor, {
        action: "UPDATE",
        module: "products",
        entityType: "product",
        entityId: id,
        summary: `Produit modifié : ${after.code} — ${after.name}`,
        ...diffFields(auditable(before), auditable(after)),
      });
      // Un changement de prix a sa propre ligne d'audit : c'est ce qu'on recherche d'abord.
      if (!before.salePrice.equals(after.salePrice) || !before.purchasePrice.equals(after.purchasePrice)) {
        await recordAudit(tx, auditor, {
          action: "PRICE_CHANGE",
          module: "products",
          entityType: "product",
          entityId: id,
          summary: `Prix de ${after.code} : vente ${before.salePrice.toFixed(2)} → ${after.salePrice.toFixed(2)}, achat ${before.purchasePrice.toFixed(2)} → ${after.purchasePrice.toFixed(2)}`,
          before: { salePrice: before.salePrice.toFixed(2), purchasePrice: before.purchasePrice.toFixed(2) },
          after: { salePrice: after.salePrice.toFixed(2), purchasePrice: after.purchasePrice.toFixed(2) },
        });
      }
      return shapeProduct(after);
    });
  }

  async setStatus(actor: RequestActor, id: string, input: SetProductStatusInput, auditor: AuditActor): Promise<ProductView> {
    return transaction(async (tx) => {
      const before = await tx.product.findFirst({ where: { id, tenantId: actor.tenantId, deletedAt: null }, select: { id: true, code: true, name: true, status: true } });
      if (!before) throw new NotFoundError("Produit");
      const after = await tx.product.update({ where: { id }, data: { status: input.status, updatedById: actor.id }, select: productSelect });
      await recordAudit(tx, auditor, {
        action: "STATUS_CHANGE",
        module: "products",
        entityType: "product",
        entityId: id,
        summary: `Produit ${before.code} : statut ${before.status} → ${input.status}${input.reason ? ` (${input.reason})` : ""}`,
        before: { status: before.status },
        after: { status: after.status },
      });
      return shapeProduct(after);
    });
  }

  async setImage(actor: RequestActor, id: string, imageUrl: string, auditor: AuditActor): Promise<ProductView> {
    return transaction(async (tx) => {
      const before = await tx.product.findFirst({ where: { id, tenantId: actor.tenantId, deletedAt: null }, select: { id: true, code: true, imageUrl: true } });
      if (!before) throw new NotFoundError("Produit");
      const after = await tx.product.update({ where: { id }, data: { imageUrl, updatedById: actor.id }, select: productSelect });
      await recordAudit(tx, auditor, {
        action: "UPDATE",
        module: "products",
        entityType: "product",
        entityId: id,
        summary: `Image du produit ${before.code} mise à jour`,
        before: { imageUrl: before.imageUrl },
        after: { imageUrl },
      });
      return shapeProduct(after);
    });
  }

  /** Archivage : le produit disparaît des listes mais ses lots et mouvements restent lisibles. */
  async remove(actor: RequestActor, id: string, auditor: AuditActor): Promise<void> {
    await transaction(async (tx) => {
      const product = await tx.product.findFirst({ where: { id, tenantId: actor.tenantId, deletedAt: null }, select: { id: true, code: true, name: true } });
      if (!product) throw new NotFoundError("Produit");
      await tx.product.update({ where: { id }, data: { deletedAt: new Date(), status: "INACTIVE", updatedById: actor.id } });
      await recordAudit(tx, auditor, { action: "DELETE", module: "products", entityType: "product", entityId: id, summary: `Produit archivé : ${product.code} — ${product.name}` });
    });
  }

  async export(actor: RequestActor, query: ExportProductsQuery, auditor: AuditActor): Promise<{ fileName: string; contentType: string; buffer: Buffer }> {
    const rows = await prisma.product.findMany({ where: this.whereFor(actor, query), select: productSelect, orderBy: this.orderFor(query), take: 20_000 });
    const products = rows.map(shapeProduct);
    const stamp = new Date().toISOString().slice(0, 10);

    await transaction((tx) =>
      recordAudit(tx, auditor, { action: "EXPORT", module: "products", entityType: "product", summary: `Export ${query.format.toUpperCase()} de ${products.length} produit(s)` }),
    );

    if (query.format === "pdf") {
      return exportTablePdf(actor, `produits-${stamp}`, {
        title: "Catalogue des produits",
        meta: query.q ? [`Recherche : ${query.q}`] : [],
        columns: [
          { header: "Code", width: 14 }, { header: "Nom", width: 26 }, { header: "DCI", width: 14 }, { header: "Type", width: 10, type: "code" },
          { header: "Catégorie", width: 12 }, { header: "Forme", width: 9 }, { header: "Dosage", width: 8 }, { header: "Condit.", width: 10 },
          { header: "Prix d'achat", width: 10, type: "money" }, { header: "Prix de vente", width: 10, type: "money" }, { header: "Stock min.", width: 7, type: "quantity" }, { header: "Statut", width: 8, type: "code" },
        ],
        rows: products.map((p) => [p.code, p.name, p.genericName, p.productType, p.category?.name, p.form, p.dosage, p.packaging, p.purchasePrice, p.salePrice, p.minStock, p.status]),
      });
    }

    if (query.format === "xlsx") {
      const workbook = new ExcelJS.Workbook();
      workbook.creator = "TECHNOVA PHARMACY";
      const sheet = workbook.addWorksheet("Produits");
      sheet.columns = EXPORT_COLUMNS.map((c) => ({ header: c.header, key: c.key, width: c.width }));
      sheet.getRow(1).font = { bold: true };
      for (const product of products) sheet.addRow(Object.fromEntries(EXPORT_COLUMNS.map((c) => [c.key, c.value(product)])));
      const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
      return { fileName: `produits-${stamp}.xlsx`, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer };
    }

    // CSV avec BOM et point-virgule : ce qu'Excel en français ouvre correctement.
    const lines = [EXPORT_COLUMNS.map((c) => csvCell(c.header)).join(";")];
    for (const product of products) lines.push(EXPORT_COLUMNS.map((c) => csvCell(c.value(product))).join(";"));
    return { fileName: `produits-${stamp}.csv`, contentType: "text/csv; charset=utf-8", buffer: Buffer.from(`\uFEFF${lines.join("\r\n")}\r\n`, "utf8") };
  }
}
