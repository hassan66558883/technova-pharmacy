import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellOff, CheckCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { TableSkeleton } from "@/components/ui/Cards";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, Pagination } from "@/components/ui/Table";
import { useListQuery } from "@/hooks/useListQuery";
import { api, apiList } from "@/services/api";
import { formatRelative } from "@/utils/format";
import { ErrorNotice } from "@/components/ui/Spinner";
import { apiErrorMessage } from "@/services/errors";

interface NotificationRow {
  id: string;
  type: string;
  severity: "info" | "warning" | "critical";
  title: string;
  body: string | null;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

export function NotificationsPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const list = useListQuery();
  const notifications = useQuery({
    queryKey: ["notifications", "list", list.page, list.filters],
    queryFn: () => apiList<NotificationRow>("/notifications", { query: { page: list.page, pageSize: 25, unreadOnly: list.filters.unread === "1" } }),
  });
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["notifications"] });
  const readAll = useMutation({ mutationFn: () => api("/notifications/read-all", { method: "POST" }), onSuccess: () => void invalidate() });
  const readOne = useMutation({ mutationFn: (id: string) => api(`/notifications/${id}/read`, { method: "POST" }), onSuccess: () => void invalidate() });

  const rows = notifications.data?.data ?? [];

  return (
    <>
      <PageHeader
        title={t("notifications.title")}
        subtitle={t("notifications.subtitle")}
        actions={
          <>
            <Button variant={list.filters.unread === "1" ? "primary" : "secondary"} size="sm" onClick={() => list.setFilter("unread", list.filters.unread === "1" ? null : "1")}>
              {t("notifications.unreadOnly")}
            </Button>
            <Button variant="secondary" size="sm" icon={<CheckCheck className="size-4" aria-hidden />} loading={readAll.isPending} onClick={() => readAll.mutate()}>
              {t("notifications.markAllRead")}
            </Button>
          </>
        }
      />
      {notifications.isLoading ? (
        <TableSkeleton columns={2} rows={6} />
      ) : notifications.error ? (
        <ErrorNotice message={apiErrorMessage(notifications.error, t)} />
      ) : rows.length === 0 ? (
        <div className="card">
          <EmptyState icon={<BellOff className="size-6" aria-hidden />} title={t("notifications.empty")} description={t("notifications.emptyHint")} />
        </div>
      ) : (
        <div className="card divide-ink-100 divide-y">
          {rows.map((n) => (
            <article key={n.id} className={`flex items-start gap-3 px-5 py-4 ${n.readAt ? "" : "bg-brand-50/40"}`}>
              <span className={`mt-1.5 size-2 shrink-0 rounded-full ${n.readAt ? "bg-ink-300" : n.severity === "critical" ? "bg-bad-500" : n.severity === "warning" ? "bg-warn-500" : "bg-brand-500"}`} aria-hidden />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className={`text-sm ${n.readAt ? "text-ink-700" : "text-ink-900 font-semibold"}`}>{n.title}</p>
                  <Badge tone={n.severity === "critical" ? "danger" : n.severity === "warning" ? "warning" : "info"}>{t(`notifications.types.${n.type}`, { defaultValue: n.type })}</Badge>
                </div>
                {n.body ? <p className="text-ink-600 mt-0.5 text-sm">{n.body}</p> : null}
                <p className="text-ink-400 mt-1 text-xs">{formatRelative(n.createdAt)}</p>
              </div>
              <div className="flex shrink-0 gap-1">
                {n.link ? (
                  <Link to={n.link} onClick={() => !n.readAt && readOne.mutate(n.id)}>
                    <Button variant="ghost" size="sm">
                      {t("common.open")}
                    </Button>
                  </Link>
                ) : null}
                {!n.readAt ? (
                  <Button variant="ghost" size="sm" onClick={() => readOne.mutate(n.id)}>
                    {t("notifications.markRead")}
                  </Button>
                ) : null}
              </div>
            </article>
          ))}
        </div>
      )}
      {notifications.data ? <Pagination {...notifications.data.meta} onPageChange={list.setPage} /> : null}
    </>
  );
}
