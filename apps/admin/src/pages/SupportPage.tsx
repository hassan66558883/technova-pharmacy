import { SUPPORT_TICKET_PRIORITIES, SUPPORT_TICKET_STATUSES } from "@technova/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Send } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { ErrorLine } from "@/components/common";
import { PageHeader } from "@/components/Layout";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { SectionCard, TableSkeleton } from "@/components/ui/Cards";
import { Checkbox, Select, Textarea } from "@/components/ui/Field";
import { ErrorNotice, PageLoader } from "@/components/ui/Spinner";
import { EmptyState, Pagination, TableShell, Td, Th, Toolbar, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { api, apiList } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDateTime } from "@/utils/format";
import type { PlatformUserRow, TicketDetail, TicketRow } from "@/types";

const priorityTone = (p: string) => (p === "URGENT" ? "danger" : p === "HIGH" ? "warning" : "neutral") as "danger" | "warning" | "neutral";

/** Les demandes de support des pharmacies, les plus récemment actives d'abord. */
export function SupportPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const tickets = useQuery({
    queryKey: ["tickets", status, page],
    queryFn: () => apiList<TicketRow>("/platform/support/tickets", { query: { status: status || undefined, page, pageSize: 25 } }),
  });
  const rows = tickets.data?.data ?? [];
  return (
    <>
      <PageHeader title={t("support.title")} subtitle={t("support.subtitle")} />
      <Toolbar>
        <Select label={t("common.status")} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} wrapperClassName="w-52">
          <option value="">{t("common.all")}</option>
          {SUPPORT_TICKET_STATUSES.map((s) => <option key={s} value={s}>{t(`ticketStatus.${s}`)}</option>)}
        </Select>
      </Toolbar>
      {tickets.error ? (
        <ErrorNotice message={apiErrorMessage(tickets.error, t)} />
      ) : tickets.isLoading ? (
        <TableSkeleton columns={6} />
      ) : rows.length === 0 ? (
        <div className="card"><EmptyState title={t("support.empty")} /></div>
      ) : (
        <TableShell minWidth="56rem">
          <thead><tr><Th>{t("tenant.number")}</Th><Th>{t("support.subject")}</Th><Th>{t("tenants.name")}</Th><Th>{t("support.priority")}</Th><Th>{t("support.assigned")}</Th><Th>{t("common.status")}</Th><Th>{t("support.updated")}</Th></tr></thead>
          <tbody>
            {rows.map((row) => (
              <Tr key={row.id} onClick={() => navigate(`/support/${row.id}`)}>
                <Td className="text-ink-900 font-semibold">{row.number}</Td>
                <Td>{row.subject}<span className="text-ink-500 block text-xs">{t(`ticketCategory.${row.category}`, { defaultValue: row.category })} · {t("support.messages", { count: row.messageCount ?? 0 })}</span></Td>
                <Td>{row.tenant.name}</Td>
                <Td><Badge tone={priorityTone(row.priority)}>{t(`ticketPriority.${row.priority}`)}</Badge></Td>
                <Td className="text-xs">{row.assignedTo?.fullName ?? "—"}</Td>
                <Td><StatusBadge status={row.status} label={t(`ticketStatus.${row.status}`)} /></Td>
                <Td className="tabular text-xs">{formatDateTime(row.updatedAt)}</Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {tickets.data ? <Pagination {...tickets.data.meta} onPageChange={setPage} /> : null}
    </>
  );
}

/** Un ticket : le fil (notes internes comprises), la réponse, le statut, la priorité, l'assignation. */
export function TicketPage() {
  const { t } = useTranslation();
  const { id = "" } = useParams();
  const { can, user } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [body, setBody] = useState("");
  const [internal, setInternal] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ticket = useQuery({ queryKey: ["ticket", id], queryFn: () => api<TicketDetail>(`/platform/support/tickets/${id}`) });
  const agents = useQuery({ queryKey: ["platform-users"], queryFn: () => api<PlatformUserRow[]>("/platform/users"), enabled: can("platform_users.manage") });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["ticket", id] });
    void queryClient.invalidateQueries({ queryKey: ["tickets"] });
  };
  const reply = useMutation({
    mutationFn: () => api(`/platform/support/tickets/${id}/messages`, { method: "POST", body: { body: body.trim(), internal } }),
    onSuccess: () => { setBody(""); setInternal(false); refresh(); },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const update = useMutation({
    mutationFn: (patch: Record<string, unknown>) => api(`/platform/support/tickets/${id}`, { method: "PATCH", body: patch }),
    onSuccess: () => { toast.success(t("support.updatedToast")); refresh(); },
    onError: (err) => toast.error(apiErrorMessage(err, t)),
  });
  if (ticket.isLoading) return <PageLoader />;
  if (ticket.error || !ticket.data) return <ErrorNotice message={apiErrorMessage(ticket.error, t)} />;
  const d = ticket.data;
  const manage = can("support.manage");
  return (
    <>
      <PageHeader title={`${d.number} · ${d.subject}`} subtitle={`${d.tenant.name}${d.openedBy ? ` · ${d.openedBy.fullName} <${d.openedBy.email}>` : ""}`} actions={<Button variant="secondary" icon={<ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />} onClick={() => navigate("/support")}>{t("common.back")}</Button>} />
      <div className="grid gap-5 lg:grid-cols-[1fr_18rem]">
        <div className="flex flex-col gap-3">
          {d.messages.length === 0 ? <EmptyState title={t("support.noMessages")} /> : null}
          {d.messages.map((m) => (
            <div key={m.id} className={`rounded-xl border p-3 ${m.internal ? "border-warn-100 bg-warn-50" : m.authorType === "TENANT" ? "border-ink-200 bg-surface" : "border-brand-100 bg-brand-50"}`}>
              <p className="text-ink-500 mb-1 flex flex-wrap justify-between gap-2 text-xs">
                <span className="text-ink-800 font-semibold">{m.authorName ?? t("support.unknown")}{m.internal ? ` · ${t("support.internalNote")}` : ""}</span>
                <span>{formatDateTime(m.createdAt)}</span>
              </p>
              <p className="text-ink-800 text-sm whitespace-pre-line">{m.body}</p>
            </div>
          ))}
          {manage ? (
            <div className="card flex flex-col gap-3 p-4">
              <Textarea label={t("support.reply")} value={body} onChange={(e) => setBody(e.target.value)} rows={4} />
              <Checkbox label={t("support.internal")} checked={internal} onChange={(e) => setInternal(e.target.checked)} />
              <ErrorLine message={error} />
              <Button icon={<Send className="size-4" aria-hidden />} loading={reply.isPending} disabled={!body.trim()} onClick={() => { setError(null); reply.mutate(); }}>{internal ? t("support.addNote") : t("support.send")}</Button>
            </div>
          ) : null}
        </div>
        <SectionCard title={t("support.details")}>
          <div className="flex flex-col gap-3">
            <Select label={t("common.status")} value={d.status} disabled={!manage} onChange={(e) => update.mutate({ status: e.target.value })}>
              {SUPPORT_TICKET_STATUSES.map((s) => <option key={s} value={s}>{t(`ticketStatus.${s}`)}</option>)}
            </Select>
            <Select label={t("support.priority")} value={d.priority} disabled={!manage} onChange={(e) => update.mutate({ priority: e.target.value })}>
              {SUPPORT_TICKET_PRIORITIES.map((p) => <option key={p} value={p}>{t(`ticketPriority.${p}`)}</option>)}
            </Select>
            {agents.data ? (
              <Select label={t("support.assigned")} value={d.assignedTo?.id ?? ""} disabled={!manage} onChange={(e) => update.mutate({ assignedToId: e.target.value || null })}>
                <option value="">{t("support.unassigned")}</option>
                {agents.data.filter((a) => a.status === "ACTIVE").map((a) => <option key={a.id} value={a.id}>{a.fullName}</option>)}
              </Select>
            ) : manage && user ? (
              <Button variant="secondary" onClick={() => update.mutate({ assignedToId: user.id })}>{t("support.takeIt")}</Button>
            ) : null}
            <p className="text-ink-500 text-xs">{t("support.opened", { date: formatDateTime(d.createdAt) })}</p>
          </div>
        </SectionCard>
      </div>
    </>
  );
}
