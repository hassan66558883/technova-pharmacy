import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Select } from "@/components/ui/Field";
import { api } from "@/services/api";

export interface WarehouseOption {
  id: string;
  code: string;
  name: string;
}

/** `GET /entrepots` renvoie soit une liste paginée `{ data, meta }`, soit un tableau : on accepte les deux. */
export function useWarehouses(enabled = true) {
  return useQuery({
    queryKey: ["warehouses", "picker"],
    queryFn: async () => {
      const payload = await api<WarehouseOption[] | { data: WarehouseOption[] }>("/entrepots", { query: { pageSize: 200 } });
      const rows = Array.isArray(payload) ? payload : Array.isArray((payload as { data?: unknown })?.data) ? (payload as { data: WarehouseOption[] }).data : [];
      return rows.map((w) => ({ id: w.id, code: w.code, name: w.name }));
    },
    enabled,
    staleTime: 60_000,
  });
}

interface WarehousePickerProps {
  label: string;
  value: string;
  onChange: (warehouseId: string) => void;
  /** Propose « Tous » en tête (filtre) ; sinon un choix est obligatoire. */
  allowAll?: boolean;
  error?: string | undefined;
  required?: boolean;
  disabled?: boolean;
  wrapperClassName?: string;
}

export function WarehousePicker({ label, value, onChange, allowAll = false, error, required, disabled, wrapperClassName = "" }: WarehousePickerProps) {
  const { t } = useTranslation();
  const warehouses = useWarehouses();
  return (
    <Select label={label} value={value} onChange={(event) => onChange(event.target.value)} error={error} required={required} disabled={disabled} wrapperClassName={wrapperClassName}>
      <option value="">{allowAll ? t("common.all") : t("stock.pickers.chooseWarehouse")}</option>
      {(warehouses.data ?? []).map((w) => (
        <option key={w.id} value={w.id}>
          {w.code} — {w.name}
        </option>
      ))}
    </Select>
  );
}
