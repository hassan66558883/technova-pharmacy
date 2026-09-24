import { useQuery } from "@tanstack/react-query";
import { Building2, Clock, Database, LifeBuoy, ShieldAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { PageHeader } from "@/components/Layout";
import { StatusBadge } from "@/components/ui/Badge";
import { SectionCard, StatCard } from "@/components/ui/Cards";
import { ErrorNotice, PageLoader } from "@/components/ui/Spinner";
import { EmptyState, TableShell, Td, Th, Tr } from "@/components/ui/Table";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatDateTime, formatNumber } from "@/utils/format";
import type { Monitoring } from "@/types";

const sum = (record: Record<string, number>) => Object.values(record).reduce((a, b) => a + b, 0);

/** La vue d'ensemble : parc de pharmacies, licences qui arrivent à échéance, santé du service. */
export function DashboardPage() {
  const { t } = useTranslation();
  const monitoring = useQuery({ queryKey: ["monitoring"], queryFn: () => api<Monitoring>("/platform/monitoring"), refetchInterval: 60_000 });
  if (monitoring.isLoading) return <PageLoader />;
  if (monitoring.error || !monitoring.data) return <ErrorNotice message={apiErrorMessage(monitoring.error, t)} />;
  const m = monitoring.data;
  return (
    <>
      <PageHeader title={t("dashboard.title")} subtitle={t("dashboard.updated", { date: formatDateTime(m.generatedAt) })} />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label={t("dashboard.tenants")} value={formatNumber(sum(m.tenants))} caption={t("dashboard.newTenants", { count: m.tenantsCreatedLast30Days })} icon={<Building2 className="size-5" aria-hidden />} to="/pharmacies" />
        <StatCard label={t("dashboard.activeLicenses")} value={formatNumber((m.licenses.ACTIVE ?? 0) + (m.licenses.TRIAL ?? 0))} caption={t("dashboard.trials", { count: m.licenses.TRIAL ?? 0 })} icon={<Clock className="size-5" aria-hidden />} />
        <StatCard label={t("dashboard.openTickets")} value={formatNumber(m.openTickets)} icon={<LifeBuoy className="size-5" aria-hidden />} to="/support" />
        <StatCard label={t("dashboard.failedLogins")} value={formatNumber(m.failedLoginsLast24h)} caption={t("dashboard.last24h")} icon={<ShieldAlert className="size-5" aria-hidden />} />
      </div>
      <div className="mt-5 grid gap-5 lg:grid-cols-[2fr_1fr]">
        <SectionCard title={t("dashboard.expiring")} subtitle={t("dashboard.expiringHint")}>
          {m.expiringSoon.length === 0 ? (
            <EmptyState title={t("dashboard.noneExpiring")} />
          ) : (
            <TableShell minWidth="32rem">
              <thead>
                <tr>
                  <Th>{t("tenants.name")}</Th>
                  <Th>{t("tenants.plan")}</Th>
                  <Th>{t("tenants.expiresAt")}</Th>
                  <Th align="end">{t("tenants.daysLeft")}</Th>
                  <Th>{t("common.status")}</Th>
                </tr>
              </thead>
              <tbody>
                {m.expiringSoon.map((row) => (
                  <Tr key={row.tenantId}>
                    <Td><Link to={`/pharmacies/${row.tenantId}`} className="text-brand-700 font-semibold hover:underline">{row.tenantName}</Link></Td>
                    <Td>{row.plan}</Td>
                    <Td className="tabular text-xs">{formatDate(row.expiresAt)}</Td>
                    <Td align="end" className={`tabular font-semibold ${row.daysLeft <= 3 ? "text-bad-700" : "text-warn-700"}`}>{row.daysLeft}</Td>
                    <Td><StatusBadge status={row.status} /></Td>
                  </Tr>
                ))}
              </tbody>
            </TableShell>
          )}
        </SectionCard>
        <SectionCard title={t("dashboard.health")}>
          <dl className="grid grid-cols-2 gap-y-2 text-sm">
            <dt className="text-ink-500">{t("dashboard.uptime")}</dt><dd className="tabular text-end">{t("dashboard.hours", { count: Math.floor(m.uptimeSeconds / 3600) })}</dd>
            <dt className="text-ink-500">{t("dashboard.memory")}</dt><dd className="tabular text-end">{m.memoryMb} Mo</dd>
            <dt className="text-ink-500">{t("dashboard.database")}</dt><dd className="tabular text-end">{formatNumber(Number(m.database.sizeBytes) / 1_048_576, 1)} Mo</dd>
            <dt className="text-ink-500">{t("dashboard.connections")}</dt><dd className="tabular text-end">{m.database.connections}</dd>
            <dt className="text-ink-500">{t("dashboard.lastBackup")}</dt><dd className="text-end text-xs">{m.lastVerifiedBackup ? formatDateTime(m.lastVerifiedBackup.startedAt) : <span className="text-bad-700 font-semibold">{t("dashboard.noBackup")}</span>}</dd>
            <dt className="text-ink-500">Node.js</dt><dd className="text-end text-xs">{m.nodeVersion}</dd>
          </dl>
          <div className="mt-4 flex flex-wrap gap-2">
            {Object.entries(m.tenants).map(([status, count]) => (
              <span key={status} className="flex items-center gap-1 text-xs"><StatusBadge status={status} label={`${t(`tenantStatus.${status}`, { defaultValue: status })} · ${count}`} /></span>
            ))}
          </div>
          <p className="text-ink-400 mt-3 flex items-center gap-1 text-xs"><Database className="size-3.5" aria-hidden />{t("dashboard.refresh")}</p>
        </SectionCard>
      </div>
    </>
  );
}
