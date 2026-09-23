import { useQuery } from "@tanstack/react-query";
import { Plus, Search, Warehouse } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { TableSkeleton } from "@/components/ui/Cards";
import { Input, Select } from "@/components/ui/Field";
import { PageHeader } from "@/components/ui/PageHeader";
import { ErrorNotice } from "@/components/ui/Spinner";
import { EmptyState, Pagination, TableShell, Td, Th, Toolbar, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useListQuery } from "@/hooks/useListQuery";
import { apiList } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatMoney, formatNumber } from "@/utils/format";
import { WarehouseCreateModal } from "./WarehouseForm";
import { localizedName, type WarehouseRow } from "./types";

export function WarehousesPage() {
  const { t, i18n } = useTranslation();
  const { can, user } = useAuth();
  const navigate = useNavigate();
  const list = useListQuery();
  const [creating, setCreating] = useState(false);

  const warehouses = useQuery({
    queryKey: ["warehouses", list.page, list.pageSize, list.q, list.filters],
    queryFn: () => apiList<WarehouseRow>("/entrepots", { query: { page: list.page, pageSize: list.pageSize, q: list.q, ...list.filters } }),
  });
  const currency = user?.companyCurrency ?? "XAF";

  return (
    <>
      <PageHeader
        title={t("warehouses.title")}
        subtitle={t("warehouses.subtitle")}
        actions={
          can("warehouses.create") ? (
            <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setCreating(true)}>
              {t("warehouses.new")}
            </Button>
          ) : null
        }
      />

      <Toolbar>
        <div className="relative w-full max-w-xs">
          <Input label={t("common.search")} placeholder={t("warehouses.searchPlaceholder")} value={list.search} onChange={(e) => list.setSearch(e.target.value)} />
          <Search className="text-ink-400 pointer-events-none absolute end-3 bottom-3 size-4" aria-hidden />
        </div>
        <Select label={t("common.status")} value={list.filters.status ?? ""} onChange={(e) => list.setFilter("status", e.target.value || null)} wrapperClassName="w-40">
          <option value="">{t("common.all")}</option>
          <option value="ACTIVE">{t("status.ACTIVE")}</option>
          <option value="INACTIVE">{t("status.INACTIVE")}</option>
        </Select>
      </Toolbar>

      {warehouses.isLoading ? (
        <TableSkeleton columns={7} />
      ) : warehouses.error ? (
        <ErrorNotice message={apiErrorMessage(warehouses.error, t)} />
      ) : (warehouses.data?.data.length ?? 0) === 0 ? (
        <div className="card">
          <EmptyState
            icon={<Warehouse className="size-6" aria-hidden />}
            title={t("warehouses.noWarehouses")}
            description={t("warehouses.noWarehousesHint")}
            action={can("warehouses.create") ? <Button onClick={() => setCreating(true)}>{t("warehouses.new")}</Button> : undefined}
          />
        </div>
      ) : (
        <TableShell minWidth="60rem">
          <thead>
            <tr>
              <Th>{t("common.code")}</Th>
              <Th>{t("common.name")}</Th>
              <Th>{t("common.city")}</Th>
              <Th>{t("warehouses.manager")}</Th>
              <Th align="end">{t("warehouses.zones")}</Th>
              <Th align="end">{t("warehouses.locations")}</Th>
              <Th align="end">{t("warehouses.products")}</Th>
              <Th align="end">{t("warehouses.stockValue")}</Th>
              <Th>{t("common.status")}</Th>
            </tr>
          </thead>
          <tbody>
            {warehouses.data!.data.map((warehouse) => (
              <Tr key={warehouse.id} onClick={() => navigate(`/entrepots/${warehouse.id}`)}>
                <Td className="font-mono text-xs">{warehouse.code}</Td>
                <Td>
                  <span className="text-ink-900 font-semibold">{localizedName(warehouse, i18n.language)}</span>
                  {warehouse.isMain ? (
                    <Badge tone="info" className="ms-2">
                      {t("warehouses.main")}
                    </Badge>
                  ) : null}
                  {warehouse.branch ? <span className="text-ink-500 block text-xs">{warehouse.branch.name}</span> : null}
                </Td>
                <Td>{warehouse.city ?? "—"}</Td>
                <Td>{warehouse.manager?.fullName ?? "—"}</Td>
                <Td align="end" className="tabular">
                  {formatNumber(warehouse.zoneCount)}
                </Td>
                <Td align="end" className="tabular">
                  {formatNumber(warehouse.locationCount)}
                </Td>
                <Td align="end" className="tabular">
                  {formatNumber(warehouse.products)}
                </Td>
                <Td align="end" className="tabular">
                  {formatMoney(warehouse.stockValue, currency)}
                </Td>
                <Td>
                  <StatusBadge status={warehouse.status} />
                </Td>
              </Tr>
            ))}
          </tbody>
          {warehouses.data ? (
            <tfoot>
              <tr>
                <td colSpan={9}>
                  <Pagination page={warehouses.data.meta.page} pageSize={warehouses.data.meta.pageSize} total={warehouses.data.meta.total} totalPages={warehouses.data.meta.totalPages} onPageChange={list.setPage} />
                </td>
              </tr>
            </tfoot>
          ) : null}
        </TableShell>
      )}

      {creating ? <WarehouseCreateModal onClose={() => setCreating(false)} onCreated={(warehouse) => navigate(`/entrepots/${warehouse.id}`)} /> : null}
    </>
  );
}
