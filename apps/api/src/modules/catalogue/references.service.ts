import { Injectable } from "@nestjs/common";
import type {
  CreateBrandInput,
  CreateCategoryInput,
  CreateManufacturerInput,
  CreateTaxRateInput,
  CreateUnitInput,
  ListBrandsQuery,
  ListCategoriesQuery,
  ListManufacturersQuery,
  UpdateBrandInput,
  UpdateCategoryInput,
  UpdateManufacturerInput,
  UpdateTaxRateInput,
  UpdateUnitInput,
} from "@medpharma/shared";
import { diffFields, recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient } from "../../core/db.js";
import { BusinessRuleError, NotFoundError } from "../../core/errors.js";
import type { Prisma } from "../../generated/prisma/client.js";

/**
 * Les référentiels du catalogue : catégories (arbre), marques, fabricants,
 * unités et taux de taxe. Un référentiel encore utilisé par un produit ne se
 * supprime pas — il se désactive.
 */

const inUse = (what: string) =>
  new BusinessRuleError(`${what} est encore utilisé(e) par des produits`, "CONFLICT", { messageKey: "errors.relatedInUse" });

const categorySelect = {
  id: true,
  parentId: true,
  code: true,
  name: true,
  nameAr: true,
  description: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  parent: { select: { id: true, name: true } },
  _count: { select: { products: { where: { deletedAt: null } }, children: { where: { deletedAt: null } } } },
} as const;

type CategoryRow = Prisma.ProductCategoryGetPayload<{ select: typeof categorySelect }>;

function shapeCategory(row: CategoryRow) {
  const { _count, ...rest } = row;
  return { ...rest, productCount: _count.products, childCount: _count.children };
}

const brandSelect = {
  id: true,
  code: true,
  name: true,
  nameAr: true,
  manufacturerId: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  manufacturer: { select: { id: true, name: true } },
  _count: { select: { products: { where: { deletedAt: null } } } },
} as const;

type BrandRow = Prisma.BrandGetPayload<{ select: typeof brandSelect }>;

function shapeBrand(row: BrandRow) {
  const { _count, ...rest } = row;
  return { ...rest, productCount: _count.products };
}

const manufacturerSelect = {
  id: true,
  code: true,
  name: true,
  nameAr: true,
  country: true,
  address: true,
  phone: true,
  email: true,
  website: true,
  licenseNumber: true,
  notes: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { products: { where: { deletedAt: null } }, brands: { where: { deletedAt: null } } } },
} as const;

type ManufacturerRow = Prisma.ManufacturerGetPayload<{ select: typeof manufacturerSelect }>;

function shapeManufacturer(row: ManufacturerRow) {
  const { _count, ...rest } = row;
  return { ...rest, productCount: _count.products, brandCount: _count.brands };
}

const unitSelect = { id: true, code: true, name: true, nameAr: true, symbol: true, createdAt: true, updatedAt: true, _count: { select: { products: { where: { deletedAt: null } } } } } as const;
type UnitRow = Prisma.UnitGetPayload<{ select: typeof unitSelect }>;
function shapeUnit(row: UnitRow) {
  const { _count, ...rest } = row;
  return { ...rest, productCount: _count.products };
}

const taxRateSelect = { id: true, code: true, name: true, ratePercent: true, isDefault: true, status: true, createdAt: true, updatedAt: true, _count: { select: { products: { where: { deletedAt: null } } } } } as const;
type TaxRateRow = Prisma.TaxRateGetPayload<{ select: typeof taxRateSelect }>;
function shapeTaxRate(row: TaxRateRow) {
  const { _count, ...rest } = row;
  return { ...rest, ratePercent: row.ratePercent.toFixed(2), productCount: _count.products };
}

/** Ne garde que les clés définies : un PATCH ne touche pas ce qu'il ne nomme pas. */
function defined<T extends object>(input: T): Partial<T> {
  return Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) as Partial<T>;
}

@Injectable()
export class ReferencesService {
  // --- Catégories ------------------------------------------------------------

  async listCategories(actor: RequestActor, query: ListCategoriesQuery) {
    const rows = await prisma.productCategory.findMany({
      where: {
        companyId: actor.companyId,
        deletedAt: null,
        ...(query.status ? { status: query.status } : {}),
        ...(query.q ? { OR: [{ name: { contains: query.q, mode: "insensitive" } }, { nameAr: { contains: query.q, mode: "insensitive" } }, { code: { contains: query.q, mode: "insensitive" } }] } : {}),
      },
      select: categorySelect,
      orderBy: [{ name: "asc" }],
    });
    return rows.map(shapeCategory);
  }

  async getCategory(actor: RequestActor, id: string) {
    const row = await prisma.productCategory.findFirst({ where: { id, companyId: actor.companyId, deletedAt: null }, select: categorySelect });
    if (!row) throw new NotFoundError("Catégorie");
    return shapeCategory(row);
  }

  /**
   * Une catégorie ne peut pas descendre d'elle-même : on remonte la chaîne des
   * parents depuis le parent proposé ; si elle repasse par la catégorie
   * modifiée, le rattachement fermerait une boucle.
   */
  private async assertParent(db: DbClient, actor: RequestActor, parentId: string, selfId?: string): Promise<void> {
    let current: string | null = parentId;
    const seen = new Set<string>();
    while (current) {
      if (current === selfId || seen.has(current)) {
        throw new BusinessRuleError("Une catégorie ne peut pas être sa propre ancêtre", "BUSINESS_RULE", { messageKey: "catalogue.errors.categoryCycle" });
      }
      seen.add(current);
      const parent: { parentId: string | null } | null = await db.productCategory.findFirst({ where: { id: current, companyId: actor.companyId, deletedAt: null }, select: { parentId: true } });
      if (!parent) throw new NotFoundError("Catégorie parente");
      current = parent.parentId;
    }
  }

  async createCategory(actor: RequestActor, input: CreateCategoryInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      if (input.parentId) await this.assertParent(tx, actor, input.parentId);
      const created = await tx.productCategory.create({
        data: { companyId: actor.companyId, code: input.code, name: input.name, nameAr: input.nameAr ?? null, description: input.description ?? null, parentId: input.parentId ?? null, status: input.status },
        select: categorySelect,
      });
      await recordAudit(tx, auditor, {
        action: "CREATE",
        module: "categories",
        entityType: "product_category",
        entityId: created.id,
        summary: `Catégorie créée : ${created.code} — ${created.name}`,
        after: { code: created.code, name: created.name, parentId: created.parentId, status: created.status },
      });
      return shapeCategory(created);
    });
  }

  async updateCategory(actor: RequestActor, id: string, input: UpdateCategoryInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await tx.productCategory.findFirst({ where: { id, companyId: actor.companyId, deletedAt: null }, select: categorySelect });
      if (!before) throw new NotFoundError("Catégorie");
      if (input.parentId) await this.assertParent(tx, actor, input.parentId, id);
      const after = await tx.productCategory.update({ where: { id }, data: defined(input), select: categorySelect });
      const flat = (c: CategoryRow) => ({ code: c.code, name: c.name, nameAr: c.nameAr, description: c.description, parentId: c.parentId, status: c.status });
      await recordAudit(tx, auditor, {
        action: "UPDATE",
        module: "categories",
        entityType: "product_category",
        entityId: id,
        summary: `Catégorie modifiée : ${after.code} — ${after.name}`,
        ...diffFields(flat(before), flat(after)),
      });
      return shapeCategory(after);
    });
  }

  async removeCategory(actor: RequestActor, id: string, auditor: AuditActor): Promise<void> {
    await transaction(async (tx) => {
      const category = await tx.productCategory.findFirst({ where: { id, companyId: actor.companyId, deletedAt: null }, select: categorySelect });
      if (!category) throw new NotFoundError("Catégorie");
      if (category._count.products > 0 || category._count.children > 0) throw inUse("Cette catégorie");
      await tx.productCategory.update({ where: { id }, data: { deletedAt: new Date(), status: "INACTIVE" } });
      await recordAudit(tx, auditor, { action: "DELETE", module: "categories", entityType: "product_category", entityId: id, summary: `Catégorie archivée : ${category.code} — ${category.name}` });
    });
  }

  // --- Marques ---------------------------------------------------------------

  async listBrands(actor: RequestActor, query: ListBrandsQuery) {
    const where: Prisma.BrandWhereInput = {
      companyId: actor.companyId,
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.manufacturerId ? { manufacturerId: query.manufacturerId } : {}),
      ...(query.q ? { OR: [{ name: { contains: query.q, mode: "insensitive" } }, { nameAr: { contains: query.q, mode: "insensitive" } }, { code: { contains: query.q, mode: "insensitive" } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.brand.findMany({ where, select: brandSelect, orderBy: { name: "asc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.brand.count({ where }),
    ]);
    return { data: rows.map(shapeBrand), total };
  }

  async getBrand(actor: RequestActor, id: string) {
    const row = await prisma.brand.findFirst({ where: { id, companyId: actor.companyId, deletedAt: null }, select: brandSelect });
    if (!row) throw new NotFoundError("Marque");
    return shapeBrand(row);
  }

  private async assertManufacturer(db: DbClient, actor: RequestActor, manufacturerId: string): Promise<void> {
    const found = await db.manufacturer.findFirst({ where: { id: manufacturerId, companyId: actor.companyId, deletedAt: null }, select: { id: true } });
    if (!found) throw new NotFoundError("Fabricant");
  }

  async createBrand(actor: RequestActor, input: CreateBrandInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      if (input.manufacturerId) await this.assertManufacturer(tx, actor, input.manufacturerId);
      const created = await tx.brand.create({
        data: { companyId: actor.companyId, code: input.code, name: input.name, nameAr: input.nameAr ?? null, manufacturerId: input.manufacturerId ?? null, status: input.status },
        select: brandSelect,
      });
      await recordAudit(tx, auditor, {
        action: "CREATE",
        module: "brands",
        entityType: "brand",
        entityId: created.id,
        summary: `Marque créée : ${created.code} — ${created.name}`,
        after: { code: created.code, name: created.name, manufacturerId: created.manufacturerId, status: created.status },
      });
      return shapeBrand(created);
    });
  }

  async updateBrand(actor: RequestActor, id: string, input: UpdateBrandInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await tx.brand.findFirst({ where: { id, companyId: actor.companyId, deletedAt: null }, select: brandSelect });
      if (!before) throw new NotFoundError("Marque");
      if (input.manufacturerId) await this.assertManufacturer(tx, actor, input.manufacturerId);
      const after = await tx.brand.update({ where: { id }, data: defined(input), select: brandSelect });
      const flat = (b: BrandRow) => ({ code: b.code, name: b.name, nameAr: b.nameAr, manufacturerId: b.manufacturerId, status: b.status });
      await recordAudit(tx, auditor, { action: "UPDATE", module: "brands", entityType: "brand", entityId: id, summary: `Marque modifiée : ${after.code} — ${after.name}`, ...diffFields(flat(before), flat(after)) });
      return shapeBrand(after);
    });
  }

  async removeBrand(actor: RequestActor, id: string, auditor: AuditActor): Promise<void> {
    await transaction(async (tx) => {
      const brand = await tx.brand.findFirst({ where: { id, companyId: actor.companyId, deletedAt: null }, select: brandSelect });
      if (!brand) throw new NotFoundError("Marque");
      if (brand._count.products > 0) throw inUse("Cette marque");
      await tx.brand.update({ where: { id }, data: { deletedAt: new Date(), status: "INACTIVE" } });
      await recordAudit(tx, auditor, { action: "DELETE", module: "brands", entityType: "brand", entityId: id, summary: `Marque archivée : ${brand.code} — ${brand.name}` });
    });
  }

  // --- Fabricants ------------------------------------------------------------

  async listManufacturers(actor: RequestActor, query: ListManufacturersQuery) {
    const where: Prisma.ManufacturerWhereInput = {
      companyId: actor.companyId,
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.country ? { country: { contains: query.country, mode: "insensitive" } } : {}),
      ...(query.q
        ? { OR: [{ name: { contains: query.q, mode: "insensitive" } }, { nameAr: { contains: query.q, mode: "insensitive" } }, { code: { contains: query.q, mode: "insensitive" } }, { country: { contains: query.q, mode: "insensitive" } }] }
        : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.manufacturer.findMany({ where, select: manufacturerSelect, orderBy: { name: "asc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.manufacturer.count({ where }),
    ]);
    return { data: rows.map(shapeManufacturer), total };
  }

  async getManufacturer(actor: RequestActor, id: string) {
    const row = await prisma.manufacturer.findFirst({ where: { id, companyId: actor.companyId, deletedAt: null }, select: manufacturerSelect });
    if (!row) throw new NotFoundError("Fabricant");
    return shapeManufacturer(row);
  }

  async createManufacturer(actor: RequestActor, input: CreateManufacturerInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const created = await tx.manufacturer.create({
        data: {
          companyId: actor.companyId,
          code: input.code,
          name: input.name,
          nameAr: input.nameAr ?? null,
          country: input.country ?? null,
          address: input.address ?? null,
          phone: input.phone ?? null,
          email: input.email ?? null,
          website: input.website ?? null,
          licenseNumber: input.licenseNumber ?? null,
          notes: input.notes ?? null,
          status: input.status,
        },
        select: manufacturerSelect,
      });
      await recordAudit(tx, auditor, {
        action: "CREATE",
        module: "manufacturers",
        entityType: "manufacturer",
        entityId: created.id,
        summary: `Fabricant créé : ${created.code} — ${created.name}`,
        after: { code: created.code, name: created.name, country: created.country, licenseNumber: created.licenseNumber, status: created.status },
      });
      return shapeManufacturer(created);
    });
  }

  async updateManufacturer(actor: RequestActor, id: string, input: UpdateManufacturerInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await tx.manufacturer.findFirst({ where: { id, companyId: actor.companyId, deletedAt: null }, select: manufacturerSelect });
      if (!before) throw new NotFoundError("Fabricant");
      const after = await tx.manufacturer.update({ where: { id }, data: defined(input), select: manufacturerSelect });
      const flat = ({ _count: _c, id: _i, createdAt: _cr, updatedAt: _u, ...rest }: ManufacturerRow) => rest;
      await recordAudit(tx, auditor, {
        action: "UPDATE",
        module: "manufacturers",
        entityType: "manufacturer",
        entityId: id,
        summary: `Fabricant modifié : ${after.code} — ${after.name}`,
        ...diffFields(flat(before), flat(after)),
      });
      return shapeManufacturer(after);
    });
  }

  async removeManufacturer(actor: RequestActor, id: string, auditor: AuditActor): Promise<void> {
    await transaction(async (tx) => {
      const manufacturer = await tx.manufacturer.findFirst({ where: { id, companyId: actor.companyId, deletedAt: null }, select: manufacturerSelect });
      if (!manufacturer) throw new NotFoundError("Fabricant");
      if (manufacturer._count.products > 0 || manufacturer._count.brands > 0) throw inUse("Ce fabricant");
      await tx.manufacturer.update({ where: { id }, data: { deletedAt: new Date(), status: "INACTIVE" } });
      await recordAudit(tx, auditor, { action: "DELETE", module: "manufacturers", entityType: "manufacturer", entityId: id, summary: `Fabricant archivé : ${manufacturer.code} — ${manufacturer.name}` });
    });
  }

  // --- Unités ----------------------------------------------------------------

  async listUnits(actor: RequestActor) {
    const rows = await prisma.unit.findMany({ where: { companyId: actor.companyId }, select: unitSelect, orderBy: { name: "asc" } });
    return rows.map(shapeUnit);
  }

  async createUnit(actor: RequestActor, input: CreateUnitInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const created = await tx.unit.create({ data: { companyId: actor.companyId, code: input.code, name: input.name, nameAr: input.nameAr ?? null, symbol: input.symbol ?? null }, select: unitSelect });
      await recordAudit(tx, auditor, { action: "CREATE", module: "settings", entityType: "unit", entityId: created.id, summary: `Unité créée : ${created.code} — ${created.name}`, after: { code: created.code, name: created.name, symbol: created.symbol } });
      return shapeUnit(created);
    });
  }

  async updateUnit(actor: RequestActor, id: string, input: UpdateUnitInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await tx.unit.findFirst({ where: { id, companyId: actor.companyId }, select: unitSelect });
      if (!before) throw new NotFoundError("Unité");
      const after = await tx.unit.update({ where: { id }, data: defined(input), select: unitSelect });
      const flat = (u: UnitRow) => ({ code: u.code, name: u.name, nameAr: u.nameAr, symbol: u.symbol });
      await recordAudit(tx, auditor, { action: "UPDATE", module: "settings", entityType: "unit", entityId: id, summary: `Unité modifiée : ${after.code} — ${after.name}`, ...diffFields(flat(before), flat(after)) });
      return shapeUnit(after);
    });
  }

  async removeUnit(actor: RequestActor, id: string, auditor: AuditActor): Promise<void> {
    await transaction(async (tx) => {
      const unit = await tx.unit.findFirst({ where: { id, companyId: actor.companyId }, select: unitSelect });
      if (!unit) throw new NotFoundError("Unité");
      if (unit._count.products > 0) throw inUse("Cette unité");
      await tx.unit.delete({ where: { id } });
      await recordAudit(tx, auditor, { action: "DELETE", module: "settings", entityType: "unit", entityId: id, summary: `Unité supprimée : ${unit.code} — ${unit.name}` });
    });
  }

  // --- Taux de taxe ----------------------------------------------------------

  async listTaxRates(actor: RequestActor) {
    const rows = await prisma.taxRate.findMany({ where: { companyId: actor.companyId }, select: taxRateSelect, orderBy: [{ isDefault: "desc" }, { name: "asc" }] });
    return rows.map(shapeTaxRate);
  }

  /** Un seul taux par défaut : en désigner un retire la marque aux autres, dans la même transaction. */
  async createTaxRate(actor: RequestActor, input: CreateTaxRateInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      if (input.isDefault) await tx.taxRate.updateMany({ where: { companyId: actor.companyId, isDefault: true }, data: { isDefault: false } });
      const created = await tx.taxRate.create({
        data: { companyId: actor.companyId, code: input.code, name: input.name, ratePercent: input.ratePercent, isDefault: input.isDefault, status: input.status },
        select: taxRateSelect,
      });
      await recordAudit(tx, auditor, {
        action: "CREATE",
        module: "settings",
        entityType: "tax_rate",
        entityId: created.id,
        summary: `Taux de taxe créé : ${created.name} (${created.ratePercent.toFixed(2)} %)`,
        after: { code: created.code, name: created.name, ratePercent: created.ratePercent.toFixed(2), isDefault: created.isDefault, status: created.status },
      });
      return shapeTaxRate(created);
    });
  }

  async updateTaxRate(actor: RequestActor, id: string, input: UpdateTaxRateInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await tx.taxRate.findFirst({ where: { id, companyId: actor.companyId }, select: taxRateSelect });
      if (!before) throw new NotFoundError("Taux de taxe");
      if (input.isDefault === false && before.isDefault) {
        throw new BusinessRuleError("Désignez un autre taux par défaut avant de retirer celui-ci", "BUSINESS_RULE", { messageKey: "catalogue.errors.defaultTaxRequired" });
      }
      if (input.isDefault) await tx.taxRate.updateMany({ where: { companyId: actor.companyId, isDefault: true, id: { not: id } }, data: { isDefault: false } });
      const after = await tx.taxRate.update({ where: { id }, data: defined(input), select: taxRateSelect });
      const flat = (r: TaxRateRow) => ({ code: r.code, name: r.name, ratePercent: r.ratePercent.toFixed(2), isDefault: r.isDefault, status: r.status });
      await recordAudit(tx, auditor, { action: "UPDATE", module: "settings", entityType: "tax_rate", entityId: id, summary: `Taux de taxe modifié : ${after.name}`, ...diffFields(flat(before), flat(after)) });
      return shapeTaxRate(after);
    });
  }

  async removeTaxRate(actor: RequestActor, id: string, auditor: AuditActor): Promise<void> {
    await transaction(async (tx) => {
      const rate = await tx.taxRate.findFirst({ where: { id, companyId: actor.companyId }, select: taxRateSelect });
      if (!rate) throw new NotFoundError("Taux de taxe");
      if (rate._count.products > 0) throw inUse("Ce taux de taxe");
      if (rate.isDefault) throw new BusinessRuleError("Le taux par défaut ne peut pas être supprimé", "BUSINESS_RULE", { messageKey: "catalogue.errors.defaultTaxRequired" });
      await tx.taxRate.delete({ where: { id } });
      await recordAudit(tx, auditor, { action: "DELETE", module: "settings", entityType: "tax_rate", entityId: id, summary: `Taux de taxe supprimé : ${rate.name}` });
    });
  }
}
