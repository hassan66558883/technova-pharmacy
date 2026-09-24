import { Injectable } from "@nestjs/common";
import {
  DEFAULT_WAREHOUSE_ZONES,
  defaultLocationBarcode,
  generatedLocationCodes,
  money,
  type CreateWarehouseInput,
  type CreateWarehouseLocationInput,
  type CreateWarehouseZoneInput,
  type GenerateLocationsInput,
  type ListWarehouseLocationsQuery,
  type ListWarehousesQuery,
  type SetWarehouseStatusInput,
  type UpdateWarehouseInput,
  type UpdateWarehouseLocationInput,
  type UpdateWarehouseZoneInput,
} from "@technova/shared";
import { diffFields, recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient } from "../../core/db.js";
import { BusinessRuleError, ForbiddenError, NotFoundError } from "../../core/errors.js";
import { assertBranchAccess, branchWhere } from "../../core/branches.js";
import { assertWithinLimit } from "../../core/license.js";
import { hasPermission } from "../../core/permissions.js";

/**
 * Entrepôts, zones et emplacements. Chaque entrepôt appartient à une agence ;
 * une agence a un entrepôt principal (celui où vend sa caisse par défaut).
 *
 * Le service ne touche jamais une quantité : il lit `stock_levels` pour
 * refuser d'archiver ce qui contient encore du stock, et c'est tout. Le stock
 * négatif toléré est une exception de configuration : seul un détenteur de
 * `settings.update` peut l'accorder, et l'audit le note comme tel.
 */

const warehouseSelect = {
  id: true, code: true, name: true, address: true, city: true, phone: true,
  branchId: true, managerId: true, isMain: true, allowNegativeStock: true, status: true, createdAt: true, updatedAt: true,
  manager: { select: { id: true, fullName: true, email: true } },
  branch: { select: { id: true, code: true, name: true } },
  _count: { select: { zones: true, locations: true } },
} as const;

const zoneSelect = {
  id: true, warehouseId: true, code: true, name: true, zoneType: true, tempMin: true, tempMax: true, status: true, createdAt: true, updatedAt: true,
  _count: { select: { locations: true } },
} as const;

const locationSelect = {
  id: true, warehouseId: true, zoneId: true, code: true, aisle: true, rack: true, shelf: true, bin: true, barcode: true, status: true, createdAt: true, updatedAt: true,
  zone: { select: { id: true, code: true, name: true, zoneType: true } },
} as const;

interface StockFigures {
  products: number;
  stockValue: string;
}

function shapeZone<T extends { tempMin: { toString(): string } | null; tempMax: { toString(): string } | null; _count: { locations: number } }>(zone: T) {
  const { _count, tempMin, tempMax, ...rest } = zone;
  return { ...rest, tempMin: tempMin?.toString() ?? null, tempMax: tempMax?.toString() ?? null, locationCount: _count.locations };
}

function shapeWarehouse<T extends { _count: { zones: number; locations: number } }>(warehouse: T, figures: StockFigures) {
  const { _count, ...rest } = warehouse;
  return { ...rest, zoneCount: _count.zones, locationCount: _count.locations, ...figures };
}

@Injectable()
export class WarehousesService {
  /** Produits distincts et valeur du stock (quantité × coût unitaire du lot), par entrepôt. */
  private async stockFigures(warehouseIds: string[]): Promise<Map<string, StockFigures>> {
    const out = new Map<string, StockFigures>(warehouseIds.map((id) => [id, { products: 0, stockValue: money.zero }]));
    if (warehouseIds.length === 0) return out;
    const levels = await prisma.stockLevel.findMany({
      where: { warehouseId: { in: warehouseIds }, quantityOnHand: { gt: 0 } },
      select: { warehouseId: true, productId: true, quantityOnHand: true, batch: { select: { unitCost: true } } },
    });
    const products = new Map<string, Set<string>>();
    for (const level of levels) {
      const figures = out.get(level.warehouseId)!;
      figures.stockValue = money.add(figures.stockValue, money.multiply(level.batch?.unitCost.toString() ?? money.zero, level.quantityOnHand.toString()));
      const set = products.get(level.warehouseId) ?? new Set<string>();
      set.add(level.productId);
      products.set(level.warehouseId, set);
    }
    for (const [id, set] of products) out.get(id)!.products = set.size;
    return out;
  }

  /** Les chiffres de stock de chaque entrepôt. */
  private async decorate<T extends { id: string; _count: { zones: number; locations: number } }>(rows: T[]) {
    const figures = await this.stockFigures(rows.map((r) => r.id));
    return rows.map((row) => shapeWarehouse(row, figures.get(row.id)!));
  }

  private async findWarehouse(db: DbClient, actor: RequestActor, id: string) {
    const warehouse = await db.warehouse.findFirst({ where: { id, tenantId: actor.tenantId, deletedAt: null }, select: warehouseSelect });
    if (!warehouse) throw new NotFoundError("Entrepôt");
    assertBranchAccess(actor, warehouse.branchId);
    return warehouse;
  }

  private async assertReferences(db: DbClient, actor: RequestActor, input: { branchId?: string | null; managerId?: string | null }): Promise<void> {
    if (input.branchId) {
      assertBranchAccess(actor, input.branchId);
      const branch = await db.branch.findFirst({ where: { id: input.branchId, tenantId: actor.tenantId, deletedAt: null }, select: { id: true } });
      if (!branch) throw new NotFoundError("Agence");
    }
    if (input.managerId) {
      const manager = await db.user.findFirst({ where: { id: input.managerId, tenantId: actor.tenantId, deletedAt: null }, select: { id: true } });
      if (!manager) throw new NotFoundError("Responsable");
    }
  }

  private async hasStock(db: DbClient, where: { warehouseId: string; locationId?: string }): Promise<boolean> {
    const level = await db.stockLevel.findFirst({ where: { ...where, quantityOnHand: { gt: 0 } }, select: { id: true } });
    return level !== null;
  }

  // --- Entrepôts -----------------------------------------------------------

  async list(actor: RequestActor, query: ListWarehousesQuery) {
    const where = {
      tenantId: actor.tenantId,
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...branchWhere(actor, query.branchId),
      ...(query.q
        ? { OR: [{ name: { contains: query.q, mode: "insensitive" as const } }, { code: { contains: query.q, mode: "insensitive" as const } }, { city: { contains: query.q, mode: "insensitive" as const } }] }
        : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.warehouse.findMany({ where, select: warehouseSelect, orderBy: [{ isMain: "desc" }, { name: "asc" }], skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.warehouse.count({ where }),
    ]);
    return { data: await this.decorate(rows), total };
  }

  async get(actor: RequestActor, id: string) {
    const warehouse = await this.findWarehouse(prisma, actor, id);
    return (await this.decorate([warehouse]))[0]!;
  }

  async summary(actor: RequestActor, id: string) {
    const warehouse = await this.findWarehouse(prisma, actor, id);
    const [figures, activeLocations, zones] = await Promise.all([
      this.stockFigures([id]),
      prisma.warehouseLocation.count({ where: { warehouseId: id, status: "ACTIVE" } }),
      prisma.warehouseZone.findMany({ where: { warehouseId: id }, select: zoneSelect, orderBy: { code: "asc" } }),
    ]);
    return {
      zones: warehouse._count.zones,
      locations: warehouse._count.locations,
      activeLocations,
      ...figures.get(id)!,
      byZone: zones.map(shapeZone),
    };
  }

  /** Les personnes qu'on peut nommer responsable : les comptes actifs de la pharmacie. */
  async managerCandidates(actor: RequestActor) {
    return prisma.user.findMany({
      where: { tenantId: actor.tenantId, deletedAt: null, status: "ACTIVE" },
      select: { id: true, fullName: true, email: true },
      orderBy: { fullName: "asc" },
    });
  }

  private assertNegativeStockAllowed(actor: RequestActor): void {
    if (!hasPermission(actor.security, "settings.update")) {
      throw new ForbiddenError("Seul un détenteur de settings.update peut tolérer un stock négatif");
    }
  }

  async create(actor: RequestActor, input: CreateWarehouseInput, auditor: AuditActor) {
    if (input.allowNegativeStock) this.assertNegativeStockAllowed(actor);
    return transaction(async (tx) => {
      await this.assertReferences(tx, actor, input);
      // Plusieurs entrepôts dans une même agence : fonctionnalité « stock avancé ».
      const inBranch = await tx.warehouse.count({ where: { tenantId: actor.tenantId, branchId: input.branchId, deletedAt: null } });
      if (inBranch >= 1 && !actor.features.includes("ADVANCED_STOCK")) {
        throw new BusinessRuleError("Votre abonnement ne comprend qu'un entrepôt par agence", "FEATURE_NOT_IN_PLAN", { messageKey: "errors.featureNotInPlan", messageParams: { feature: "ADVANCED_STOCK" } });
      }
      await assertWithinLimit(tx, actor.tenantId, "warehouses");
      const isMain = input.isMain || inBranch === 0;
      if (isMain) await tx.warehouse.updateMany({ where: { tenantId: actor.tenantId, branchId: input.branchId, isMain: true }, data: { isMain: false } });
      const created = await tx.warehouse.create({
        data: {
          tenantId: actor.tenantId,
          code: input.code,
          name: input.name,
          address: input.address ?? null,
          city: input.city ?? null,
          phone: input.phone ?? null,
          branchId: input.branchId,
          managerId: input.managerId ?? null,
          isMain,
          allowNegativeStock: input.allowNegativeStock,
          zones: {
            create: DEFAULT_WAREHOUSE_ZONES.map((zone) => ({
              code: zone.code, name: zone.name, zoneType: zone.zoneType, tempMin: zone.tempMin ?? null, tempMax: zone.tempMax ?? null,
            })),
          },
        },
        select: warehouseSelect,
      });
      await recordAudit(tx, auditor, {
        action: "CREATE",
        module: "warehouses",
        entityType: "warehouse",
        entityId: created.id,
        summary: `Entrepôt créé : ${created.name} (${created.code})`,
        after: { code: created.code, name: created.name, isMain: created.isMain, allowNegativeStock: created.allowNegativeStock, branchId: created.branchId, managerId: created.managerId },
      });
      if (created.allowNegativeStock) {
        await recordAudit(tx, auditor, {
          action: "CONFIG_CHANGE",
          module: "warehouses",
          entityType: "warehouse",
          entityId: created.id,
          summary: `Stock négatif toléré activé dès la création : ${created.code}`,
          before: { allowNegativeStock: false },
          after: { allowNegativeStock: true },
        });
      }
      return (await this.decorate([created]))[0]!;
    });
  }

  async update(actor: RequestActor, id: string, input: UpdateWarehouseInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await this.findWarehouse(tx, actor, id);
      await this.assertReferences(tx, actor, input);
      const negativeChanged = input.allowNegativeStock !== undefined && input.allowNegativeStock !== before.allowNegativeStock;
      if (negativeChanged && input.allowNegativeStock) this.assertNegativeStockAllowed(actor);
      if (input.isMain === false && before.isMain) {
        throw new BusinessRuleError("L'entrepôt principal ne peut pas perdre ce rôle : désignez-en un autre", "BUSINESS_RULE", { messageKey: "errors.mainWarehouseRequired" });
      }
      const branchId = input.branchId ?? before.branchId;
      if (input.branchId && input.branchId !== before.branchId && (await this.hasStock(tx, { warehouseId: id }))) {
        throw new BusinessRuleError("Un entrepôt qui contient du stock ne change pas d'agence : transférez d'abord son stock", "BUSINESS_RULE", { messageKey: "errors.warehouseHasStock" });
      }
      if (input.branchId && input.branchId !== before.branchId && before.isMain) {
        throw new BusinessRuleError("L'entrepôt principal d'une agence ne peut pas la quitter : désignez-en un autre d'abord", "BUSINESS_RULE", { messageKey: "errors.mainWarehouseRequired" });
      }
      if (input.isMain) await tx.warehouse.updateMany({ where: { tenantId: actor.tenantId, branchId, isMain: true, NOT: { id } }, data: { isMain: false } });

      const { allowNegativeStock, ...rest } = input;
      const after = await tx.warehouse.update({
        where: { id },
        data: { ...rest, ...(negativeChanged ? { allowNegativeStock } : {}) },
        select: warehouseSelect,
      });

      const flat = (w: typeof before) => ({
        code: w.code, name: w.name, address: w.address, city: w.city, phone: w.phone, branchId: w.branchId, managerId: w.managerId, isMain: w.isMain,
      });
      const diff = diffFields(flat(before), flat(after));
      if (diff) {
        await recordAudit(tx, auditor, { action: "UPDATE", module: "warehouses", entityType: "warehouse", entityId: id, summary: `Entrepôt modifié : ${after.name}`, ...diff });
      }
      if (negativeChanged) {
        await recordAudit(tx, auditor, {
          action: "CONFIG_CHANGE",
          module: "warehouses",
          entityType: "warehouse",
          entityId: id,
          summary: `Stock négatif toléré ${after.allowNegativeStock ? "activé" : "désactivé"} : ${after.code}`,
          before: { allowNegativeStock: before.allowNegativeStock },
          after: { allowNegativeStock: after.allowNegativeStock },
        });
      }
      return (await this.decorate([after]))[0]!;
    });
  }

  async setStatus(actor: RequestActor, id: string, input: SetWarehouseStatusInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await this.findWarehouse(tx, actor, id);
      if (input.status === "INACTIVE" && before.isMain) {
        throw new BusinessRuleError("L'entrepôt principal ne peut pas être désactivé", "BUSINESS_RULE", { messageKey: "errors.mainWarehouseRequired" });
      }
      const after = await tx.warehouse.update({ where: { id }, data: { status: input.status }, select: warehouseSelect });
      await recordAudit(tx, auditor, {
        action: "STATUS_CHANGE",
        module: "warehouses",
        entityType: "warehouse",
        entityId: id,
        summary: `Entrepôt ${after.code} : ${before.status} → ${input.status}${input.reason ? ` (${input.reason})` : ""}`,
        before: { status: before.status },
        after: { status: after.status },
      });
      return (await this.decorate([after]))[0]!;
    });
  }

  async remove(actor: RequestActor, id: string, auditor: AuditActor): Promise<void> {
    await transaction(async (tx) => {
      const warehouse = await this.findWarehouse(tx, actor, id);
      if (warehouse.isMain) {
        throw new BusinessRuleError("L'entrepôt principal ne peut pas être archivé", "BUSINESS_RULE", { messageKey: "errors.mainWarehouseRequired" });
      }
      if (await this.hasStock(tx, { warehouseId: id })) {
        throw new BusinessRuleError("Cet entrepôt contient encore du stock", "BUSINESS_RULE", { messageKey: "errors.warehouseHasStock" });
      }
      await tx.warehouse.update({ where: { id }, data: { deletedAt: new Date(), status: "INACTIVE" } });
      await tx.user.updateMany({ where: { warehouseId: id }, data: { warehouseId: null } });
      await recordAudit(tx, auditor, { action: "DELETE", module: "warehouses", entityType: "warehouse", entityId: id, summary: `Entrepôt archivé : ${warehouse.name} (${warehouse.code})` });
    });
  }

  // --- Zones ----------------------------------------------------------------

  async listZones(actor: RequestActor, warehouseId: string) {
    await this.findWarehouse(prisma, actor, warehouseId);
    const zones = await prisma.warehouseZone.findMany({ where: { warehouseId }, select: zoneSelect, orderBy: { code: "asc" } });
    return zones.map(shapeZone);
  }

  async createZone(actor: RequestActor, warehouseId: string, input: CreateWarehouseZoneInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const warehouse = await this.findWarehouse(tx, actor, warehouseId);
      const zone = await tx.warehouseZone.create({
        data: { warehouseId, code: input.code, name: input.name, zoneType: input.zoneType, tempMin: input.tempMin ?? null, tempMax: input.tempMax ?? null, status: input.status },
        select: zoneSelect,
      });
      const shaped = shapeZone(zone);
      await recordAudit(tx, auditor, {
        action: "CREATE", module: "warehouses", entityType: "warehouse_zone", entityId: zone.id,
        summary: `Zone créée : ${zone.name} (${zone.code}) dans ${warehouse.code}`,
        after: { code: shaped.code, name: shaped.name, zoneType: shaped.zoneType, tempMin: shaped.tempMin, tempMax: shaped.tempMax },
      });
      return shaped;
    });
  }

  async updateZone(actor: RequestActor, warehouseId: string, zoneId: string, input: UpdateWarehouseZoneInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      await this.findWarehouse(tx, actor, warehouseId);
      const before = await tx.warehouseZone.findFirst({ where: { id: zoneId, warehouseId }, select: zoneSelect });
      if (!before) throw new NotFoundError("Zone");
      const after = await tx.warehouseZone.update({ where: { id: zoneId }, data: input, select: zoneSelect });
      const flat = (z: typeof before) => {
        const s = shapeZone(z);
        return { code: s.code, name: s.name, zoneType: s.zoneType, tempMin: s.tempMin, tempMax: s.tempMax, status: s.status };
      };
      await recordAudit(tx, auditor, { action: "UPDATE", module: "warehouses", entityType: "warehouse_zone", entityId: zoneId, summary: `Zone modifiée : ${after.name}`, ...diffFields(flat(before), flat(after)) });
      return shapeZone(after);
    });
  }

  async removeZone(actor: RequestActor, warehouseId: string, zoneId: string, auditor: AuditActor): Promise<void> {
    await transaction(async (tx) => {
      await this.findWarehouse(tx, actor, warehouseId);
      const zone = await tx.warehouseZone.findFirst({ where: { id: zoneId, warehouseId }, select: zoneSelect });
      if (!zone) throw new NotFoundError("Zone");
      if (zone._count.locations > 0) {
        throw new BusinessRuleError("Cette zone contient encore des emplacements", "BUSINESS_RULE", { messageKey: "errors.zoneHasLocations" });
      }
      await tx.warehouseZone.delete({ where: { id: zoneId } });
      await recordAudit(tx, auditor, { action: "DELETE", module: "warehouses", entityType: "warehouse_zone", entityId: zoneId, summary: `Zone supprimée : ${zone.name} (${zone.code})` });
    });
  }

  // --- Emplacements ----------------------------------------------------------

  private async assertZone(db: DbClient, warehouseId: string, zoneId: string | null | undefined): Promise<void> {
    if (!zoneId) return;
    const zone = await db.warehouseZone.findFirst({ where: { id: zoneId, warehouseId }, select: { id: true } });
    if (!zone) throw new NotFoundError("Zone");
  }

  async listLocations(actor: RequestActor, warehouseId: string, query: ListWarehouseLocationsQuery) {
    await this.findWarehouse(prisma, actor, warehouseId);
    const where = {
      warehouseId,
      ...(query.zoneId ? { zoneId: query.zoneId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.q ? { OR: [{ code: { contains: query.q, mode: "insensitive" as const } }, { barcode: { contains: query.q, mode: "insensitive" as const } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.warehouseLocation.findMany({ where, select: locationSelect, orderBy: { code: "asc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.warehouseLocation.count({ where }),
    ]);
    return { data: rows, total };
  }

  async createLocation(actor: RequestActor, warehouseId: string, input: CreateWarehouseLocationInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const warehouse = await this.findWarehouse(tx, actor, warehouseId);
      await this.assertZone(tx, warehouseId, input.zoneId);
      const duplicate = await tx.warehouseLocation.findFirst({ where: { warehouseId, code: input.code }, select: { id: true } });
      if (duplicate) throw new BusinessRuleError("Ce code d'emplacement existe déjà dans cet entrepôt", "DUPLICATE", { messageKey: "errors.locationCodeTaken" });
      const location = await tx.warehouseLocation.create({
        data: {
          warehouseId,
          zoneId: input.zoneId ?? null,
          code: input.code,
          aisle: input.aisle ?? null,
          rack: input.rack ?? null,
          shelf: input.shelf ?? null,
          bin: input.bin ?? null,
          barcode: input.barcode || defaultLocationBarcode(warehouse.code, input.code),
          status: input.status,
        },
        select: locationSelect,
      });
      await recordAudit(tx, auditor, {
        action: "CREATE", module: "locations", entityType: "warehouse_location", entityId: location.id,
        summary: `Emplacement créé : ${location.code} dans ${warehouse.code}`,
        after: { code: location.code, zoneId: location.zoneId, barcode: location.barcode },
      });
      return location;
    });
  }

  /** Création en série : les codes déjà pris sont ignorés, pas écrasés. */
  async generateLocations(actor: RequestActor, warehouseId: string, input: GenerateLocationsInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const warehouse = await this.findWarehouse(tx, actor, warehouseId);
      await this.assertZone(tx, warehouseId, input.zoneId);
      const planned = generatedLocationCodes(input);
      const existing = await tx.warehouseLocation.findMany({ where: { warehouseId, code: { in: planned.map((p) => p.code) } }, select: { code: true } });
      const taken = new Set(existing.map((e) => e.code));
      const fresh = planned.filter((p) => !taken.has(p.code));
      if (fresh.length > 0) {
        await tx.warehouseLocation.createMany({
          data: fresh.map((p) => ({
            warehouseId,
            zoneId: input.zoneId ?? null,
            code: p.code,
            aisle: p.aisle,
            rack: input.prefix || null,
            shelf: p.shelf,
            bin: p.bin,
            barcode: defaultLocationBarcode(warehouse.code, p.code),
            status: "ACTIVE",
          })),
        });
      }
      await recordAudit(tx, auditor, {
        action: "CREATE", module: "locations", entityType: "warehouse", entityId: warehouseId,
        summary: `Emplacements générés en série dans ${warehouse.code} : ${fresh.length} créés, ${taken.size} existants ignorés`,
        after: { prefix: input.prefix, aisles: input.aisles, shelves: input.shelves, bins: input.bins, zoneId: input.zoneId ?? null, created: fresh.length, skipped: taken.size, first: fresh[0]?.code ?? null, last: fresh.at(-1)?.code ?? null },
      });
      return { created: fresh.length, skipped: taken.size, codes: fresh.map((p) => p.code) };
    });
  }

  async updateLocation(actor: RequestActor, warehouseId: string, locationId: string, input: UpdateWarehouseLocationInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const warehouse = await this.findWarehouse(tx, actor, warehouseId);
      const before = await tx.warehouseLocation.findFirst({ where: { id: locationId, warehouseId }, select: locationSelect });
      if (!before) throw new NotFoundError("Emplacement");
      if (input.zoneId !== undefined) await this.assertZone(tx, warehouseId, input.zoneId);
      if (input.code && input.code !== before.code) {
        const duplicate = await tx.warehouseLocation.findFirst({ where: { warehouseId, code: input.code, NOT: { id: locationId } }, select: { id: true } });
        if (duplicate) throw new BusinessRuleError("Ce code d'emplacement existe déjà dans cet entrepôt", "DUPLICATE", { messageKey: "errors.locationCodeTaken" });
      }
      const { zone: _zone, ...flatBefore } = before;
      const barcode = input.barcode === null || input.barcode === "" ? defaultLocationBarcode(warehouse.code, input.code ?? before.code) : input.barcode;
      const after = await tx.warehouseLocation.update({
        where: { id: locationId },
        data: { ...input, ...(barcode !== undefined ? { barcode } : {}) },
        select: locationSelect,
      });
      const { zone: _z2, ...flatAfter } = after;
      await recordAudit(tx, auditor, { action: "UPDATE", module: "locations", entityType: "warehouse_location", entityId: locationId, summary: `Emplacement modifié : ${after.code}`, ...diffFields(flatBefore, flatAfter) });
      return after;
    });
  }

  async removeLocation(actor: RequestActor, warehouseId: string, locationId: string, auditor: AuditActor): Promise<void> {
    await transaction(async (tx) => {
      await this.findWarehouse(tx, actor, warehouseId);
      const location = await tx.warehouseLocation.findFirst({ where: { id: locationId, warehouseId }, select: { id: true, code: true } });
      if (!location) throw new NotFoundError("Emplacement");
      if (await this.hasStock(tx, { warehouseId, locationId })) {
        throw new BusinessRuleError("Cet emplacement porte encore du stock", "BUSINESS_RULE", { messageKey: "errors.locationHasStock" });
      }
      await tx.warehouseLocation.delete({ where: { id: locationId } });
      await recordAudit(tx, auditor, { action: "DELETE", module: "locations", entityType: "warehouse_location", entityId: locationId, summary: `Emplacement supprimé : ${location.code}` });
    });
  }

  /** Les étiquettes à imprimer : un code lisible et son code-barres, par zone. */
  async labels(actor: RequestActor, warehouseId: string, zoneId?: string) {
    const warehouse = await this.findWarehouse(prisma, actor, warehouseId);
    const rows = await prisma.warehouseLocation.findMany({
      where: { warehouseId, status: "ACTIVE", ...(zoneId ? { zoneId } : {}) },
      select: { id: true, code: true, barcode: true, zone: { select: { code: true, name: true } } },
      orderBy: { code: "asc" },
    });
    return {
      warehouse: { id: warehouse.id, code: warehouse.code, name: warehouse.name },
      labels: rows.map((row) => ({ id: row.id, code: row.code, barcode: row.barcode ?? defaultLocationBarcode(warehouse.code, row.code), zone: row.zone })),
    };
  }
}
