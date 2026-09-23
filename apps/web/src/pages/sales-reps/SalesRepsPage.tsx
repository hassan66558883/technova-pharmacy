import { zodResolver } from "@hookform/resolvers/zod";
import { COMMISSION_BASES, COMMISSION_STATUSES, nonNegativeMoneySchema, percentSchema } from "@medpharma/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Calculator, CircleCheck, Banknote, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { Navigate, useNavigate } from "react-router-dom";
import { z } from "zod";
import { StatusBadge } from "@/components/ui/Badge";
import { Button, IconButton } from "@/components/ui/Button";
import { StatCard, TableSkeleton } from "@/components/ui/Cards";
import { Input, Select, Textarea } from "@/components/ui/Field";
import { ConfirmDialog, Modal } from "@/components/ui/Modal";
import { PageHeader, PageTabs, TabPanel } from "@/components/ui/PageHeader";
import { EmptyState, Td, Th, Toolbar, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { api, apiList, ApiError } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatMoney, formatNumber, formatPercent } from "@/utils/format";
import { currentMonth, monthBounds, useSalesTeam, type CommissionRow, type CommissionTotals, type FollowUp, type FollowUpRow, type RuleRow, type TargetRow } from "./types";

type Tab = "team" | "targets" | "rules" | "commissions";

const FormError = ({ message }: { message: string | null }) =>
  message ? (
    <p className="rounded-md border border-bad-100 bg-bad-50 px-3 py-2 text-sm text-bad-700" role="alert">
      {message}
    </p>
  ) : null;

/** Barre de progression d'une ligne de tableau : la couleur dit où en est le commercial. */
function ProgressBar({ percent }: { percent: string | null }) {
  const { t } = useTranslation();
  if (percent === null) return <span className="text-ink-400 text-xs">{t("salesReps.team.noTarget")}</span>;
  const n = Number(percent);
  const colour = n >= 100 ? "bg-good-500" : n >= 60 ? "bg-brand-500" : "bg-warn-500";
  return (
    <div className="flex items-center gap-2">
      <div className="bg-ink-100 h-2 w-28 overflow-hidden rounded-full" role="progressbar" aria-valuenow={Math.round(Math.min(100, n))} aria-valuemin={0} aria-valuemax={100}>
        <div className={`h-full rounded-full ${colour}`} style={{ width: `${Math.min(100, n)}%` }} />
      </div>
      <span className="tabular text-ink-800 text-xs font-semibold">{formatNumber(n, 1)} %</span>
    </div>
  );
}

/**
 * L'écran du responsable commercial : l'équipe, les objectifs, les règles de
 * commission et les commissions du mois. Un commercial sans `manage` est
 * renvoyé vers son espace personnel.
 */
export function SalesRepsPage() {
  const { t } = useTranslation();
  const { can, user } = useAuth();
  const [tab, setTab] = useState<Tab>("team");
  const [month, setMonth] = useState(currentMonth());
  if (!can("sales_reps.manage")) return <Navigate to="/commerciaux/mon-espace" replace />;
  const currency = user?.companyCurrency ?? "XAF";

  return (
    <>
      <PageHeader title={t("salesReps.title")} subtitle={t("salesReps.subtitle")} actions={<Input type="month" label={t("salesReps.month")} value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} wrapperClassName="w-44" />} />
      <PageTabs
        value={tab}
        onChange={setTab}
        label={t("salesReps.title")}
        options={[
          { value: "team", label: t("salesReps.tabs.team") },
          { value: "targets", label: t("salesReps.tabs.targets") },
          { value: "rules", label: t("salesReps.tabs.rules") },
          { value: "commissions", label: t("salesReps.tabs.commissions") },
        ]}
      />
      <TabPanel>
        {tab === "team" ? <TeamTab month={month} currency={currency} /> : tab === "targets" ? <TargetsTab month={month} currency={currency} /> : tab === "rules" ? <RulesTab /> : <CommissionsTab month={month} currency={currency} />}
      </TabPanel>
    </>
  );
}

// --- Équipe ---------------------------------------------------------------------

function TeamTab({ month, currency }: { month: string; currency: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const team = useSalesTeam(month);
  const members = team.data?.members ?? [];
  if (team.isLoading) return <TableSkeleton columns={6} />;
  if (members.length === 0) return <EmptyState title={t("salesReps.team.empty")} description={t("salesReps.team.emptyHint")} />;
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm" style={{ minWidth: "64rem" }}>
        <thead>
          <tr>
            <Th>{t("salesReps.salesRep")}</Th>
            <Th align="end">{t("salesReps.team.customers")}</Th>
            <Th align="end">{t("salesReps.targets.amount")}</Th>
            <Th align="end">{t("salesReps.team.invoiced")}</Th>
            <Th>{t("salesReps.team.progress")}</Th>
            <Th align="end">{t("salesReps.team.visits")}</Th>
            <Th align="end">{t("salesReps.team.orders")}</Th>
          </tr>
        </thead>
        <tbody>
          {members.map((m) => (
            <Tr key={m.id} onClick={() => navigate(`/commerciaux/mon-espace?commercial=${m.id}`)}>
              <Td>
                <p className="text-ink-900 font-semibold">{m.fullName}</p>
                <p className="text-ink-500 text-xs">{m.roles.map((r) => r.name).join(", ")}</p>
              </Td>
              <Td align="end" className="tabular">{m.customers}</Td>
              <Td align="end" className="tabular">{m.targetAmount ? formatMoney(m.targetAmount, currency) : "—"}</Td>
              <Td align="end" className="tabular">{formatMoney(m.invoiced, currency)}</Td>
              <Td>
                <ProgressBar percent={m.achievementPercent} />
              </Td>
              <Td align="end" className="tabular">
                {m.visitsDone}
                {m.targetVisits ? ` / ${m.targetVisits}` : ""}
                {m.visitsPlanned > 0 ? <span className="text-ink-500 text-xs"> (+{m.visitsPlanned})</span> : null}
              </Td>
              <Td align="end" className="tabular">{m.orders}</Td>
            </Tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// --- Objectifs ------------------------------------------------------------------

const targetSchema = z.object({
  salesRepId: z.string().min(1),
  periodStart: z.string().min(1),
  periodEnd: z.string().min(1),
  targetAmount: nonNegativeMoneySchema,
  targetVisits: z.number().int().min(0),
  targetNewCustomers: z.number().int().min(0),
  notes: z.string().trim().max(1000),
});
type TargetValues = z.infer<typeof targetSchema>;

function TargetsTab({ month, currency }: { month: string; currency: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<{ row: FollowUpRow | null } | null>(null);
  const [removing, setRemoving] = useState<FollowUpRow | null>(null);
  const followUp = useQuery({ queryKey: ["sales-reps", "targets", "follow-up", month], queryFn: () => api<FollowUp>("/commerciaux/objectifs/suivi", { query: { month } }) });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ["sales-reps"] });

  const remove = useMutation({
    mutationFn: (id: string) => api(`/commerciaux/objectifs/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success(t("salesReps.targets.removed"));
      setRemoving(null);
      refresh();
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });

  const data = followUp.data;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 p-4">
        <p className="text-ink-500 text-sm">{t("salesReps.targets.hint")}</p>
        <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setEditing({ row: null })}>
          {t("salesReps.targets.new")}
        </Button>
      </div>
      {data ? (
        <div className="grid gap-3 px-4 pb-4 sm:grid-cols-3">
          <StatCard label={t("salesReps.targets.totalTarget")} value={formatMoney(data.totals.target, currency)} />
          <StatCard label={t("salesReps.team.invoiced")} value={formatMoney(data.totals.invoiced, currency)} caption={data.totals.achievementPercent ? `${formatNumber(data.totals.achievementPercent, 1)} %` : undefined} />
          <StatCard label={t("salesReps.targets.visitsDone")} value={formatNumber(data.totals.visitsDone)} caption={t("salesReps.targets.newCustomersCaption", { count: data.totals.newCustomers })} />
        </div>
      ) : null}
      {followUp.isLoading || !data ? (
        <TableSkeleton columns={6} />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm" style={{ minWidth: "64rem" }}>
            <thead>
              <tr>
                <Th>{t("salesReps.salesRep")}</Th>
                <Th>{t("salesReps.targets.period")}</Th>
                <Th align="end">{t("salesReps.targets.amount")}</Th>
                <Th align="end">{t("salesReps.team.invoiced")}</Th>
                <Th>{t("salesReps.team.progress")}</Th>
                <Th align="end">{t("salesReps.targets.visits")}</Th>
                <Th align="end">{t("salesReps.targets.newCustomers")}</Th>
                <Th align="end">{t("common.actions")}</Th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row) => (
                <Tr key={row.salesRep.id}>
                  <Td className="text-ink-900 font-semibold">{row.salesRep.fullName}</Td>
                  <Td className="tabular text-xs">{row.target ? `${formatDate(row.target.periodStart)} → ${formatDate(row.target.periodEnd)}` : "—"}</Td>
                  <Td align="end" className="tabular">{row.target ? formatMoney(row.target.amount, currency) : "—"}</Td>
                  <Td align="end" className="tabular">{formatMoney(row.realized.invoiced, currency)}</Td>
                  <Td>
                    <ProgressBar percent={row.achievement.amountPercent} />
                  </Td>
                  <Td align="end" className="tabular">
                    {row.realized.visitsDone}
                    {row.target ? ` / ${row.target.visits}` : ""}
                  </Td>
                  <Td align="end" className="tabular">
                    {row.realized.newCustomers}
                    {row.target ? ` / ${row.target.newCustomers}` : ""}
                  </Td>
                  <Td align="end">
                    {row.target ? (
                      <span className="inline-flex gap-1">
                        <IconButton label={t("common.edit")} icon={<Pencil className="size-4" aria-hidden />} onClick={() => setEditing({ row })} />
                        <IconButton label={t("common.delete")} icon={<Trash2 className="size-4" aria-hidden />} onClick={() => setRemoving(row)} />
                      </span>
                    ) : (
                      <Button size="sm" variant="secondary" onClick={() => setEditing({ row })}>
                        {t("salesReps.targets.set")}
                      </Button>
                    )}
                  </Td>
                </Tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing ? (
        <TargetFormModal
          month={month}
          row={editing.row}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            refresh();
          }}
        />
      ) : null}
      <ConfirmDialog open={Boolean(removing)} title={t("salesReps.targets.remove")} message={t("salesReps.targets.removeConfirm", { name: removing?.salesRep.fullName ?? "" })} destructive loading={remove.isPending} onCancel={() => setRemoving(null)} onConfirm={() => removing?.target && remove.mutate(removing.target.id)} />
    </>
  );
}

function TargetFormModal({ month, row, onClose, onSaved }: { month: string; row: FollowUpRow | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const team = useSalesTeam();
  const [formError, setFormError] = useState<string | null>(null);
  const bounds = monthBounds(month);
  const existing = row?.target ?? null;
  const form = useForm<TargetValues>({
    resolver: zodResolver(targetSchema),
    defaultValues: {
      salesRepId: row?.salesRep.id ?? "",
      periodStart: existing?.periodStart ?? bounds.start,
      periodEnd: existing?.periodEnd ?? bounds.end,
      targetAmount: existing?.amount ?? "0",
      targetVisits: existing?.visits ?? 0,
      targetNewCustomers: existing?.newCustomers ?? 0,
      notes: "",
    },
  });
  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      if (existing) {
        await api<TargetRow>(`/commerciaux/objectifs/${existing.id}`, { method: "PATCH", body: { targetAmount: values.targetAmount, targetVisits: values.targetVisits, targetNewCustomers: values.targetNewCustomers, notes: values.notes || null } });
      } else {
        await api<TargetRow>("/commerciaux/objectifs", { method: "POST", body: { ...values, notes: values.notes || null } });
      }
      toast.success(t("salesReps.targets.saved"));
      onSaved();
    } catch (error) {
      if (error instanceof ApiError && error.details?.length) {
        for (const [field, message] of Object.entries(error.fieldErrors())) form.setError(field as keyof TargetValues, { message });
      }
      setFormError(apiErrorMessage(error, t));
    }
  });
  const errors = form.formState.errors;
  return (
    <Modal
      open
      title={existing ? t("salesReps.targets.edit") : t("salesReps.targets.new")}
      description={row?.salesRep.fullName}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="target-form" loading={form.formState.isSubmitting}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <form id="target-form" onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2" noValidate>
        <div className="sm:col-span-2">
          <FormError message={formError} />
        </div>
        {!row ? (
          <Select label={t("salesReps.salesRep")} required wrapperClassName="sm:col-span-2" error={errors.salesRepId ? t("common.required") : undefined} {...form.register("salesRepId")}>
            <option value="">—</option>
            {(team.data?.members ?? []).map((m) => (
              <option key={m.id} value={m.id}>
                {m.fullName}
              </option>
            ))}
          </Select>
        ) : null}
        <Input type="date" label={t("common.from")} required disabled={Boolean(existing)} error={errors.periodStart ? t("common.required") : undefined} {...form.register("periodStart")} />
        <Input type="date" label={t("common.to")} required disabled={Boolean(existing)} error={errors.periodEnd?.message} {...form.register("periodEnd")} />
        <Input label={t("salesReps.targets.amount")} inputMode="decimal" required error={errors.targetAmount ? t("customers.invalidAmount") : undefined} {...form.register("targetAmount")} />
        <Input type="number" min={0} label={t("salesReps.targets.visits")} {...form.register("targetVisits", { valueAsNumber: true })} />
        <Input type="number" min={0} label={t("salesReps.targets.newCustomers")} {...form.register("targetNewCustomers", { valueAsNumber: true })} />
        <Textarea label={t("salesReps.notes")} wrapperClassName="sm:col-span-2" {...form.register("notes")} />
      </form>
    </Modal>
  );
}

// --- Règles de commission ----------------------------------------------------------

const ruleSchema = z.object({
  name: z.string().trim().min(2).max(120),
  salesRepId: z.string(),
  ratePercent: percentSchema,
  basis: z.enum(COMMISSION_BASES),
  startsAt: z.string().min(1),
  endsAt: z.string(),
});
type RuleValues = z.infer<typeof ruleSchema>;

function RulesTab() {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<{ rule: RuleRow | null } | null>(null);
  const rules = useQuery({ queryKey: ["sales-reps", "rules"], queryFn: () => apiList<RuleRow>("/commerciaux/commissions/regles", { query: { pageSize: 200 } }) });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ["sales-reps", "rules"] });
  const toggle = useMutation({
    mutationFn: (rule: RuleRow) => api(`/commerciaux/commissions/regles/${rule.id}`, { method: "PATCH", body: { status: rule.status === "ACTIVE" ? "INACTIVE" : "ACTIVE" } }),
    onSuccess: () => {
      toast.success(t("salesReps.rules.saved"));
      refresh();
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });
  const rows = rules.data?.data ?? [];
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 p-4">
        <p className="text-ink-500 text-sm">{t("salesReps.rules.hint")}</p>
        <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setEditing({ rule: null })}>
          {t("salesReps.rules.new")}
        </Button>
      </div>
      {rules.isLoading ? (
        <TableSkeleton columns={6} />
      ) : rows.length === 0 ? (
        <EmptyState title={t("salesReps.rules.empty")} description={t("salesReps.rules.emptyHint")} />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm" style={{ minWidth: "52rem" }}>
            <thead>
              <tr>
                <Th>{t("common.name")}</Th>
                <Th>{t("salesReps.salesRep")}</Th>
                <Th align="end">{t("salesReps.rules.rate")}</Th>
                <Th>{t("salesReps.rules.basis")}</Th>
                <Th>{t("salesReps.targets.period")}</Th>
                <Th>{t("common.status")}</Th>
                <Th align="end">{t("common.actions")}</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((rule) => (
                <Tr key={rule.id}>
                  <Td className="text-ink-900 font-semibold">{rule.name}</Td>
                  <Td>{rule.salesRep?.fullName ?? t("salesReps.rules.everyone")}</Td>
                  <Td align="end" className="tabular">{formatPercent(rule.ratePercent)}</Td>
                  <Td>{t(`salesReps.bases.${rule.basis}`)}</Td>
                  <Td className="tabular text-xs">
                    {formatDate(rule.startsAt)} → {rule.endsAt ? formatDate(rule.endsAt) : t("salesReps.rules.openEnded")}
                  </Td>
                  <Td>
                    <StatusBadge status={rule.status} />
                  </Td>
                  <Td align="end">
                    <span className="inline-flex items-center gap-1">
                      <Button size="sm" variant="secondary" loading={toggle.isPending} onClick={() => toggle.mutate(rule)}>
                        {rule.status === "ACTIVE" ? t("customers.deactivate") : t("customers.activate")}
                      </Button>
                      <IconButton label={t("common.edit")} icon={<Pencil className="size-4" aria-hidden />} onClick={() => setEditing({ rule })} />
                    </span>
                  </Td>
                </Tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing ? (
        <RuleFormModal
          rule={editing.rule}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            refresh();
          }}
        />
      ) : null}
    </>
  );
}

function RuleFormModal({ rule, onClose, onSaved }: { rule: RuleRow | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const team = useSalesTeam();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<RuleValues>({
    resolver: zodResolver(ruleSchema),
    defaultValues: { name: rule?.name ?? "", salesRepId: rule?.salesRepId ?? "", ratePercent: rule?.ratePercent ?? "2.00", basis: (rule?.basis as RuleValues["basis"]) ?? "COLLECTED", startsAt: rule?.startsAt ?? monthBounds(currentMonth()).start, endsAt: rule?.endsAt ?? "" },
  });
  useEffect(() => setFormError(null), [rule?.id]);
  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      if (rule) {
        await api(`/commerciaux/commissions/regles/${rule.id}`, { method: "PATCH", body: { name: values.name, ratePercent: values.ratePercent, basis: values.basis, startsAt: values.startsAt, endsAt: values.endsAt || null } });
      } else {
        await api("/commerciaux/commissions/regles", { method: "POST", body: { ...values, salesRepId: values.salesRepId || null, endsAt: values.endsAt || null } });
      }
      toast.success(t("salesReps.rules.saved"));
      onSaved();
    } catch (error) {
      if (error instanceof ApiError && error.details?.length) {
        for (const [field, message] of Object.entries(error.fieldErrors())) form.setError(field as keyof RuleValues, { message });
      }
      setFormError(apiErrorMessage(error, t));
    }
  });
  const errors = form.formState.errors;
  return (
    <Modal
      open
      title={rule ? t("salesReps.rules.edit") : t("salesReps.rules.new")}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="rule-form" loading={form.formState.isSubmitting}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <form id="rule-form" onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2" noValidate>
        <div className="sm:col-span-2">
          <FormError message={formError} />
        </div>
        <Input label={t("common.name")} required wrapperClassName="sm:col-span-2" error={errors.name ? t("common.required") : undefined} {...form.register("name")} />
        {!rule ? (
          <Select label={t("salesReps.salesRep")} hint={t("salesReps.rules.salesRepHint")} wrapperClassName="sm:col-span-2" {...form.register("salesRepId")}>
            <option value="">{t("salesReps.rules.everyone")}</option>
            {(team.data?.members ?? []).map((m) => (
              <option key={m.id} value={m.id}>
                {m.fullName}
              </option>
            ))}
          </Select>
        ) : null}
        <Input label={t("salesReps.rules.rate")} inputMode="decimal" required error={errors.ratePercent ? t("customers.invalidPercent") : undefined} {...form.register("ratePercent")} />
        <Select label={t("salesReps.rules.basis")} {...form.register("basis")}>
          {COMMISSION_BASES.map((b) => (
            <option key={b} value={b}>
              {t(`salesReps.bases.${b}`)}
            </option>
          ))}
        </Select>
        <Input type="date" label={t("common.from")} required error={errors.startsAt ? t("common.required") : undefined} {...form.register("startsAt")} />
        <Input type="date" label={t("common.to")} hint={t("salesReps.rules.endsAtHint")} error={errors.endsAt?.message} {...form.register("endsAt")} />
      </form>
    </Modal>
  );
}

// --- Commissions ------------------------------------------------------------------

function CommissionsTab({ month, currency }: { month: string; currency: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState("");
  const [paying, setPaying] = useState<CommissionRow | null>(null);
  const [paidAt, setPaidAt] = useState("");
  const [reference, setReference] = useState("");

  const commissions = useQuery({
    queryKey: ["sales-reps", "commissions", month, status],
    queryFn: async () => {
      const result = await apiList<CommissionRow>("/commerciaux/commissions", { query: { month, status: status || undefined, pageSize: 200 } });
      return { rows: result.data, totals: (result.meta as { totals?: CommissionTotals }).totals ?? { pending: "0", approved: "0", paid: "0" } };
    },
  });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ["sales-reps"] });

  const compute = useMutation({
    mutationFn: () => api<{ created: unknown[]; skipped: unknown[] }>("/commerciaux/commissions/calculer", { method: "POST", body: { month } }),
    onSuccess: (result) => {
      toast.success(t("salesReps.commissions.computed", { count: result.created.length }));
      refresh();
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });
  const approve = useMutation({
    mutationFn: (id: string) => api(`/commerciaux/commissions/${id}/approuver`, { method: "POST" }),
    onSuccess: () => {
      toast.success(t("salesReps.commissions.approvedToast"));
      refresh();
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });
  const pay = useMutation({
    mutationFn: (id: string) => api(`/commerciaux/commissions/${id}/payer`, { method: "POST", body: { paidAt: paidAt || undefined, reference: reference || undefined } }),
    onSuccess: () => {
      toast.success(t("salesReps.commissions.paidToast"));
      setPaying(null);
      refresh();
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });

  const rows = commissions.data?.rows ?? [];
  const totals = commissions.data?.totals;
  return (
    <>
      <div className="p-4">
        <Toolbar>
          <Select label={t("common.status")} value={status} onChange={(e) => setStatus(e.target.value)} wrapperClassName="w-44">
            <option value="">{t("common.all")}</option>
            {COMMISSION_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`status.${s}`)}
              </option>
            ))}
          </Select>
          <div className="ms-auto">
            <Button icon={<Calculator className="size-4" aria-hidden />} loading={compute.isPending} onClick={() => compute.mutate()}>
              {t("salesReps.commissions.compute", { month })}
            </Button>
          </div>
        </Toolbar>
        <p className="text-ink-500 mb-4 text-xs">{t("salesReps.commissions.computeHint")}</p>
        {totals ? (
          <div className="grid gap-3 sm:grid-cols-3">
            <StatCard label={t("salesReps.commissions.pending")} value={formatMoney(totals.pending, currency)} tone={Number(totals.pending) > 0 ? "warning" : "default"} />
            <StatCard label={t("salesReps.commissions.approved")} value={formatMoney(totals.approved, currency)} />
            <StatCard label={t("salesReps.commissions.paid")} value={formatMoney(totals.paid, currency)} tone="success" />
          </div>
        ) : null}
      </div>
      {commissions.isLoading ? (
        <TableSkeleton columns={6} />
      ) : rows.length === 0 ? (
        <EmptyState title={t("salesReps.commissions.empty")} description={t("salesReps.commissions.emptyHint")} />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm" style={{ minWidth: "56rem" }}>
            <thead>
              <tr>
                <Th>{t("salesReps.salesRep")}</Th>
                <Th>{t("salesReps.month")}</Th>
                <Th align="end">{t("salesReps.commissions.base")}</Th>
                <Th align="end">{t("salesReps.rules.rate")}</Th>
                <Th align="end">{t("salesReps.commissions.amount")}</Th>
                <Th>{t("common.status")}</Th>
                <Th align="end">{t("common.actions")}</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <Tr key={c.id}>
                  <Td className="text-ink-900 font-semibold">{c.salesRep.fullName}</Td>
                  <Td className="tabular">{c.periodMonth}</Td>
                  <Td align="end" className="tabular">{formatMoney(c.baseAmount, currency)}</Td>
                  <Td align="end" className="tabular">{formatPercent(c.ratePercent)}</Td>
                  <Td align="end" className="tabular font-semibold">{formatMoney(c.amount, currency)}</Td>
                  <Td>
                    <StatusBadge status={c.status} />
                    {c.paidAt ? <p className="text-ink-500 text-xs">{formatDate(c.paidAt)}</p> : null}
                  </Td>
                  <Td align="end">
                    {c.status === "PENDING" ? (
                      <Button size="sm" variant="secondary" icon={<CircleCheck className="size-4" aria-hidden />} loading={approve.isPending} onClick={() => approve.mutate(c.id)}>
                        {t("salesReps.commissions.approve")}
                      </Button>
                    ) : c.status === "APPROVED" ? (
                      <Button
                        size="sm"
                        icon={<Banknote className="size-4" aria-hidden />}
                        onClick={() => {
                          setPaidAt("");
                          setReference("");
                          setPaying(c);
                        }}
                      >
                        {t("salesReps.commissions.pay")}
                      </Button>
                    ) : null}
                  </Td>
                </Tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ConfirmDialog
        open={Boolean(paying)}
        title={t("salesReps.commissions.pay")}
        message={t("salesReps.commissions.payConfirm", { name: paying?.salesRep.fullName ?? "", amount: formatMoney(paying?.amount ?? "0", currency) })}
        confirmLabel={t("salesReps.commissions.pay")}
        loading={pay.isPending}
        onCancel={() => setPaying(null)}
        onConfirm={() => paying && pay.mutate(paying.id)}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Input type="date" label={t("salesReps.commissions.paidAt")} value={paidAt} onChange={(e) => setPaidAt(e.target.value)} />
          <Input label={t("salesReps.commissions.reference")} hint={t("salesReps.commissions.referenceHint")} value={reference} onChange={(e) => setReference(e.target.value)} />
        </div>
      </ConfirmDialog>
    </>
  );
}
