import { CUSTOMER_STATUSES, CUSTOMER_TYPES } from "@medpharma/shared";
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
import { formatMoney } from "@/utils/format";
import { useSalesReps, type CustomerRow } from "./types";

export function CustomersListPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const list = useListQuery();
  const [exporting, setExporting] = useState(false);
  const [cityDraft, setCityDraft] = useState(list.filters.city ?? "");

  const customers = useQuery({
    queryKey: ["customers", list.page, list.pageSize, list.q, list.filters],
    queryFn: () => apiList<CustomerRow>("/clients", { query: { page: list.page, pageSize: list.pageSize, q: list.q, ...list.filters } }),
  });
  const salesReps = useSalesReps();
  const rows = customers.data?.data ?? [];

  const exportList = async (format: "csv" | "xlsx" | "pdf") => {
    setExporting(true);
    try {
      await apiDownload("/clients/export", `clients.${format}`, { format, q: list.q, ...list.filters });
      toast.success(t("customers.exported"));
    } catch (error) {
      toast.error(apiErrorMessage(error, t));
    } finally {
      setExporting(false);
    }
  };

  return (
    <>
      <PageHeader
        title={t("customers.title")}
        subtitle={t("customers.subtitle")}
        actions={
          <>
            {can("customers.export") ? (
              <>
                <Button variant="secondary" icon={<Download className="size-4" aria-hidden />} loading={exporting} onClick={() => exportList("xlsx")}>
                  {t("customers.exportXlsx")}
                </Button>
                <Button variant="secondary" loading={exporting} onClick={() => exportList("csv")}>
                  {t("customers.exportCsv")}
                </Button>
                <Button variant="secondary" icon={<FileDown className="size-4" aria-hidden />} loading={exporting} onClick={() => exportList("pdf")}>
                  {t("common.exportPdf")}
                </Button>
              </>
            ) : null}
            {can("customers.create") ? (
              <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => navigate("/clients/nouveau")}>
                {t("customers.new")}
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
            placeholder={t("customers.searchPlaceholder")}
            className="border-ink-200 bg-surface text-ink-900 h-10 w-full rounded-lg border ps-9 pe-3 text-sm"
            aria-label={t("common.search")}
          />
        </div>
        <Select label={t("customers.type")} value={list.filters.customerType ?? ""} onChange={(e) => list.setFilter("customerType", e.target.value)} wrapperClassName="w-48">
          <option value="">{t("common.all")}</option>
          {CUSTOMER_TYPES.map((type) => (
            <option key={type} value={type}>
              {t(`customers.types.${type}`)}
            </option>
          ))}
        </Select>
        <Select label={t("common.status")} value={list.filters.status ?? ""} onChange={(e) => list.setFilter("status", e.target.value)} wrapperClassName="w-40">
          <option value="">{t("common.all")}</option>
          {CUSTOMER_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`status.${s}`)}
            </option>
          ))}
        </Select>
        <Input
          label={t("common.city")}
          value={cityDraft}
          onChange={(e) => setCityDraft(e.target.value)}
          onBlur={() => list.setFilter("city", cityDraft.trim() || null)}
          onKeyDown={(e) => {
            if (e.key === "Enter") list.setFilter("city", cityDraft.trim() || null);
          }}
          wrapperClassName="w-44"
        />
        {salesReps.data ? (
          <Select label={t("customers.salesRep")} value={list.filters.salesRepId ?? ""} onChange={(e) => list.setFilter("salesRepId", e.target.value)} wrapperClassName="w-56">
            <option value="">{t("common.all")}</option>
            {salesReps.data.map((u) => (
              <option key={u.id} value={u.id}>
                {u.fullName}
              </option>
            ))}
          </Select>
        ) : null}
      </Toolbar>

      {customers.isLoading ? (
        <TableSkeleton columns={8} />
      ) : rows.length === 0 ? (
        <div className="card">
          <EmptyState title={t("customers.empty")} description={t("customers.emptyHint")} />
        </div>
      ) : (
        <TableShell minWidth="72rem">
          <thead>
            <tr>
              <Th>{t("common.code")}</Th>
              <Th>{t("common.name")}</Th>
              <Th>{t("customers.type")}</Th>
              <Th>{t("common.city")}</Th>
              <Th>{t("customers.contact")}</Th>
              <Th>{t("common.phone")}</Th>
              <Th align="end">{t("customers.creditLimit")}</Th>
              <Th>{t("customers.terms")}</Th>
              <Th>{t("customers.salesRep")}</Th>
              <Th>{t("common.status")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Tr key={row.id} onClick={() => navigate(`/clients/${row.id}`)}>
                <Td className="font-mono text-xs">{row.code}</Td>
                <Td>
                  <p className="text-ink-900 font-semibold">{row.name}</p>
                  {row.legalName ? <p className="text-ink-500 text-xs">{row.legalName}</p> : null}
                </Td>
                <Td>{t(`customers.types.${row.customerType}`, { defaultValue: row.customerType })}</Td>
                <Td>{row.city ?? "—"}</Td>
                <Td>{row.contactName ?? "—"}</Td>
                <Td className="tabular">{row.phone ?? "—"}</Td>
                <Td align="end" className="tabular">
                  {formatMoney(row.creditLimit, row.currency)}
                </Td>
                <Td className="text-xs">
                  {row.allowCredit ? t("customers.termsDays", { count: row.paymentTermDays }) : t("customers.cashOnly")}
                  {Number(row.discountPercent) > 0 ? ` · ${t("customers.discountShort", { value: row.discountPercent })}` : ""}
                </Td>
                <Td>{row.salesRep?.fullName ?? "—"}</Td>
                <Td>
                  <StatusBadge status={row.status} />
                </Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {customers.data ? <Pagination {...customers.data.meta} onPageChange={list.setPage} /> : null}
    </>
  );
}
