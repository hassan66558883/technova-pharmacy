import { BILLING_CYCLES, SUBSCRIPTION_PAYMENT_METHODS, TENANT_STATUSES } from "@technova/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Ban, CreditCard, Pencil, PlayCircle, Receipt, RefreshCw, ShieldOff } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { ErrorLine, ReasonDialog } from "@/components/common";
import { PageHeader } from "@/components/Layout";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Detail, SectionCard } from "@/components/ui/Cards";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { ErrorNotice, PageLoader } from "@/components/ui/Spinner";
import { EmptyState, TableShell, Td, Th, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatDateTime, formatMoney } from "@/utils/format";
import type { Feature, Plan, TenantDetail } from "@/types";

type Dialog = "edit" | "status" | "license" | "suspend" | "subscription" | "payment" | "cancelSubscription" | null;

const todayIso = () => new Date().toISOString().slice(0, 10);

/** Une pharmacie : fiche, utilisation, licence, abonnement et règlements — et les actions de TECHNOTCHAD. */
export function TenantDetailPage() {
  const { t } = useTranslation();
  const { id = "" } = useParams();
  const { can } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [error, setError] = useState<string | null>(null);
  const tenant = useQuery({ queryKey: ["tenant", id], queryFn: () => api<TenantDetail>(`/platform/tenants/${id}`) });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["tenant", id] });
    void queryClient.invalidateQueries({ queryKey: ["tenants"] });
    void queryClient.invalidateQueries({ queryKey: ["monitoring"] });
  };
  const done = (message: string) => {
    toast.success(message);
    setDialog(null);
    setError(null);
    refresh();
  };
  const suspend = useMutation({
    mutationFn: (reason: string) => api(`/platform/tenants/${id}/license/suspend`, { method: "POST", body: { reason } }),
    onSuccess: () => done(t("tenant.licenseSuspended")),
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const reactivate = useMutation({
    mutationFn: () => api(`/platform/tenants/${id}/license/reactivate`, { method: "POST" }),
    onSuccess: () => done(t("tenant.licenseReactivated")),
    onError: (err) => toast.error(apiErrorMessage(err, t)),
  });
  const cancelSubscription = useMutation({
    mutationFn: (reason: string) => api(`/platform/tenants/${id}/subscription/cancel`, { method: "POST", body: { reason } }),
    onSuccess: () => done(t("tenant.subscriptionCancelled")),
    onError: (err) => setError(apiErrorMessage(err, t)),
  });

  if (tenant.isLoading) return <PageLoader />;
  if (tenant.error || !tenant.data) return <ErrorNotice message={apiErrorMessage(tenant.error, t)} />;
  const d = tenant.data;
  const license = d.license;
  const subscription = d.subscription;
  const limitLine = (used: number, max: number | null) => (max === null ? `${used} / ∞` : `${used} / ${max}`);

  return (
    <>
      <PageHeader
        title={d.name}
        subtitle={[d.slug, d.city, d.country].filter(Boolean).join(" · ")}
        actions={
          <>
            <Button variant="secondary" icon={<ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />} onClick={() => navigate("/pharmacies")}>{t("common.back")}</Button>
            {can("tenants.manage") ? <Button variant="secondary" icon={<Pencil className="size-4" aria-hidden />} onClick={() => setDialog("edit")}>{t("common.edit")}</Button> : null}
            {can("tenants.manage") ? <Button variant="secondary" icon={<RefreshCw className="size-4" aria-hidden />} onClick={() => setDialog("status")}>{t("tenant.changeStatus")}</Button> : null}
          </>
        }
      />
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <StatusBadge status={d.status} label={t(`tenantStatus.${d.status}`)} />
        {license?.access ? <Badge tone={license.access === "FULL" ? "success" : license.access === "READ_ONLY" ? "warning" : "danger"}>{t(`access.${license.access}`)}</Badge> : null}
        {d.onboardedAt ? <span className="text-ink-500 text-xs">{t("tenant.onboarded", { date: formatDate(d.onboardedAt) })}</span> : <Badge tone="warning">{t("tenant.notOnboarded")}</Badge>}
      </div>

      <div className="grid gap-5 xl:grid-cols-3">
        <SectionCard
          title={t("tenant.license")}
          actions={
            can("licenses.manage") && license ? (
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" onClick={() => setDialog("license")}>{t("common.edit")}</Button>
                {license.status === "SUSPENDED" ? (
                  <Button size="sm" icon={<PlayCircle className="size-4" aria-hidden />} loading={reactivate.isPending} onClick={() => reactivate.mutate()}>{t("tenant.reactivate")}</Button>
                ) : (
                  <Button size="sm" variant="danger" icon={<ShieldOff className="size-4" aria-hidden />} onClick={() => { setError(null); setDialog("suspend"); }}>{t("tenant.suspend")}</Button>
                )}
              </div>
            ) : null
          }
        >
          {license ? (
            <div className="grid grid-cols-2 gap-3">
              <Detail label={t("tenant.number")}>{license.number}</Detail>
              <Detail label={t("common.status")}><StatusBadge status={license.status} label={t(`licenseStatus.${license.status}`)} /></Detail>
              <Detail label={t("tenants.plan")}>{license.plan.name}</Detail>
              <Detail label={t("tenants.expiresAt")}>{formatDate(license.expiresAt)}{license.daysLeft !== undefined ? ` (${t("tenants.daysLeftShort", { count: license.daysLeft })})` : ""}</Detail>
              <Detail label={t("tenant.grace")}>{t("tenant.days", { count: license.graceDays })}</Detail>
              {license.suspendedReason ? <Detail label={t("tenant.suspendedReason")} className="col-span-2">{license.suspendedReason}</Detail> : null}
              {license.extraFeatures.length ? <Detail label={t("tenant.extraFeatures")} className="col-span-2">{license.extraFeatures.join(", ")}</Detail> : null}
              {license.disabledFeatures.length ? <Detail label={t("tenant.disabledFeatures")} className="col-span-2">{license.disabledFeatures.join(", ")}</Detail> : null}
            </div>
          ) : (
            <EmptyState title={t("tenant.noLicense")} />
          )}
        </SectionCard>

        <SectionCard
          title={t("tenant.subscription")}
          actions={
            can("subscriptions.manage") ? (
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" icon={<CreditCard className="size-4" aria-hidden />} onClick={() => setDialog("subscription")}>{t("tenant.changePlan")}</Button>
                {subscription ? <Button size="sm" icon={<Receipt className="size-4" aria-hidden />} onClick={() => setDialog("payment")}>{t("tenant.recordPayment")}</Button> : null}
              </div>
            ) : null
          }
        >
          {subscription ? (
            <div className="grid grid-cols-2 gap-3">
              <Detail label={t("tenant.number")}>{subscription.number}</Detail>
              <Detail label={t("common.status")}><StatusBadge status={subscription.status} label={t(`subscriptionStatus.${subscription.status}`, { defaultValue: subscription.status })} /></Detail>
              <Detail label={t("tenants.plan")}>{subscription.plan.name}</Detail>
              <Detail label={t("tenants.cycle")}>{t(`cycle.${subscription.billingCycle}`)}</Detail>
              <Detail label={t("tenant.price")}>{formatMoney(subscription.price, subscription.currency)}</Detail>
              <Detail label={t("tenant.paidUntil")}>{formatDate(subscription.currentPeriodEnd)}</Detail>
              {subscription.trialEndsAt ? <Detail label={t("tenant.trialEnds")}>{formatDate(subscription.trialEndsAt)}</Detail> : null}
              <Detail label={t("tenant.autoRenew")}>{subscription.autoRenew ? t("common.yes") : t("common.no")}</Detail>
              {can("subscriptions.manage") ? (
                <div className="col-span-2"><Button size="sm" variant="ghost" icon={<Ban className="size-4" aria-hidden />} onClick={() => { setError(null); setDialog("cancelSubscription"); }}>{t("tenant.cancelSubscription")}</Button></div>
              ) : null}
            </div>
          ) : (
            <EmptyState title={t("tenant.noSubscription")} />
          )}
        </SectionCard>

        <SectionCard title={t("tenant.usage")}>
          <div className="grid grid-cols-2 gap-3">
            <Detail label={t("tenant.users")}>{limitLine(d.usage.users, d.limits.maxUsers)}</Detail>
            <Detail label={t("tenant.branches")}>{limitLine(d.usage.branches, d.limits.maxBranches)}</Detail>
            <Detail label={t("tenant.warehouses")}>{limitLine(d.usage.warehouses, d.limits.maxWarehouses)}</Detail>
            <Detail label={t("tenant.products")}>{limitLine(d.usage.products, d.limits.maxProducts)}</Detail>
          </div>
          <p className="text-ink-900 mt-4 mb-2 text-sm font-semibold">{t("tenant.features")}</p>
          <div className="flex flex-wrap gap-1.5">{d.features.map((f) => <Badge key={f}>{f}</Badge>)}</div>
        </SectionCard>
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <SectionCard title={t("tenant.contact")}>
          <div className="grid grid-cols-2 gap-3">
            <Detail label={t("tenants.legalName")}>{d.legalName ?? "—"}</Detail>
            <Detail label={t("tenants.phone")}>{d.phone ?? "—"}</Detail>
            <Detail label={t("tenants.email")}>{d.email ?? "—"}</Detail>
            <Detail label={t("tenants.currency")}>{d.currency} · {d.timezone}</Detail>
            <Detail label={t("tenants.notes")} className="col-span-2"><span className="whitespace-pre-line">{d.platformNotes ?? "—"}</span></Detail>
          </div>
          <p className="text-ink-900 mt-4 mb-2 text-sm font-semibold">{t("tenant.admins")}</p>
          <ul className="flex flex-col gap-1 text-sm">
            {d.admins.map((a) => (
              <li key={a.id} className="flex justify-between gap-2">
                <span>{a.fullName} <span className="text-ink-500">· {a.email}</span></span>
                <span className="text-ink-500 text-xs">{a.lastLoginAt ? formatDateTime(a.lastLoginAt) : t("tenant.neverLoggedIn")}</span>
              </li>
            ))}
          </ul>
        </SectionCard>
        <SectionCard title={t("tenant.payments")}>
          {d.payments.length === 0 ? (
            <EmptyState title={t("tenant.noPayments")} />
          ) : (
            <TableShell minWidth="30rem">
              <thead><tr><Th>{t("tenant.paidOn")}</Th><Th>{t("tenant.method")}</Th><Th>{t("tenant.period")}</Th><Th align="end">{t("tenant.amount")}</Th></tr></thead>
              <tbody>
                {d.payments.map((p) => (
                  <Tr key={p.id}>
                    <Td className="tabular text-xs">{formatDate(p.paidAt)}</Td>
                    <Td>{t(`paymentMethod.${p.method}`, { defaultValue: p.method })}{p.reference ? <span className="text-ink-500 block text-xs">{p.reference}</span> : null}</Td>
                    <Td className="tabular text-xs">{formatDate(p.periodStart)} → {formatDate(p.periodEnd)}</Td>
                    <Td align="end" className="tabular font-semibold">{formatMoney(p.amount, p.currency ?? d.currency)}</Td>
                  </Tr>
                ))}
              </tbody>
            </TableShell>
          )}
          <p className="text-ink-900 mt-4 mb-2 text-sm font-semibold">{t("tenant.subscriptionHistory")}</p>
          <ul className="flex flex-col gap-1 text-sm">
            {d.subscriptions.map((s) => (
              <li key={s.id} className="flex justify-between gap-2">
                <span>{s.number} · {s.plan.name} · {t(`cycle.${s.billingCycle}`)}</span>
                <StatusBadge status={s.status} label={t(`subscriptionStatus.${s.status}`, { defaultValue: s.status })} />
              </li>
            ))}
          </ul>
        </SectionCard>
      </div>

      {dialog === "edit" ? <EditTenantModal tenant={d} onClose={() => setDialog(null)} onDone={() => done(t("tenant.saved"))} /> : null}
      {dialog === "status" ? <StatusModal tenant={d} onClose={() => setDialog(null)} onDone={() => done(t("tenant.statusChanged"))} /> : null}
      {dialog === "license" && license ? <LicenseModal tenantId={id} tenant={d} onClose={() => setDialog(null)} onDone={() => done(t("tenant.licenseSaved"))} /> : null}
      {dialog === "subscription" ? <SubscriptionModal tenantId={id} current={d} onClose={() => setDialog(null)} onDone={() => done(t("tenant.subscriptionChanged"))} /> : null}
      {dialog === "payment" && subscription ? <PaymentModal tenantId={id} tenant={d} onClose={() => setDialog(null)} onDone={() => done(t("tenant.paymentRecorded"))} /> : null}
      <ReasonDialog open={dialog === "suspend"} title={t("tenant.suspendTitle")} description={t("tenant.suspendHint")} confirmLabel={t("tenant.suspend")} loading={suspend.isPending} error={error} onConfirm={(r) => suspend.mutate(r)} onClose={() => setDialog(null)} />
      <ReasonDialog open={dialog === "cancelSubscription"} title={t("tenant.cancelSubscription")} description={t("tenant.cancelSubscriptionHint")} confirmLabel={t("tenant.cancelSubscription")} loading={cancelSubscription.isPending} error={error} onConfirm={(r) => cancelSubscription.mutate(r)} onClose={() => setDialog(null)} />
    </>
  );
}

function useSave(onDone: () => void) {
  const { t } = useTranslation();
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: ({ path, method, body }: { path: string; method: "POST" | "PATCH"; body: unknown }) => api(path, { method, body }),
    onSuccess: onDone,
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  return { error, setError, mutation };
}

function Footer({ onClose, onSave, loading, disabled }: { onClose: () => void; onSave: () => void; loading: boolean; disabled?: boolean }) {
  const { t } = useTranslation();
  return (
    <>
      <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
      <Button loading={loading} disabled={disabled} onClick={onSave}>{t("common.save")}</Button>
    </>
  );
}

function EditTenantModal({ tenant, onClose, onDone }: { tenant: TenantDetail; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const [f, setF] = useState({ name: tenant.name, legalName: tenant.legalName ?? "", country: tenant.country ?? "", city: tenant.city ?? "", phone: tenant.phone ?? "", email: tenant.email ?? "", notes: tenant.platformNotes ?? "" });
  const { error, mutation } = useSave(onDone);
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  return (
    <Modal open size="lg" title={t("tenant.editTitle")} onClose={onClose} footer={<Footer onClose={onClose} loading={mutation.isPending} disabled={f.name.trim().length < 2} onSave={() => mutation.mutate({ path: `/platform/tenants/${tenant.id}`, method: "PATCH", body: { name: f.name.trim(), legalName: f.legalName.trim() || null, country: f.country.trim() || null, city: f.city.trim() || null, phone: f.phone.trim() || null, email: f.email.trim() || null, platformNotes: f.notes.trim() || null } })} />}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label={t("tenants.name")} value={f.name} onChange={(e) => set({ name: e.target.value })} required />
        <Input label={t("tenants.legalName")} value={f.legalName} onChange={(e) => set({ legalName: e.target.value })} />
        <Input label={t("tenants.country")} value={f.country} onChange={(e) => set({ country: e.target.value })} />
        <Input label={t("tenants.city")} value={f.city} onChange={(e) => set({ city: e.target.value })} />
        <Input label={t("tenants.phone")} value={f.phone} onChange={(e) => set({ phone: e.target.value })} />
        <Input type="email" label={t("tenants.email")} value={f.email} onChange={(e) => set({ email: e.target.value })} />
        <Textarea label={t("tenants.notes")} value={f.notes} onChange={(e) => set({ notes: e.target.value })} rows={3} wrapperClassName="sm:col-span-2" />
        <div className="sm:col-span-2"><ErrorLine message={error} /></div>
      </div>
    </Modal>
  );
}

function StatusModal({ tenant, onClose, onDone }: { tenant: TenantDetail; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const [status, setStatus] = useState(tenant.status);
  const [reason, setReason] = useState("");
  const { error, mutation } = useSave(onDone);
  return (
    <Modal open title={t("tenant.changeStatus")} onClose={onClose} footer={<Footer onClose={onClose} loading={mutation.isPending} disabled={status === tenant.status || reason.trim().length < 3} onSave={() => mutation.mutate({ path: `/platform/tenants/${tenant.id}/status`, method: "POST", body: { status, reason: reason.trim() } })} />}>
      <div className="flex flex-col gap-3">
        <Select label={t("common.status")} value={status} onChange={(e) => setStatus(e.target.value)}>
          {TENANT_STATUSES.map((s) => <option key={s} value={s}>{t(`tenantStatus.${s}`)}</option>)}
        </Select>
        <p className="text-ink-600 text-sm">{t("tenant.statusHint")}</p>
        <Textarea label={t("common.reason")} value={reason} onChange={(e) => setReason(e.target.value)} rows={2} required />
        <ErrorLine message={error} />
      </div>
    </Modal>
  );
}

function FeatureChecklist({ features, value, onChange }: { features: Feature[]; value: string[]; onChange: (codes: string[]) => void }) {
  return (
    <div className="grid max-h-48 gap-1 overflow-y-auto sm:grid-cols-2">
      {features.map((f) => (
        <Checkbox key={f.code} label={`${f.name} (${f.code})`} checked={value.includes(f.code)} onChange={(e) => onChange(e.target.checked ? [...value, f.code] : value.filter((c) => c !== f.code))} />
      ))}
    </div>
  );
}

function LicenseModal({ tenantId, tenant, onClose, onDone }: { tenantId: string; tenant: TenantDetail; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const license = tenant.license!;
  const features = useQuery({ queryKey: ["features"], queryFn: () => api<Feature[]>("/platform/features") });
  const limit = (v: number | null) => (v === null ? "" : String(v));
  const [f, setF] = useState({
    expiresAt: license.expiresAt.slice(0, 10), graceDays: String(license.graceDays),
    maxUsers: limit(license.maxUsers), maxBranches: limit(license.maxBranches), maxWarehouses: limit(license.maxWarehouses), maxProducts: limit(license.maxProducts),
    extraFeatures: license.extraFeatures, disabledFeatures: license.disabledFeatures, notes: license.notes ?? "",
  });
  const { error, mutation } = useSave(onDone);
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const num = (v: string) => (v.trim() === "" ? null : Number(v));
  return (
    <Modal
      open
      size="xl"
      title={t("tenant.licenseTitle", { number: license.number })}
      onClose={onClose}
      footer={<Footer onClose={onClose} loading={mutation.isPending} onSave={() => mutation.mutate({ path: `/platform/tenants/${tenantId}/license`, method: "PATCH", body: { expiresAt: f.expiresAt, graceDays: Number(f.graceDays), maxUsers: num(f.maxUsers), maxBranches: num(f.maxBranches), maxWarehouses: num(f.maxWarehouses), maxProducts: num(f.maxProducts), extraFeatures: f.extraFeatures, disabledFeatures: f.disabledFeatures, notes: f.notes.trim() || null } })} />}
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <Input type="date" label={t("tenants.expiresAt")} value={f.expiresAt} onChange={(e) => set({ expiresAt: e.target.value })} />
          <Input type="number" min="0" max="90" label={t("tenant.grace")} value={f.graceDays} onChange={(e) => set({ graceDays: e.target.value })} />
        </div>
        <p className="text-ink-600 text-sm">{t("tenant.limitsHint")}</p>
        <div className="grid gap-3 sm:grid-cols-4">
          <Input type="number" min="1" label={t("tenant.users")} value={f.maxUsers} onChange={(e) => set({ maxUsers: e.target.value })} placeholder={String(tenant.limits.maxUsers ?? "∞")} />
          <Input type="number" min="1" label={t("tenant.branches")} value={f.maxBranches} onChange={(e) => set({ maxBranches: e.target.value })} placeholder={String(tenant.limits.maxBranches ?? "∞")} />
          <Input type="number" min="1" label={t("tenant.warehouses")} value={f.maxWarehouses} onChange={(e) => set({ maxWarehouses: e.target.value })} placeholder={String(tenant.limits.maxWarehouses ?? "∞")} />
          <Input type="number" min="1" label={t("tenant.products")} value={f.maxProducts} onChange={(e) => set({ maxProducts: e.target.value })} placeholder={String(tenant.limits.maxProducts ?? "∞")} />
        </div>
        <p className="text-ink-900 text-sm font-semibold">{t("tenant.extraFeatures")}</p>
        <FeatureChecklist features={features.data ?? []} value={f.extraFeatures} onChange={(extraFeatures) => set({ extraFeatures })} />
        <p className="text-ink-900 text-sm font-semibold">{t("tenant.disabledFeatures")}</p>
        <FeatureChecklist features={features.data ?? []} value={f.disabledFeatures} onChange={(disabledFeatures) => set({ disabledFeatures })} />
        <Textarea label={t("tenants.notes")} value={f.notes} onChange={(e) => set({ notes: e.target.value })} rows={2} />
        <ErrorLine message={error} />
      </div>
    </Modal>
  );
}

function SubscriptionModal({ tenantId, current, onClose, onDone }: { tenantId: string; current: TenantDetail; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const plans = useQuery({ queryKey: ["plans"], queryFn: () => api<Plan[]>("/platform/plans") });
  const [f, setF] = useState({ planId: "", billingCycle: current.subscription?.billingCycle ?? "MONTHLY", price: "", startsAt: todayIso(), autoRenew: true, notes: "" });
  const { error, mutation } = useSave(onDone);
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const plan = plans.data?.find((p) => p.id === f.planId);
  const listPrice = plan ? (f.billingCycle === "ANNUAL" ? plan.priceAnnual : f.billingCycle === "QUARTERLY" ? plan.priceQuarterly : plan.priceMonthly) : null;
  return (
    <Modal
      open
      size="lg"
      title={t("tenant.changePlan")}
      onClose={onClose}
      footer={<Footer onClose={onClose} loading={mutation.isPending} disabled={!f.planId} onSave={() => mutation.mutate({ path: `/platform/tenants/${tenantId}/subscription`, method: "POST", body: { planId: f.planId, billingCycle: f.billingCycle, ...(f.price ? { price: Number(f.price).toFixed(2) } : {}), startsAt: f.startsAt, autoRenew: f.autoRenew, notes: f.notes.trim() || null } })} />}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Select label={t("tenants.plan")} value={f.planId} onChange={(e) => set({ planId: e.target.value })} required>
          <option value="">{t("common.choose")}</option>
          {(plans.data ?? []).filter((p) => p.status === "ACTIVE").map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
        <Select label={t("tenants.cycle")} value={f.billingCycle} onChange={(e) => set({ billingCycle: e.target.value })}>
          {BILLING_CYCLES.map((c) => <option key={c} value={c}>{t(`cycle.${c}`)}</option>)}
        </Select>
        <Input type="number" min="0" step="0.01" label={t("tenant.agreedPrice")} value={f.price} onChange={(e) => set({ price: e.target.value })} hint={listPrice ? t("tenant.listPrice", { price: formatMoney(listPrice, plan?.currency) }) : undefined} />
        <Input type="date" label={t("tenant.startsAt")} value={f.startsAt} onChange={(e) => set({ startsAt: e.target.value })} />
        <Checkbox label={t("tenant.autoRenew")} checked={f.autoRenew} onChange={(e) => set({ autoRenew: e.target.checked })} />
        <Textarea label={t("tenants.notes")} value={f.notes} onChange={(e) => set({ notes: e.target.value })} rows={2} wrapperClassName="sm:col-span-2" />
        <p className="text-ink-600 text-sm sm:col-span-2">{t("tenant.changePlanHint")}</p>
        <div className="sm:col-span-2"><ErrorLine message={error} /></div>
      </div>
    </Modal>
  );
}

function PaymentModal({ tenantId, tenant, onClose, onDone }: { tenantId: string; tenant: TenantDetail; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const subscription = tenant.subscription!;
  const [f, setF] = useState({ amount: subscription.price, method: "BANK_TRANSFER", reference: "", paidAt: todayIso(), periods: "1", notes: "" });
  const { error, mutation } = useSave(onDone);
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  return (
    <Modal
      open
      size="lg"
      title={t("tenant.recordPayment")}
      onClose={onClose}
      footer={<Footer onClose={onClose} loading={mutation.isPending} disabled={!(Number(f.amount) > 0)} onSave={() => mutation.mutate({ path: `/platform/tenants/${tenantId}/subscription/payments`, method: "POST", body: { amount: Number(f.amount).toFixed(2), method: f.method, reference: f.reference.trim() || null, paidAt: f.paidAt, periods: Number(f.periods), notes: f.notes.trim() || null } })} />}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Input type="number" min="0" step="0.01" label={t("tenant.amount")} value={f.amount} onChange={(e) => set({ amount: e.target.value })} hint={t("tenant.cyclePrice", { price: formatMoney(subscription.price, subscription.currency), cycle: t(`cycle.${subscription.billingCycle}`) })} required />
        <Select label={t("tenant.method")} value={f.method} onChange={(e) => set({ method: e.target.value })}>
          {SUBSCRIPTION_PAYMENT_METHODS.map((m) => <option key={m} value={m}>{t(`paymentMethod.${m}`)}</option>)}
        </Select>
        <Input label={t("tenant.reference")} value={f.reference} onChange={(e) => set({ reference: e.target.value })} />
        <Input type="date" label={t("tenant.paidOn")} value={f.paidAt} onChange={(e) => set({ paidAt: e.target.value })} />
        <Input type="number" min="1" max="36" label={t("tenant.periods")} value={f.periods} onChange={(e) => set({ periods: e.target.value })} hint={t("tenant.periodsHint")} />
        <Textarea label={t("tenants.notes")} value={f.notes} onChange={(e) => set({ notes: e.target.value })} rows={2} wrapperClassName="sm:col-span-2" />
        <div className="sm:col-span-2"><ErrorLine message={error} /></div>
      </div>
    </Modal>
  );
}
