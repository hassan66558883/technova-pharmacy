import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Boxes, Coins, LayoutGrid, MapPin } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router-dom";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Detail, SectionCard, StatCard, StatCardSkeleton, TableSkeleton } from "@/components/ui/Cards";
import { PageHeader, PageTabs, TabPanel } from "@/components/ui/PageHeader";
import { ErrorNotice } from "@/components/ui/Spinner";
import { useAuth } from "@/contexts/AuthContext";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatMoney, formatNumber } from "@/utils/format";
import { WarehouseLocationsTab } from "./WarehouseLocationsTab";
import { WarehouseSettingsTab } from "./WarehouseSettingsTab";
import { WarehouseZonesTab } from "./WarehouseZonesTab";
import { formatTemperatureRange, localizedName, zoneTone, type WarehouseRow, type WarehouseSummary } from "./types";

type Tab = "summary" | "zones" | "locations" | "settings";

export function WarehouseDetailPage() {
  const { id = "" } = useParams();
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const [tab, setTab] = useState<Tab>("summary");
  const [printing, setPrinting] = useState(false);

  const warehouse = useQuery({ queryKey: ["warehouse", id], queryFn: () => api<WarehouseRow>(`/entrepots/${id}`), enabled: id !== "" });
  const summary = useQuery({ queryKey: ["warehouse", id, "summary"], queryFn: () => api<WarehouseSummary>(`/entrepots/${id}/resume`), enabled: id !== "" && tab === "summary" });
  const currency = user?.companyCurrency ?? "XAF";

  if (warehouse.error) {
    return (
      <>
        <PageHeader title={t("warehouses.title")} />
        <ErrorNotice message={apiErrorMessage(warehouse.error, t)} />
      </>
    );
  }

  const name = warehouse.data ? localizedName(warehouse.data, i18n.language) : "…";

  return (
    <>
      <div className={printing ? "print:hidden" : ""}>
        <PageHeader
          title={name}
          trail={warehouse.data?.code}
          subtitle={warehouse.data ? [warehouse.data.code, warehouse.data.city, warehouse.data.branch?.name].filter(Boolean).join(" · ") : undefined}
          actions={
            <>
              {warehouse.data?.isMain ? <Badge tone="info">{t("warehouses.main")}</Badge> : null}
              {warehouse.data?.allowNegativeStock ? <Badge tone="warning">{t("warehouses.negativeStock")}</Badge> : null}
              {warehouse.data ? <StatusBadge status={warehouse.data.status} /> : null}
              <Link to="/entrepots">
                <Button variant="secondary" size="sm" icon={<ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />}>
                  {t("warehouses.backToList")}
                </Button>
              </Link>
            </>
          }
        />
        <PageTabs
          value={tab}
          onChange={(next) => {
            setPrinting(false);
            setTab(next);
          }}
          label={t("warehouses.title")}
          options={[
            { value: "summary", label: t("warehouses.tabs.summary") },
            { value: "zones", label: t("warehouses.tabs.zones"), count: warehouse.data?.zoneCount },
            { value: "locations", label: t("warehouses.tabs.locations"), count: warehouse.data?.locationCount },
            { value: "settings", label: t("warehouses.tabs.settings") },
          ]}
        />
      </div>
      <TabPanel className={printing ? "p-5 print:rounded-none print:border-0 print:p-0 print:shadow-none" : "p-5"}>
        {tab === "summary" ? (
          <SummaryTab warehouse={warehouse.data ?? null} summary={summary.data ?? null} loading={summary.isLoading || warehouse.isLoading} currency={currency} />
        ) : tab === "zones" ? (
          <WarehouseZonesTab warehouseId={id} />
        ) : tab === "locations" ? (
          warehouse.data ? <WarehouseLocationsTab warehouse={warehouse.data} onPrintingChange={setPrinting} /> : <TableSkeleton />
        ) : warehouse.data ? (
          <WarehouseSettingsTab warehouse={warehouse.data} />
        ) : (
          <TableSkeleton rows={4} columns={2} />
        )}
      </TabPanel>
    </>
  );
}

function SummaryTab({ warehouse, summary, loading, currency }: { warehouse: WarehouseRow | null; summary: WarehouseSummary | null; loading: boolean; currency: string }) {
  const { t, i18n } = useTranslation();
  if (loading || !warehouse || !summary) {
    return (
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCardSkeleton />
        <StatCardSkeleton />
        <StatCardSkeleton />
        <StatCardSkeleton />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label={t("warehouses.summary.zones")} value={formatNumber(summary.zones)} icon={<LayoutGrid className="size-4" aria-hidden />} />
        <StatCard label={t("warehouses.summary.locations")} value={formatNumber(summary.locations)} caption={t("warehouses.summary.activeLocations", { count: summary.activeLocations })} icon={<MapPin className="size-4" aria-hidden />} />
        <StatCard label={t("warehouses.summary.products")} value={formatNumber(summary.products)} icon={<Boxes className="size-4" aria-hidden />} />
        <StatCard label={t("warehouses.summary.stockValue")} value={formatMoney(summary.stockValue, currency)} caption={t("warehouses.summary.stockValueHint")} icon={<Coins className="size-4" aria-hidden />} tone="success" />
      </div>
      <div className="grid gap-4 lg:grid-cols-[1fr_1.4fr]">
        <SectionCard title={t("warehouses.summary.identity")} bodyClassName="p-5">
          <dl className="grid gap-4 sm:grid-cols-2">
            <Detail label={t("common.code")}>
              <span className="font-mono">{warehouse.code}</span>
            </Detail>
            <Detail label={t("common.name")}>{localizedName(warehouse, i18n.language)}</Detail>
            <Detail label={t("warehouses.branch")}>{warehouse.branch?.name ?? t("warehouses.noBranch")}</Detail>
            <Detail label={t("warehouses.manager")}>{warehouse.manager?.fullName ?? t("warehouses.noManager")}</Detail>
            <Detail label={t("common.address")}>{[warehouse.address, warehouse.city].filter(Boolean).join(", ") || "—"}</Detail>
            <Detail label={t("common.phone")}>{warehouse.phone ?? "—"}</Detail>
          </dl>
        </SectionCard>
        <SectionCard title={t("warehouses.summary.byZone")} bodyClassName="p-2">
          {summary.byZone.length === 0 ? (
            <p className="text-ink-500 px-3 py-6 text-center text-sm">{t("warehouses.summary.noZones")}</p>
          ) : (
            <ul className="divide-ink-100 divide-y">
              {summary.byZone.map((zone) => {
                const range = formatTemperatureRange(zone.tempMin, zone.tempMax);
                return (
                  <li key={zone.id} className="flex items-center gap-3 px-3 py-2.5 text-sm">
                    <span className="text-ink-500 w-14 shrink-0 font-mono text-xs">{zone.code}</span>
                    <span className="text-ink-900 min-w-0 flex-1 truncate font-medium">{localizedName(zone, i18n.language)}</span>
                    <Badge tone={zoneTone(zone.zoneType)}>
                      {t(`warehouses.zoneTypes.${zone.zoneType}`)}
                      {range ? ` · ${range}` : ""}
                    </Badge>
                    <span className="tabular text-ink-600 w-24 text-end text-xs">{t("warehouses.zone.locationsCount", { count: zone.locationCount })}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </SectionCard>
      </div>
    </div>
  );
}
