import { randomBytes } from "node:crypto";
import { Injectable } from "@nestjs/common";
import {
  IMPORT_MAX_ROWS,
  IMPORT_TOKEN_TTL_MS,
  money,
  quantity,
  createCustomerSchema,
  createProductSchema,
  createSupplierSchema,
  type ConfirmImportInput,
  type ImportFieldError,
  type ImportPreview,
  type ImportPreviewRow,
  type ImportResult,
  type ImportRowStatus,
  type ImportType,
  type ListImportHistoryQuery,
} from "@technova/shared";
import { z } from "zod";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type TxClient } from "../../core/db.js";
import { BusinessRuleError, NotFoundError, ValidationError } from "../../core/errors.js";
import { nextDocumentNumber } from "../../core/numbering.js";
import { detectMime } from "../../core/storage.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { StockService } from "../stock/stock.service.js";
import { IMPORT_COLUMNS, IMPORT_LABELS, mapHeaders } from "./columns.js";
import { readSheet } from "./parse.js";
import { buildTemplate, type ReferenceGroup } from "./templates.js";

/**
 * Importation de données (§45).
 *
 * L'analyse ne touche rien. Elle lit, mappe, valide avec les mêmes schémas zod
 * que les formulaires, résout les références par code et rend une
 * prévisualisation ligne par ligne, conservée en mémoire sous un jeton. La
 * confirmation relit ce qui a été montré et l'écrit en une transaction.
 *
 * Le cahier des charges est explicite : ne jamais importer silencieusement des
 * données invalides. Une ligne en erreur bloque la confirmation tant que
 * l'utilisateur n'a pas dit, en cochant `skipInvalid`, qu'il accepte de la
 * laisser de côté.
 */

const ACCEPTED_MIMES = ["text/csv", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"];

interface AnalysedRow extends ImportPreviewRow {
  /** Le contenu validé, prêt à écrire. Absent pour une ligne en erreur. */
  payload?: Record<string, unknown>;
  /** L'enregistrement existant que cette ligne mettrait à jour. */
  existingId?: string;
}

interface CachedAnalysis {
  token: string;
  type: ImportType;
  tenantId: string;
  userId: string;
  fileName: string;
  rows: AnalysedRow[];
  expiresAt: number;
}

/** Les analyses en attente de confirmation, par jeton. Volatile : un redémarrage les oublie, et c'est très bien. */
const ANALYSES = new Map<string, CachedAnalysis>();

function pruneAnalyses(): void {
  const now = Date.now();
  for (const [token, entry] of ANALYSES) if (entry.expiresAt <= now) ANALYSES.delete(token);
}

// --- Lecture d'une cellule -----------------------------------------------------

const text = (value: string | undefined): string | undefined => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
};

/** Un décimal saisi à la française : virgule décimale, espaces de milliers, espace insécable. */
function decimal(value: string | undefined): string | undefined {
  const raw = text(value);
  if (raw === undefined) return undefined;
  return raw.replace(/[\s\u00A0\u202F]/g, "").replace(",", ".");
}

const TRUE_WORDS = new Set(["oui", "o", "yes", "y", "true", "vrai", "1", "x", "نعم"]);
const FALSE_WORDS = new Set(["non", "n", "no", "false", "faux", "0", "لا"]);

/** Oui / Non, dans les écritures qu'un tableur produit. Une valeur incomprise est une erreur, pas un « non ». */
function boolean(value: string | undefined): boolean | undefined | "invalid" {
  const raw = text(value)?.toLowerCase();
  if (raw === undefined) return undefined;
  if (TRUE_WORDS.has(raw)) return true;
  if (FALSE_WORDS.has(raw)) return false;
  return "invalid";
}

/** Une date en AAAA-MM-JJ, JJ/MM/AAAA ou JJ-MM-AAAA. */
function dateOnly(value: string | undefined): string | undefined | "invalid" {
  const raw = text(value);
  if (raw === undefined) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const slashed = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(raw);
  if (slashed) return `${slashed[3]}-${slashed[2]!.padStart(2, "0")}-${slashed[1]!.padStart(2, "0")}`;
  const iso = /^(\d{4}-\d{2}-\d{2})T/.exec(raw);
  if (iso) return iso[1]!;
  return "invalid";
}

const lower = (value: string | null | undefined): string => (value ?? "").trim().toLowerCase();

// --- Référentiels --------------------------------------------------------------

interface References {
  categories: Map<string, string>;
  brands: Map<string, string>;
  manufacturers: Map<string, string>;
  units: Map<string, string>;
  taxRates: Map<string, string>;
  warehouses: Map<string, { id: string; name: string; status: string; branchId: string }>;
  /** Le parent de chaque catégorie : une sous-catégorie doit appartenir à la catégorie choisie. */
  categoryParents: Map<string, string | null>;
  suppliers: Map<string, string>;
  /** Produit par code, référence interne ou code-barres — le même identifiant, plusieurs entrées. */
  productsByCode: Map<string, string>;
  productsByBarcode: Map<string, string>;
  productsByInternalCode: Map<string, string>;
  productsByName: Map<string, string>;
  customersByCode: Map<string, string>;
  customersByName: Map<string, string>;
  suppliersByCode: Map<string, string>;
  suppliersByName: Map<string, string>;
  batchKeys: Set<string>;
}

@Injectable()
export class DataImportService {
  constructor(private readonly stock: StockService) {}

  private async loadReferences(tenantId: string): Promise<References> {
    const [categories, brands, manufacturers, units, taxRates, warehouses, suppliers, products, customers, batches] = await Promise.all([
      prisma.productCategory.findMany({ where: { tenantId, deletedAt: null }, select: { id: true, code: true, parentId: true } }),
      prisma.brand.findMany({ where: { tenantId, deletedAt: null }, select: { id: true, code: true } }),
      prisma.manufacturer.findMany({ where: { tenantId, deletedAt: null }, select: { id: true, code: true } }),
      prisma.unit.findMany({ where: { tenantId }, select: { id: true, code: true } }),
      prisma.taxRate.findMany({ where: { tenantId }, select: { id: true, code: true } }),
      prisma.warehouse.findMany({ where: { tenantId, deletedAt: null }, select: { id: true, code: true, name: true, status: true, branchId: true } }),
      prisma.supplier.findMany({ where: { tenantId, deletedAt: null }, select: { id: true, code: true, name: true } }),
      prisma.product.findMany({ where: { tenantId, deletedAt: null }, select: { id: true, code: true, internalCode: true, barcode: true, name: true } }),
      prisma.customer.findMany({ where: { tenantId, deletedAt: null }, select: { id: true, code: true, name: true } }),
      prisma.inventoryBatch.findMany({ where: { tenantId }, select: { productId: true, batchNumber: true } }),
    ]);

    const byCode = <T extends { id: string; code: string }>(rows: T[]): Map<string, string> => new Map(rows.map((r) => [lower(r.code), r.id]));

    return {
      categories: byCode(categories),
      brands: byCode(brands),
      manufacturers: byCode(manufacturers),
      units: byCode(units),
      taxRates: byCode(taxRates),
      warehouses: new Map(warehouses.map((w) => [lower(w.code), { id: w.id, name: w.name, status: w.status, branchId: w.branchId }])),
      categoryParents: new Map(categories.map((c) => [c.id, c.parentId])),
      suppliers: byCode(suppliers),
      productsByCode: new Map(products.map((p) => [lower(p.code), p.id])),
      productsByInternalCode: new Map(products.filter((p) => p.internalCode).map((p) => [lower(p.internalCode!), p.id])),
      productsByBarcode: new Map(products.filter((p) => p.barcode).map((p) => [lower(p.barcode), p.id])),
      productsByName: new Map(products.map((p) => [lower(p.name), p.id])),
      customersByCode: byCode(customers),
      customersByName: new Map(customers.map((c) => [lower(c.name), c.id])),
      suppliersByCode: byCode(suppliers),
      suppliersByName: new Map(suppliers.map((s) => [lower(s.name), s.id])),
      batchKeys: new Set(batches.map((b) => `${b.productId}:${lower(b.batchNumber)}`)),
    };
  }

  private findProduct(references: References, code: string): string | undefined {
    const key = lower(code);
    return references.productsByCode.get(key) ?? references.productsByInternalCode.get(key) ?? references.productsByBarcode.get(key);
  }

  // ---------------------------------------------------------------------------
  // Modèles
  // ---------------------------------------------------------------------------

  async template(actor: RequestActor, type: ImportType): Promise<{ fileName: string; contentType: string; buffer: Buffer }> {
    const groups = await this.referenceGroups(actor.tenantId, type);
    const buffer = await buildTemplate(type, groups);
    return {
      fileName: `modele-${type}.xlsx`,
      contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer,
    };
  }

  /** Les codes réellement disponibles, joints au modèle pour que personne n'ait à les deviner. */
  private async referenceGroups(tenantId: string, type: ImportType): Promise<ReferenceGroup[]> {
    const list = async (rows: Promise<Array<{ code: string; name: string }>>, title: string): Promise<ReferenceGroup> => ({ title, entries: await rows });
    const groups: Array<Promise<ReferenceGroup>> = [];
    const order = { orderBy: { code: "asc" as const }, take: 500 };

    if (type === "products") {
      groups.push(list(prisma.productCategory.findMany({ where: { tenantId, deletedAt: null }, select: { code: true, name: true }, ...order }), "Codes de catégorie disponibles"));
      groups.push(list(prisma.brand.findMany({ where: { tenantId, deletedAt: null }, select: { code: true, name: true }, ...order }), "Codes de marque disponibles"));
      groups.push(list(prisma.manufacturer.findMany({ where: { tenantId, deletedAt: null }, select: { code: true, name: true }, ...order }), "Codes de fabricant disponibles"));
      groups.push(list(prisma.unit.findMany({ where: { tenantId }, select: { code: true, name: true }, ...order }), "Codes d'unité disponibles"));
      groups.push(list(prisma.taxRate.findMany({ where: { tenantId }, select: { code: true, name: true }, ...order }), "Codes de taxe disponibles"));
    }
    if (type === "opening-stock") {
      groups.push(list(prisma.warehouse.findMany({ where: { tenantId, deletedAt: null, status: "ACTIVE" }, select: { code: true, name: true }, ...order }), "Codes d'entrepôt disponibles"));
      groups.push(list(prisma.supplier.findMany({ where: { tenantId, deletedAt: null }, select: { code: true, name: true }, ...order }), "Codes de fournisseur disponibles"));
    }
    return Promise.all(groups);
  }

  // ---------------------------------------------------------------------------
  // Analyse : rien n'est écrit
  // ---------------------------------------------------------------------------

  async analyse(actor: RequestActor, type: ImportType, file: { buffer: Buffer; originalname: string; size: number }): Promise<ImportPreview> {
    const mime = detectMime(file.buffer);
    if (!mime || !ACCEPTED_MIMES.includes(mime)) {
      throw new ValidationError("Type de fichier refusé", [{ path: "body.file", message: "Types acceptés : CSV ou XLSX" }]);
    }
    const sheet = await readSheet(file.buffer, mime, IMPORT_MAX_ROWS);
    const { indexByKey, recognized } = mapHeaders(type, sheet.headers);

    const missing = IMPORT_COLUMNS[type].filter((column) => column.required && !indexByKey.has(column.key));
    if (missing.length > 0) {
      throw new ValidationError(`Colonnes obligatoires absentes : ${missing.map((c) => c.header).join(", ")}`, missing.map((c) => ({ path: `body.file.${c.key}`, message: `Colonne « ${c.header} » absente` })));
    }

    const references = await this.loadReferences(actor.tenantId);
    // Un utilisateur limité à ses agences n'importe du stock que dans leurs entrepôts.
    if (actor.branchIds !== null) {
      const allowed = new Set(actor.branchIds);
      for (const [code, warehouse] of references.warehouses) if (!allowed.has(warehouse.branchId)) references.warehouses.delete(code);
    }
    const seen = new Map<string, number>();
    const rows: AnalysedRow[] = [];

    for (const [index, cells] of sheet.rows.entries()) {
      const line = index + 2; // 1 = en-tête
      const cell = (key: string): string | undefined => {
        const at = indexByKey.get(key);
        return at === undefined ? undefined : cells[at];
      };
      const data: Record<string, unknown> = {};
      for (const [key, at] of indexByKey) data[key] = cells[at] ?? "";
      rows.push({ line, ...this.analyseRow(type, cell, references, seen, line), data });
    }

    pruneAnalyses();
    const token = randomBytes(24).toString("hex");
    ANALYSES.set(token, {
      token,
      type,
      tenantId: actor.tenantId,
      userId: actor.id,
      fileName: file.originalname,
      rows,
      expiresAt: Date.now() + IMPORT_TOKEN_TTL_MS,
    });

    const count = (status: ImportRowStatus): number => rows.filter((r) => r.status === status).length;
    return {
      token,
      type,
      total: rows.length,
      valid: count("ok"),
      invalid: count("error"),
      duplicates: count("duplicate") + count("update"),
      columns: recognized,
      rows: rows.map(({ line, status, data, errors }) => ({ line, status, data, errors })),
    };
  }

  /** Une ligne : mappage, validation zod, résolution des références, détection des doublons. */
  private analyseRow(
    type: ImportType,
    cell: (key: string) => string | undefined,
    references: References,
    seen: Map<string, number>,
    line: number,
  ): { status: ImportRowStatus; errors: ImportFieldError[]; payload?: Record<string, unknown>; existingId?: string } {
    const errors: ImportFieldError[] = [];

    /** Résout un code de référence ; un code absent de la base est une erreur de ligne, pas un silence. */
    const reference = (field: string, lookup: Map<string, string>, label: string): string | undefined => {
      const code = text(cell(field));
      if (code === undefined) return undefined;
      const id = lookup.get(lower(code));
      if (!id) errors.push({ field, message: `${label} « ${code} » introuvable` });
      return id;
    };
    const flag = (field: string): boolean | undefined => {
      const value = boolean(cell(field));
      if (value === "invalid") {
        errors.push({ field, message: "Valeur attendue : Oui ou Non" });
        return undefined;
      }
      return value;
    };
    const day = (field: string): string | undefined => {
      const value = dateOnly(cell(field));
      if (value === "invalid") {
        errors.push({ field, message: "Date invalide (AAAA-MM-JJ)" });
        return undefined;
      }
      return value;
    };
    const defined = (entries: Record<string, unknown>): Record<string, unknown> =>
      Object.fromEntries(Object.entries(entries).filter(([, value]) => value !== undefined));

    const validate = (schema: z.ZodType, candidate: Record<string, unknown>): Record<string, unknown> | undefined => {
      const result = schema.safeParse(candidate);
      if (result.success) return result.data as Record<string, unknown>;
      for (const issue of result.error.issues) errors.push({ field: issue.path.map(String).join(".") || "_", message: issue.message });
      return undefined;
    };

    /** Un doublon interne au fichier : la seconde occurrence perd, la première reste importable. */
    const markSeen = (keys: string[]): boolean => {
      let duplicate = false;
      for (const key of keys) {
        if (seen.has(key)) duplicate = true;
        else seen.set(key, line);
      }
      return duplicate;
    };

    const done = (payload: Record<string, unknown> | undefined, keys: string[], existingId?: string, provided?: Record<string, unknown>) => {
      if (errors.length > 0 || !payload) return { status: "error" as const, errors };
      if (markSeen(keys)) return { status: "duplicate" as const, errors };
      // Une mise à jour ne touche que les colonnes renseignées : les valeurs par
      // défaut du schéma de création (prix d'achat 0, stock minimal 0…) ne
      // doivent pas écraser ce que le fichier ne dit pas.
      if (existingId) {
        const update = provided ? Object.fromEntries(Object.entries(payload).filter(([key]) => key in provided)) : payload;
        return { status: "update" as const, errors, payload: update, existingId };
      }
      return { status: "ok" as const, errors, payload };
    };

    if (type === "products") {
      const barcode = text(cell("barcode"));
      const internalCode = text(cell("internalCode"));
      const name = text(cell("name"));
      const alternates = text(cell("alternateBarcodes"))?.split(/[|,;]/).map((c) => c.trim()).filter(Boolean);
      const categoryId = reference("categoryCode", references.categories, "Catégorie");
      const subcategoryId = reference("subcategoryCode", references.categories, "Sous-catégorie");
      if (subcategoryId && references.categoryParents.get(subcategoryId) !== categoryId) {
        errors.push({ field: "subcategoryCode", message: "La sous-catégorie n'appartient pas à la catégorie indiquée" });
      }
      const candidate = defined({
        name, genericName: text(cell("genericName")), activeIngredient: text(cell("activeIngredient")),
        internalCode, barcode,
        ...(alternates?.length ? { alternateBarcodes: alternates } : {}),
        categoryId, subcategoryId,
        brandId: reference("brandCode", references.brands, "Marque"),
        manufacturerId: reference("manufacturerCode", references.manufacturers, "Fabricant"),
        unitId: reference("unitCode", references.units, "Unité"),
        taxRateId: reference("taxRateCode", references.taxRates, "Taux de taxe"),
        productType: text(cell("productType"))?.toUpperCase(),
        requiresPrescription: flag("requiresPrescription"),
        form: text(cell("form")), dosage: text(cell("dosage")), packaging: text(cell("packaging")),
        packSize: decimal(cell("packSize")),
        purchasePrice: decimal(cell("purchasePrice")), salePrice: decimal(cell("salePrice")), maxDiscountPercent: decimal(cell("maxDiscountPercent")),
        minStock: decimal(cell("minStock")), maxStock: decimal(cell("maxStock")), reorderPoint: decimal(cell("reorderPoint")),
        registrationNumber: text(cell("registrationNumber")),
        storageCondition: text(cell("storageCondition"))?.toUpperCase(),
        storageTempMin: decimal(cell("storageTempMin")), storageTempMax: decimal(cell("storageTempMax")),
        requiresBatch: flag("requiresBatch"), isControlled: flag("isControlled"),
        description: text(cell("description")),
        status: text(cell("status"))?.toUpperCase(),
      });
      if (candidate.productType === "RX_MEDICINE") (candidate as Record<string, unknown>).requiresPrescription = true;
      const payload = validate(createProductSchema, candidate);
      const existingId =
        (barcode ? references.productsByBarcode.get(lower(barcode)) : undefined) ??
        (internalCode ? references.productsByInternalCode.get(lower(internalCode)) : undefined) ??
        (name ? references.productsByName.get(lower(name)) : undefined);
      const keys = [
        ...(barcode ? [`barcode:${lower(barcode)}`] : []),
        ...(internalCode ? [`internal:${lower(internalCode)}`] : []),
        ...(name ? [`name:${lower(name)}`] : []),
      ];
      return done(payload, keys, existingId, candidate);
    }

    if (type === "customers" || type === "suppliers") {
      const code = text(cell("code"));
      const name = text(cell("name"));
      const byCode = type === "customers" ? references.customersByCode : references.suppliersByCode;
      const byName = type === "customers" ? references.customersByName : references.suppliersByName;
      if (code && !byCode.has(lower(code))) errors.push({ field: "code", message: `Aucune fiche ne porte le code « ${code} »` });

      const candidate = defined(
        type === "customers"
          ? {
              name,
              customerType: text(cell("customerType"))?.toUpperCase(),
              contactName: text(cell("contactName")), phone: text(cell("phone")), email: text(cell("email"))?.toLowerCase(),
              address: text(cell("address")), city: text(cell("city")),
              birthDate: day("birthDate"), gender: text(cell("gender"))?.toUpperCase(),
              insuranceNumber: text(cell("insuranceNumber")), taxNumber: text(cell("taxNumber")),
              allowCredit: flag("allowCredit"),
              creditLimit: decimal(cell("creditLimit")),
              paymentTermDays: decimal(cell("paymentTermDays")),
              discountPercent: decimal(cell("discountPercent")),
              notes: text(cell("notes")),
              status: text(cell("status"))?.toUpperCase(),
            }
          : {
              name, legalName: text(cell("legalName")),
              contactName: text(cell("contactName")), phone: text(cell("phone")), email: text(cell("email"))?.toLowerCase(),
              address: text(cell("address")), city: text(cell("city")), country: text(cell("country")),
              taxNumber: text(cell("taxNumber")), registrationNumber: text(cell("registrationNumber")),
              paymentTermDays: decimal(cell("paymentTermDays")),
              currency: text(cell("currency"))?.toUpperCase(),
              website: text(cell("website")),
              bankName: text(cell("bankName")), bankAccount: text(cell("bankAccount")), bankIban: text(cell("bankIban")), bankSwift: text(cell("bankSwift")),
              contractReference: text(cell("contractReference")),
              contractStart: day("contractStart"), contractEnd: day("contractEnd"),
              rating: decimal(cell("rating")),
              notes: text(cell("notes")),
              status: text(cell("status"))?.toUpperCase(),
            },
      );
      const payload = validate(type === "customers" ? createCustomerSchema : createSupplierSchema, candidate);
      const existingId = (code ? byCode.get(lower(code)) : undefined) ?? (name ? byName.get(lower(name)) : undefined);
      const keys = [...(code ? [`code:${lower(code)}`] : []), ...(name ? [`name:${lower(name)}`] : [])];
      return done(payload, keys, existingId, candidate);
    }

    if (type === "prices") {
      const productCode = text(cell("productCode"));
      const productId = productCode ? this.findProduct(references, productCode) : undefined;
      if (!productCode) errors.push({ field: "productCode", message: "Code produit requis" });
      else if (!productId) errors.push({ field: "productCode", message: `Produit « ${productCode} » introuvable` });

      const candidate = defined({
        salePrice: decimal(cell("salePrice")),
        purchasePrice: decimal(cell("purchasePrice")),
      });
      const schema = z
        .object({
          salePrice: z.string().regex(/^\d{1,14}(\.\d{1,2})?$/, "Prix décimal positif ou nul, 2 décimales au plus").optional(),
          purchasePrice: z.string().regex(/^\d{1,14}(\.\d{1,2})?$/, "Prix décimal positif ou nul, 2 décimales au plus").optional(),
        })
        .refine((v) => v.salePrice !== undefined || v.purchasePrice !== undefined, { message: "Renseignez un prix de vente ou un prix d'achat", path: ["salePrice"] });
      const parsed = validate(schema, candidate);
      const payload = parsed && productId ? { ...parsed, productId } : undefined;
      const keys = productId ? [`price:${productId}`] : [];
      return done(payload, keys);
    }

    // opening-stock
    const productCode = text(cell("productCode"));
    const productId = productCode ? this.findProduct(references, productCode) : undefined;
    if (!productCode) errors.push({ field: "productCode", message: "Code produit requis" });
    else if (!productId) errors.push({ field: "productCode", message: `Produit « ${productCode} » introuvable` });

    const warehouseCode = text(cell("warehouseCode"));
    const warehouse = warehouseCode ? references.warehouses.get(lower(warehouseCode)) : undefined;
    if (!warehouseCode) errors.push({ field: "warehouseCode", message: "Code entrepôt requis" });
    else if (!warehouse) errors.push({ field: "warehouseCode", message: `Entrepôt « ${warehouseCode} » introuvable` });
    else if (warehouse.status !== "ACTIVE") errors.push({ field: "warehouseCode", message: `L'entrepôt ${warehouse.name} est inactif` });

    const supplierId = reference("supplierCode", references.suppliers, "Fournisseur");

    const batchNumber = text(cell("batchNumber"));
    const candidate = defined({
      batchNumber,
      expiresAt: day("expiresAt"),
      manufacturedAt: day("manufacturedAt"),
      quantity: decimal(cell("quantity")),
      unitCost: decimal(cell("unitCost")),
    });
    const schema = z.object({
      batchNumber: z.string().trim().min(1, "Numéro de lot requis").max(60),
      expiresAt: z.iso.date({ message: "Date invalide (AAAA-MM-JJ)" }),
      manufacturedAt: z.iso.date({ message: "Date invalide (AAAA-MM-JJ)" }).optional(),
      quantity: z.string().regex(/^\d{1,12}(\.\d{1,3})?$/, "Quantité décimale, 3 décimales au plus").refine((v) => Number(v) > 0, "La quantité doit être positive"),
      unitCost: z.string().regex(/^\d{1,14}(\.\d{1,2})?$/, "Coût décimal positif ou nul, 2 décimales au plus"),
    });
    const parsed = validate(schema, candidate);
    if (parsed && productId && references.batchKeys.has(`${productId}:${lower(parsed.batchNumber as string)}`)) {
      return { status: "duplicate", errors };
    }
    const payload = parsed && productId && warehouse ? { ...parsed, productId, warehouseId: warehouse.id, supplierId: supplierId ?? null } : undefined;
    const keys = productId && batchNumber ? [`batch:${productId}:${lower(batchNumber)}`] : [];
    return done(payload, keys);
  }

  // ---------------------------------------------------------------------------
  // Confirmation : une transaction, une ligne d'audit
  // ---------------------------------------------------------------------------

  private take(actor: RequestActor, type: ImportType, token: string): CachedAnalysis {
    pruneAnalyses();
    const entry = ANALYSES.get(token);
    // Un jeton d'un autre utilisateur ou d'un autre type est traité comme inexistant.
    if (!entry || entry.userId !== actor.id || entry.tenantId !== actor.tenantId || entry.type !== type) throw new NotFoundError("Analyse d'importation");
    return entry;
  }

  async confirm(actor: RequestActor, type: ImportType, input: ConfirmImportInput, auditor: AuditActor): Promise<ImportResult> {
    const analysis = this.take(actor, type, input.token);
    const invalid = analysis.rows.filter((r) => r.status === "error");
    if (invalid.length > 0 && !input.skipInvalid) {
      throw new BusinessRuleError(
        `${invalid.length} ligne(s) invalide(s) : corrigez le fichier ou acceptez de les ignorer`,
        "BUSINESS_RULE",
        { messageKey: "dataImport.errors.invalidRows", messageParams: { count: invalid.length } },
      );
    }

    const creatable = analysis.rows.filter((r) => r.status === "ok");
    const updatable = input.mode === "upsert" ? analysis.rows.filter((r) => r.status === "update") : [];
    const skipped = analysis.rows.length - creatable.length - updatable.length;
    const errors: ImportFieldError[] = invalid.flatMap((row) => row.errors.map((e) => ({ field: `${row.line}.${e.field}`, message: e.message })));

    const result =
      type === "opening-stock"
        ? await this.writeOpeningStock(actor, creatable, auditor)
        : await transaction(async (tx) => {
            const written = await this.write(tx, actor, type, creatable, updatable, auditor);
            await recordAudit(tx, auditor, {
              action: "IMPORT",
              module: "data_import",
              entityType: type,
              summary: `Importation ${IMPORT_LABELS[type]} depuis ${analysis.fileName} : ${analysis.rows.length} ligne(s) lue(s), ${written.created} créée(s), ${written.updated} mise(s) à jour, ${skipped} ignorée(s)`,
              after: { type, mode: input.mode, rows: analysis.rows.length, created: written.created, updated: written.updated, skipped, invalid: invalid.length },
            });
            return written;
          });

    ANALYSES.delete(input.token);
    return { type, created: result.created, updated: result.updated, skipped, errors };
  }

  private async write(
    tx: TxClient,
    actor: RequestActor,
    type: ImportType,
    creatable: AnalysedRow[],
    updatable: AnalysedRow[],
    auditor: AuditActor,
  ): Promise<{ created: number; updated: number }> {
    let created = 0;
    let updated = 0;

    if (type === "products") {
      for (const row of creatable) {
        const data = row.payload as Record<string, unknown>;
        const code = await nextDocumentNumber(tx, actor.tenantId, "PRODUCT");
        const product = await tx.product.create({
          data: { ...data, tenantId: actor.tenantId, code, createdById: actor.id } as Prisma.ProductUncheckedCreateInput,
          select: { id: true, code: true, name: true },
        });
        await recordAudit(tx, auditor, { action: "CREATE", module: "products", entityType: "product", entityId: product.id, summary: `Produit importé : ${product.code} — ${product.name}`, after: data });
        created += 1;
      }
      for (const row of updatable) {
        const { status: _status, ...data } = row.payload as Record<string, unknown>;
        const before = await tx.product.findUniqueOrThrow({ where: { id: row.existingId }, select: { salePrice: true, purchasePrice: true } });
        const product = await tx.product.update({ where: { id: row.existingId }, data: { ...data, updatedById: actor.id } as Prisma.ProductUncheckedUpdateInput, select: { id: true, code: true, name: true, salePrice: true, purchasePrice: true } });
        await recordAudit(tx, auditor, { action: "UPDATE", module: "products", entityType: "product", entityId: product.id, summary: `Produit mis à jour par importation : ${product.code} — ${product.name}`, after: data });
        if (!before.salePrice.equals(product.salePrice) || !before.purchasePrice.equals(product.purchasePrice)) {
          await recordAudit(tx, auditor, {
            action: "PRICE_CHANGE", module: "products", entityType: "product", entityId: product.id,
            summary: `Prix de ${product.code} (importation) : vente ${before.salePrice.toFixed(2)} → ${product.salePrice.toFixed(2)}, achat ${before.purchasePrice.toFixed(2)} → ${product.purchasePrice.toFixed(2)}`,
            before: { salePrice: before.salePrice.toFixed(2), purchasePrice: before.purchasePrice.toFixed(2) },
            after: { salePrice: product.salePrice.toFixed(2), purchasePrice: product.purchasePrice.toFixed(2) },
          });
        }
        updated += 1;
      }
      return { created, updated };
    }

    if (type === "customers" || type === "suppliers") {
      const isCustomer = type === "customers";
      for (const row of creatable) {
        const data = this.datesOf(row.payload as Record<string, unknown>, isCustomer);
        const code = await nextDocumentNumber(tx, actor.tenantId, isCustomer ? "CUSTOMER" : "SUPPLIER");
        const record = isCustomer
          ? await tx.customer.create({ data: { ...data, tenantId: actor.tenantId, code, createdById: actor.id } as Prisma.CustomerUncheckedCreateInput, select: { id: true, code: true, name: true } })
          : await tx.supplier.create({ data: { ...data, tenantId: actor.tenantId, code, createdById: actor.id } as Prisma.SupplierUncheckedCreateInput, select: { id: true, code: true, name: true } });
        await recordAudit(tx, auditor, {
          action: "CREATE", module: type, entityType: isCustomer ? "customer" : "supplier", entityId: record.id,
          summary: `${isCustomer ? "Client" : "Fournisseur"} importé : ${record.name} (${record.code})`, after: row.payload,
        });
        created += 1;
      }
      for (const row of updatable) {
        // Le statut ne se modifie que par l'action dédiée (motif, permission) : une importation ne débloque personne.
        const { status: _status, ...rest } = row.payload as Record<string, unknown>;
        const data = this.datesOf(rest, isCustomer);
        const record = isCustomer
          ? await tx.customer.update({ where: { id: row.existingId }, data: { ...data, updatedById: actor.id } as Prisma.CustomerUncheckedUpdateInput, select: { id: true, code: true, name: true } })
          : await tx.supplier.update({ where: { id: row.existingId }, data: { ...data, updatedById: actor.id } as Prisma.SupplierUncheckedUpdateInput, select: { id: true, code: true, name: true } });
        await recordAudit(tx, auditor, {
          action: "UPDATE", module: type, entityType: isCustomer ? "customer" : "supplier", entityId: record.id,
          summary: `${isCustomer ? "Client" : "Fournisseur"} mis à jour par importation : ${record.name} (${record.code})`, after: data,
        });
        updated += 1;
      }
      return { created, updated };
    }

    // prices : mise à jour des prix du produit ; chaque changement de prix a sa ligne d'audit.
    for (const row of [...creatable, ...updatable]) {
      const data = row.payload as { productId: string; salePrice?: string; purchasePrice?: string };
      const before = await tx.product.findUniqueOrThrow({ where: { id: data.productId }, select: { code: true, salePrice: true, purchasePrice: true } });
      await tx.product.update({
        where: { id: data.productId },
        data: {
          ...(data.salePrice !== undefined ? { salePrice: money.normalize(data.salePrice) } : {}),
          ...(data.purchasePrice !== undefined ? { purchasePrice: money.normalize(data.purchasePrice) } : {}),
          updatedById: actor.id,
        },
      });
      await recordAudit(tx, auditor, {
        action: "PRICE_CHANGE", module: "products", entityType: "product", entityId: data.productId,
        summary: `Prix de ${before.code} mis à jour par importation`,
        before: { salePrice: before.salePrice.toFixed(2), purchasePrice: before.purchasePrice.toFixed(2) },
        after: { salePrice: data.salePrice ?? before.salePrice.toFixed(2), purchasePrice: data.purchasePrice ?? before.purchasePrice.toFixed(2) },
      });
      updated += 1;
    }
    return { created, updated };
  }

  /** Les dates d'une fiche client ou fournisseur passent en `Date` pour Prisma. */
  private datesOf(payload: Record<string, unknown>, isCustomer: boolean): Record<string, unknown> {
    const out = { ...payload };
    const keys = isCustomer ? ["birthDate"] : ["contractStart", "contractEnd"];
    for (const key of keys) if (typeof out[key] === "string") out[key] = new Date(`${out[key] as string}T00:00:00.000Z`);
    return out;
  }

  /**
   * Stock initial : délégué à `StockService.openingStock`, qui est déjà une
   * transaction unique (lot, mouvement, audit du mouvement). La trace IMPORT est
   * écrite juste après, dans sa propre transaction : elle décrit l'importation,
   * pas le mouvement — celui-ci a déjà la sienne.
   */
  private async writeOpeningStock(actor: RequestActor, creatable: AnalysedRow[], auditor: AuditActor): Promise<{ created: number; updated: number }> {
    if (creatable.length === 0) return { created: 0, updated: 0 };
    const lines = creatable.map((row) => {
      const data = row.payload as Record<string, string | null>;
      return {
        productId: data.productId!,
        warehouseId: data.warehouseId!,
        locationId: null,
        batchNumber: data.batchNumber!,
        expiresAt: data.expiresAt!,
        manufacturedAt: data.manufacturedAt ?? null,
        supplierId: data.supplierId ?? null,
        quantity: quantity.normalize(data.quantity!),
        unitCost: money.normalize(data.unitCost!),
      };
    });
    const result = await this.stock.openingStock(actor, { notes: "Importation de données", lines }, auditor);
    await transaction((tx) =>
      recordAudit(tx, auditor, {
        action: "IMPORT",
        module: "data_import",
        entityType: "opening-stock",
        summary: `Importation Stock initial : ${result.lines.length} lot(s) créé(s), valeur ${result.totalValue}`,
        after: { type: "opening-stock", created: result.lines.length, totalValue: result.totalValue },
      }),
    );
    return { created: result.lines.length, updated: 0 };
  }

  // ---------------------------------------------------------------------------
  // Historique
  // ---------------------------------------------------------------------------

  async history(actor: RequestActor, query: ListImportHistoryQuery) {
    const where = {
      tenantId: actor.tenantId,
      action: "IMPORT" as const,
      module: "data_import",
      ...(query.type ? { entityType: query.type } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        select: { id: true, entityType: true, summary: true, actorLabel: true, createdAt: true, after: true },
        orderBy: { createdAt: "desc" },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      prisma.auditLog.count({ where }),
    ]);
    return {
      data: rows.map((row) => ({
        id: row.id,
        type: row.entityType,
        summary: row.summary,
        actorLabel: row.actorLabel,
        createdAt: row.createdAt.toISOString(),
        details: row.after as Record<string, unknown> | null,
      })),
      total,
    };
  }
}
