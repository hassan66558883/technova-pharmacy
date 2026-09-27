import { CURRENCIES, SUPPLIER_STATUSES } from "@technova/shared";
import { useQuery } from "@tanstack/react-query";
import { Download, FileDown, Plus, Search } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { StatusBadge } from "@/components/ui/Badge";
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
import { currencyLabel, todayIso } from "@/utils/format";
import { RatingStars } from "./RatingStars";
import type { SupplierRow } from "./types";

export function SuppliersListPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const list = useListQuery();
  const [exporting, setExporting] = useState<"csv" | "xlsx" | "pdf" | null>(null);

  const suppliers = useQuery({
    queryKey: ["suppliers", list.page, list.pageSize, list.q, list.filters],
    queryFn: () => apiList<SupplierRow>("/fournisseurs", { query: { page: list.page, pageSize: list.pageSize, q: list.q, ...list.filters } }),
  });

  const exportAs = async (format: "csv" | "xlsx" | "pdf") => {
    setExporting(format);
    try {
      await apiDownload("/fournisseurs/export", `fournisseurs-${todayIso()}.${format}`, { format, q: list.q, ...list.filters });
      toast.success(t("suppliers.exported"));
    } catch (error) {
      toast.error(apiErrorMessage(error, t));
    } finally {
      setExporting(null);
    }
  };

  const rows = suppliers.data?.data ?? [];

  return (
    <>
      <PageHeader
        title={t("suppliers.title")}
        subtitle={t("suppliers.subtitle")}
        actions={
          <>
            {can("suppliers.export") ? (
              <>
                <Button variant="secondary" icon={<Download className="size-4" aria-hidden />} loading={exporting === "csv"} onClick={() => void exportAs("csv")}>
                  {t("suppliers.exportCsv")}
                </Button>
                <Button variant="secondary" icon={<Download className="size-4" aria-hidden />} loading={exporting === "xlsx"} onClick={() => void exportAs("xlsx")}>
                  {t("suppliers.exportXlsx")}
                </Button>
                <Button variant="secondary" icon={<FileDown className="size-4" aria-hidden />} loading={exporting === "pdf"} onClick={() => void exportAs("pdf")}>
                  {t("common.exportPdf")}
                </Button>
              </>
            ) : null}
            {can("suppliers.create") ? (
              <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => navigate("/fournisseurs/nouveau")}>
                {t("suppliers.new")}
              </Button>
            ) : null}
          </>
        }
      />

      <Toolbar>
        <div className="relative min-w-64 flex-1">
          <Search className="text-ink-400 pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2" aria-hidden />
          <input
            value={list.search}
            onChange={(e) => list.setSearch(e.target.value)}
            placeholder={t("suppliers.searchPlaceholder")}
            className="border-ink-200 bg-surface text-ink-900 h-10 w-full rounded-lg border ps-9 pe-3 text-sm"
            aria-label={t("common.search")}
          />
        </div>
        <Select label={t("common.status")} value={list.filters.status ?? ""} onChange={(e) => list.setFilter("status", e.target.value)} wrapperClassName="w-40">
          <option value="">{t("common.all")}</option>
          {SUPPLIER_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`status.${s}`)}
            </option>
          ))}
        </Select>
        <Input label={t("common.country")} value={list.filters.country ?? ""} onChange={(e) => list.setFilter("country", e.target.value)} wrapperClassName="w-44" />
        <Select label={t("suppliers.currency")} value={list.filters.currency ?? ""} onChange={(e) => list.setFilter("currency", e.target.value)} wrapperClassName="w-32">
          <option value="">{t("common.all")}</option>
          {CURRENCIES.map((c) => (
            <option key={c} value={c}>
              {currencyLabel(c)}
            </option>
          ))}
        </Select>
      </Toolbar>

      {suppliers.isLoading ? (
        <TableSkeleton columns={8} />
      ) : rows.length === 0 ? (
        <div className="card">
          <EmptyState title={t("suppliers.empty")} description={t("suppliers.emptyHint")} />
        </div>
      ) : (
        <TableShell minWidth="64rem">
          <thead>
            <tr>
              <Th>{t("common.code")}</Th>
              <Th>{t("common.name")}</Th>
              <Th>{t("common.country")}</Th>
              <Th>{t("suppliers.contact")}</Th>
              <Th>{t("common.phone")}</Th>
              <Th>{t("suppliers.paymentTerm")}</Th>
              <Th>{t("suppliers.currency")}</Th>
              <Th>{t("suppliers.rating")}</Th>
              <Th>{t("common.status")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Tr key={row.id} onClick={() => navigate(`/fournisseurs/${row.id}`)}>
                <Td className="tabular text-xs">{row.code}</Td>
                <Td>
                  <p className="text-ink-900 font-semibold">{row.name}</p>
                  {row.legalName ? <p className="text-ink-500 text-xs">{row.legalName}</p> : null}
                </Td>
                <Td>{[row.city, row.country].filter(Boolean).join(", ") || "—"}</Td>
                <Td>{row.contactName ?? "—"}</Td>
                <Td className="tabular">{row.phone ?? "—"}</Td>
                <Td>{t("suppliers.days", { count: row.paymentTermDays })}</Td>
                <Td>{currencyLabel(row.currency)}</Td>
                <Td>
                  <RatingStars value={row.rating} />
                </Td>
                <Td>
                  <StatusBadge status={row.status} />
                </Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {suppliers.data ? <Pagination {...suppliers.data.meta} onPageChange={list.setPage} /> : null}
    </>
  );
}
