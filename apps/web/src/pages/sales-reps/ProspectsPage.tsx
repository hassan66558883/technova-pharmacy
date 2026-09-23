import { zodResolver } from "@hookform/resolvers/zod";
import { CUSTOMER_TYPES, PROSPECT_STATUSES, nonNegativeMoneySchema } from "@medpharma/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRightLeft, CalendarPlus, Pencil, Plus, Search, Trash2, UserPlus } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { z } from "zod";
import { StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Detail, TableSkeleton } from "@/components/ui/Cards";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/Field";
import { ConfirmDialog, Modal } from "@/components/ui/Modal";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, Pagination, TableShell, Td, Th, Toolbar, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { useListQuery } from "@/hooks/useListQuery";
import { api, apiList, ApiError } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatDateTime } from "@/utils/format";
import { PlanVisitModal } from "./VisitModals";
import { useSalesTeam, type ProspectRow, type VisitRow } from "./types";

const FormError = ({ message }: { message: string | null }) =>
  message ? (
    <p className="rounded-md border border-bad-100 bg-bad-50 px-3 py-2 text-sm text-bad-700" role="alert">
      {message}
    </p>
  ) : null;

/** Prospects : la liste du commercial (ou de l'équipe), la fiche, la conversion en client. */
export function ProspectsPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const list = useListQuery();
  const manage = can("sales_reps.manage");
  const team = useSalesTeam();
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);

  const prospects = useQuery({
    queryKey: ["sales-reps", "prospects", list.page, list.pageSize, list.q, list.filters],
    queryFn: () => apiList<ProspectRow>("/commerciaux/prospects", { query: { page: list.page, pageSize: list.pageSize, q: list.q, ...list.filters } }),
  });
  const rows = prospects.data?.data ?? [];
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ["sales-reps"] });

  return (
    <>
      <PageHeader
        title={t("salesReps.prospects.title")}
        subtitle={t("salesReps.prospects.subtitle")}
        actions={
          can("sales_reps.create") ? (
            <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setCreating(true)}>
              {t("salesReps.prospects.new")}
            </Button>
          ) : null
        }
      />

      <Toolbar>
        <div className="relative min-w-56 flex-1">
          <Search className="text-ink-400 pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2" aria-hidden />
          <input value={list.search} onChange={(e) => list.setSearch(e.target.value)} placeholder={t("salesReps.prospects.searchPlaceholder")} className="border-ink-200 bg-surface text-ink-900 h-10 w-full rounded-lg border ps-9 pe-3 text-sm" aria-label={t("common.search")} />
        </div>
        <Select label={t("common.status")} value={list.filters.status ?? ""} onChange={(e) => list.setFilter("status", e.target.value)} wrapperClassName="w-40">
          <option value="">{t("common.all")}</option>
          {PROSPECT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`status.${s}`)}
            </option>
          ))}
        </Select>
        <Select label={t("customers.type")} value={list.filters.customerType ?? ""} onChange={(e) => list.setFilter("customerType", e.target.value)} wrapperClassName="w-48">
          <option value="">{t("common.all")}</option>
          {CUSTOMER_TYPES.map((type) => (
            <option key={type} value={type}>
              {t(`customers.types.${type}`)}
            </option>
          ))}
        </Select>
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

      {prospects.isLoading ? (
        <TableSkeleton columns={6} />
      ) : rows.length === 0 ? (
        <div className="card">
          <EmptyState title={t("salesReps.prospects.empty")} description={t("salesReps.prospects.emptyHint")} icon={<UserPlus className="size-6" aria-hidden />} />
        </div>
      ) : (
        <TableShell minWidth="56rem">
          <thead>
            <tr>
              <Th>{t("common.name")}</Th>
              <Th>{t("customers.type")}</Th>
              <Th>{t("common.city")}</Th>
              <Th>{t("customers.contact")}</Th>
              {manage ? <Th>{t("salesReps.salesRep")}</Th> : null}
              <Th>{t("common.status")}</Th>
              <Th>{t("customers.createdAt")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Tr key={row.id} onClick={() => setSelected(row.id)}>
                <Td className="text-ink-900 font-semibold">{row.name}</Td>
                <Td>{t(`customers.types.${row.customerType}`, { defaultValue: row.customerType })}</Td>
                <Td>{row.city ?? "—"}</Td>
                <Td>
                  {row.contactName ?? "—"}
                  {row.phone ? <p className="tabular text-ink-500 text-xs">{row.phone}</p> : null}
                </Td>
                {manage ? <Td>{row.salesRep.fullName}</Td> : null}
                <Td>
                  <StatusBadge status={row.status} />
                </Td>
                <Td className="tabular">{formatDate(row.createdAt)}</Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {prospects.data ? <Pagination {...prospects.data.meta} onPageChange={list.setPage} /> : null}

      <ProspectFormModal
        open={creating}
        prospect={null}
        onClose={() => setCreating(false)}
        onSaved={() => {
          setCreating(false);
          refresh();
        }}
      />
      {selected ? <ProspectDetailModal id={selected} onClose={() => setSelected(null)} onChanged={refresh} /> : null}
    </>
  );
}

// --- Formulaire -------------------------------------------------------------------

const prospectSchema = z.object({
  name: z.string().trim().min(2).max(160),
  customerType: z.enum(CUSTOMER_TYPES),
  contactName: z.string().trim().max(120),
  phone: z.string().trim().max(24),
  email: z.string().trim().max(160),
  address: z.string().trim().max(400),
  city: z.string().trim().max(80),
  notes: z.string().trim().max(2000),
  salesRepId: z.string(),
});
type ProspectValues = z.infer<typeof prospectSchema>;

const emptyValues: ProspectValues = { name: "", customerType: "PHARMACY", contactName: "", phone: "", email: "", address: "", city: "", notes: "", salesRepId: "" };

function ProspectFormModal({ open, prospect, onClose, onSaved }: { open: boolean; prospect: ProspectRow | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const team = useSalesTeam();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<ProspectValues>({ resolver: zodResolver(prospectSchema), defaultValues: emptyValues });
  useEffect(() => {
    if (!open) return;
    setFormError(null);
    form.reset(
      prospect
        ? { name: prospect.name, customerType: prospect.customerType as ProspectValues["customerType"], contactName: prospect.contactName ?? "", phone: prospect.phone ?? "", email: prospect.email ?? "", address: prospect.address ?? "", city: prospect.city ?? "", notes: prospect.notes ?? "", salesRepId: prospect.salesRepId }
        : emptyValues,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, prospect?.id]);

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    const body: Record<string, unknown> = { ...values };
    for (const key of ["contactName", "phone", "email", "address", "city", "notes"] as const) body[key] = values[key] === "" ? null : values[key];
    if (!can("sales_reps.manage") || !values.salesRepId) delete body.salesRepId;
    try {
      if (prospect) {
        delete body.salesRepId;
        await api(`/commerciaux/prospects/${prospect.id}`, { method: "PATCH", body });
      } else {
        await api("/commerciaux/prospects", { method: "POST", body });
      }
      toast.success(t("salesReps.prospects.saved"));
      onSaved();
    } catch (error) {
      if (error instanceof ApiError && error.details?.length) {
        for (const [field, message] of Object.entries(error.fieldErrors())) form.setError(field as keyof ProspectValues, { message });
      }
      setFormError(apiErrorMessage(error, t));
    }
  });
  const errors = form.formState.errors;
  return (
    <Modal
      open={open}
      title={prospect ? t("salesReps.prospects.edit") : t("salesReps.prospects.new")}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="prospect-form" loading={form.formState.isSubmitting}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <form id="prospect-form" onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2" noValidate>
        <div className="sm:col-span-2">
          <FormError message={formError} />
        </div>
        <Input label={t("common.name")} required error={errors.name ? t("common.required") : undefined} {...form.register("name")} />
        <Select label={t("customers.type")} {...form.register("customerType")}>
          {CUSTOMER_TYPES.map((type) => (
            <option key={type} value={type}>
              {t(`customers.types.${type}`)}
            </option>
          ))}
        </Select>
        <Input label={t("customers.contact")} {...form.register("contactName")} />
        <Input label={t("common.phone")} error={errors.phone?.message} {...form.register("phone")} />
        <Input label={t("auth.email")} error={errors.email?.message} {...form.register("email")} />
        <Input label={t("common.city")} {...form.register("city")} />
        <Input label={t("common.address")} wrapperClassName="sm:col-span-2" {...form.register("address")} />
        {!prospect && can("sales_reps.manage") && team.data ? (
          <Select label={t("salesReps.salesRep")} wrapperClassName="sm:col-span-2" {...form.register("salesRepId")}>
            <option value="">{t("salesReps.me")}</option>
            {team.data.members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.fullName}
              </option>
            ))}
          </Select>
        ) : null}
        <Textarea label={t("salesReps.notes")} wrapperClassName="sm:col-span-2" {...form.register("notes")} />
      </form>
    </Modal>
  );
}

// --- Fiche ----------------------------------------------------------------------

function ProspectDetailModal({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const [planning, setPlanning] = useState(false);
  const [converting, setConverting] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);

  const prospect = useQuery({ queryKey: ["sales-reps", "prospects", id], queryFn: () => api<ProspectRow & { visits: VisitRow[] }>(`/commerciaux/prospects/${id}`) });
  const p = prospect.data;
  const open = p ? p.status !== "CONVERTED" && p.status !== "LOST" : false;

  const setStatus = async (status: string) => {
    if (!p || status === p.status) return;
    setBusy(true);
    try {
      await api(`/commerciaux/prospects/${id}`, { method: "PATCH", body: { status } });
      toast.success(t("salesReps.prospects.saved"));
      await prospect.refetch();
      onChanged();
    } catch (error) {
      toast.error(apiErrorMessage(error, t));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await api(`/commerciaux/prospects/${id}`, { method: "DELETE" });
      toast.success(t("salesReps.prospects.removed"));
      onChanged();
      onClose();
    } catch (error) {
      toast.error(apiErrorMessage(error, t));
    } finally {
      setBusy(false);
      setRemoving(false);
    }
  };

  return (
    <>
      <Modal
        open
        title={p?.name ?? t("salesReps.prospects.title")}
        description={p ? `${t(`customers.types.${p.customerType}`, { defaultValue: p.customerType })}${p.city ? ` · ${p.city}` : ""}` : undefined}
        onClose={onClose}
        size="lg"
        footer={
          p ? (
            <>
              {open && can("sales_reps.delete") ? (
                <Button variant="ghost" icon={<Trash2 className="size-4" aria-hidden />} onClick={() => setRemoving(true)}>
                  {t("common.delete")}
                </Button>
              ) : null}
              {open && can("sales_reps.update") ? (
                <Button variant="secondary" icon={<Pencil className="size-4" aria-hidden />} onClick={() => setEditing(true)}>
                  {t("common.edit")}
                </Button>
              ) : null}
              {open && can("sales_reps.create") ? (
                <Button variant="secondary" icon={<CalendarPlus className="size-4" aria-hidden />} onClick={() => setPlanning(true)}>
                  {t("salesReps.visits.plan")}
                </Button>
              ) : null}
              {open && can("sales_reps.update") && can("customers.create") ? (
                <Button icon={<ArrowRightLeft className="size-4" aria-hidden />} onClick={() => setConverting(true)}>
                  {t("salesReps.prospects.convert")}
                </Button>
              ) : null}
            </>
          ) : null
        }
      >
        {!p ? (
          <TableSkeleton rows={4} columns={2} />
        ) : (
          <div className="flex flex-col gap-5">
            <div className="flex flex-wrap items-center gap-3">
              <StatusBadge status={p.status} />
              {open && can("sales_reps.update") ? (
                <Select label={t("salesReps.prospects.changeStatus")} value={p.status} disabled={busy} onChange={(e) => void setStatus(e.target.value)} wrapperClassName="w-52">
                  {["NEW", "CONTACTED", "QUALIFIED", "LOST"].map((s) => (
                    <option key={s} value={s}>
                      {t(`status.${s}`)}
                    </option>
                  ))}
                </Select>
              ) : null}
              {p.convertedCustomerId ? (
                <Link to={`/clients/${p.convertedCustomerId}`} className="text-brand-700 text-sm font-semibold">
                  {t("salesReps.prospects.openCustomer")}
                </Link>
              ) : null}
            </div>
            <dl className="grid gap-4 sm:grid-cols-2">
              <Detail label={t("customers.contact")}>{p.contactName}</Detail>
              <Detail label={t("common.phone")}>{p.phone ? <a href={`tel:${p.phone}`} className="text-brand-700">{p.phone}</a> : null}</Detail>
              <Detail label={t("auth.email")}>{p.email}</Detail>
              <Detail label={t("salesReps.salesRep")}>{p.salesRep.fullName}</Detail>
              <Detail label={t("common.address")} className="sm:col-span-2">
                {[p.address, p.city].filter(Boolean).join(", ") || null}
              </Detail>
              <Detail label={t("salesReps.notes")} className="sm:col-span-2">
                {p.notes ? <span className="whitespace-pre-wrap">{p.notes}</span> : null}
              </Detail>
              <Detail label={t("customers.createdAt")}>{formatDateTime(p.createdAt)}</Detail>
            </dl>
            <section>
              <h3 className="text-ink-500 mb-2 text-[11px] font-bold tracking-wider uppercase">{t("salesReps.prospects.visits")}</h3>
              {p.visits.length === 0 ? (
                <p className="text-ink-500 text-sm">{t("salesReps.prospects.noVisits")}</p>
              ) : (
                <ul className="divide-ink-100 divide-y text-sm">
                  {p.visits.map((v) => (
                    <li key={v.id} className="flex flex-wrap items-center gap-2 py-2">
                      <span className="tabular text-ink-500 text-xs">{formatDateTime(v.plannedAt)}</span>
                      <StatusBadge status={v.status} />
                      <span className="text-ink-700">{t(`salesReps.purposes.${v.purpose}`)}</span>
                      {v.outcome ? <span className="text-ink-900 ms-auto">{v.outcome}</span> : null}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}
      </Modal>

      <ProspectFormModal
        open={editing}
        prospect={p ?? null}
        onClose={() => setEditing(false)}
        onSaved={() => {
          setEditing(false);
          void prospect.refetch();
          onChanged();
        }}
      />
      <PlanVisitModal
        open={planning}
        preset={{ prospectId: id }}
        onClose={() => setPlanning(false)}
        onSaved={() => {
          setPlanning(false);
          void prospect.refetch();
        }}
      />
      {p ? (
        <ConvertProspectModal
          open={converting}
          prospect={p}
          onClose={() => setConverting(false)}
          onConverted={(customerId) => {
            setConverting(false);
            onChanged();
            navigate(`/clients/${customerId}`);
          }}
        />
      ) : null}
      <ConfirmDialog open={removing} title={t("common.delete")} message={t("salesReps.prospects.removeConfirm", { name: p?.name ?? "" })} destructive loading={busy} onCancel={() => setRemoving(false)} onConfirm={() => void remove()} />
    </>
  );
}

// --- Conversion ------------------------------------------------------------------

const convertSchema = z.object({ creditLimit: nonNegativeMoneySchema, paymentTermDays: z.number().int().min(0).max(365), allowCredit: z.boolean() });
type ConvertValues = z.infer<typeof convertSchema>;

function ConvertProspectModal({ open, prospect, onClose, onConverted }: { open: boolean; prospect: ProspectRow; onClose: () => void; onConverted: (customerId: string) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<ConvertValues>({ resolver: zodResolver(convertSchema), defaultValues: { creditLimit: "0", paymentTermDays: 0, allowCredit: false } });
  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      const result = await api<ProspectRow & { customer: { id: string; code: string } }>(`/commerciaux/prospects/${prospect.id}/convertir`, { method: "POST", body: values });
      toast.success(t("salesReps.prospects.converted", { code: result.customer.code }));
      onConverted(result.customer.id);
    } catch (error) {
      setFormError(apiErrorMessage(error, t));
    }
  });
  const allowCredit = form.watch("allowCredit");
  return (
    <Modal
      open={open}
      title={t("salesReps.prospects.convert")}
      description={t("salesReps.prospects.convertHint", { name: prospect.name })}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="convert-form" loading={form.formState.isSubmitting}>
            {t("salesReps.prospects.convertAction")}
          </Button>
        </>
      }
    >
      <form id="convert-form" onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
        <FormError message={formError} />
        <Checkbox label={t("customers.allowCredit")} description={allowCredit ? t("customers.allowCreditOn") : t("customers.allowCreditOff")} {...form.register("allowCredit")} />
        <Input label={t("customers.creditLimit")} inputMode="decimal" disabled={!allowCredit} error={form.formState.errors.creditLimit ? t("customers.invalidAmount") : undefined} {...form.register("creditLimit")} />
        <Input type="number" min={0} max={365} label={t("customers.paymentTermDays")} disabled={!allowCredit} error={form.formState.errors.paymentTermDays ? t("customers.invalidDays") : undefined} {...form.register("paymentTermDays", { valueAsNumber: true })} />
      </form>
    </Modal>
  );
}
