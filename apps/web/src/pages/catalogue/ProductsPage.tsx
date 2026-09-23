import { PRODUCT_TYPES } from "@medpharma/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Download, FileDown, FileSpreadsheet, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { TableSkeleton } from "@/components/ui/Cards";
import { Select } from "@/components/ui/Field";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, Pagination, TableShell, Td, Th, Toolbar, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { useListQuery } from "@/hooks/useListQuery";
import { apiDownload, apiList } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatMoney, formatQuantity, todayIso } from "@/utils/format";
import { localName, SearchInput, useCatalogueReferences, type ProductRow } from "./shared";

export function ProductsPage() {
  const { t, i18n } = useTranslation();
  const { can, user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const list = useListQuery();
  const refs = useCatalogueReferences();
  const currency = user?.companyCurrency ?? "XAF";

  const products = useQuery({
    queryKey: ["products", list.page, list.pageSize, list.q, list.filters],
    queryFn: () => apiList<ProductRow>("/produits", { query: { page: list.page, pageSize: list.pageSize, q: list.q, ...list.filters } }),
  });

  const exportFile = useMutation({
    mutationFn: (format: "csv" | "xlsx" | "pdf") => apiDownload("/produits/export", `produits-${todayIso()}.${format}`, { format, q: list.q, ...list.filters }),
    onSuccess: () => toast.success(t("catalogue.products.exportStarted")),
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });

  const rows = products.data?.data ?? [];

  return (
    <>
      <PageHeader
        title={t("catalogue.products.title")}
        subtitle={t("catalogue.products.subtitle")}
        actions={
          <>
            {can("products.export") ? (
              <>
                <Button variant="secondary" icon={<Download className="size-4" aria-hidden />} loading={exportFile.isPending && exportFile.variables === "csv"} onClick={() => exportFile.mutate("csv")}>
                  {t("catalogue.products.exportCsv")}
                </Button>
                <Button variant="secondary" icon={<FileSpreadsheet className="size-4" aria-hidden />} loading={exportFile.isPending && exportFile.variables === "xlsx"} onClick={() => exportFile.mutate("xlsx")}>
                  {t("catalogue.products.exportXlsx")}
                </Button>
                <Button variant="secondary" icon={<FileDown className="size-4" aria-hidden />} loading={exportFile.isPending && exportFile.variables === "pdf"} onClick={() => exportFile.mutate("pdf")}>
                  {t("common.exportPdf")}
                </Button>
              </>
            ) : null}
            {can("products.create") ? (
              <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => navigate("/produits/nouveau")}>
                {t("catalogue.products.new")}
              </Button>
            ) : null}
          </>
        }
      />

      <Toolbar>
        <SearchInput value={list.search} onChange={list.setSearch} placeholder={t("catalogue.products.searchPlaceholder")} />
        {refs.categories.length > 0 ? (
          <Select label={t("catalogue.products.category")} value={list.filters.categoryId ?? ""} onChange={(e) => list.setFilter("categoryId", e.target.value)} wrapperClassName="w-52">
            <option value="">{t("common.all")}</option>
            {refs.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {localName(c, i18n.language)}
              </option>
            ))}
          </Select>
        ) : null}
        {refs.brands.length > 0 ? (
          <Select label={t("catalogue.products.brand")} value={list.filters.brandId ?? ""} onChange={(e) => list.setFilter("brandId", e.target.value)} wrapperClassName="w-48">
            <option value="">{t("common.all")}</option>
            {refs.brands.map((b) => (
              <option key={b.id} value={b.id}>
                {localName(b, i18n.language)}
              </option>
            ))}
          </Select>
        ) : null}
        <Select label={t("catalogue.products.type")} value={list.filters.productType ?? ""} onChange={(e) => list.setFilter("productType", e.target.value)} wrapperClassName="w-44">
          <option value="">{t("common.all")}</option>
          {PRODUCT_TYPES.map((type) => (
            <option key={type} value={type}>
              {t(`catalogue.types.${type}`)}
            </option>
          ))}
        </Select>
        <Select label={t("common.status")} value={list.filters.status ?? ""} onChange={(e) => list.setFilter("status", e.target.value)} wrapperClassName="w-36">
          <option value="">{t("common.all")}</option>
          <option value="ACTIVE">{t("status.ACTIVE")}</option>
          <option value="INACTIVE">{t("status.INACTIVE")}</option>
        </Select>
      </Toolbar>

      {products.isLoading ? (
        <TableSkeleton columns={8} />
      ) : products.isError ? (
        <div className="card">
          <EmptyState title={apiErrorMessage(products.error, t)} />
        </div>
      ) : rows.length === 0 ? (
        <div className="card">
          <EmptyState
            title={t("catalogue.products.empty")}
            description={t("catalogue.products.emptyHint")}
            action={can("products.create") ? <Button onClick={() => navigate("/produits/nouveau")}>{t("catalogue.products.new")}</Button> : undefined}
          />
        </div>
      ) : (
        <TableShell minWidth="64rem">
          <thead>
            <tr>
              <Th>{t("common.code")}</Th>
              <Th>{t("catalogue.products.name")}</Th>
              <Th>{t("catalogue.products.category")}</Th>
              <Th>{t("catalogue.products.brand")}</Th>
              <Th align="end">{t("catalogue.products.purchasePrice")}</Th>
              <Th align="end">{t("catalogue.products.salePrice")}</Th>
              <Th align="end">{t("catalogue.products.threshold")}</Th>
              <Th>{t("common.status")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Tr key={row.id} onClick={() => navigate(`/produits/${row.id}`)}>
                <Td className="font-mono text-xs">{row.code}</Td>
                <Td>
                  <p className="text-ink-900 font-semibold">{localName(row, i18n.language)}</p>
                  <p className="text-ink-500 text-xs">{[row.genericName, row.dosage, row.form].filter(Boolean).join(" · ") || t(`catalogue.types.${row.productType}`)}</p>
                </Td>
                <Td>{row.category ? localName(row.category, i18n.language) : "—"}</Td>
                <Td>{row.brand ? localName(row.brand, i18n.language) : "—"}</Td>
                <Td align="end" className="tabular">
                  {formatMoney(row.purchasePrice, currency)}
                </Td>
                <Td align="end" className="tabular text-ink-900 font-semibold">
                  {formatMoney(row.salePrice, currency)}
                </Td>
                <Td align="end" className="tabular">
                  {formatQuantity(row.reorderPoint)}
                  {row.unit?.symbol ? <span className="text-ink-400 ms-1 text-xs">{row.unit.symbol}</span> : null}
                </Td>
                <Td>
                  <span className="flex flex-wrap gap-1">
                    <StatusBadge status={row.status} />
                    {row.isControlled ? <StatusBadge status="CONTROLLED" label={t("catalogue.products.isControlled")} /> : null}
                  </span>
                </Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {products.data ? <Pagination {...products.data.meta} onPageChange={list.setPage} /> : null}
    </>
  );
}
