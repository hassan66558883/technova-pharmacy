import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DatabaseBackup, Download } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorLine } from "@/components/common";
import { PageHeader } from "@/components/Layout";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { SectionCard, TableSkeleton } from "@/components/ui/Cards";
import { ErrorNotice } from "@/components/ui/Spinner";
import { EmptyState, TableShell, Td, Th, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { api, getAccessToken } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDateTime, formatNumber } from "@/utils/format";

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
}

const BASE_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? "/api/v1";
const megabytes = (bytes: string | null) => (bytes ? `${formatNumber(Number(bytes) / 1_048_576, 1)} Mo` : "—");

/** Les sauvegardes de la base : état, lancement à la demande, téléchargement d'un dump vérifié. */
export function BackupsPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const status = useQuery({ queryKey: ["backups", "status"], queryFn: () => api<BackupStatus>("/platform/backups/status") });
  const list = useQuery({ queryKey: ["backups", "list"], queryFn: () => api<BackupRow[]>("/platform/backups") });
  const run = useMutation({
    mutationFn: () => api<BackupRow>("/platform/backups", { method: "POST" }),
    onSuccess: (row) => {
      toast.success(t("backups.done", { file: row.fileName }));
      void queryClient.invalidateQueries({ queryKey: ["backups"] });
      void queryClient.invalidateQueries({ queryKey: ["monitoring"] });
    },
    onError: (err) => {
      setError(apiErrorMessage(err, t));
      void queryClient.invalidateQueries({ queryKey: ["backups"] });
    },
  });

  // Le jeton vit en mémoire : le fichier se télécharge par fetch, puis s'enregistre.
  const download = async (row: BackupRow) => {
    try {
      const response = await fetch(`${BASE_URL}/platform/backups/${row.id}/download`, { headers: { authorization: `Bearer ${getAccessToken() ?? ""}` }, credentials: "include" });
      if (!response.ok) throw new Error(String(response.status));
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = row.fileName;
      link.click();
      URL.revokeObjectURL(url);
    } catch {
      toast.error(t("backups.downloadFailed"));
    }
  };

  const s = status.data;
  return (
    <>
      <PageHeader
        title={t("backups.title")}
        subtitle={t("backups.subtitle")}
        actions={can("backups.manage") ? <Button icon={<DatabaseBackup className="size-4" aria-hidden />} loading={run.isPending} onClick={() => { setError(null); run.mutate(); }}>{t("backups.run")}</Button> : null}
      />
      <ErrorLine message={error} />
      {status.error ? <ErrorNotice message={apiErrorMessage(status.error, t)} /> : null}
      {s ? (
        <div className="mb-5 grid gap-4 md:grid-cols-3">
          <SectionCard title={t("backups.lastVerified")}>
            {s.lastVerified ? (
              <div className="text-sm">
                <p className="text-ink-900 font-semibold">{formatDateTime(s.lastVerified.startedAt)}</p>
                <p className="text-ink-500">{megabytes(s.lastVerified.sizeBytes)} · {t("backups.hoursAgo", { count: s.hoursSinceVerified ?? 0 })}</p>
                {s.isStale ? <Badge tone="warning" className="mt-2">{t("backups.stale")}</Badge> : <Badge tone="success" className="mt-2">{t("backups.fresh")}</Badge>}
              </div>
            ) : (
              <Badge tone="danger">{t("backups.none")}</Badge>
            )}
          </SectionCard>
          <SectionCard title={t("backups.failures")}>
            <p className={`text-2xl font-bold ${s.failuresThisWeek ? "text-bad-700" : "text-ink-900"}`}>{s.failuresThisWeek}</p>
            <p className="text-ink-500 text-sm">{t("backups.lastSevenDays")}</p>
          </SectionCard>
          <SectionCard title={t("backups.storage")}>
            <p className="text-ink-700 font-mono text-xs break-all">{s.directory}</p>
            <p className="text-ink-500 mt-1 text-sm">{t("backups.retention", { count: s.retentionDays })}</p>
          </SectionCard>
        </div>
      ) : null}
      {list.error ? (
        <ErrorNotice message={apiErrorMessage(list.error, t)} />
      ) : list.isLoading ? (
        <TableSkeleton columns={5} />
      ) : (list.data ?? []).length === 0 ? (
        <div className="card"><EmptyState title={t("backups.empty")} /></div>
      ) : (
        <TableShell minWidth="52rem">
          <thead><tr><Th>{t("backups.started")}</Th><Th>{t("backups.file")}</Th><Th>{t("backups.trigger")}</Th><Th align="end">{t("backups.size")}</Th><Th>{t("common.status")}</Th><Th /></tr></thead>
          <tbody>
            {(list.data ?? []).map((row) => (
              <Tr key={row.id}>
                <Td className="tabular text-xs">{formatDateTime(row.startedAt)}</Td>
                <Td className="font-mono text-xs">{row.fileName}{row.error ? <span className="text-bad-700 block font-sans whitespace-pre-line">{row.error}</span> : null}</Td>
                <Td className="text-xs">{t(`backups.triggers.${row.trigger}`, { defaultValue: row.trigger })}</Td>
                <Td align="end" className="tabular text-xs">{megabytes(row.sizeBytes)}</Td>
                <Td><StatusBadge status={row.status} label={t(`backups.statuses.${row.status}`, { defaultValue: row.status })} /></Td>
                <Td align="end">
                  {row.status === "VERIFIED" && can("backups.manage") ? <Button size="sm" variant="ghost" icon={<Download className="size-4" aria-hidden />} onClick={() => void download(row)}>{t("backups.download")}</Button> : null}
                </Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
    </>
  );
}
