import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, RefreshCw } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { WarehousePicker } from "@/components/pickers/WarehousePicker";
import { StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { StatCardSkeleton, TableSkeleton } from "@/components/ui/Cards";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, TableShell, Td, Th, Toolbar, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { useListQuery } from "@/hooks/useListQuery";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatMoney, formatNumber, formatQuantity } from "@/utils/format";
import { DaysLeftBadge, type ExpiryBucket, type ExpiryDashboard } from "./shared";

type BucketKey = "expired" | "within30" | "within60" | "within90";
const BUCKETS: BucketKey[] = ["expired", "within30", "within60", "within90"];

interface PassResult {
  expiredMarked: number;
  notifications: { expired: number; expiring: number; lowStock: number; outOfStock: number };
}

function BucketCard({ bucket, data, active, onClick, currency }: { bucket: BucketKey; data: ExpiryBucket; active: boolean; onClick: () => void; currency: string }) {
  const { t } = useTranslation();
  const tone = bucket === "expired" ? "ring-bad-200 bg-bad-50/40" : bucket === "within30" ? "ring-bad-100" : bucket === "within60" ? "ring-warn-100" : "ring-brand-100";
  return (
    <button type="button" onClick={onClick} aria-pressed={active} className={`card card-interactive block p-4 text-start ring-1 ${tone} ${active ? "outline-brand-500 outline-2" : ""}`}>
      <span className="text-ink-500 text-[11px] font-bold tracking-wider uppercase">{t(`stock.expiry.buckets.${bucket}`)}</span>
      <p className="tabular text-ink-900 mt-2.5 text-[26px] leading-none font-bold">{formatNumber(data.count)}</p>
      <p className="text-ink-500 mt-2 text-xs">
        {t("stock.expiry.bucketCaption", { quantity: formatQuantity(data.quantity), value: formatMoney(data.value, currency) })}
      </p>
    </button>
  );
}

/** Tableau de bord d'expiration (§12) : quatre horizons, une liste, un bouton pour relancer la passe. */
export function ExpiryPage() {
  const { t } = useTranslation();
  const { can, user } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const list = useListQuery();
  const [bucket, setBucket] = useState<BucketKey>("expired");
  const currency = user?.companyCurrency ?? "XAF";

  const dashboard = useQuery({
    queryKey: ["stock", "expiry", list.filters.warehouseId ?? null],
    queryFn: () => api<ExpiryDashboard>("/stocks/expiration", { query: { warehouseId: list.filters.warehouseId } }),
  });

  const refresh = useMutation({
    mutationFn: () => api<PassResult>("/stocks/expiration/rafraichir", { method: "POST" }),
    onSuccess: (result) => {
      toast.success(t("stock.expiry.refreshed", { expired: result.expiredMarked, alerts: result.notifications.expired + result.notifications.expiring + result.notifications.lowStock + result.notifications.outOfStock }));
      void queryClient.invalidateQueries({ queryKey: ["stock"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      void queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });

  const items = dashboard.data?.[bucket].items ?? [];
  return (
    <>
      <PageHeader
        title={t("stock.expiry.title")}
        subtitle={t("stock.expiry.subtitle")}
        actions={
          can("expiry.update") ? (
            <Button icon={<RefreshCw className="size-4" aria-hidden />} loading={refresh.isPending} onClick={() => refresh.mutate()}>
              {t("stock.expiry.refresh")}
            </Button>
          ) : null
        }
      />
      <Toolbar>
        <WarehousePicker label={t("stock.common.warehouse")} value={list.filters.warehouseId ?? ""} onChange={(id) => list.setFilter("warehouseId", id)} allowAll wrapperClassName="w-64" />
      </Toolbar>

      {dashboard.isLoading || !dashboard.data ? (
        <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {BUCKETS.map((b) => (
            <StatCardSkeleton key={b} />
          ))}
        </div>
      ) : (
        <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {BUCKETS.map((b) => (
            <BucketCard key={b} bucket={b} data={dashboard.data[b]} active={bucket === b} onClick={() => setBucket(b)} currency={currency} />
          ))}
        </div>
      )}

      {dashboard.isLoading ? (
        <TableSkeleton columns={7} />
      ) : items.length === 0 ? (
        <div className="card">
          <EmptyState icon={<CalendarClock className="size-6" aria-hidden />} title={t("stock.expiry.empty")} description={t(`stock.expiry.buckets.${bucket}`)} />
        </div>
      ) : (
        <TableShell minWidth="60rem">
          <thead>
            <tr>
              <Th>{t("stock.common.batch")}</Th>
              <Th>{t("stock.common.product")}</Th>
              <Th>{t("stock.common.warehouse")}</Th>
              <Th>{t("stock.common.expiresAt")}</Th>
              <Th>{t("common.status")}</Th>
              <Th align="end">{t("stock.common.quantity")}</Th>
              <Th align="end">{t("stock.common.value")}</Th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <Tr key={`${item.batchId}-${item.warehouseId}`}>
                <Td className="font-semibold">{item.batchNumber}</Td>
                <Td>
                  <p className="text-ink-900 font-semibold">{item.productName}</p>
                  <p className="text-ink-500 text-xs">{item.productCode}</p>
                </Td>
                <Td>{item.warehouseName}</Td>
                <Td>
                  <span className="tabular me-2">{formatDate(item.expiresAt)}</span>
                  <DaysLeftBadge days={item.daysLeft} />
                </Td>
                <Td>
                  <StatusBadge status={item.status} />
                </Td>
                <Td align="end" className="tabular font-semibold">{formatQuantity(item.quantity)}</Td>
                <Td align="end" className="tabular">{formatMoney(item.value, currency)}</Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
    </>
  );
}
