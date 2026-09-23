import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/contexts/AuthContext";
import { api, apiList } from "@/services/api";

/** Types et petites briques partagés par les pages du catalogue. */

export interface NamedRef {
  id: string;
  code: string;
  name: string;
  nameAr: string | null;
}

export interface ProductRow {
  id: string;
  code: string;
  sku: string | null;
  internalCode: string | null;
  barcode: string | null;
  alternateBarcodes: string[];
  name: string;
  nameAr: string | null;
  genericName: string | null;
  brandId: string | null;
  categoryId: string | null;
  manufacturerId: string | null;
  unitId: string | null;
  taxRateId: string | null;
  countryOfOrigin: string | null;
  productType: string;
  form: string | null;
  dosage: string | null;
  packaging: string | null;
  packSize: string;
  purchasePrice: string;
  salePrice: string;
  discountPercent: string;
  minStock: string;
  maxStock: string;
  reorderPoint: string;
  registrationNumber: string | null;
  verificationUrl: string;
  regulatoryStatus: string;
  storageCondition: string;
  storageTempMin: string | null;
  storageTempMax: string | null;
  requiresBatch: boolean;
  requiresSerial: boolean;
  isControlled: boolean;
  description: string | null;
  imageUrl: string | null;
  status: string;
  createdAt: string;
  updatedAt: string;
  brand: NamedRef | null;
  category: NamedRef | null;
  manufacturer: NamedRef | null;
  unit: (NamedRef & { symbol: string | null }) | null;
  taxRate: { id: string; code: string; name: string; ratePercent: string } | null;
}

export interface CategoryRow extends NamedRef {
  parentId: string | null;
  description: string | null;
  status: string;
  parent: { id: string; name: string } | null;
  productCount: number;
  childCount: number;
}

export interface BrandRow extends NamedRef {
  manufacturerId: string | null;
  status: string;
  manufacturer: { id: string; name: string } | null;
  productCount: number;
}

export interface ManufacturerRow extends NamedRef {
  country: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  licenseNumber: string | null;
  notes: string | null;
  status: string;
  productCount: number;
  brandCount: number;
}

export interface UnitRow extends NamedRef {
  symbol: string | null;
  productCount: number;
}

export interface TaxRateRow {
  id: string;
  code: string;
  name: string;
  ratePercent: string;
  isDefault: boolean;
  status: string;
  productCount: number;
}

/** Le libellé dans la langue active, avec repli sur le français. */
export function localName(row: { name: string; nameAr: string | null } | null | undefined, language: string): string {
  if (!row) return "—";
  return language === "ar" && row.nameAr ? row.nameAr : row.name;
}

/** Les référentiels dont les formulaires ont besoin, chargés une fois et gardés en cache. */
export function useCatalogueReferences() {
  const { can } = useAuth();
  const categories = useQuery({ queryKey: ["categories"], queryFn: () => api<CategoryRow[]>("/categories"), enabled: can("categories.view"), staleTime: 60_000 });
  const brands = useQuery({ queryKey: ["brands", "all"], queryFn: () => apiList<BrandRow>("/marques", { query: { pageSize: 200 } }), enabled: can("brands.view"), staleTime: 60_000 });
  const manufacturers = useQuery({ queryKey: ["manufacturers", "all"], queryFn: () => apiList<ManufacturerRow>("/fabricants", { query: { pageSize: 200 } }), enabled: can("manufacturers.view"), staleTime: 60_000 });
  const units = useQuery({ queryKey: ["units"], queryFn: () => api<UnitRow[]>("/unites"), enabled: can("settings.view"), staleTime: 60_000 });
  const taxRates = useQuery({ queryKey: ["taxRates"], queryFn: () => api<TaxRateRow[]>("/taxes"), enabled: can("settings.view"), staleTime: 60_000 });
  return {
    categories: categories.data ?? [],
    brands: brands.data?.data ?? [],
    manufacturers: manufacturers.data?.data ?? [],
    units: units.data ?? [],
    taxRates: taxRates.data ?? [],
  };
}

/** Un champ de recherche de barre d'outils, identique sur toutes les listes. */
export function SearchInput({ value, onChange, placeholder }: { value: string; onChange: (value: string) => void; placeholder: string }) {
  const { t } = useTranslation();
  return (
    <div className="relative min-w-64 flex-1">
      <Search className="text-ink-400 pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2" aria-hidden />
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="border-ink-200 bg-surface text-ink-900 h-10 w-full rounded-lg border ps-9 pe-3 text-sm" aria-label={t("common.search")} />
    </div>
  );
}

export function FormAlert({ message, className = "" }: { message: string | null; className?: string }) {
  if (!message) return null;
  return (
    <p className={`rounded-md border border-bad-100 bg-bad-50 px-3 py-2 text-sm text-bad-700 ${className}`} role="alert">
      {message}
    </p>
  );
}

/** "" → null pour les champs facultatifs : l'API distingue « effacé » de « inchangé ». */
export function nullable(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
}

/** Une catégorie et toute sa descendance — pour exclure les parents impossibles. */
export function descendantIds(categories: CategoryRow[], rootId: string): Set<string> {
  const out = new Set<string>([rootId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const c of categories) {
      if (c.parentId && out.has(c.parentId) && !out.has(c.id)) {
        out.add(c.id);
        grew = true;
      }
    }
  }
  return out;
}
