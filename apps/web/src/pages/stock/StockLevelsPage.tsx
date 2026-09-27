import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Boxes, CalendarClock, PackagePlus, PackageX } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { WarehousePicker } from "@/components/pickers/WarehousePicker";
import { Button } from "@/components/ui/Button";
import { SegmentedControl, StatCard, StatCardSkeleton, TableSkeleton } from "@/components/ui/Cards";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, Pagination, TableShell, Td, Th, Toolbar, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useListQuery } from "@/hooks/useListQuery";
import { api, apiList } from "@/services/api";
import { formatMoney, formatNumber, formatQuantity } from "@/utils/format";
import { LevelBadge, SearchBox, type StockLevelRow } from "./shared";
import { ErrorNotice } from "@/components/ui/Spinner";
import { apiErrorMessage } from "@/services/errors";

interface DashboardStock {
  stock: { totalValue: string; productCount: number; lowStock: number; outOfStock: number; expired: number; expiring30: number; expiring90: number; slowMoving: number };
}

type LevelFilter = "all" | "low" | "out";

/** Niveaux de stock par produit et entrepôt : en main, réservé, disponible, valeur, seuils. */
export function StockLevelsPage() {
  const { t } = useTranslation();
  const { can, user } = useAuth();
  const list = useListQuery();
  const filter = (list.filters.filter as LevelFilter | undefined) ?? "all";
  const currency = user?.tenantCurrency ?? "XAF";

  const levels = useQuery({
    queryKey: ["stock", "levels", list.page, list.pageSize, list.q, list.filters],
    queryFn: () =>
      apiList<StockLevelRow>("/stocks", {
        query: { page: list.page, pageSize: list.pageSize, q: list.q, warehouseId: list.filters.warehouseId, lowOnly: filter === "low" ? true : undefined, outOnly: filter === "out" ? true : undefined },
      }),
  });
  const overview = useQuery({ queryKey: ["dashboard"], queryFn: () => api<DashboardStock>("/dashboard"), enabled: can("dashboard.view") });
  const rows = levels.data?.data ?? [];

  return (
    <>
      <PageHeader
        title={t("stock.levels.title")}
        subtitle={t("stock.levels.subtitle")}
        actions={
          can("stock.adjust") ? (
            <Link to="/stocks/stock-initial">
              <Button variant="secondary" icon={<PackagePlus className="size-4" aria-hidden />}>{t("stock.opening.title")}</Button>
            </Link>
          ) : null
        }
      />

      {overview.isLoading ? (
        <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCardSkeleton />
          <StatCardSkeleton />
          <StatCardSkeleton />
          <StatCardSkeleton />
        </div>
      ) : overview.data ? (
        <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label={t("stock.levels.cards.value")} value={formatMoney(overview.data.stock.totalValue, currency)} icon={<Boxes className="size-4" aria-hidden />} caption={t("stock.levels.cards.products", { count: overview.data.stock.productCount })} />
          <StatCard label={t("stock.levels.cards.low")} value={formatNumber(overview.data.stock.lowStock)} tone={overview.data.stock.lowStock > 0 ? "warning" : "default"} icon={<AlertTriangle className="size-4" aria-hidden />} to="/stocks?filter=low" />
          <StatCard label={t("stock.levels.cards.out")} value={formatNumber(overview.data.stock.outOfStock)} tone={overview.data.stock.outOfStock > 0 ? "critical" : "default"} icon={<PackageX className="size-4" aria-hidden />} to="/stocks?filter=out" />
          <StatCard label={t("stock.levels.cards.expiring")} value={formatNumber(overview.data.stock.expiring90)} tone={overview.data.stock.expired > 0 ? "critical" : overview.data.stock.expiring90 > 0 ? "warning" : "default"} icon={<CalendarClock className="size-4" aria-hidden />} caption={t("stock.levels.cards.expired", { count: overview.data.stock.expired })} to="/stocks/expiration" />
        </div>
      ) : null}

      <Toolbar>
        <SearchBox value={list.search} onChange={list.setSearch} placeholder={t("stock.levels.searchPlaceholder")} />
        <WarehousePicker label={t("stock.common.warehouse")} value={list.filters.warehouseId ?? ""} onChange={(id) => list.setFilter("warehouseId", id)} allowAll wrapperClassName="w-64" />
        <div className="pb-1">
          <SegmentedControl
            label={t("stock.levels.filterLabel")}
            value={filter}
            onChange={(value) => list.setFilter("filter", value === "all" ? null : value)}
            options={[
              { value: "all", label: t("common.all") },
              { value: "low", label: t("stock.levels.level.LOW") },
              { value: "out", label: t("stock.levels.level.OUT") },
            ]}
          />
        </div>
      </Toolbar>

      {levels.isLoading ? (
        <TableSkeleton columns={7} />
      ) : levels.error ? (
        <ErrorNotice message={apiErrorMessage(levels.error, t)} />
      ) : rows.length === 0 ? (
        <div className="card">
          <EmptyState title={t("stock.levels.empty")} description={t("stock.levels.emptyHint")} />
        </div>
      ) : (
        <TableShell minWidth="64rem">
          <thead>
            <tr>
              <Th>{t("stock.common.product")}</Th>
              <Th>{t("stock.common.warehouse")}</Th>
              <Th align="end">{t("stock.levels.onHand")}</Th>
              <Th align="end">{t("stock.levels.reserved")}</Th>
              <Th align="end">{t("stock.levels.available")}</Th>
              <Th align="end">{t("stock.levels.thresholds")}</Th>
              <Th align="end">{t("stock.common.value")}</Th>
              <Th>{t("common.status")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Tr key={`${row.productId}-${row.warehouseId}`}>
                <Td>
                  <p className="text-ink-900 font-semibold">{row.productName}</p>
                  <p className="text-ink-500 text-xs">
                    {row.productCode}
                    {row.categoryName ? ` · ${row.categoryName}` : ""}
                    {row.batchCount > 0 ? ` · ${t("stock.levels.batches", { count: row.batchCount })}` : ""}
                  </p>
                </Td>
                <Td>{row.warehouseName}</Td>
                <Td align="end" className="tabular font-semibold">
                  {formatQuantity(row.quantityOnHand)} {row.unitSymbol ?? ""}
                </Td>
                <Td align="end" className="tabular">{formatQuantity(row.quantityReserved)}</Td>
                <Td align="end" className="tabular">{formatQuantity(row.quantityAvailable)}</Td>
                <Td align="end" className="tabular text-xs">
                  {t("stock.levels.min")} {formatQuantity(row.minStock)} · {t("stock.levels.reorder")} {formatQuantity(row.reorderPoint)}
                </Td>
                <Td align="end" className="tabular">{formatMoney(row.value, currency)}</Td>
                <Td>
                  <LevelBadge level={row.level} />
                </Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {levels.data ? <Pagination {...levels.data.meta} onPageChange={list.setPage} /> : null}
    </>
  );
}
