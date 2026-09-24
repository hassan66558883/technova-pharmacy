import { SUBSCRIPTION_STATUSES } from "@technova/shared";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { PageHeader } from "@/components/Layout";
import { StatusBadge } from "@/components/ui/Badge";
import { TableSkeleton } from "@/components/ui/Cards";
import { Select } from "@/components/ui/Field";
import { ErrorNotice } from "@/components/ui/Spinner";
import { EmptyState, Pagination, TableShell, Td, Th, Toolbar, Tr } from "@/components/ui/Table";
import { apiList } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatMoney } from "@/utils/format";
import type { SubscriptionRow } from "@/types";

/** Toutes les souscriptions : ce qui est facturé, à quel cycle, jusqu'à quand c'est payé. */
export function SubscriptionsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const subs = useQuery({
    queryKey: ["subscriptions", status, page],
    queryFn: () => apiList<SubscriptionRow>("/platform/subscriptions", { query: { status: status || undefined, page, pageSize: 25 } }),
  });
  const rows = subs.data?.data ?? [];
  return (
    <>
      <PageHeader title={t("subscriptions.title")} subtitle={t("subscriptions.subtitle")} />
      <Toolbar>
        <Select label={t("common.status")} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} wrapperClassName="w-48">
          <option value="">{t("common.all")}</option>
          {SUBSCRIPTION_STATUSES.map((s) => <option key={s} value={s}>{t(`subscriptionStatus.${s}`)}</option>)}
        </Select>
      </Toolbar>
      {subs.error ? (
        <ErrorNotice message={apiErrorMessage(subs.error, t)} />
      ) : subs.isLoading ? (
        <TableSkeleton columns={7} />
      ) : rows.length === 0 ? (
        <div className="card"><EmptyState title={t("subscriptions.empty")} /></div>
      ) : (
        <TableShell minWidth="60rem">
          <thead>
            <tr>
              <Th>{t("tenant.number")}</Th>
              <Th>{t("tenants.name")}</Th>
              <Th>{t("tenants.plan")}</Th>
              <Th>{t("tenants.cycle")}</Th>
              <Th align="end">{t("tenant.price")}</Th>
              <Th>{t("tenant.paidUntil")}</Th>
              <Th>{t("common.status")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Tr key={row.id} onClick={() => navigate(`/pharmacies/${row.tenant.id}`)}>
                <Td className="text-ink-900 font-semibold">{row.number}</Td>
                <Td>{row.tenant.name}</Td>
                <Td>{row.plan.name}</Td>
                <Td>{t(`cycle.${row.billingCycle}`)}</Td>
                <Td align="end" className="tabular">{formatMoney(row.price, row.currency)}</Td>
                <Td className="tabular text-xs">{formatDate(row.currentPeriodEnd)}{row.trialEndsAt ? <span className="text-ink-500 block">{t("subscriptions.trialUntil", { date: formatDate(row.trialEndsAt) })}</span> : null}</Td>
                <Td><StatusBadge status={row.status} label={t(`subscriptionStatus.${row.status}`, { defaultValue: row.status })} /></Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {subs.data ? <Pagination {...subs.data.meta} onPageChange={setPage} /> : null}
    </>
  );
}
