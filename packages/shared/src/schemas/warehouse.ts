import { z } from "zod";
import { WAREHOUSE_ZONE_TYPES } from "../constants/statuses.js";
import { codeSchema, paginationSchema, phoneSchema, uuidSchema } from "./common.js";

/**
 * Entrepôts, zones et emplacements (§16).
 *
 * Les températures circulent en chaînes décimales à une décimale ("2.0",
 * "8.0"), comme la colonne `numeric(5,1)` qui les porte. Les codes sont
 * normalisés en majuscules : un emplacement se lit sur une étiquette.
 */

const entityStatusSchema = z.enum(["ACTIVE", "INACTIVE"]);

/** Même forme que la température de stockage d'un produit (catalogue). */
const zoneTemperatureSchema = z
  .string()
  .trim()
  .regex(/^-?\d{1,3}(\.\d)?$/, "Température en °C avec au plus 1 décimale");

const upper = (value: string) => value.toUpperCase();

/**
 * Les valeurs par défaut ne vivent que dans les schémas de création :
 * `.partial()` conserve un `.default()`, et une modification partielle
 * remettrait silencieusement un drapeau à sa valeur initiale.
 */
const warehouseFields = {
  code: codeSchema.transform(upper),
  name: z.string().trim().min(2).max(120),
  nameAr: z.string().trim().max(120).nullable().optional(),
  address: z.string().trim().max(400).nullable().optional(),
  city: z.string().trim().max(80).nullable().optional(),
  phone: phoneSchema.nullable().optional(),
  branchId: uuidSchema.nullable().optional(),
  managerId: uuidSchema.nullable().optional(),
};

export const createWarehouseSchema = z.object({
  ...warehouseFields,
  isMain: z.boolean().default(false),
  allowNegativeStock: z.boolean().default(false),
});
export type CreateWarehouseInput = z.infer<typeof createWarehouseSchema>;

export const updateWarehouseSchema = z.object({ ...warehouseFields, isMain: z.boolean(), allowNegativeStock: z.boolean() }).partial();
export type UpdateWarehouseInput = z.infer<typeof updateWarehouseSchema>;

export const setWarehouseStatusSchema = z.object({
  status: entityStatusSchema,
  reason: z.string().trim().max(300).optional(),
});
export type SetWarehouseStatusInput = z.infer<typeof setWarehouseStatusSchema>;

export const listWarehousesSchema = paginationSchema.extend({
  status: entityStatusSchema.optional(),
  branchId: uuidSchema.optional(),
});
export type ListWarehousesQuery = z.infer<typeof listWarehousesSchema>;

export const warehouseZoneTypeSchema = z.enum(WAREHOUSE_ZONE_TYPES);

const zoneFields = {
  code: codeSchema.transform(upper),
  name: z.string().trim().min(2).max(120),
  nameAr: z.string().trim().max(120).nullable().optional(),
  tempMin: zoneTemperatureSchema.nullable().optional(),
  tempMax: zoneTemperatureSchema.nullable().optional(),
};

export const createWarehouseZoneSchema = z.object({
  ...zoneFields,
  zoneType: warehouseZoneTypeSchema.default("STANDARD"),
  status: entityStatusSchema.default("ACTIVE"),
});
export type CreateWarehouseZoneInput = z.infer<typeof createWarehouseZoneSchema>;

export const updateWarehouseZoneSchema = z.object({ ...zoneFields, zoneType: warehouseZoneTypeSchema, status: entityStatusSchema }).partial();
export type UpdateWarehouseZoneInput = z.infer<typeof updateWarehouseZoneSchema>;

const locationPartSchema = z.string().trim().max(20).nullable().optional();

const locationFields = {
  code: codeSchema.transform(upper),
  zoneId: uuidSchema.nullable().optional(),
  aisle: locationPartSchema,
  rack: locationPartSchema,
  shelf: locationPartSchema,
  bin: locationPartSchema,
  barcode: z.string().trim().max(60).nullable().optional(),
};

export const createWarehouseLocationSchema = z.object({ ...locationFields, status: entityStatusSchema.default("ACTIVE") });
export type CreateWarehouseLocationInput = z.infer<typeof createWarehouseLocationSchema>;

export const updateWarehouseLocationSchema = z.object({ ...locationFields, status: entityStatusSchema }).partial();
export type UpdateWarehouseLocationInput = z.infer<typeof updateWarehouseLocationSchema>;

export const listWarehouseLocationsSchema = paginationSchema.extend({
  zoneId: uuidSchema.optional(),
  status: entityStatusSchema.optional(),
});
export type ListWarehouseLocationsQuery = z.infer<typeof listWarehouseLocationsSchema>;

/** Limite d'une génération en série : au-delà, on procède par zone. */
export const MAX_GENERATED_LOCATIONS = 2000;

/**
 * Génération en série : les rayons sont lettrés (A, B, C…), les étagères et
 * les casiers numérotés sur deux chiffres. Avec le préfixe « » (vide),
 * 1 rayon, 2 étagères et 3 casiers on obtient A-01-01 … A-02-03 ; avec le
 * préfixe « FRD », FRDA-01-01.
 */
export const generateLocationsSchema = z
  .object({
    zoneId: uuidSchema.nullable().optional(),
    prefix: z
      .string()
      .trim()
      .max(6)
      .regex(/^[A-Za-z0-9]*$/, "Lettres et chiffres uniquement")
      .default("")
      .transform(upper),
    aisles: z.number().int().min(1).max(26),
    shelves: z.number().int().min(1).max(99),
    bins: z.number().int().min(1).max(99),
  })
  .refine((v) => v.aisles * v.shelves * v.bins <= MAX_GENERATED_LOCATIONS, {
    message: `Au plus ${MAX_GENERATED_LOCATIONS} emplacements par génération`,
    path: ["bins"],
  });
export type GenerateLocationsInput = z.infer<typeof generateLocationsSchema>;

export const warehouseZoneParamsSchema = z.object({ id: uuidSchema, zoneId: uuidSchema });
export const warehouseLocationParamsSchema = z.object({ id: uuidSchema, locationId: uuidSchema });

/** Le code-barres par défaut d'un emplacement : WH-<entrepôt>-<emplacement>. */
export function defaultLocationBarcode(warehouseCode: string, locationCode: string): string {
  return `WH-${warehouseCode}-${locationCode}`;
}

/** Les codes produits par une génération en série, dans l'ordre. */
export function generatedLocationCodes(input: GenerateLocationsInput): Array<{ code: string; aisle: string; shelf: string; bin: string }> {
  const out: Array<{ code: string; aisle: string; shelf: string; bin: string }> = [];
  const pad = (n: number) => String(n).padStart(2, "0");
  for (let a = 0; a < input.aisles; a += 1) {
    const aisle = String.fromCharCode(65 + a);
    for (let s = 1; s <= input.shelves; s += 1) {
      for (let b = 1; b <= input.bins; b += 1) {
        out.push({ code: `${input.prefix}${aisle}-${pad(s)}-${pad(b)}`, aisle, shelf: pad(s), bin: pad(b) });
      }
    }
  }
  return out;
}

/** Les zones créées avec chaque entrepôt : au moins une quarantaine, toujours. */
export const DEFAULT_WAREHOUSE_ZONES: ReadonlyArray<{
  code: string;
  name: string;
  nameAr: string;
  zoneType: (typeof WAREHOUSE_ZONE_TYPES)[number];
  tempMin?: string;
  tempMax?: string;
}> = [
  { code: "REC", name: "Réception", nameAr: "الاستلام", zoneType: "RECEIVING" },
  { code: "STD", name: "Stockage standard", nameAr: "التخزين العادي", zoneType: "STANDARD" },
  { code: "FRD", name: "Zone froide (2–8 °C)", nameAr: "المنطقة الباردة (2–8 °م)", zoneType: "COLD", tempMin: "2.0", tempMax: "8.0" },
  { code: "QUA", name: "Quarantaine", nameAr: "الحجر الصحي", zoneType: "QUARANTINE" },
  { code: "DOM", name: "Produits endommagés", nameAr: "المنتجات التالفة", zoneType: "DAMAGED" },
  { code: "EXP", name: "Produits expirés", nameAr: "المنتجات منتهية الصلاحية", zoneType: "EXPIRED" },
  { code: "EXPED", name: "Expédition", nameAr: "الشحن", zoneType: "SHIPPING" },
];
