import { CURRENCIES, FEATURE_CATALOGUE } from "@technova/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorLine } from "@/components/common";
import { PageHeader } from "@/components/Layout";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { SectionCard, TableSkeleton } from "@/components/ui/Cards";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { ErrorNotice } from "@/components/ui/Spinner";
import { TableShell, Td, Th, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { currentLanguage } from "@/i18n";
import { currencyLabel, formatMoney, formatNumber } from "@/utils/format";
import type { Feature, Plan } from "@/types";

/** Le catalogue commercial : plans (prix, limites, fonctionnalités) et fonctionnalités. */
export function PlansPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const [editing, setEditing] = useState<Plan | "new" | null>(null);
  const [feature, setFeature] = useState<Feature | null>(null);
  const plans = useQuery({ queryKey: ["plans"], queryFn: () => api<Plan[]>("/platform/plans") });
  const features = useQuery({ queryKey: ["features"], queryFn: () => api<Feature[]>("/platform/features") });
  const limit = (v: number | null) => (v === null ? "∞" : formatNumber(v));
  // Le nom d'une fonctionnalité, jamais son code : celui de la table en français, celui du catalogue en arabe.
  const featureName = (code: string) =>
    currentLanguage() === "ar" ? (FEATURE_CATALOGUE.find((f) => f.code === code)?.nameAr ?? code) : (features.data?.find((f) => f.code === code)?.name ?? FEATURE_CATALOGUE.find((f) => f.code === code)?.name ?? code);
  return (
    <>
      <PageHeader title={t("plans.title")} subtitle={t("plans.subtitle")} actions={can("plans.manage") ? <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setEditing("new")}>{t("plans.new")}</Button> : null} />
      {plans.error ? (
        <ErrorNotice message={apiErrorMessage(plans.error, t)} />
      ) : plans.isLoading ? (
        <TableSkeleton columns={6} />
      ) : (
        <div className="grid gap-4 lg:grid-cols-3">
          {(plans.data ?? []).map((plan) => (
            <SectionCard key={plan.id} title={plan.name} subtitle={plan.code} actions={can("plans.manage") ? <Button size="sm" variant="secondary" onClick={() => setEditing(plan)}>{t("common.edit")}</Button> : null}>
              <div className="flex flex-col gap-3 text-sm">
                <div className="flex flex-wrap gap-2">
                  <StatusBadge status={plan.status} label={t(`common.${plan.status === "ACTIVE" ? "active" : "inactive"}`)} />
                  {plan.isPublic ? <Badge tone="info">{t("plans.public")}</Badge> : <Badge>{t("plans.private")}</Badge>}
                  <Badge>{t("plans.tenantCount", { count: plan.tenantCount })}</Badge>
                </div>
                {plan.description ? <p className="text-ink-600">{plan.description}</p> : null}
                <dl className="grid grid-cols-2 gap-1">
                  <dt className="text-ink-500">{t("cycle.MONTHLY")}</dt><dd className="tabular text-end">{formatMoney(plan.priceMonthly, plan.currency)}</dd>
                  <dt className="text-ink-500">{t("cycle.QUARTERLY")}</dt><dd className="tabular text-end">{formatMoney(plan.priceQuarterly, plan.currency)}</dd>
                  <dt className="text-ink-500">{t("cycle.ANNUAL")}</dt><dd className="tabular text-end">{formatMoney(plan.priceAnnual, plan.currency)}</dd>
                  <dt className="text-ink-500">{t("plans.trial")}</dt><dd className="text-end">{t("tenant.days", { count: plan.trialDays })}</dd>
                  <dt className="text-ink-500">{t("plans.limits")}</dt><dd className="text-end text-xs">{t("plans.limitsLine", { users: limit(plan.maxUsers), branches: limit(plan.maxBranches), warehouses: limit(plan.maxWarehouses), products: limit(plan.maxProducts) })}</dd>
                </dl>
                <div className="flex flex-wrap gap-1">{plan.featureCodes.map((c) => <Badge key={c}>{featureName(c)}</Badge>)}</div>
              </div>
            </SectionCard>
          ))}
        </div>
      )}

      <h2 className="text-ink-900 mt-8 mb-3 text-lg font-bold">{t("plans.features")}</h2>
      {features.data ? (
        <TableShell minWidth="48rem">
          <thead><tr><Th>{t("plans.code")}</Th><Th>{t("plans.name")}</Th><Th>{t("plans.category")}</Th><Th>{t("plans.inPlans")}</Th><Th>{t("common.status")}</Th></tr></thead>
          <tbody>
            {features.data.map((f) => (
              <Tr key={f.id} onClick={can("features.manage") ? () => setFeature(f) : undefined}>
                <Td className="font-mono text-xs">{f.code}</Td>
                <Td>{f.name}{f.description ? <span className="text-ink-500 block text-xs">{f.description}</span> : null}</Td>
                <Td className="text-xs">{f.category}</Td>
                <Td className="text-xs">{f.planCodes.join(", ") || "—"}</Td>
                <Td><StatusBadge status={f.status} label={t(`common.${f.status === "ACTIVE" ? "active" : "inactive"}`)} /></Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      ) : null}
      {editing ? <PlanModal plan={editing === "new" ? null : editing} features={features.data ?? []} onClose={() => setEditing(null)} /> : null}
      {feature ? <FeatureModal feature={feature} onClose={() => setFeature(null)} /> : null}
    </>
  );
}

function PlanModal({ plan, features, onClose }: { plan: Plan | null; features: Feature[]; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const text = (v: number | string | null | undefined) => (v === null || v === undefined ? "" : String(v));
  const [f, setF] = useState({
    code: plan?.code ?? "", name: plan?.name ?? "", description: plan?.description ?? "", currency: plan?.currency ?? "XAF",
    priceMonthly: text(plan?.priceMonthly), priceQuarterly: text(plan?.priceQuarterly), priceAnnual: text(plan?.priceAnnual), trialDays: text(plan?.trialDays ?? 14),
    maxUsers: text(plan?.maxUsers), maxBranches: text(plan?.maxBranches), maxWarehouses: text(plan?.maxWarehouses), maxProducts: text(plan?.maxProducts),
    isPublic: plan?.isPublic ?? true, sortOrder: text(plan?.sortOrder ?? 0), status: plan?.status ?? "ACTIVE", featureCodes: plan?.featureCodes ?? [],
  });
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const money = (v: string) => (v.trim() === "" ? null : Number(v).toFixed(2));
  const num = (v: string) => (v.trim() === "" ? null : Number(v));
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: f.name.trim(), description: f.description.trim() || null, currency: f.currency,
        priceMonthly: money(f.priceMonthly), priceQuarterly: money(f.priceQuarterly), priceAnnual: money(f.priceAnnual), trialDays: Number(f.trialDays || 0),
        maxUsers: num(f.maxUsers), maxBranches: num(f.maxBranches), maxWarehouses: num(f.maxWarehouses), maxProducts: num(f.maxProducts),
        isPublic: f.isPublic, sortOrder: Number(f.sortOrder || 0), status: f.status, featureCodes: f.featureCodes,
      };
      return plan ? api(`/platform/plans/${plan.id}`, { method: "PATCH", body }) : api("/platform/plans", { method: "POST", body: { code: f.code.trim().toUpperCase(), ...body } });
    },
    onSuccess: () => {
      toast.success(t("plans.saved", { name: f.name }));
      void queryClient.invalidateQueries({ queryKey: ["plans"] });
      void queryClient.invalidateQueries({ queryKey: ["features"] });
      onClose();
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  return (
    <Modal
      open
      size="xl"
      title={plan ? t("plans.editTitle", { name: plan.name }) : t("plans.new")}
      onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button><Button loading={save.isPending} disabled={f.name.trim().length < 2 || (!plan && f.code.trim().length < 2)} onClick={() => { setError(null); save.mutate(); }}>{t("common.save")}</Button></>}
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-3 sm:grid-cols-4">
          <Input label={t("plans.code")} value={f.code} onChange={(e) => set({ code: e.target.value.toUpperCase() })} disabled={Boolean(plan)} required />
          <Input label={t("plans.name")} value={f.name} onChange={(e) => set({ name: e.target.value })} required wrapperClassName="sm:col-span-2" />
          <Select label={t("tenants.currency")} value={f.currency} onChange={(e) => set({ currency: e.target.value })}>{CURRENCIES.map((c) => <option key={c} value={c}>{currencyLabel(c)}</option>)}</Select>
          <Textarea label={t("plans.description")} value={f.description} onChange={(e) => set({ description: e.target.value })} rows={2} wrapperClassName="sm:col-span-4" />
          <Input type="number" min="0" step="0.01" label={t("cycle.MONTHLY")} value={f.priceMonthly} onChange={(e) => set({ priceMonthly: e.target.value })} />
          <Input type="number" min="0" step="0.01" label={t("cycle.QUARTERLY")} value={f.priceQuarterly} onChange={(e) => set({ priceQuarterly: e.target.value })} />
          <Input type="number" min="0" step="0.01" label={t("cycle.ANNUAL")} value={f.priceAnnual} onChange={(e) => set({ priceAnnual: e.target.value })} />
          <Input type="number" min="0" max="365" label={t("plans.trialDays")} value={f.trialDays} onChange={(e) => set({ trialDays: e.target.value })} />
          <Input type="number" min="1" label={t("tenant.users")} value={f.maxUsers} onChange={(e) => set({ maxUsers: e.target.value })} placeholder="∞" />
          <Input type="number" min="1" label={t("tenant.branches")} value={f.maxBranches} onChange={(e) => set({ maxBranches: e.target.value })} placeholder="∞" />
          <Input type="number" min="1" label={t("tenant.warehouses")} value={f.maxWarehouses} onChange={(e) => set({ maxWarehouses: e.target.value })} placeholder="∞" />
          <Input type="number" min="1" label={t("tenant.products")} value={f.maxProducts} onChange={(e) => set({ maxProducts: e.target.value })} placeholder="∞" />
          <Input type="number" min="0" label={t("plans.sortOrder")} value={f.sortOrder} onChange={(e) => set({ sortOrder: e.target.value })} />
          <Select label={t("common.status")} value={f.status} onChange={(e) => set({ status: e.target.value })}>
            <option value="ACTIVE">{t("common.active")}</option>
            <option value="INACTIVE">{t("common.inactive")}</option>
          </Select>
          <div className="flex items-end pb-2 sm:col-span-2"><Checkbox label={t("plans.public")} checked={f.isPublic} onChange={(e) => set({ isPublic: e.target.checked })} /></div>
        </div>
        <p className="text-ink-900 text-sm font-semibold">{t("plans.includedFeatures")}</p>
        <div className="grid gap-1 sm:grid-cols-2">
          {features.map((feat) => (
            <Checkbox key={feat.code} label={`${feat.name} (${feat.code})`} checked={f.featureCodes.includes(feat.code)} onChange={(e) => set({ featureCodes: e.target.checked ? [...f.featureCodes, feat.code] : f.featureCodes.filter((c) => c !== feat.code) })} />
          ))}
        </div>
        {plan && plan.tenantCount > 0 ? <p className="text-warn-700 text-sm">{t("plans.liveHint", { count: plan.tenantCount })}</p> : null}
        <ErrorLine message={error} />
      </div>
    </Modal>
  );
}

function FeatureModal({ feature, onClose }: { feature: Feature; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [name, setName] = useState(feature.name);
  const [description, setDescription] = useState(feature.description ?? "");
  const [status, setStatus] = useState(feature.status);
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => api(`/platform/features/${feature.id}`, { method: "PATCH", body: { name: name.trim(), description: description.trim() || null, status } }),
    onSuccess: () => {
      toast.success(t("plans.featureSaved", { code: feature.code }));
      void queryClient.invalidateQueries({ queryKey: ["features"] });
      onClose();
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  return (
    <Modal open title={feature.code} onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button><Button loading={save.isPending} onClick={() => { setError(null); save.mutate(); }}>{t("common.save")}</Button></>}>
      <div className="flex flex-col gap-3">
        <Input label={t("plans.name")} value={name} onChange={(e) => setName(e.target.value)} />
        <Textarea label={t("plans.description")} value={description} onChange={(e) => setDescription(e.target.value)} rows={2} />
        <Select label={t("common.status")} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="ACTIVE">{t("common.active")}</option>
          <option value="INACTIVE">{t("common.inactive")}</option>
        </Select>
        {status === "INACTIVE" ? <p className="text-warn-700 text-sm">{t("plans.featureOffHint")}</p> : null}
        <ErrorLine message={error} />
      </div>
    </Modal>
  );
}
