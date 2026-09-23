import { VISIT_PURPOSES, VISIT_STATUSES } from "@medpharma/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarPlus, CheckCheck, MapPin, Search, CircleX } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StatusBadge } from "@/components/ui/Badge";
import { Button, IconButton } from "@/components/ui/Button";
import { TableSkeleton } from "@/components/ui/Cards";
import { Input, Select } from "@/components/ui/Field";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, Pagination, TableShell, Td, Th, Toolbar, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useListQuery } from "@/hooks/useListQuery";
import { apiList } from "@/services/api";
import { formatDateTime } from "@/utils/format";
import { CancelVisitDialog, CompleteVisitModal, PlanVisitModal } from "./VisitModals";
import { useSalesTeam, type VisitRow } from "./types";

/** Toutes les visites (du commercial, ou de l'équipe pour le responsable) : liste et planification. */
export function VisitsPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const list = useListQuery();
  const [planning, setPlanning] = useState(false);
  const [completing, setCompleting] = useState<VisitRow | null>(null);
  const [cancelling, setCancelling] = useState<VisitRow | null>(null);
  const manage = can("sales_reps.manage");
  const team = useSalesTeam();

  const visits = useQuery({
    queryKey: ["sales-reps", "visits", list.page, list.pageSize, list.q, list.filters],
    queryFn: () => apiList<VisitRow>("/commerciaux/visites", { query: { page: list.page, pageSize: list.pageSize, q: list.q, ...list.filters } }),
  });
  const rows = visits.data?.data ?? [];
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ["sales-reps"] });

  return (
    <>
      <PageHeader
        title={t("salesReps.visits.title")}
        subtitle={t("salesReps.visits.subtitle")}
        actions={
          can("sales_reps.create") ? (
            <Button icon={<CalendarPlus className="size-4" aria-hidden />} onClick={() => setPlanning(true)}>
              {t("salesReps.visits.plan")}
            </Button>
          ) : null
        }
      />

      <Toolbar>
        <div className="relative min-w-56 flex-1">
          <Search className="text-ink-400 pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2" aria-hidden />
          <input value={list.search} onChange={(e) => list.setSearch(e.target.value)} placeholder={t("salesReps.visits.searchPlaceholder")} className="border-ink-200 bg-surface text-ink-900 h-10 w-full rounded-lg border ps-9 pe-3 text-sm" aria-label={t("common.search")} />
        </div>
        <Select label={t("common.status")} value={list.filters.status ?? ""} onChange={(e) => list.setFilter("status", e.target.value)} wrapperClassName="w-40">
          <option value="">{t("common.all")}</option>
          {VISIT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`status.${s}`)}
            </option>
          ))}
        </Select>
        <Select label={t("salesReps.visits.purpose")} value={list.filters.purpose ?? ""} onChange={(e) => list.setFilter("purpose", e.target.value)} wrapperClassName="w-44">
          <option value="">{t("common.all")}</option>
          {VISIT_PURPOSES.map((p) => (
            <option key={p} value={p}>
              {t(`salesReps.purposes.${p}`)}
            </option>
          ))}
        </Select>
        <Input type="date" label={t("common.from")} value={list.filters.from ?? ""} onChange={(e) => list.setFilter("from", e.target.value)} wrapperClassName="w-40" />
        <Input type="date" label={t("common.to")} value={list.filters.to ?? ""} onChange={(e) => list.setFilter("to", e.target.value)} wrapperClassName="w-40" />
        {manage && team.data ? (
          <Select label={t("salesReps.salesRep")} value={list.filters.salesRepId ?? ""} onChange={(e) => list.setFilter("salesRepId", e.target.value)} wrapperClassName="w-52">
            <option value="">{t("common.all")}</option>
            {team.data.members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.fullName}
              </option>
            ))}
          </Select>
        ) : null}
      </Toolbar>

      {visits.isLoading ? (
        <TableSkeleton columns={6} />
      ) : rows.length === 0 ? (
        <div className="card">
          <EmptyState title={t("salesReps.visits.empty")} description={t("salesReps.visits.emptyHint")} icon={<MapPin className="size-6" aria-hidden />} />
        </div>
      ) : (
        <TableShell minWidth="64rem">
          <thead>
            <tr>
              <Th>{t("salesReps.visits.number")}</Th>
              <Th>{t("salesReps.visits.plannedAt")}</Th>
              <Th>{t("salesReps.visits.target")}</Th>
              <Th>{t("salesReps.visits.purpose")}</Th>
              {manage ? <Th>{t("salesReps.salesRep")}</Th> : null}
              <Th>{t("common.status")}</Th>
              <Th>{t("salesReps.visits.outcome")}</Th>
              <Th align="end">{t("common.actions")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((visit) => {
              const target = visit.customer ?? visit.prospect;
              return (
                <Tr key={visit.id}>
                  <Td className="font-mono text-xs">{visit.number}</Td>
                  <Td className="tabular">{formatDateTime(visit.plannedAt)}</Td>
                  <Td>
                    <p className="text-ink-900 font-semibold">{target?.name ?? "—"}</p>
                    <p className="text-ink-500 text-xs">
                      {visit.prospect ? t("salesReps.visits.prospect") : t("salesReps.visits.customer")}
                      {target?.city ? ` · ${target.city}` : ""}
                    </p>
                  </Td>
                  <Td>{t(`salesReps.purposes.${visit.purpose}`)}</Td>
                  {manage ? <Td>{visit.salesRep.fullName}</Td> : null}
                  <Td>
                    <StatusBadge status={visit.status} />
                  </Td>
                  <Td className="max-w-64">
                    <p className="truncate">{visit.outcome ?? "—"}</p>
                    {visit.visitedAt ? <p className="text-ink-500 text-xs">{formatDateTime(visit.visitedAt)}</p> : null}
                  </Td>
                  <Td align="end">
                    {visit.status === "PLANNED" && can("sales_reps.update") ? (
                      <span className="inline-flex gap-1">
                        <IconButton label={t("salesReps.visits.completeAction")} icon={<CheckCheck className="size-4" aria-hidden />} onClick={() => setCompleting(visit)} />
                        <IconButton label={t("salesReps.visits.cancel")} icon={<CircleX className="size-4" aria-hidden />} onClick={() => setCancelling(visit)} />
                      </span>
                    ) : null}
                  </Td>
                </Tr>
              );
            })}
          </tbody>
        </TableShell>
      )}
      {visits.data ? <Pagination {...visits.data.meta} onPageChange={list.setPage} /> : null}

      <PlanVisitModal
        open={planning}
        onClose={() => setPlanning(false)}
        onSaved={() => {
          setPlanning(false);
          refresh();
        }}
      />
      <CompleteVisitModal
        visit={completing}
        onClose={() => setCompleting(null)}
        onSaved={() => {
          setCompleting(null);
          refresh();
        }}
      />
      <CancelVisitDialog
        visit={cancelling}
        onClose={() => setCancelling(null)}
        onSaved={() => {
          setCancelling(null);
          refresh();
        }}
      />
    </>
  );
}
