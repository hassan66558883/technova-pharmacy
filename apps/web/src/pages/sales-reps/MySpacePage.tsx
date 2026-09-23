import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Banknote, CalendarPlus, CheckCheck, HandCoins, MapPin, Percent, Phone, ShoppingCart, Store, UserPlus, CircleX } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router-dom";
import { LineChart, SERIES_COLOURS } from "@/components/charts/Charts";
import { StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ChartCard, SectionCard, StatCard, StatCardSkeleton } from "@/components/ui/Cards";
import { PageHeader } from "@/components/ui/PageHeader";
import { ErrorNotice } from "@/components/ui/Spinner";
import { EmptyState } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatMoney, formatNumber } from "@/utils/format";
import { CancelVisitDialog, CompleteVisitModal, PlanVisitModal } from "./VisitModals";
import { localDate, type Dashboard, type VisitRow } from "./types";

/**
 * L'espace du commercial (§20, §10). Conçu pour un téléphone au comptoir d'une
 * pharmacie : cartes empilées, chiffres lisibles d'un coup d'œil, boutons
 * larges pour terminer une visite. Le responsable peut ouvrir l'espace d'un
 * membre de son équipe (`?commercial=<id>`).
 */
export function MySpacePage() {
  const { t } = useTranslation();
  const { user, can } = useAuth();
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const otherId = can("sales_reps.manage") ? params.get("commercial") : null;
  const base = otherId ? `/commerciaux/${otherId}` : "/commerciaux/moi";
  const currency = user?.companyCurrency ?? "XAF";
  const today = localDate();
  const [completing, setCompleting] = useState<VisitRow | null>(null);
  const [cancelling, setCancelling] = useState<VisitRow | null>(null);
  const [planning, setPlanning] = useState(false);

  const dashboard = useQuery({ queryKey: ["sales-reps", "dashboard", base, today], queryFn: () => api<Dashboard>(`${base}/tableau-de-bord`, { query: { date: today } }), refetchInterval: 120_000 });
  const visits = useQuery({
    queryKey: ["sales-reps", "visits", "today", otherId ?? "me", today],
    queryFn: () => api<{ date: string; visits: VisitRow[] }>("/commerciaux/visites/aujourd-hui", { query: { date: today, salesRepId: otherId ?? undefined } }),
  });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["sales-reps"] });
  };
  const money = (v: string | null | undefined) => formatMoney(v ?? "0", currency);
  const d = dashboard.data;
  const achievement = d?.target?.achievementPercent ? Number(d.target.achievementPercent) : null;
  const canAct = !otherId && can("sales_reps.update");

  return (
    <>
      <PageHeader
        title={otherId && d ? t("salesReps.mySpace.titleOf", { name: d.salesRep.fullName }) : t("salesReps.mySpace.title")}
        subtitle={t("salesReps.mySpace.subtitle", { date: formatDate(today) })}
        actions={
          !otherId && can("sales_reps.create") ? (
            <Button icon={<CalendarPlus className="size-4" aria-hidden />} onClick={() => setPlanning(true)}>
              {t("salesReps.visits.plan")}
            </Button>
          ) : null
        }
      />
      {dashboard.error ? <ErrorNotice message={apiErrorMessage(dashboard.error, t)} /> : null}

      <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {!d ? (
          Array.from({ length: 4 }).map((_, i) => <StatCardSkeleton key={i} />)
        ) : (
          <>
            <StatCard label={t("salesReps.mySpace.visitsToday")} value={`${d.visitsToday.done} / ${d.visitsToday.done + d.visitsToday.planned}`} caption={t("salesReps.mySpace.visitsTodayCaption", { planned: d.visitsToday.planned })} icon={<MapPin className="size-4" aria-hidden />} tone={d.visitsToday.planned > 0 ? "warning" : "success"} />
            <StatCard label={t("salesReps.mySpace.ordersToday")} value={money(d.ordersToday.total)} caption={t("dashboard.orders", { count: d.ordersToday.count })} icon={<ShoppingCart className="size-4" aria-hidden />} />
            <StatCard label={t("salesReps.mySpace.salesMonth")} value={money(d.salesMonth.total)} caption={t("salesReps.mySpace.invoices", { count: d.salesMonth.count })} icon={<Banknote className="size-4" aria-hidden />} />
            <StatCard label={t("salesReps.mySpace.collectionsMonth")} value={money(d.collectionsMonth)} caption={t("salesReps.mySpace.collectionsCaption")} icon={<HandCoins className="size-4" aria-hidden />} />
          </>
        )}
      </div>

      <div className="mb-4 grid gap-3 lg:grid-cols-3">
        <SectionCard title={t("salesReps.mySpace.target")} subtitle={d?.target ? t("salesReps.mySpace.targetPeriod", { from: formatDate(d.target.periodStart), to: formatDate(d.target.periodEnd) }) : undefined} bodyClassName="p-5">
          {!d ? null : d.target ? (
            <>
              <Gauge percent={achievement ?? 0} label={achievement === null ? "—" : `${formatNumber(achievement, 1)} %`} />
              <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
                <div>
                  <dt className="text-ink-500 text-xs">{t("salesReps.targets.amount")}</dt>
                  <dd className="tabular text-ink-900 font-semibold">{money(d.target.targetAmount)}</dd>
                </div>
                <div>
                  <dt className="text-ink-500 text-xs">{t("salesReps.mySpace.realized")}</dt>
                  <dd className="tabular text-ink-900 font-semibold">{money(d.salesMonth.total)}</dd>
                </div>
                <div>
                  <dt className="text-ink-500 text-xs">{t("salesReps.targets.visits")}</dt>
                  <dd className="tabular text-ink-900 font-semibold">
                    {d.target.visitsDone} / {d.target.targetVisits}
                  </dd>
                </div>
                <div>
                  <dt className="text-ink-500 text-xs">{t("salesReps.mySpace.remaining")}</dt>
                  <dd className="tabular text-ink-900 font-semibold">{money(String(Math.max(0, Number(d.target.targetAmount) - Number(d.salesMonth.total))))}</dd>
                </div>
              </dl>
            </>
          ) : (
            <p className="text-ink-500 text-sm">{t("salesReps.mySpace.noTarget")}</p>
          )}
        </SectionCard>

        <SectionCard title={t("salesReps.mySpace.commissions")} subtitle={t("salesReps.mySpace.commissionsSubtitle")} bodyClassName="p-5">
          {d ? (
            <ul className="flex flex-col gap-2.5 text-sm">
              {(["pending", "approved", "paid"] as const).map((key) => (
                <li key={key} className="flex items-center gap-3">
                  <Percent className="text-brand-500 size-4" aria-hidden />
                  <span className="text-ink-700">{t(`salesReps.commissions.${key}`)}</span>
                  <span className="tabular text-ink-900 ms-auto font-semibold">{money(d.commissionsMonth[key])}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </SectionCard>

        <SectionCard title={t("salesReps.mySpace.portfolio")} bodyClassName="p-5">
          {d ? (
            <ul className="flex flex-col gap-2.5 text-sm">
              <li className="flex items-center gap-3">
                <Store className="text-brand-500 size-4" aria-hidden />
                <Link to="/clients" className="text-ink-700 hover:text-brand-700">
                  {t("salesReps.mySpace.customers")}
                </Link>
                <span className="tabular text-ink-900 ms-auto font-semibold">{d.customers}</span>
              </li>
              <li className="flex items-center gap-3">
                <UserPlus className="text-brand-500 size-4" aria-hidden />
                <Link to="/commerciaux/prospects" className="text-ink-700 hover:text-brand-700">
                  {t("salesReps.mySpace.openProspects")}
                </Link>
                <span className="tabular text-ink-900 ms-auto font-semibold">{d.openProspects}</span>
              </li>
            </ul>
          ) : null}
        </SectionCard>
      </div>

      <SectionCard title={t("salesReps.mySpace.todayVisits")} subtitle={formatDate(today)} className="mb-4" actions={<Link to="/commerciaux/visites" className="text-brand-700 text-sm font-semibold">{t("salesReps.mySpace.allVisits")}</Link>}>
        {visits.data && visits.data.visits.length === 0 ? (
          <EmptyState title={t("salesReps.mySpace.noVisitsToday")} description={t("salesReps.mySpace.noVisitsTodayHint")} icon={<MapPin className="size-6" aria-hidden />} />
        ) : (
          <ul className="divide-ink-100 divide-y">
            {(visits.data?.visits ?? []).map((visit) => {
              const target = visit.customer ?? visit.prospect;
              return (
                <li key={visit.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="tabular text-ink-500 text-xs">{new Date(visit.plannedAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}</span>
                      <StatusBadge status={visit.status} />
                      <span className="text-ink-500 text-xs">{t(`salesReps.purposes.${visit.purpose}`)}</span>
                    </div>
                    <p className="text-ink-900 mt-1 font-semibold">
                      {target?.name ?? "—"}
                      {visit.prospect ? <span className="text-ink-500 ms-1 text-xs font-normal">({t("salesReps.visits.prospect")})</span> : null}
                    </p>
                    <p className="text-ink-500 text-xs">{[target?.address, target?.city].filter(Boolean).join(", ") || visit.notes || ""}</p>
                    {visit.outcome ? <p className="text-good-700 mt-1 text-sm">{visit.outcome}</p> : null}
                  </div>
                  <div className="flex gap-2 sm:shrink-0">
                    {target?.phone ? (
                      <a href={`tel:${target.phone}`} className="border-ink-200 text-ink-800 hover:bg-ink-50 inline-flex h-12 items-center justify-center gap-2 rounded-lg border px-4 text-sm font-semibold sm:h-10" aria-label={t("common.phone")}>
                        <Phone className="size-4" aria-hidden />
                        <span className="sm:hidden">{t("salesReps.mySpace.call")}</span>
                      </a>
                    ) : null}
                    {visit.status === "PLANNED" && canAct ? (
                      <>
                        <Button className="h-12 flex-1 sm:h-10 sm:flex-none" icon={<CheckCheck className="size-4" aria-hidden />} onClick={() => setCompleting(visit)}>
                          {t("salesReps.visits.completeAction")}
                        </Button>
                        <Button variant="ghost" className="h-12 sm:h-10" icon={<CircleX className="size-4" aria-hidden />} onClick={() => setCancelling(visit)} aria-label={t("salesReps.visits.cancel")}>
                          <span className="sm:hidden">{t("common.cancel")}</span>
                        </Button>
                      </>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </SectionCard>

      <div className="grid gap-4 xl:grid-cols-3">
        <ChartCard title={t("salesReps.mySpace.trend")} subtitle={t("salesReps.mySpace.trendSubtitle")} className="xl:col-span-2">
          <LineChart
            series={[{ label: t("salesReps.mySpace.salesMonth"), colour: SERIES_COLOURS[0]!, points: (d?.trend30 ?? []).map((p) => Number(p.value)) }]}
            labels={(d?.trend30 ?? []).map((p) => formatDate(p.date, { day: "2-digit", month: "2-digit", year: undefined }))}
            emptyMessage={t("salesReps.mySpace.noSales")}
            formatValue={(n) => formatNumber(n)}
          />
        </ChartCard>
        <ChartCard title={t("salesReps.mySpace.topCustomers")} subtitle={t("salesReps.mySpace.topCustomersSubtitle")}>
          {d && d.topCustomers.length > 0 ? (
            <ol className="flex flex-col gap-3">
              {d.topCustomers.map((c, index) => {
                const max = Number(d.topCustomers[0]?.invoiced ?? 1) || 1;
                return (
                  <li key={c.id}>
                    <div className="flex items-center justify-between gap-2 text-sm">
                      <Link to={`/clients/${c.id}`} className="text-ink-900 truncate font-medium hover:text-brand-700">
                        {index + 1}. {c.name}
                      </Link>
                      <span className="tabular text-ink-700 shrink-0">{money(c.invoiced)}</span>
                    </div>
                    <div className="bg-ink-100 mt-1 h-1.5 overflow-hidden rounded-full">
                      <div className="bg-brand-500 h-full rounded-full" style={{ width: `${Math.max(4, (Number(c.invoiced) / max) * 100)}%` }} />
                    </div>
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="text-ink-400 flex min-h-32 items-center justify-center text-sm">{t("salesReps.mySpace.noSales")}</p>
          )}
        </ChartCard>
      </div>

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
      <PlanVisitModal
        open={planning}
        onClose={() => setPlanning(false)}
        onSaved={() => {
          setPlanning(false);
          refresh();
        }}
      />
    </>
  );
}

/** Jauge de réalisation : la barre se remplit, la couleur dit où l'on en est. */
export function Gauge({ percent, label }: { percent: number; label: string }) {
  const clamped = Math.max(0, Math.min(100, percent));
  const colour = percent >= 100 ? "bg-good-500" : percent >= 60 ? "bg-brand-500" : "bg-warn-500";
  return (
    <div>
      <div className="flex items-end justify-between">
        <span className="tabular text-ink-900 text-[26px] leading-none font-bold">{label}</span>
      </div>
      <div className="bg-ink-100 mt-3 h-3 overflow-hidden rounded-full" role="progressbar" aria-valuenow={Math.round(clamped)} aria-valuemin={0} aria-valuemax={100}>
        <div className={`h-full rounded-full transition-[width] duration-500 ${colour}`} style={{ width: `${clamped}%` }} />
      </div>
    </div>
  );
}
