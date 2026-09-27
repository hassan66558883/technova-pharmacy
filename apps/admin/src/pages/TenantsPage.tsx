import { BILLING_CYCLES, CURRENCIES, LICENSE_STATUSES, TENANT_STATUSES } from "@technova/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Search } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { ErrorLine, useDebounced } from "@/components/common";
import { PageHeader } from "@/components/Layout";
import { StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { TableSkeleton } from "@/components/ui/Cards";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { ErrorNotice } from "@/components/ui/Spinner";
import { EmptyState, Pagination, TableShell, Td, Th, Toolbar, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { api, apiList } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { currencyLabel, formatDate, formatNumber } from "@/utils/format";
import type { Plan, TenantRow } from "@/types";

/** Les pharmacies clientes : statut, plan, licence et utilisation. */
export function TenantsPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const q = useDebounced(search);
  const [status, setStatus] = useState("");
  const [licenseStatus, setLicenseStatus] = useState("");
  const [expiring, setExpiring] = useState("");
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const tenants = useQuery({
    queryKey: ["tenants", q, status, licenseStatus, expiring, page],
    queryFn: () => apiList<TenantRow>("/platform/tenants", { query: { q: q || undefined, status: status || undefined, licenseStatus: licenseStatus || undefined, expiringWithinDays: expiring || undefined, page, pageSize: 25 } }),
  });
  const rows = tenants.data?.data ?? [];
  return (
    <>
      <PageHeader
        title={t("tenants.title")}
        subtitle={t("tenants.subtitle")}
        actions={can("tenants.manage") ? <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setCreating(true)}>{t("tenants.new")}</Button> : null}
      />
      <Toolbar>
        <div className="relative w-72">
          <Search className="text-ink-400 pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2" aria-hidden />
          <input value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder={t("tenants.search")} aria-label={t("tenants.search")} className="border-ink-200 h-10 w-full rounded-lg border bg-transparent ps-9 pe-3 text-sm" />
        </div>
        <Select label={t("common.status")} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} wrapperClassName="w-44">
          <option value="">{t("common.all")}</option>
          {TENANT_STATUSES.map((s) => <option key={s} value={s}>{t(`tenantStatus.${s}`)}</option>)}
        </Select>
        <Select label={t("tenants.license")} value={licenseStatus} onChange={(e) => { setLicenseStatus(e.target.value); setPage(1); }} wrapperClassName="w-44">
          <option value="">{t("common.all")}</option>
          {LICENSE_STATUSES.map((s) => <option key={s} value={s}>{t(`licenseStatus.${s}`)}</option>)}
        </Select>
        <Select label={t("tenants.expiring")} value={expiring} onChange={(e) => { setExpiring(e.target.value); setPage(1); }} wrapperClassName="w-44">
          <option value="">{t("common.all")}</option>
          {["7", "15", "30", "60"].map((d) => <option key={d} value={d}>{t("tenants.withinDays", { count: Number(d) })}</option>)}
        </Select>
      </Toolbar>
      {tenants.error ? (
        <ErrorNotice message={apiErrorMessage(tenants.error, t)} />
      ) : tenants.isLoading ? (
        <TableSkeleton columns={7} />
      ) : rows.length === 0 ? (
        <div className="card"><EmptyState title={t("tenants.empty")} /></div>
      ) : (
        <TableShell minWidth="64rem">
          <thead>
            <tr>
              <Th>{t("tenants.name")}</Th>
              <Th>{t("tenants.plan")}</Th>
              <Th>{t("tenants.license")}</Th>
              <Th>{t("tenants.expiresAt")}</Th>
              <Th align="end">{t("tenants.usage")}</Th>
              <Th>{t("common.status")}</Th>
              <Th>{t("tenants.createdAt")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Tr key={row.id} onClick={() => navigate(`/pharmacies/${row.id}`)}>
                <Td>
                  <span className="text-ink-900 font-semibold">{row.name}</span>
                  <span className="text-ink-500 block text-xs">{[row.slug, row.city, row.country].filter(Boolean).join(" · ")}</span>
                </Td>
                <Td>{row.license?.plan.name ?? row.subscription?.plan.name ?? "—"}</Td>
                <Td>{row.license ? <StatusBadge status={row.license.status} label={t(`licenseStatus.${row.license.status}`)} /> : "—"}</Td>
                <Td className="tabular text-xs">
                  {row.license ? formatDate(row.license.expiresAt) : "—"}
                  {row.license?.daysLeft !== undefined ? <span className={`block ${row.license.daysLeft <= 15 ? "text-warn-700 font-semibold" : "text-ink-500"}`}>{t("tenants.daysLeftShort", { count: row.license.daysLeft })}</span> : null}
                </Td>
                <Td align="end" className="tabular text-xs">{t("tenants.usageLine", { users: formatNumber(row.usage.users), branches: formatNumber(row.usage.branches), products: formatNumber(row.usage.products) })}</Td>
                <Td><StatusBadge status={row.status} label={t(`tenantStatus.${row.status}`)} /></Td>
                <Td className="tabular text-xs">{formatDate(row.createdAt)}</Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {tenants.data ? <Pagination {...tenants.data.meta} onPageChange={setPage} /> : null}
      {creating ? <CreateTenantModal onClose={() => setCreating(false)} onCreated={(id) => navigate(`/pharmacies/${id}`)} /> : null}
    </>
  );
}

function CreateTenantModal({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const plans = useQuery({ queryKey: ["plans"], queryFn: () => api<Plan[]>("/platform/plans") });
  const [form, setForm] = useState({
    name: "", slug: "", legalName: "", country: "Tchad", city: "", phone: "", email: "", currency: "XAF", locale: "fr", planId: "", billingCycle: "MONTHLY", startWithTrial: true,
    adminName: "", adminEmail: "", adminPhone: "", adminPassword: "", notes: "",
  });
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const create = useMutation({
    mutationFn: () =>
      api<{ tenantId?: string; id?: string; tenant?: { id: string } }>("/platform/tenants", {
        method: "POST",
        body: {
          name: form.name.trim(),
          slug: form.slug.trim() || undefined,
          legalName: form.legalName.trim() || null,
          country: form.country.trim() || null,
          city: form.city.trim() || null,
          phone: form.phone.trim() || null,
          email: form.email.trim() || null,
          currency: form.currency,
          locale: form.locale,
          planId: form.planId,
          billingCycle: form.billingCycle,
          startWithTrial: form.startWithTrial,
          admin: { fullName: form.adminName.trim(), email: form.adminEmail.trim(), phone: form.adminPhone.trim() || null, password: form.adminPassword },
          platformNotes: form.notes.trim() || null,
        },
      }),
    onSuccess: (created) => {
      toast.success(t("tenants.created", { name: form.name }));
      void queryClient.invalidateQueries({ queryKey: ["tenants"] });
      const id = created.tenantId ?? created.tenant?.id ?? created.id;
      if (id) onCreated(id);
      else onClose();
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const valid = form.name.trim().length >= 2 && form.planId && form.adminName.trim().length >= 2 && form.adminEmail.includes("@") && form.adminPassword.length >= 10;
  return (
    <Modal
      open
      size="xl"
      title={t("tenants.new")}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button loading={create.isPending} disabled={!valid} onClick={() => { setError(null); create.mutate(); }}>{t("tenants.create")}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <fieldset className="grid gap-3 sm:grid-cols-3">
          <legend className="text-ink-900 mb-2 text-sm font-semibold">{t("tenants.pharmacy")}</legend>
          <Input label={t("tenants.name")} value={form.name} onChange={(e) => set({ name: e.target.value })} required wrapperClassName="sm:col-span-2" />
          <Input label={t("tenants.slug")} value={form.slug} onChange={(e) => set({ slug: e.target.value.toLowerCase() })} hint={t("tenants.slugHint")} />
          <Input label={t("tenants.legalName")} value={form.legalName} onChange={(e) => set({ legalName: e.target.value })} />
          <Input label={t("tenants.country")} value={form.country} onChange={(e) => set({ country: e.target.value })} />
          <Input label={t("tenants.city")} value={form.city} onChange={(e) => set({ city: e.target.value })} />
          <Input label={t("tenants.phone")} value={form.phone} onChange={(e) => set({ phone: e.target.value })} />
          <Input type="email" label={t("tenants.email")} value={form.email} onChange={(e) => set({ email: e.target.value })} />
          <div className="grid grid-cols-2 gap-3">
            <Select label={t("tenants.currency")} value={form.currency} onChange={(e) => set({ currency: e.target.value })}>
              {CURRENCIES.map((c) => <option key={c} value={c}>{currencyLabel(c)}</option>)}
            </Select>
            <Select label={t("tenants.language")} value={form.locale} onChange={(e) => set({ locale: e.target.value })}>
              <option value="fr">Français</option>
              <option value="ar">العربية</option>
            </Select>
          </div>
        </fieldset>
        <fieldset className="grid gap-3 sm:grid-cols-3">
          <legend className="text-ink-900 mb-2 text-sm font-semibold">{t("tenants.offer")}</legend>
          <Select label={t("tenants.plan")} value={form.planId} onChange={(e) => set({ planId: e.target.value })} required>
            <option value="">{t("common.choose")}</option>
            {(plans.data ?? []).filter((p) => p.status === "ACTIVE").map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
          <Select label={t("tenants.cycle")} value={form.billingCycle} onChange={(e) => set({ billingCycle: e.target.value })}>
            {BILLING_CYCLES.map((c) => <option key={c} value={c}>{t(`cycle.${c}`)}</option>)}
          </Select>
          <div className="flex items-end pb-2"><Checkbox label={t("tenants.startTrial")} checked={form.startWithTrial} onChange={(e) => set({ startWithTrial: e.target.checked })} /></div>
        </fieldset>
        <fieldset className="grid gap-3 sm:grid-cols-2">
          <legend className="text-ink-900 mb-2 text-sm font-semibold">{t("tenants.admin")}</legend>
          <Input label={t("tenants.adminName")} value={form.adminName} onChange={(e) => set({ adminName: e.target.value })} required />
          <Input type="email" label={t("tenants.adminEmail")} value={form.adminEmail} onChange={(e) => set({ adminEmail: e.target.value })} required hint={t("tenants.adminEmailHint")} />
          <Input label={t("tenants.phone")} value={form.adminPhone} onChange={(e) => set({ adminPhone: e.target.value })} />
          <Input type="password" label={t("tenants.adminPassword")} value={form.adminPassword} onChange={(e) => set({ adminPassword: e.target.value })} autoComplete="new-password" required hint={t("tenants.adminPasswordHint")} />
        </fieldset>
        <Textarea label={t("tenants.notes")} value={form.notes} onChange={(e) => set({ notes: e.target.value })} rows={2} />
        <ErrorLine message={error} />
      </div>
    </Modal>
  );
}
