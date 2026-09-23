import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Settings2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Detail, TableSkeleton } from "@/components/ui/Cards";
import { Textarea } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { PageHeader, PageTabs, TabPanel } from "@/components/ui/PageHeader";
import { Spinner } from "@/components/ui/Spinner";
import { EmptyState, TableShell, Td, Th, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { api, apiList } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDateTime, formatMoney } from "@/utils/format";
import { useDetailParam } from "@/pages/stock/shared";
import type { ApprovalRequestRow, PendingApproval } from "./types";

type Tab = "inbox" | "mine" | "history";

/**
 * Boîte de réception unifiée des approbations (§29).
 *
 * L'onglet « À traiter » réunit les demandes du moteur et les approbations que
 * les autres modules gèrent chez eux : l'approbateur regarde un seul écran,
 * et chaque ligne renvoie au document qu'elle concerne.
 */
export function ApprovalsPage() {
  const { t } = useTranslation();
  const { can, user } = useAuth();
  const [tab, setTab] = useState<Tab>("inbox");
  const [selected, setSelected] = useDetailParam();
  const currency = user?.companyCurrency ?? "XAF";

  const pending = useQuery({ queryKey: ["approvals", "pending"], queryFn: () => api<PendingApproval[]>("/approbations/en-attente"), enabled: tab === "inbox" });
  const mine = useQuery({
    queryKey: ["approvals", "mine"],
    queryFn: () => apiList<ApprovalRequestRow>("/approbations", { query: { scope: "mine", pageSize: 100 } }),
    enabled: tab === "mine",
  });
  const history = useQuery({
    queryKey: ["approvals", "history"],
    queryFn: () => apiList<ApprovalRequestRow>("/approbations/historique", { query: { pageSize: 100 } }),
    enabled: tab === "history",
  });

  const pendingRows = pending.data ?? [];
  const mineRows = mine.data?.data ?? [];
  const historyRows = history.data?.data ?? [];

  return (
    <>
      <PageHeader
        title={t("approvals.title")}
        subtitle={t("approvals.subtitle")}
        actions={
          can("approvals.manage") ? (
            <Link to="/approbations/workflows">
              <Button variant="secondary" icon={<Settings2 className="size-4" aria-hidden />}>
                {t("approvals.workflows.title")}
              </Button>
            </Link>
          ) : null
        }
      />

      <PageTabs
        label={t("approvals.title")}
        value={tab}
        onChange={setTab}
        options={[
          { value: "inbox", label: t("approvals.tabs.inbox"), count: pendingRows.filter((row) => row.canAct).length },
          { value: "mine", label: t("approvals.tabs.mine") },
          { value: "history", label: t("approvals.tabs.history") },
        ]}
      />

      <TabPanel>
        {tab === "inbox" ? (
          pending.isLoading ? (
            <TableSkeleton columns={6} />
          ) : pendingRows.length === 0 ? (
            <EmptyState title={t("approvals.empty")} description={t("approvals.emptyHint")} />
          ) : (
            <TableShell minWidth="64rem">
              <thead>
                <tr>
                  <Th>{t("approvals.columns.kind")}</Th>
                  <Th>{t("approvals.columns.number")}</Th>
                  <Th>{t("approvals.columns.subject")}</Th>
                  <Th align="end">{t("approvals.columns.amount")}</Th>
                  <Th>{t("approvals.columns.requestedBy")}</Th>
                  <Th>{t("approvals.columns.requestedAt")}</Th>
                  <Th />
                </tr>
              </thead>
              <tbody>
                {pendingRows.map((row) => (
                  <Tr key={`${row.kind}-${row.id}`}>
                    <Td>
                      <Badge tone={row.kind === "APPROVAL_REQUEST" ? "info" : "progress"}>{t(`approvals.kinds.${row.kind}`)}</Badge>
                    </Td>
                    <Td className="text-ink-900 font-semibold">
                      {row.kind === "APPROVAL_REQUEST" ? (
                        <button type="button" className="hover:text-brand-700 font-semibold" onClick={() => setSelected(row.id)}>
                          {row.number}
                        </button>
                      ) : (
                        row.number
                      )}
                    </Td>
                    <Td className="text-xs">
                      <span className="block max-w-80 truncate" title={row.summary}>
                        {row.summary}
                      </span>
                    </Td>
                    <Td align="end" className="tabular">{formatMoney(row.amount, currency)}</Td>
                    <Td className="text-xs">{row.requestedBy ?? "—"}</Td>
                    <Td className="tabular text-xs">{formatDateTime(row.requestedAt)}</Td>
                    <Td align="end">
                      <Link to={row.link} className="text-brand-700 inline-flex items-center gap-1 text-xs font-semibold hover:underline">
                        {t("approvals.openDocument")}
                        <ExternalLink className="size-3.5" aria-hidden />
                      </Link>
                      {row.canAct ? null : <p className="text-ink-400 text-[11px]">{t("approvals.cannotAct")}</p>}
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </TableShell>
          )
        ) : null}

        {tab === "mine" ? (
          mine.isLoading ? (
            <TableSkeleton columns={5} />
          ) : mineRows.length === 0 ? (
            <EmptyState title={t("approvals.emptyMine")} description={t("approvals.emptyMineHint")} />
          ) : (
            <RequestTable rows={mineRows} currency={currency} onOpen={setSelected} showStep />
          )
        ) : null}

        {tab === "history" ? (
          history.isLoading ? (
            <TableSkeleton columns={5} />
          ) : historyRows.length === 0 ? (
            <EmptyState title={t("approvals.emptyHistory")} description={t("approvals.emptyHistoryHint")} />
          ) : (
            <RequestTable rows={historyRows} currency={currency} onOpen={setSelected} />
          )
        ) : null}
      </TabPanel>

      {selected ? <RequestModal id={selected} onClose={() => setSelected(null)} /> : null}
    </>
  );
}

function RequestTable({
  rows,
  currency,
  onOpen,
  showStep = false,
}: {
  rows: ApprovalRequestRow[];
  currency: string;
  onOpen: (id: string) => void;
  showStep?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <TableShell minWidth="60rem">
      <thead>
        <tr>
          <Th>{t("approvals.columns.number")}</Th>
          <Th>{t("approvals.columns.subject")}</Th>
          <Th align="end">{t("approvals.columns.amount")}</Th>
          <Th>{showStep ? t("approvals.columns.step") : t("approvals.columns.decidedAt")}</Th>
          <Th>{t("common.status")}</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <Tr key={row.id} onClick={() => onOpen(row.id)}>
            <Td className="text-ink-900 font-semibold">{row.number}</Td>
            <Td>
              <p>{t(`approvals.entityTypes.${row.entityType}`)}</p>
              <p className="text-ink-500 max-w-72 truncate text-xs">{row.entityNumber ?? row.summary ?? "—"}</p>
            </Td>
            <Td align="end" className="tabular">{formatMoney(row.amount, currency)}</Td>
            <Td className="text-xs">{showStep ? (row.currentStepName ?? "—") : formatDateTime(row.completedAt)}</Td>
            <Td>
              <StatusBadge status={row.status} />
            </Td>
          </Tr>
        ))}
      </tbody>
    </TableShell>
  );
}

function RequestModal({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { can, user } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const currency = user?.companyCurrency ?? "XAF";

  const request = useQuery({ queryKey: ["approvals", "request", id], queryFn: () => api<ApprovalRequestRow>(`/approbations/${id}`) });

  const decide = useMutation({
    mutationFn: (action: "approuver" | "rejeter" | "annuler") =>
      api<ApprovalRequestRow>(`/approbations/${id}/${action}`, { method: "POST", body: { comment: comment.trim() || null } }),
    onSuccess: (_data, action) => {
      toast.success(action === "approuver" ? t("approvals.approved") : action === "rejeter" ? t("approvals.rejected") : t("approvals.cancelled"));
      setComment("");
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ["approvals"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      onClose();
    },
    onError: (caught) => setError(apiErrorMessage(caught, t)),
  });

  const data = request.data;
  const isOwner = data?.requestedById === user?.id;

  return (
    <Modal open title={data ? data.number : t("common.loading")} description={data ? t(`approvals.entityTypes.${data.entityType}`) : undefined} onClose={onClose} size="lg">
      {!data ? (
        <div className="flex justify-center py-10">
          <Spinner />
        </div>
      ) : (
        <div className="flex flex-col gap-5 p-5">
          {error ? (
            <p className="border-bad-100 bg-bad-50 text-bad-700 rounded-md border px-3 py-2 text-sm" role="alert">
              {error}
            </p>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <Detail label={t("common.status")}>
              <StatusBadge status={data.status} />
            </Detail>
            <Detail label={t("approvals.columns.amount")}>{formatMoney(data.amount, currency)}</Detail>
            <Detail label={t("approvals.columns.subject")}>{data.summary ?? data.entityNumber ?? "—"}</Detail>
            <Detail label={t("approvals.currentStep")}>{data.currentStepName ?? "—"}</Detail>
            <Detail label={t("approvals.columns.requestedAt")}>{formatDateTime(data.requestedAt)}</Detail>
            <Detail label={t("approvals.openDocument")}>
              <Link to={data.link} className="text-brand-700 inline-flex items-center gap-1 font-semibold hover:underline">
                {data.entityNumber ?? t("approvals.openDocument")}
                <ExternalLink className="size-3.5" aria-hidden />
              </Link>
            </Detail>
          </div>

          <section>
            <h3 className="text-ink-500 mb-2 text-[11px] font-bold tracking-wider uppercase">{t("approvals.steps")}</h3>
            <ol className="border-ink-100 divide-ink-100 divide-y rounded-lg border">
              {data.steps.map((step) => (
                <li key={step.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                  <span className={step.stepOrder === data.currentStep ? "text-ink-900 font-semibold" : "text-ink-600"}>
                    {step.stepOrder}. {step.name}
                  </span>
                  <span className="text-ink-500 text-xs">{step.roleCode ?? step.permissionKey}</span>
                  {step.minAmount ? <span className="text-ink-500 tabular text-xs">≥ {formatMoney(step.minAmount, currency)}</span> : null}
                </li>
              ))}
            </ol>
          </section>

          <section>
            <h3 className="text-ink-500 mb-2 text-[11px] font-bold tracking-wider uppercase">{t("approvals.history")}</h3>
            {data.actions.length === 0 ? (
              <p className="text-ink-500 text-sm">{t("approvals.noActions")}</p>
            ) : (
              <ul className="border-ink-100 divide-ink-100 divide-y rounded-lg border">
                {data.actions.map((action) => (
                  <li key={action.id} className="px-3 py-2 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-ink-900 font-semibold">{action.actorLabel ?? "—"}</span>
                      <StatusBadge status={action.action} />
                      <span className="text-ink-500 tabular text-xs">{formatDateTime(action.actedAt)}</span>
                    </div>
                    {action.comment ? <p className="text-ink-600 mt-0.5 text-xs">{action.comment}</p> : null}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {data.status === "PENDING" && (data.canAct || isOwner) ? (
            <Textarea
              label={t("approvals.comment")}
              rows={2}
              value={comment}
              onChange={(event) => setComment(event.target.value)}
              hint={data.canAct ? t("approvals.commentRequired") : undefined}
            />
          ) : null}
        </div>
      )}

      {data && data.status === "PENDING" ? (
        <footer className="border-ink-100 flex flex-wrap justify-end gap-2 border-t px-5 py-3">
          {isOwner ? (
            <Button variant="secondary" loading={decide.isPending} onClick={() => decide.mutate("annuler")}>
              {t("approvals.cancel")}
            </Button>
          ) : null}
          {data.canAct && can("approvals.reject") ? (
            <Button variant="danger" loading={decide.isPending} disabled={comment.trim().length < 3} onClick={() => decide.mutate("rejeter")}>
              {t("approvals.reject")}
            </Button>
          ) : null}
          {data.canAct && can("approvals.approve") ? (
            <Button loading={decide.isPending} onClick={() => decide.mutate("approuver")}>
              {t("approvals.approve")}
            </Button>
          ) : null}
        </footer>
      ) : null}
    </Modal>
  );
}
