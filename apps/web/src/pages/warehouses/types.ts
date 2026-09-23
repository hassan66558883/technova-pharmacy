import type { Tone } from "@/components/ui/Badge";

/** Formes renvoyées par `/entrepots`. Les montants restent des chaînes décimales. */

export interface WarehouseRow {
  id: string;
  code: string;
  name: string;
  nameAr: string | null;
  address: string | null;
  city: string | null;
  phone: string | null;
  branchId: string | null;
  managerId: string | null;
  isMain: boolean;
  allowNegativeStock: boolean;
  status: string;
  branch: { id: string; name: string } | null;
  manager: { id: string; fullName: string; email: string } | null;
  zoneCount: number;
  locationCount: number;
  products: number;
  stockValue: string;
}

export interface ZoneRow {
  id: string;
  warehouseId: string;
  code: string;
  name: string;
  nameAr: string | null;
  zoneType: string;
  tempMin: string | null;
  tempMax: string | null;
  status: string;
  locationCount: number;
}

export interface LocationRow {
  id: string;
  warehouseId: string;
  zoneId: string | null;
  code: string;
  aisle: string | null;
  rack: string | null;
  shelf: string | null;
  bin: string | null;
  barcode: string | null;
  status: string;
  zone: { id: string; code: string; name: string; nameAr: string | null; zoneType: string } | null;
}

export interface WarehouseSummary {
  zones: number;
  locations: number;
  activeLocations: number;
  products: number;
  stockValue: string;
  byZone: ZoneRow[];
}

export interface LabelSheet {
  warehouse: { id: string; code: string; name: string; nameAr: string | null };
  labels: Array<{ id: string; code: string; barcode: string; zone: { code: string; name: string; nameAr: string | null } | null }>;
}

export interface ManagerCandidate {
  id: string;
  fullName: string;
  email: string;
}

const ZONE_TONES: Record<string, Tone> = {
  STANDARD: "neutral",
  COLD: "info",
  QUARANTINE: "warning",
  DAMAGED: "danger",
  EXPIRED: "danger",
  RECEIVING: "progress",
  SHIPPING: "success",
};

export function zoneTone(zoneType: string): Tone {
  return ZONE_TONES[zoneType] ?? "neutral";
}

/** Le nom dans la langue active, avec repli sur le français. */
export function localizedName(item: { name: string; nameAr: string | null } | null | undefined, language: string): string {
  if (!item) return "—";
  return language === "ar" && item.nameAr ? item.nameAr : item.name;
}

/** « 2 à 8 °C », ou rien. */
export function formatTemperatureRange(min: string | null, max: string | null): string | null {
  if (min === null && max === null) return null;
  if (min !== null && max !== null) return `${min} – ${max} °C`;
  return `${min ?? "…"} – ${max ?? "…"} °C`;
}
