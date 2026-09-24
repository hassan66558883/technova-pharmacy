import { useQuery } from "@tanstack/react-query";
import { RotateCcw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { CustomerPicker, type CustomerOption } from "@/components/pickers/CustomerPicker";
import { ProductPicker, type ProductOption } from "@/components/pickers/ProductPicker";
import { WarehousePicker } from "@/components/pickers/WarehousePicker";
import { Button } from "@/components/ui/Button";
import { Input, Select } from "@/components/ui/Field";
import { useAuth } from "@/contexts/AuthContext";
import { api, apiList } from "@/services/api";
import { periodShortcut, type ReportDefinition, type ReportFilterKey, type ReportFilters } from "./shared";

/**
 * La barre de filtres commune.
 *
 * Elle n'affiche que les filtres que le rapport choisi accepte — le catalogue
 * le dit — et ne propose un sélecteur de tiers que si l'utilisateur a le droit
 * de lire ce référentiel.
 */

interface Reference {
  id: string;
  code?: string;
  name?: string;
  fullName?: string;
}

function useReference(path: string, key: string, enabled: boolean) {
  return useQuery({
    queryKey: ["reports", "reference", key],
    queryFn: async () => {
      const payload = await api<Reference[] | { data: Reference[] }>(path, { query: { pageSize: 200 } });
      const rows = Array.isArray(payload) ? payload : Array.isArray((payload as { data?: unknown })?.data) ? (payload as { data: Reference[] }).data : [];
      return rows.map((row) => ({ id: row.id, label: [row.code, row.name ?? row.fullName].filter(Boolean).join(" — ") || row.id }));
    },
    enabled,
    staleTime: 300_000,
  });
}

function useSuppliers(enabled: boolean) {
  return useQuery({
    queryKey: ["reports", "reference", "suppliers"],
    queryFn: async () => {
      const payload = await apiList<Reference>("/fournisseurs", { query: { pageSize: 200 } });
      return payload.data.map((row) => ({ id: row.id, label: [row.code, row.name].filter(Boolean).join(" — ") }));
    },
    enabled,
    staleTime: 300_000,
  });
}

export interface ReportFiltersProps {
  definition: ReportDefinition | undefined;
  filters: ReportFilters;
  onChange: (patch: Partial<ReportFilters>) => void;
  onReset: () => void;
  customer: CustomerOption | null;
  onCustomerChange: (customer: CustomerOption | null) => void;
  product: ProductOption | null;
  onProductChange: (product: ProductOption | null) => void;
}

export function ReportFilters({ definition, filters, onChange, onReset, customer, onCustomerChange, product, onProductChange }: ReportFiltersProps) {
  const { t } = useTranslation();
  const { can, user } = useAuth();
  const accepts = (key: ReportFilterKey) => definition?.filters.includes(key) ?? false;

  const categories = useReference("/categories", "categories", accepts("categoryId") && can("categories.view"));
  const cashiers = useReference("/users", "cashiers", accepts("cashierId") && can("users.view"));
  const suppliers = useSuppliers(accepts("supplierId") && can("suppliers.view"));

  const shortcut = (kind: "today" | "week" | "month" | "year") => onChange(periodShortcut(kind));

  return (
    <section className="card mb-4 p-4 print:hidden" aria-label={t("reports.filters.legend")}>
      <div className="flex flex-wrap items-end gap-3">
        {accepts("from") ? (
          <>
            <Input type="date" label={t("reports.filters.from")} value={filters.from} onChange={(event) => onChange({ from: event.target.value })} wrapperClassName="w-44" />
            <Input type="date" label={t("reports.filters.to")} value={filters.to} onChange={(event) => onChange({ to: event.target.value })} wrapperClassName="w-44" />
            <div className="flex flex-wrap items-center gap-1.5 pb-1" role="group" aria-label={t("reports.filters.shortcuts")}>
              {(["today", "week", "month", "year"] as const).map((kind) => (
                <Button key={kind} size="sm" variant="secondary" onClick={() => shortcut(kind)}>
                  {t(`reports.filters.${kind}`)}
                </Button>
              ))}
            </div>
          </>
        ) : null}

        {accepts("groupBy") ? (
          <Select label={t("reports.filters.groupBy")} value={filters.groupBy ?? "day"} onChange={(event) => onChange({ groupBy: event.target.value })} wrapperClassName="w-44">
            <option value="day">{t("reports.filters.day")}</option>
            <option value="week">{t("reports.filters.weekly")}</option>
            <option value="month">{t("reports.filters.monthly")}</option>
          </Select>
        ) : null}

        {accepts("branchId") && (user?.branches.length ?? 0) > 1 ? (
          <Select label={t("reports.filters.branch")} value={filters.branchId ?? ""} onChange={(event) => onChange({ branchId: event.target.value })} wrapperClassName="w-56">
            {user?.allBranches ? <option value="">{t("reports.filters.allBranches")}</option> : <option value="">{t("reports.filters.myBranches")}</option>}
            {(user?.branches ?? []).map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.name}
              </option>
            ))}
          </Select>
        ) : null}

        {accepts("warehouseId") ? (
          <WarehousePicker label={t("reports.filters.warehouse")} value={filters.warehouseId ?? ""} onChange={(id) => onChange({ warehouseId: id })} allowAll wrapperClassName="w-60" />
        ) : null}

        {accepts("categoryId") && can("categories.view") ? (
          <Select label={t("reports.filters.category")} value={filters.categoryId ?? ""} onChange={(event) => onChange({ categoryId: event.target.value })} wrapperClassName="w-56">
            <option value="">{t("reports.filters.all")}</option>
            {(categories.data ?? []).map((row) => (
              <option key={row.id} value={row.id}>
                {row.label}
              </option>
            ))}
          </Select>
        ) : null}

        {accepts("supplierId") && can("suppliers.view") ? (
          <Select label={t("reports.filters.supplier")} value={filters.supplierId ?? ""} onChange={(event) => onChange({ supplierId: event.target.value })} wrapperClassName="w-60">
            <option value="">{t("reports.filters.all")}</option>
            {(suppliers.data ?? []).map((row) => (
              <option key={row.id} value={row.id}>
                {row.label}
              </option>
            ))}
          </Select>
        ) : null}

        {accepts("cashierId") && can("users.view") ? (
          <Select label={t("reports.filters.cashier")} value={filters.cashierId ?? ""} onChange={(event) => onChange({ cashierId: event.target.value })} wrapperClassName="w-56">
            <option value="">{t("reports.filters.all")}</option>
            {(cashiers.data ?? []).map((row) => (
              <option key={row.id} value={row.id}>
                {row.label}
              </option>
            ))}
          </Select>
        ) : null}

        {accepts("customerId") && can("customers.view") ? (
          <CustomerPicker
            label={t("reports.filters.customer")}
            value={customer}
            onChange={(next) => {
              onCustomerChange(next);
              onChange({ customerId: next?.id ?? "" });
            }}
            wrapperClassName="w-64"
          />
        ) : null}

        {accepts("productId") && can("products.view") ? (
          <ProductPicker
            label={t("reports.filters.product")}
            value={product}
            onChange={(next) => {
              onProductChange(next);
              onChange({ productId: next?.id ?? "" });
            }}
            wrapperClassName="w-64"
          />
        ) : null}

        {accepts("days") ? (
          <Input type="number" min={1} max={3650} label={t("reports.filters.days")} value={filters.days ?? "180"} onChange={(event) => onChange({ days: event.target.value })} wrapperClassName="w-44" />
        ) : null}

        <div className="ms-auto pb-1">
          <Button variant="ghost" size="sm" icon={<RotateCcw className="size-4" aria-hidden />} onClick={onReset}>
            {t("reports.filters.reset")}
          </Button>
        </div>
      </div>
    </section>
  );
}
