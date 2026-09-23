import { STOCK_TRANSACTION_TYPES } from "@medpharma/shared";
import { useQuery } from "@tanstack/react-query";
import { Download, FileDown } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { WarehousePicker } from "@/components/pickers/WarehousePicker";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { TableSkeleton } from "@/components/ui/Cards";
import { Input, Select } from "@/components/ui/Field";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, Pagination, TableShell, Td, Th, Toolbar, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { useListQuery } from "@/hooks/useListQuery";
import { apiDownload, apiList } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDateTime, formatMoney, formatQuantity } from "@/utils/format";
import { SearchBox, SignedQuantity, type MovementRow } from "./shared";

const INBOUND = new Set(["PURCHASE_RECEIPT", "CUSTOMER_RETURN", "TRANSFER_IN", "OPENING_STOCK", "RESERVATION_RELEASE"]);

export function movementTone(type: string, quantity: string): "success" | "danger" | "warning" | "info" {
  if (type === "RESERVATION" || type === "RESERVATION_RELEASE") return "info";
  if (type === "ADJUSTMENT" || type === "INVENTORY_COUNT") return "warning";
  return INBOUND.has(type) || !quantity.startsWith("-") ? "success" : "danger";
}

/** Le journal des mouvements (§17) : filtrable, exportable, jamais modifiable. */
export function StockMovementsPage() {
  const { t } = useTranslation();
  const { can, user } = useAuth();
  const toast = useToast();
  const list = useListQuery();
  const [exporting, setExporting] = useState(false);
  const currency = user?.companyCurrency ?? "XAF";
  const query = { q: list.q, warehouseId: list.filters.warehouseId, transactionType: list.filters.transactionType, from: list.filters.from, to: list.filters.to, productId: list.filters.productId, batchId: list.filters.batchId };

  const movements = useQuery({
    queryKey: ["stock", "movements", list.page, list.pageSize, query],
    queryFn: () => apiList<MovementRow>("/stocks/mouvements", { query: { page: list.page, pageSize: list.pageSize, ...query } }),
  });

  const exportFile = async (format: "csv" | "xlsx" | "pdf") => {
    setExporting(true);
    try {
      await apiDownload("/stocks/mouvements/export", `mouvements-stock.${format}`, { ...query, format });
    } catch (error) {
      toast.error(apiErrorMessage(error, t));
    } finally {
      setExporting(false);
    }
  };

  const rows = movements.data?.data ?? [];
  return (
    <>
      <PageHeader
        title={t("stock.movements.title")}
        subtitle={t("stock.movements.subtitle")}
        actions={
          can("stock.export") ? (
            <>
              <Button variant="secondary" loading={exporting} icon={<Download className="size-4" aria-hidden />} onClick={() => void exportFile("xlsx")}>
                {t("stock.movements.exportXlsx")}
              </Button>
              <Button variant="ghost" loading={exporting} onClick={() => void exportFile("csv")}>
                {t("stock.movements.exportCsv")}
              </Button>
              <Button variant="ghost" loading={exporting} icon={<FileDown className="size-4" aria-hidden />} onClick={() => void exportFile("pdf")}>
                {t("common.exportPdf")}
              </Button>
            </>
          ) : null
        }
      />
      <Toolbar>
        <SearchBox value={list.search} onChange={list.setSearch} placeholder={t("stock.movements.searchPlaceholder")} />
        <WarehousePicker label={t("stock.common.warehouse")} value={list.filters.warehouseId ?? ""} onChange={(id) => list.setFilter("warehouseId", id)} allowAll wrapperClassName="w-56" />
        <Select label={t("stock.movements.type")} value={list.filters.transactionType ?? ""} onChange={(e) => list.setFilter("transactionType", e.target.value)} wrapperClassName="w-56">
          <option value="">{t("common.all")}</option>
          {STOCK_TRANSACTION_TYPES.map((type) => (
            <option key={type} value={type}>
              {t(`stock.movementTypes.${type}`)}
            </option>
          ))}
        </Select>
        <Input type="date" label={t("common.from")} value={list.filters.from ?? ""} onChange={(e) => list.setFilter("from", e.target.value)} wrapperClassName="w-40" />
        <Input type="date" label={t("common.to")} value={list.filters.to ?? ""} onChange={(e) => list.setFilter("to", e.target.value)} wrapperClassName="w-40" />
      </Toolbar>

      {movements.isLoading ? (
        <TableSkeleton columns={8} />
      ) : rows.length === 0 ? (
        <div className="card">
          <EmptyState title={t("stock.movements.empty")} description={t("stock.movements.emptyHint")} />
        </div>
      ) : (
        <TableShell minWidth="72rem">
          <thead>
            <tr>
              <Th>{t("common.date")}</Th>
              <Th>{t("stock.movements.type")}</Th>
              <Th>{t("stock.common.product")}</Th>
              <Th>{t("stock.common.warehouse")}</Th>
              <Th>{t("stock.common.batch")}</Th>
              <Th align="end">{t("stock.common.quantity")}</Th>
              <Th align="end">{t("stock.movements.balanceAfter")}</Th>
              <Th align="end">{t("stock.common.value")}</Th>
              <Th>{t("stock.movements.reference")}</Th>
              <Th>{t("stock.movements.user")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Tr key={row.id}>
                <Td className="tabular text-xs whitespace-nowrap">{formatDateTime(row.createdAt)}</Td>
                <Td>
                  <Badge tone={movementTone(row.transactionType, row.quantity)}>{t(`stock.movementTypes.${row.transactionType}`)}</Badge>
                </Td>
                <Td>
                  <p className="text-ink-900 font-semibold">{row.product.name}</p>
                  <p className="text-ink-500 text-xs">{row.product.code}</p>
                </Td>
                <Td>
                  {row.warehouse.name}
                  {row.sourceLocation || row.destinationLocation ? <p className="text-ink-500 text-xs">{[row.sourceLocation?.code, row.destinationLocation?.code].filter(Boolean).join(" → ")}</p> : null}
                </Td>
                <Td className="text-xs">{row.batch?.batchNumber ?? "—"}</Td>
                <Td align="end">
                  <SignedQuantity value={row.quantity} unit={row.product.unitSymbol} />
                </Td>
                <Td align="end" className="tabular">{row.balanceAfter ? formatQuantity(row.balanceAfter) : "—"}</Td>
                <Td align="end" className="tabular">{formatMoney(row.totalCost, currency)}</Td>
                <Td className="text-xs">
                  {row.referenceNumber ?? row.referenceType ?? "—"}
                  {row.reason ? <p className="text-ink-500 max-w-56 truncate" title={row.reason}>{row.reason}</p> : null}
                </Td>
                <Td className="text-xs">{row.user?.fullName ?? t("stock.movements.system")}</Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {movements.data ? <Pagination {...movements.data.meta} onPageChange={list.setPage} /> : null}
    </>
  );
}
