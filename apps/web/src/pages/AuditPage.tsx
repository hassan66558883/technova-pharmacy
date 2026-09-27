import { AUDIT_ACTIONS } from "@technova/shared";
import { useQuery } from "@tanstack/react-query";
import { Search, ShieldCheck, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/Badge";
import { TableSkeleton } from "@/components/ui/Cards";
import { Input, Select } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, Pagination, TableShell, Td, Th, Toolbar, Tr } from "@/components/ui/Table";
import { useListQuery } from "@/hooks/useListQuery";
import { api, apiList } from "@/services/api";
import { formatDateTime } from "@/utils/format";
import { ErrorNotice } from "@/components/ui/Spinner";
import { apiErrorMessage } from "@/services/errors";

interface AuditRow {
  id: string;
  sequence: string | null;
  action: string;
  module: string;
  entityType: string | null;
  entityId: string | null;
  summary: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  actorLabel: string | null;
  ipAddress: string | null;
  sessionId: string | null;
  requestId: string | null;
  createdAt: string;
}

interface ChainReport {
  checked: number;
  unchained: number;
  intact: boolean;
  brokenAt: { id: string; sequence: string; createdAt: string; reason: string } | null;
}

const SECURITY_ACTIONS = new Set(["LOGIN_FAILED", "ACCOUNT_LOCKED", "MFA_FAILED", "TOKEN_REUSE_DETECTED", "PERMISSION_DENIED"]);

export function AuditPage() {
  const { t } = useTranslation();
  const list = useListQuery();
  const [selected, setSelected] = useState<AuditRow | null>(null);

  const logs = useQuery({
    queryKey: ["audit", list.page, list.pageSize, list.q, list.filters],
    queryFn: () =>
      apiList<AuditRow>("/audit-logs", {
        query: {
          page: list.page,
          pageSize: list.pageSize,
          q: list.q,
          action: list.filters.action,
          module: list.filters.module,
          from: list.filters.from ? new Date(list.filters.from).toISOString() : undefined,
          to: list.filters.to ? new Date(`${list.filters.to}T23:59:59`).toISOString() : undefined,
        },
      }),
  });
  const modules = useQuery({ queryKey: ["audit", "modules"], queryFn: () => api<Array<{ module: string; count: number }>>("/audit-logs/modules") });
  const chain = useQuery({ queryKey: ["audit", "verify"], queryFn: () => api<ChainReport>("/audit-logs/verify"), staleTime: 5 * 60_000 });

  const rows = logs.data?.data ?? [];

  return (
    <>
      <PageHeader
        title={t("audit.title")}
        subtitle={t("audit.subtitle")}
        actions={
          chain.data ? (
            chain.data.intact ? (
              <Badge tone="success" dot>
                <ShieldCheck className="size-3.5" aria-hidden /> {t("audit.chainIntact", { count: chain.data.checked })}
              </Badge>
            ) : (
              <Badge tone="danger" dot>
                <ShieldAlert className="size-3.5" aria-hidden /> {t("audit.chainBroken", { sequence: chain.data.brokenAt?.sequence ?? "?" })}
              </Badge>
            )
          ) : null
        }
      />

      <Toolbar>
        <div className="relative min-w-56 flex-1">
          <Search className="text-ink-400 pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2" aria-hidden />
          <input value={list.search} onChange={(e) => list.setSearch(e.target.value)} placeholder={t("audit.searchPlaceholder")} className="border-ink-200 bg-surface text-ink-900 h-10 w-full rounded-lg border ps-9 pe-3 text-sm" aria-label={t("common.search")} />
        </div>
        <Select label={t("audit.action")} value={list.filters.action ?? ""} onChange={(e) => list.setFilter("action", e.target.value)} wrapperClassName="w-48">
          <option value="">{t("common.all")}</option>
          {AUDIT_ACTIONS.map((a) => (
            <option key={a} value={a}>
              {t(`audit.actions.${a}`)}
            </option>
          ))}
        </Select>
        <Select label={t("audit.module")} value={list.filters.module ?? ""} onChange={(e) => list.setFilter("module", e.target.value)} wrapperClassName="w-48">
          <option value="">{t("common.all")}</option>
          {(modules.data ?? []).map((m) => (
            <option key={m.module} value={m.module}>
              {t(`modules.${m.module}`, { defaultValue: m.module })} ({m.count})
            </option>
          ))}
        </Select>
        <Input label={t("common.from")} type="date" value={list.filters.from ?? ""} onChange={(e) => list.setFilter("from", e.target.value)} wrapperClassName="w-40" />
        <Input label={t("common.to")} type="date" value={list.filters.to ?? ""} onChange={(e) => list.setFilter("to", e.target.value)} wrapperClassName="w-40" />
      </Toolbar>

      {logs.isLoading ? (
        <TableSkeleton columns={5} rows={8} />
      ) : logs.error ? (
        <ErrorNotice message={apiErrorMessage(logs.error, t)} />
      ) : rows.length === 0 ? (
        <div className="card">
          <EmptyState title={t("audit.empty")} />
        </div>
      ) : (
        <TableShell minWidth="60rem">
          <thead>
            <tr>
              <Th>{t("common.date")}</Th>
              <Th>{t("audit.actor")}</Th>
              <Th>{t("audit.action")}</Th>
              <Th>{t("audit.module")}</Th>
              <Th>{t("audit.summary")}</Th>
              <Th>{t("audit.ip")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Tr key={row.id} onClick={() => setSelected(row)}>
                <Td className="tabular whitespace-nowrap text-xs">
                  {formatDateTime(row.createdAt)}
                  {row.sequence ? <span className="text-ink-400 ms-2">#{row.sequence}</span> : null}
                </Td>
                <Td className="text-xs">{row.actorLabel ?? t("audit.system")}</Td>
                <Td>
                  <Badge tone={SECURITY_ACTIONS.has(row.action) ? "danger" : row.action === "DELETE" || row.action === "CANCEL" ? "warning" : "info"}>{t(`audit.actions.${row.action}`, { defaultValue: row.action })}</Badge>
                </Td>
                <Td className="text-xs">{t(`modules.${row.module}`, { defaultValue: row.module })}</Td>
                <Td className="max-w-md truncate text-xs">{row.summary ?? "—"}</Td>
                <Td className="font-mono text-xs">{row.ipAddress ?? "—"}</Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {logs.data ? <Pagination {...logs.data.meta} onPageChange={list.setPage} /> : null}

      {selected ? (
        <Modal open title={t(`audit.actions.${selected.action}`, { defaultValue: selected.action })} description={selected.summary ?? undefined} onClose={() => setSelected(null)} size="lg">
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <Row label={t("common.date")}>{formatDateTime(selected.createdAt)}</Row>
            <Row label={t("audit.actor")}>{selected.actorLabel ?? t("audit.system")}</Row>
            <Row label={t("audit.module")}>{t(`modules.${selected.module}`, { defaultValue: selected.module })}</Row>
            <Row label={t("audit.entity")}>{selected.entityType ? `${selected.entityType} · ${selected.entityId ?? ""}` : "—"}</Row>
            <Row label={t("audit.ip")}>{selected.ipAddress ?? "—"}</Row>
            <Row label={t("audit.session")}>{selected.sessionId ?? "—"}</Row>
            <Row label={t("audit.request")}>{selected.requestId ?? "—"}</Row>
            <Row label={t("audit.sequence")}>{selected.sequence ?? "—"}</Row>
          </dl>
          {selected.before || selected.after ? (
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div>
                <p className="text-ink-500 mb-1 text-[11px] font-bold tracking-wider uppercase">{t("audit.before")}</p>
                <pre className="bg-ink-50 text-ink-800 max-h-64 overflow-auto rounded-lg p-3 text-xs" dir="ltr">
                  {JSON.stringify(selected.before ?? {}, null, 2)}
                </pre>
              </div>
              <div>
                <p className="text-ink-500 mb-1 text-[11px] font-bold tracking-wider uppercase">{t("audit.after")}</p>
                <pre className="bg-ink-50 text-ink-800 max-h-64 overflow-auto rounded-lg p-3 text-xs" dir="ltr">
                  {JSON.stringify(selected.after ?? {}, null, 2)}
                </pre>
              </div>
            </div>
          ) : null}
        </Modal>
      ) : null}
    </>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-ink-500 text-[11px] font-bold tracking-wider uppercase">{label}</dt>
      <dd className="text-ink-900 mt-0.5 break-all">{children}</dd>
    </div>
  );
}
