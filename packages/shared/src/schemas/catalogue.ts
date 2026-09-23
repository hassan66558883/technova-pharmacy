import { z } from "zod";
import { PRODUCT_TYPES, STORAGE_CONDITIONS } from "../constants/statuses.js";
import { codeSchema, emailSchema, nonNegativeMoneySchema, paginationSchema, percentSchema, phoneSchema, positiveQuantitySchema, quantitySchema, uuidSchema, partialUpdate } from "./common.js";

/**
 * Catalogue (§9) : produits, catégories, marques, fabricants, unités, taux de
 * taxe. Les montants et quantités circulent en chaînes décimales ; le serveur
 * ne reçoit jamais un flottant.
 */

export const PRODUCT_REGULATORY_STATUSES = ["REGISTERED", "PENDING", "NOT_REQUIRED", "SUSPENDED", "EXPIRED"] as const;
export type ProductRegulatoryStatus = (typeof PRODUCT_REGULATORY_STATUSES)[number];

export const CATALOGUE_STATUSES = ["ACTIVE", "INACTIVE"] as const;

/** Température de conservation, en degrés Celsius avec une décimale. */
export const temperatureSchema = z
  .string()
  .trim()
  .regex(/^-?\d{1,3}(\.\d)?$/, "Température invalide (une décimale au plus)");

const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const referenceId = uuidSchema.nullable().optional();
const barcodeSchema = z
  .string()
  .trim()
  .min(3, "Code-barres trop court")
  .max(64)
  .regex(/^[A-Za-z0-9._\-/]+$/, "Le code-barres ne peut contenir que lettres, chiffres, points, tirets");

// --- Produit -----------------------------------------------------------------

export const createProductSchema = z
  .object({
    sku: codeSchema.nullable().optional(),
    internalCode: codeSchema.nullable().optional(),
    barcode: barcodeSchema.nullable().optional(),
    alternateBarcodes: z.array(barcodeSchema).max(20).default([]),
    name: z.string().trim().min(2, "Nom requis").max(200),
    nameAr: optionalText(200),
    genericName: optionalText(200),
    brandId: referenceId,
    categoryId: referenceId,
    manufacturerId: referenceId,
    unitId: referenceId,
    taxRateId: referenceId,
    countryOfOrigin: optionalText(80),
    productType: z.enum(PRODUCT_TYPES).default("MEDICINE"),
    form: optionalText(80),
    dosage: optionalText(80),
    packaging: optionalText(120),
    packSize: positiveQuantitySchema.default("1"),
    purchasePrice: nonNegativeMoneySchema.default("0"),
    salePrice: nonNegativeMoneySchema.default("0"),
    discountPercent: percentSchema.default("0"),
    minStock: quantitySchema.default("0"),
    maxStock: quantitySchema.default("0"),
    reorderPoint: quantitySchema.default("0"),
    registrationNumber: optionalText(80),
    regulatoryStatus: z.enum(PRODUCT_REGULATORY_STATUSES).default("NOT_REQUIRED"),
    storageCondition: z.enum(STORAGE_CONDITIONS).default("AMBIENT"),
    storageTempMin: temperatureSchema.nullable().optional(),
    storageTempMax: temperatureSchema.nullable().optional(),
    requiresBatch: z.boolean().default(true),
    requiresSerial: z.boolean().default(false),
    isControlled: z.boolean().default(false),
    description: optionalText(4000),
    status: z.enum(CATALOGUE_STATUSES).default("ACTIVE"),
  })
  .superRefine((value, ctx) => {
    if (value.storageTempMin != null && value.storageTempMax != null && Number(value.storageTempMin) > Number(value.storageTempMax)) {
      ctx.addIssue({ code: "custom", path: ["storageTempMax"], message: "La température maximale doit être supérieure ou égale à la minimale" });
    }
    if (Number(value.maxStock) > 0 && Number(value.minStock) > Number(value.maxStock)) {
      ctx.addIssue({ code: "custom", path: ["maxStock"], message: "Le stock maximal doit être supérieur ou égal au stock minimal" });
    }
  });
export type CreateProductInput = z.infer<typeof createProductSchema>;

export const updateProductSchema = z
  .object({
    sku: codeSchema.nullable().optional(),
    internalCode: codeSchema.nullable().optional(),
    barcode: barcodeSchema.nullable().optional(),
    alternateBarcodes: z.array(barcodeSchema).max(20).optional(),
    name: z.string().trim().min(2).max(200).optional(),
    nameAr: optionalText(200),
    genericName: optionalText(200),
    brandId: referenceId,
    categoryId: referenceId,
    manufacturerId: referenceId,
    unitId: referenceId,
    taxRateId: referenceId,
    countryOfOrigin: optionalText(80),
    productType: z.enum(PRODUCT_TYPES).optional(),
    form: optionalText(80),
    dosage: optionalText(80),
    packaging: optionalText(120),
    packSize: positiveQuantitySchema.optional(),
    purchasePrice: nonNegativeMoneySchema.optional(),
    salePrice: nonNegativeMoneySchema.optional(),
    discountPercent: percentSchema.optional(),
    minStock: quantitySchema.optional(),
    maxStock: quantitySchema.optional(),
    reorderPoint: quantitySchema.optional(),
    registrationNumber: optionalText(80),
    regulatoryStatus: z.enum(PRODUCT_REGULATORY_STATUSES).optional(),
    storageCondition: z.enum(STORAGE_CONDITIONS).optional(),
    storageTempMin: temperatureSchema.nullable().optional(),
    storageTempMax: temperatureSchema.nullable().optional(),
    requiresBatch: z.boolean().optional(),
    requiresSerial: z.boolean().optional(),
    isControlled: z.boolean().optional(),
    description: optionalText(4000),
  })
  .superRefine((value, ctx) => {
    if (value.storageTempMin != null && value.storageTempMax != null && Number(value.storageTempMin) > Number(value.storageTempMax)) {
      ctx.addIssue({ code: "custom", path: ["storageTempMax"], message: "La température maximale doit être supérieure ou égale à la minimale" });
    }
  });
export type UpdateProductInput = z.infer<typeof updateProductSchema>;

export const setProductStatusSchema = z.object({
  status: z.enum(CATALOGUE_STATUSES),
  reason: z.string().trim().max(500).optional(),
});
export type SetProductStatusInput = z.infer<typeof setProductStatusSchema>;

export const PRODUCT_SORT_FIELDS = ["name", "code", "salePrice", "purchasePrice", "createdAt", "updatedAt"] as const;

export const listProductsSchema = paginationSchema.extend({
  sort: z.enum(PRODUCT_SORT_FIELDS).default("name"),
  order: z.enum(["asc", "desc"]).default("asc"),
  categoryId: uuidSchema.optional(),
  brandId: uuidSchema.optional(),
  manufacturerId: uuidSchema.optional(),
  productType: z.enum(PRODUCT_TYPES).optional(),
  status: z.enum(CATALOGUE_STATUSES).optional(),
  storageCondition: z.enum(STORAGE_CONDITIONS).optional(),
});
export type ListProductsQuery = z.infer<typeof listProductsSchema>;

export const exportProductsSchema = listProductsSchema.omit({ page: true, pageSize: true }).extend({
  format: z.enum(["csv", "xlsx", "pdf"]).default("csv"),
});
export type ExportProductsQuery = z.infer<typeof exportProductsSchema>;

export const barcodeParamSchema = z.object({ code: z.string().trim().min(1).max(64) });

// --- Catégorie ---------------------------------------------------------------

export const createCategorySchema = z.object({
  code: codeSchema,
  name: z.string().trim().min(2, "Nom requis").max(120),
  nameAr: optionalText(120),
  description: optionalText(1000),
  parentId: referenceId,
  status: z.enum(CATALOGUE_STATUSES).default("ACTIVE"),
});
export type CreateCategoryInput = z.infer<typeof createCategorySchema>;

export const updateCategorySchema = partialUpdate(createCategorySchema);
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;

export const listCategoriesSchema = z.object({
  q: z.string().trim().max(120).optional(),
  status: z.enum(CATALOGUE_STATUSES).optional(),
});
export type ListCategoriesQuery = z.infer<typeof listCategoriesSchema>;

// --- Marque ------------------------------------------------------------------

export const createBrandSchema = z.object({
  code: codeSchema,
  name: z.string().trim().min(2, "Nom requis").max(120),
  nameAr: optionalText(120),
  manufacturerId: referenceId,
  status: z.enum(CATALOGUE_STATUSES).default("ACTIVE"),
});
export type CreateBrandInput = z.infer<typeof createBrandSchema>;

export const updateBrandSchema = partialUpdate(createBrandSchema);
export type UpdateBrandInput = z.infer<typeof updateBrandSchema>;

export const listBrandsSchema = paginationSchema.extend({
  status: z.enum(CATALOGUE_STATUSES).optional(),
  manufacturerId: uuidSchema.optional(),
});
export type ListBrandsQuery = z.infer<typeof listBrandsSchema>;

// --- Fabricant ---------------------------------------------------------------

export const createManufacturerSchema = z.object({
  code: codeSchema,
  name: z.string().trim().min(2, "Nom requis").max(160),
  nameAr: optionalText(160),
  country: optionalText(80),
  address: optionalText(300),
  phone: phoneSchema.nullable().optional(),
  email: emailSchema.nullable().optional(),
  website: optionalText(200),
  licenseNumber: optionalText(80),
  notes: optionalText(2000),
  status: z.enum(CATALOGUE_STATUSES).default("ACTIVE"),
});
export type CreateManufacturerInput = z.infer<typeof createManufacturerSchema>;

export const updateManufacturerSchema = partialUpdate(createManufacturerSchema);
export type UpdateManufacturerInput = z.infer<typeof updateManufacturerSchema>;

export const listManufacturersSchema = paginationSchema.extend({
  status: z.enum(CATALOGUE_STATUSES).optional(),
  country: z.string().trim().max(80).optional(),
});
export type ListManufacturersQuery = z.infer<typeof listManufacturersSchema>;

// --- Unité -------------------------------------------------------------------

export const createUnitSchema = z.object({
  code: codeSchema,
  name: z.string().trim().min(1, "Nom requis").max(80),
  nameAr: optionalText(80),
  symbol: optionalText(12),
});
export type CreateUnitInput = z.infer<typeof createUnitSchema>;

export const updateUnitSchema = partialUpdate(createUnitSchema);
export type UpdateUnitInput = z.infer<typeof updateUnitSchema>;

// --- Taux de taxe ------------------------------------------------------------

export const createTaxRateSchema = z.object({
  code: codeSchema,
  name: z.string().trim().min(1, "Nom requis").max(80),
  ratePercent: percentSchema,
  isDefault: z.boolean().default(false),
  status: z.enum(CATALOGUE_STATUSES).default("ACTIVE"),
});
export type CreateTaxRateInput = z.infer<typeof createTaxRateSchema>;

export const updateTaxRateSchema = partialUpdate(createTaxRateSchema);
export type UpdateTaxRateInput = z.infer<typeof updateTaxRateSchema>;
