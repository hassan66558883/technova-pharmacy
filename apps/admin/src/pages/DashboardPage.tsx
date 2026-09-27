import { useQuery } from "@tanstack/react-query";
import { Building2, Clock, LifeBuoy, RefreshCw, ShieldAlert } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { PageHeader } from "@/components/Layout";
import { StatusBadge } from "@/components/ui/Badge";
import { SectionCard, StatCard } from "@/components/ui/Cards";
import { ErrorNotice, PageLoader } from "@/components/ui/Spinner";
import { EmptyState, TableShell, Td, Th, Tr } from "@/components/ui/Table";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatBytes, formatDate, formatDateTime, formatNumber } from "@/utils/format";
import type { Monitoring } from "@/types";

const sum = (record: Record<string, number>) => Object.values(record).reduce((a, b) => a + b, 0);

/** Une ligne de « Santé du service » : libellé à gauche, valeur à droite, précision éventuelle dessous. */
function HealthRow({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <div className="border-ink-100 flex flex-col gap-0.5 border-b py-2.5 last:border-0">
      <div className="flex items-baseline justify-between gap-3">
        <dt className="text-ink-500 text-sm">{label}</dt>
        <dd className="text-ink-900 text-end text-sm font-semibold">{children}</dd>
      </div>
      {hint ? <p className="text-ink-400 text-end text-xs">{hint}</p> : null}
    </div>
  );
}

/** La vue d'ensemble : parc de pharmacies, licences qui arrivent à échéance, santé du service. */
export function DashboardPage() {
  const { t } = useTranslation();
  const monitoring = useQuery({ queryKey: ["monitoring"], queryFn: () => api<Monitoring>("/platform/monitoring"), refetchInterval: 60_000 });
  if (monitoring.isLoading) return <PageLoader />;
  if (monitoring.error || !monitoring.data) return <ErrorNotice message={apiErrorMessage(monitoring.error, t)} />;
  const m = monitoring.data;

  const uptime = (() => {
    const minutes = Math.floor(m.uptimeSeconds / 60);
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor((minutes % 1440) / 60);
    if (days > 0) return t("dashboard.uptimeDays", { days, hours });
    if (hours > 0) return t("dashboard.uptimeHours", { hours, minutes: minutes % 60 });
    return t("dashboard.uptimeMinutes", { minutes });
  })();
  const attempt = m.lastBackupAttempt;
  const backupHint =
    attempt?.status === "FAILED" ? <span className="text-bad-700">{t("dashboard.lastAttemptFailed", { date: formatDateTime(attempt.startedAt) })}</span>
    : attempt?.status === "RUNNING" ? t("dashboard.lastAttemptRunning", { date: formatDateTime(attempt.startedAt) })
    : undefined;

  return (
    <>
      <PageHeader title={t("dashboard.title")} subtitle={t("dashboard.updated", { date: formatDateTime(m.generatedAt) })} />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label={t("dashboard.tenants")}
          value={formatNumber(sum(m.tenants))}
          caption={`${t("dashboard.tenantsActive", { count: m.tenants.ACTIVE ?? 0 })} · ${t("dashboard.newTenants", { count: m.tenantsCreatedLast30Days })}`}
          icon={<Building2 className="size-5" aria-hidden />}
          to="/pharmacies"
        />
        <StatCard
          label={t("dashboard.activeLicenses")}
          value={formatNumber(m.licenses.inService)}
          caption={t("dashboard.licensesCaption", { trial: m.licenses.trial, grace: m.licenses.grace })}
          icon={<Clock className="size-5" aria-hidden />}
          tone={m.licenses.grace > 0 ? "warning" : "default"}
          to="/abonnements"
        />
        <StatCard label={t("dashboard.openTickets")} value={formatNumber(m.openTickets)} icon={<LifeBuoy className="size-5" aria-hidden />} to="/support" />
        <StatCard
          label={t("dashboard.failedLogins")}
          value={formatNumber(m.failedLoginsLast24h)}
          caption={t("dashboard.last24h")}
          icon={<ShieldAlert className="size-5" aria-hidden />}
          tone={m.failedLoginsLast24h >= 20 ? "warning" : "default"}
        />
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
                    <Td align="end" className={`tabular font-semibold ${row.daysLeft <= 3 ? "text-bad-700" : "text-warn-700"}`}>
                      {row.daysLeft < 0 ? t("dashboard.overdue", { count: -row.daysLeft }) : row.daysLeft}
                    </Td>
                    <Td><StatusBadge status={row.status} /></Td>
                  </Tr>
                ))}
              </tbody>
            </TableShell>
          )}
        </SectionCard>
        <SectionCard title={t("dashboard.health")} bodyClassName="px-5 pb-4 pt-1">
          <dl>
            <HealthRow label={t("dashboard.serviceStatus")}>
              <span className="text-good-700 inline-flex items-center gap-1.5">
                <span className="bg-good-500 size-2 rounded-full" aria-hidden />
                {t("dashboard.operational")}
              </span>
            </HealthRow>
            <HealthRow label={t("dashboard.uptime")} hint={t("dashboard.uptimeHint", { date: formatDateTime(m.service.startedAt) })}>
              <span className="tabular">{uptime}</span>
            </HealthRow>
            <HealthRow label={t("dashboard.memory")}><span className="tabular">{formatBytes(m.memory.rssBytes)}</span></HealthRow>
            <HealthRow label={t("dashboard.database")}><span className="tabular">{formatBytes(m.database.sizeBytes)}</span></HealthRow>
            <HealthRow label={t("dashboard.connections")}>
              <span className="tabular">{t("dashboard.connectionsValue", { active: m.database.activeConnections, open: m.database.openConnections })}</span>
            </HealthRow>
            <HealthRow label={t("dashboard.lastBackup")} hint={backupHint}>
              {m.lastVerifiedBackup ? <span className="tabular">{formatDateTime(m.lastVerifiedBackup.startedAt)}</span> : <Link to="/sauvegardes" className="text-bad-700 hover:underline">{t("dashboard.noBackup")}</Link>}
            </HealthRow>
            <HealthRow label={t("dashboard.nodeVersion")}><span className="tabular">{m.nodeVersion}</span></HealthRow>
          </dl>
          <p className="text-ink-400 mt-3 flex items-center gap-1 text-xs"><RefreshCw className="size-3.5" aria-hidden />{t("dashboard.refresh")}</p>
        </SectionCard>
      </div>
    </>
  );
}
