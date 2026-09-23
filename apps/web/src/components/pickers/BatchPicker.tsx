import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Select } from "@/components/ui/Field";
import { apiList } from "@/services/api";
import { formatDate, formatQuantity } from "@/utils/format";

export interface BatchOption {
  id: string;
  batchNumber: string;
  expiresAt: string;
  status: string;
  quantityOnHand: string;
  unitCost: string;
}

interface BatchPickerProps {
  label: string;
  productId: string | null;
  warehouseId?: string | null;
  value: string;
  onChange: (batch: BatchOption | null) => void;
  /** Sans lot précis : le service choisit en FEFO. */
  allowNone?: boolean;
  status?: string;
  error?: string | undefined;
  disabled?: boolean;
  wrapperClassName?: string;
}

/** Les lots d'un produit (dans un entrepôt) qui ont encore du stock — `GET /stocks/lots`. */
export function BatchPicker({ label, productId, warehouseId, value, onChange, allowNone = false, status, error, disabled, wrapperClassName = "" }: BatchPickerProps) {
  const { t } = useTranslation();
  const batches = useQuery({
    queryKey: ["batches", "picker", productId, warehouseId ?? null, status ?? null],
    queryFn: () => apiList<BatchOption>("/stocks/lots", { query: { productId, warehouseId: warehouseId ?? undefined, status, inStockOnly: true, pageSize: 100 } }),
    enabled: Boolean(productId),
  });
  const rows = batches.data?.data ?? [];
  return (
    <Select
      label={label}
      value={value}
      disabled={disabled || !productId}
      error={error}
      wrapperClassName={wrapperClassName}
      onChange={(event) => onChange(rows.find((b) => b.id === event.target.value) ?? null)}
    >
      <option value="">{allowNone ? t("stock.pickers.fefoAuto") : t("stock.pickers.chooseBatch")}</option>
      {rows.map((b) => (
        <option key={b.id} value={b.id}>
          {b.batchNumber} — {formatDate(b.expiresAt)} — {formatQuantity(b.quantityOnHand)} ({t(`status.${b.status}`)})
        </option>
      ))}
    </Select>
  );
}
