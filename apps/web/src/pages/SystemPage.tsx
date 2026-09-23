import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DatabaseBackup, Download, ShieldAlert, ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { StatusBadge } from "@/components/ui/Badge";
import { Button, IconButton } from "@/components/ui/Button";
import { SectionCard, StatCard, StatCardSkeleton, TableSkeleton } from "@/components/ui/Cards";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, TableShell, Td, Th, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { api, apiDownload } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatBytes, formatDateTime, formatRelative } from "@/utils/format";

interface BackupRow {
  id: string;
  status: string;
  trigger: string;
  fileName: string;
  sizeBytes: string | null;
  checksum: string | null;
  verifiedAt: string | null;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
}

interface BackupStatus {
  directory: string;
  retentionDays: number;
  lastVerified: BackupRow | null;
  lastAttempt: BackupRow | null;
  hoursSinceVerified: number | null;
  isStale: boolean | null;
  failuresThisWeek: number;
  auditChain: { checked: number; unchained: number; intact: boolean; brokenAt: { sequence: string; reason: string } | null };
}

export function SystemPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();

  const status = useQuery({ queryKey: ["backups", "status"], queryFn: () => api<BackupStatus>("/backups/status") });
  const backups = useQuery({ queryKey: ["backups"], queryFn: () => api<BackupRow[]>("/backups") });

  const run = useMutation({
    mutationFn: () => api<BackupRow>("/backups", { method: "POST" }),
    onSuccess: () => {
      toast.success(t("system.backupDone"));
      void queryClient.invalidateQueries({ queryKey: ["backups"] });
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });

  const download = async (row: BackupRow) => {
    try {
      await apiDownload(`/backups/${row.id}/download`, row.fileName);
    } catch (error) {
      toast.error(apiErrorMessage(error, t));
    }
  };

  const chain = status.data?.auditChain;

  return (
    <>
      <PageHeader
        title={t("system.title")}
        subtitle={t("system.subtitle")}
        actions={
          can("backups.create") ? (
            <Button icon={<DatabaseBackup className="size-4" aria-hidden />} loading={run.isPending} onClick={() => run.mutate()}>
              {t("system.runBackup")}
            </Button>
          ) : null
        }
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {status.isLoading || !status.data ? (
          Array.from({ length: 4 }).map((_, i) => <StatCardSkeleton key={i} />)
        ) : (
          <>
            <StatCard
              label={t("system.lastVerifiedBackup")}
              value={status.data.lastVerified ? formatRelative(status.data.lastVerified.startedAt) : t("dashboard.never")}
              caption={status.data.lastVerified ? formatDateTime(status.data.lastVerified.startedAt) : t("system.noBackupYet")}
              tone={status.data.isStale === null ? "critical" : status.data.isStale ? "warning" : "success"}
              icon={<DatabaseBackup className="size-4" aria-hidden />}
            />
            <StatCard label={t("system.failuresThisWeek")} value={status.data.failuresThisWeek} tone={status.data.failuresThisWeek > 0 ? "critical" : "default"} icon={<ShieldAlert className="size-4" aria-hidden />} />
            <StatCard label={t("system.retention")} value={t("system.days", { count: status.data.retentionDays })} caption={status.data.directory} icon={<DatabaseBackup className="size-4" aria-hidden />} />
            <StatCard
              label={t("system.auditChain")}
              value={chain?.intact ? t("system.intact") : t("system.broken")}
              caption={chain?.intact ? t("audit.chainIntact", { count: chain.checked }) : t("audit.chainBroken", { sequence: chain?.brokenAt?.sequence ?? "?" })}
              tone={chain?.intact ? "success" : "critical"}
              icon={chain?.intact ? <ShieldCheck className="size-4" aria-hidden /> : <ShieldAlert className="size-4" aria-hidden />}
            />
          </>
        )}
      </div>

      <SectionCard title={t("system.backups")} subtitle={t("system.backupsHint")}>
        {backups.isLoading ? (
          <TableSkeleton />
        ) : (backups.data ?? []).length === 0 ? (
          <EmptyState title={t("system.noBackupYet")} description={t("system.noBackupHint")} />
        ) : (
          <TableShell>
            <thead>
              <tr>
                <Th>{t("common.date")}</Th>
                <Th>{t("system.file")}</Th>
                <Th>{t("common.status")}</Th>
                <Th>{t("system.trigger")}</Th>
                <Th align="end">{t("system.size")}</Th>
                <Th align="end">{t("system.duration")}</Th>
                <Th align="end">{t("common.actions")}</Th>
              </tr>
            </thead>
            <tbody>
              {(backups.data ?? []).map((row) => (
                <Tr key={row.id}>
                  <Td className="tabular whitespace-nowrap text-xs">{formatDateTime(row.startedAt)}</Td>
                  <Td className="font-mono text-xs">
                    {row.fileName}
                    {row.error ? <p className="text-bad-700 mt-0.5 font-sans">{row.error}</p> : null}
                  </Td>
                  <Td>
                    <StatusBadge status={row.status} />
                  </Td>
                  <Td className="text-xs">{t(`system.triggers.${row.trigger}`)}</Td>
                  <Td align="end" className="tabular text-xs">
                    {formatBytes(row.sizeBytes)}
                  </Td>
                  <Td align="end" className="tabular text-xs">
                    {row.durationMs != null ? `${(row.durationMs / 1000).toFixed(1)} s` : "—"}
                  </Td>
                  <Td align="end">{row.status === "VERIFIED" && can("backups.create") ? <IconButton label={t("common.download")} icon={<Download className="size-4" aria-hidden />} onClick={() => void download(row)} /> : null}</Td>
                </Tr>
              ))}
            </tbody>
          </TableShell>
        )}
      </SectionCard>
    </>
  );
}
