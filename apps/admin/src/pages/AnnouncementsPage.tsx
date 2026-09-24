import { ANNOUNCEMENT_STATUSES } from "@technova/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorLine } from "@/components/common";
import { PageHeader } from "@/components/Layout";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { TableSkeleton } from "@/components/ui/Cards";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { ErrorNotice } from "@/components/ui/Spinner";
import { EmptyState, TableShell, Td, Th, Tr } from "@/components/ui/Table";
import { useToast } from "@/contexts/ToastContext";
import { api, apiList } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDateTime } from "@/utils/format";
import type { Announcement, TenantRow } from "@/types";

/** Annonces affichées dans les pharmacies : maintenance, nouveautés, alertes. */
export function AnnouncementsPage() {
  const { t } = useTranslation();
  const [editing, setEditing] = useState<Announcement | "new" | null>(null);
  const list = useQuery({ queryKey: ["announcements"], queryFn: () => api<Announcement[]>("/platform/announcements") });
  const rows = list.data ?? [];
  return (
    <>
      <PageHeader title={t("announcements.title")} subtitle={t("announcements.subtitle")} actions={<Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setEditing("new")}>{t("announcements.new")}</Button>} />
      {list.error ? (
        <ErrorNotice message={apiErrorMessage(list.error, t)} />
      ) : list.isLoading ? (
        <TableSkeleton columns={5} />
      ) : rows.length === 0 ? (
        <div className="card"><EmptyState title={t("announcements.empty")} /></div>
      ) : (
        <TableShell minWidth="50rem">
          <thead><tr><Th>{t("announcements.titleField")}</Th><Th>{t("announcements.severity")}</Th><Th>{t("announcements.audience")}</Th><Th>{t("announcements.window")}</Th><Th>{t("common.status")}</Th></tr></thead>
          <tbody>
            {rows.map((a) => (
              <Tr key={a.id} onClick={() => setEditing(a)}>
                <Td className="text-ink-900 font-semibold">{a.title}<span className="text-ink-500 block max-w-md truncate text-xs font-normal">{a.body}</span></Td>
                <Td><Badge tone={a.severity === "critical" ? "danger" : a.severity === "warning" ? "warning" : "info"}>{t(`severity.${a.severity}`)}</Badge></Td>
                <Td className="text-xs">{a.audience === "ALL" ? t("announcements.all") : t("announcements.selected", { count: a.targetTenantIds.length })}</Td>
                <Td className="tabular text-xs">{formatDateTime(a.startsAt)}{a.endsAt ? ` → ${formatDateTime(a.endsAt)}` : ""}</Td>
                <Td><StatusBadge status={a.status} label={t(`announcementStatus.${a.status}`)} /></Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {editing ? <AnnouncementModal announcement={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}
    </>
  );
}

const toLocalInput = (iso: string | null | undefined) => (iso ? new Date(new Date(iso).getTime() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : "");
const fromLocalInput = (value: string) => (value ? new Date(value).toISOString() : null);

function AnnouncementModal({ announcement, onClose }: { announcement: Announcement | null; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const tenants = useQuery({ queryKey: ["tenants", "all-for-announcements"], queryFn: () => apiList<TenantRow>("/platform/tenants", { query: { pageSize: 200 } }) });
  const [f, setF] = useState({
    title: announcement?.title ?? "", body: announcement?.body ?? "", severity: announcement?.severity ?? "info", audience: announcement?.audience ?? "ALL",
    targetTenantIds: announcement?.targetTenantIds ?? [], startsAt: toLocalInput(announcement?.startsAt ?? new Date().toISOString()), endsAt: toLocalInput(announcement?.endsAt), status: announcement?.status ?? "DRAFT",
  });
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const save = useMutation({
    mutationFn: () => {
      const body = { title: f.title.trim(), body: f.body.trim(), severity: f.severity, audience: f.audience, targetTenantIds: f.audience === "ALL" ? [] : f.targetTenantIds, startsAt: fromLocalInput(f.startsAt) ?? undefined, endsAt: fromLocalInput(f.endsAt), status: f.status };
      return announcement ? api(`/platform/announcements/${announcement.id}`, { method: "PATCH", body }) : api("/platform/announcements", { method: "POST", body });
    },
    onSuccess: () => {
      toast.success(t("announcements.saved"));
      void queryClient.invalidateQueries({ queryKey: ["announcements"] });
      onClose();
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const valid = f.title.trim().length >= 3 && f.body.trim().length >= 3 && (f.audience === "ALL" || f.targetTenantIds.length > 0);
  return (
    <Modal open size="lg" title={announcement ? t("announcements.edit") : t("announcements.new")} onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button><Button loading={save.isPending} disabled={!valid} onClick={() => { setError(null); save.mutate(); }}>{t("common.save")}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label={t("announcements.titleField")} value={f.title} onChange={(e) => set({ title: e.target.value })} required wrapperClassName="sm:col-span-2" />
        <Textarea label={t("announcements.body")} value={f.body} onChange={(e) => set({ body: e.target.value })} rows={4} required wrapperClassName="sm:col-span-2" />
        <Select label={t("announcements.severity")} value={f.severity} onChange={(e) => set({ severity: e.target.value as typeof f.severity })}>
          {(["info", "warning", "critical"] as const).map((s) => <option key={s} value={s}>{t(`severity.${s}`)}</option>)}
        </Select>
        <Select label={t("common.status")} value={f.status} onChange={(e) => set({ status: e.target.value })}>
          {ANNOUNCEMENT_STATUSES.map((s) => <option key={s} value={s}>{t(`announcementStatus.${s}`)}</option>)}
        </Select>
        <Input type="datetime-local" label={t("announcements.startsAt")} value={f.startsAt} onChange={(e) => set({ startsAt: e.target.value })} />
        <Input type="datetime-local" label={t("announcements.endsAt")} value={f.endsAt} onChange={(e) => set({ endsAt: e.target.value })} />
        <Select label={t("announcements.audience")} value={f.audience} onChange={(e) => set({ audience: e.target.value as typeof f.audience })} wrapperClassName="sm:col-span-2">
          <option value="ALL">{t("announcements.all")}</option>
          <option value="SELECTED">{t("announcements.some")}</option>
        </Select>
        {f.audience === "SELECTED" ? (
          <div className="grid max-h-48 gap-1 overflow-y-auto sm:col-span-2 sm:grid-cols-2">
            {(tenants.data?.data ?? []).map((tn) => (
              <Checkbox key={tn.id} label={tn.name} checked={f.targetTenantIds.includes(tn.id)} onChange={(e) => set({ targetTenantIds: e.target.checked ? [...f.targetTenantIds, tn.id] : f.targetTenantIds.filter((x) => x !== tn.id) })} />
            ))}
          </div>
        ) : null}
        <div className="sm:col-span-2"><ErrorLine message={error} /></div>
      </div>
    </Modal>
  );
}
