import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, Ban, CircleCheck, Pencil, Plus, ShieldAlert, Trash2 } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { z } from "zod";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { Button, IconButton } from "@/components/ui/Button";
import { Detail, StatCard, StatCardSkeleton, TableSkeleton } from "@/components/ui/Cards";
import { Checkbox, Input, Textarea } from "@/components/ui/Field";
import { ConfirmDialog, Modal } from "@/components/ui/Modal";
import { PageHeader, PageTabs, TabPanel } from "@/components/ui/PageHeader";
import { EmptyState, TableShell, Td, Th, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatDateTime, formatMoney, formatPercent } from "@/utils/format";
import type { CustomerBalance, CustomerContact, CustomerHistory, CustomerRow } from "./types";

type Tab = "profile" | "contacts" | "history";

const emptyToNull = (values: Record<string, unknown>) => Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v === "" ? null : v]));

export function CustomerDetailPage() {
  const { t } = useTranslation();
  const { id = "" } = useParams<{ id: string }>();
  const { can, hasFeature, user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>("profile");
  const [statusTarget, setStatusTarget] = useState<string | null>(null);
  const [archiving, setArchiving] = useState(false);

  const customer = useQuery({ queryKey: ["customers", id], queryFn: () => api<CustomerRow>(`/clients/${id}`) });
  const balance = useQuery({ queryKey: ["customers", id, "balance"], queryFn: () => api<CustomerBalance>(`/clients/${id}/solde`), enabled: hasFeature("CUSTOMER_CREDIT") });
  const contacts = useQuery({ queryKey: ["customers", id, "contacts"], queryFn: () => api<CustomerContact[]>(`/clients/${id}/contacts`) });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["customers"] });

  const archive = useMutation({
    mutationFn: () => api(`/clients/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success(t("customers.archived"));
      void invalidate();
      navigate("/clients");
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });

  const data = customer.data;
  const currency = user?.tenantCurrency ?? "XAF";

  return (
    <>
      <PageHeader
        title={data?.name ?? t("customers.title")}
        subtitle={data ? `${data.code} · ${t(`customers.types.${data.customerType}`, { defaultValue: data.customerType })}` : undefined}
        trail={data?.name}
        actions={
          data ? (
            <>
              {can("customers.update") ? (
                <>
                  <Button variant="secondary" icon={<Pencil className="size-4" aria-hidden />} onClick={() => navigate(`/clients/${id}/modifier`)}>
                    {t("common.edit")}
                  </Button>
                  {data.status === "BLOCKED" ? (
                    can("customers.update") ? (
                      <Button variant="secondary" icon={<CircleCheck className="size-4" aria-hidden />} onClick={() => setStatusTarget("ACTIVE")}>
                        {t("customers.unblock")}
                      </Button>
                    ) : null
                  ) : (
                    <>
                      <Button variant="secondary" onClick={() => setStatusTarget(data.status === "ACTIVE" ? "INACTIVE" : "ACTIVE")}>
                        {data.status === "ACTIVE" ? t("customers.deactivate") : t("customers.activate")}
                      </Button>
                      <Button variant="danger" icon={<Ban className="size-4" aria-hidden />} onClick={() => setStatusTarget("BLOCKED")}>
                        {t("customers.block")}
                      </Button>
                    </>
                  )}
                </>
              ) : null}
              {can("customers.delete") ? <IconButton label={t("customers.archive")} icon={<Archive className="size-4" aria-hidden />} onClick={() => setArchiving(true)} /> : null}
            </>
          ) : null
        }
      />

      {hasFeature("CUSTOMER_CREDIT") ? (
      <div className="mb-5 grid gap-4 sm:grid-cols-3">
        {balance.data ? (
          <>
            <StatCard label={t("customers.creditLimit")} value={formatMoney(balance.data.creditLimit, currency)} caption={balance.data.allowCredit ? t("customers.allowCreditOn") : t("customers.cashOnly")} />
            <StatCard label={t("customers.balance")} value={formatMoney(balance.data.balance, currency)} caption={t("customers.overdueCaption", { value: formatMoney(balance.data.overdue, currency) })} tone={Number(balance.data.overdue) > 0 ? "critical" : "default"} />
            <StatCard label={t("customers.available")} value={formatMoney(balance.data.available, currency)} tone={Number(balance.data.available) < 0 ? "critical" : "success"} />
          </>
        ) : (
          <>
            <StatCardSkeleton />
            <StatCardSkeleton />
            <StatCardSkeleton />
          </>
        )}
      </div>
      ) : null}

      <PageTabs
        value={tab}
        onChange={setTab}
        label={t("customers.title")}
        options={[
          { value: "profile", label: t("customers.tabs.profile") },
          { value: "contacts", label: t("customers.tabs.contacts"), count: contacts.data?.length },
          { value: "history", label: t("customers.tabs.history") },
        ]}
      />
      <TabPanel className="p-5">
        {!data ? (
          <TableSkeleton rows={4} columns={2} />
        ) : tab === "profile" ? (
          <ProfileTab customer={data} />
        ) : tab === "contacts" ? (
          <ContactsTab customerId={id} rows={contacts.data ?? []} loading={contacts.isLoading} onChanged={invalidate} />
        ) : (
          <HistoryTab id={id} />
        )}
      </TabPanel>

      {statusTarget && data ? (
        <StatusModal
          customer={data}
          status={statusTarget}
          onClose={() => setStatusTarget(null)}
          onSaved={() => {
            setStatusTarget(null);
            void invalidate();
          }}
        />
      ) : null}
      <ConfirmDialog
        open={archiving}
        title={t("customers.archive")}
        message={t("customers.archiveConfirm", { name: data?.name })}
        destructive
        loading={archive.isPending}
        onCancel={() => setArchiving(false)}
        onConfirm={() => archive.mutate()}
      />
    </>
  );
}

function ProfileTab({ customer }: { customer: CustomerRow }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const currency = user?.tenantCurrency ?? "XAF";
  return (
    <div className="grid gap-8 lg:grid-cols-2">
      <dl className="grid gap-4 sm:grid-cols-2">
        <Detail label={t("common.status")}>
          <StatusBadge status={customer.status} />
        </Detail>
        <Detail label={t("customers.type")}>{t(`customers.types.${customer.customerType}`, { defaultValue: customer.customerType })}</Detail>
        {customer.customerType !== "INDIVIDUAL" ? <Detail label={t("customers.contactName")}>{customer.contactName}</Detail> : null}
        <Detail label={t("common.phone")}>{customer.phone}</Detail>
        <Detail label={t("auth.email")}>{customer.email}</Detail>
        <Detail label={t("common.address")} className="sm:col-span-2">
          {[customer.address, customer.city].filter(Boolean).join(", ") || null}
        </Detail>
        {customer.taxNumber ? <Detail label={t("customers.taxNumber")}>{customer.taxNumber}</Detail> : null}
        <Detail label={t("customers.createdAt")}>{formatDateTime(customer.createdAt)}</Detail>
      </dl>
      <dl className="grid gap-4 sm:grid-cols-2">
        {customer.sensitiveHidden ? (
          <p className="text-ink-500 flex items-center gap-2 text-sm sm:col-span-2"><ShieldAlert className="size-4" aria-hidden />{t("customers.sensitiveHidden")}</p>
        ) : (
          <>
            {customer.customerType === "INDIVIDUAL" ? <Detail label={t("customers.birthDate")}>{customer.birthDate ? formatDate(customer.birthDate) : null}</Detail> : null}
            {customer.customerType === "INDIVIDUAL" ? <Detail label={t("customers.gender")}>{customer.gender ? t(`customers.genders.${customer.gender}`) : null}</Detail> : null}
            <Detail label={t("customers.insuranceNumber")}>{customer.insuranceNumber}</Detail>
            {customer.customerType === "INDIVIDUAL" ? (
              <Detail label={t("customers.allergies")} className="sm:col-span-2">
                {customer.allergies ? <Badge tone="danger">{customer.allergies}</Badge> : null}
              </Detail>
            ) : null}
          </>
        )}
        <Detail label={t("customers.allowCredit")}>
          {customer.allowCredit ? `${formatMoney(customer.creditLimit, currency)} · ${t("customers.termsDays", { count: customer.paymentTermDays })}` : t("customers.cashOnly")}
        </Detail>
        <Detail label={t("customers.discountPercent")}>{formatPercent(customer.discountPercent)}</Detail>
        <Detail label={t("common.notes")} className="sm:col-span-2">
          {customer.notes ? <span className="whitespace-pre-wrap">{customer.notes}</span> : null}
        </Detail>
      </dl>
    </div>
  );
}

function StatusModal({ customer, status, onClose, onSaved }: { customer: CustomerRow; status: string; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [formError, setFormError] = useState<string | null>(null);
  const reasonRequired = status === "BLOCKED" || customer.status === "BLOCKED";
  const schema = z.object({ reason: reasonRequired ? z.string().trim().min(3).max(500) : z.string().trim().max(500) });
  const form = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema), defaultValues: { reason: "" } });
  const title = status === "BLOCKED" ? t("customers.block") : customer.status === "BLOCKED" ? t("customers.unblock") : status === "ACTIVE" ? t("customers.activate") : t("customers.deactivate");
  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      await api(`/clients/${customer.id}/statut`, { method: "POST", body: { status, reason: values.reason || undefined } });
      toast.success(t("customers.statusUpdated"));
      onSaved();
    } catch (error) {
      setFormError(apiErrorMessage(error, t));
    }
  });
  return (
    <Modal
      open
      title={title}
      description={customer.name}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="status-form" variant={status === "BLOCKED" ? "danger" : "primary"} loading={form.formState.isSubmitting}>
            {t("common.confirm")}
          </Button>
        </>
      }
    >
      <form id="status-form" onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
        {formError ? (
          <p className="rounded-md border border-bad-100 bg-bad-50 px-3 py-2 text-sm text-bad-700" role="alert">
            {formError}
          </p>
        ) : null}
        <Textarea label={t("customers.reason")} required={reasonRequired} hint={reasonRequired ? t("customers.reasonHint") : undefined} error={form.formState.errors.reason ? t("common.required") : undefined} {...form.register("reason")} />
      </form>
    </Modal>
  );
}

// --- Contacts ---------------------------------------------------------------

const contactSchema = z.object({ name: z.string().trim().min(2).max(120), role: z.string().trim().max(80), phone: z.string().trim().max(24), email: z.string().trim().max(160), isPrimary: z.boolean() });
type ContactValues = z.infer<typeof contactSchema>;

function ContactsTab({ customerId, rows, loading, onChanged }: { customerId: string; rows: CustomerContact[]; loading: boolean; onChanged: () => void }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const [modal, setModal] = useState<CustomerContact | "new" | null>(null);
  const [removing, setRemoving] = useState<CustomerContact | null>(null);
  const remove = useMutation({
    mutationFn: (contact: CustomerContact) => api(`/clients/${customerId}/contacts/${contact.id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success(t("customers.contactRemoved"));
      setRemoving(null);
      onChanged();
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });
  const editable = can("customers.update");
  return (
    <>
      {editable ? (
        <div className="mb-4 flex justify-end">
          <Button size="sm" icon={<Plus className="size-4" aria-hidden />} onClick={() => setModal("new")}>
            {t("customers.newContact")}
          </Button>
        </div>
      ) : null}
      {loading ? (
        <TableSkeleton />
      ) : rows.length === 0 ? (
        <EmptyState title={t("customers.noContacts")} description={t("customers.noContactsHint")} />
      ) : (
        <TableShell>
          <thead>
            <tr>
              <Th>{t("common.name")}</Th>
              <Th>{t("customers.contactRole")}</Th>
              <Th>{t("common.phone")}</Th>
              <Th>{t("auth.email")}</Th>
              <Th align="end">{t("common.actions")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <Tr key={c.id} onClick={editable ? () => setModal(c) : undefined}>
                <Td>
                  <span className="text-ink-900 font-semibold">{c.name}</span>
                  {c.isPrimary ? <Badge tone="info" className="ms-2">{t("customers.primary")}</Badge> : null}
                </Td>
                <Td>{c.role ?? "—"}</Td>
                <Td className="tabular">{c.phone ?? "—"}</Td>
                <Td>{c.email ?? "—"}</Td>
                <Td align="end">
                  {editable ? (
                    <span onClick={(e) => e.stopPropagation()}>
                      <IconButton label={t("common.delete")} icon={<Trash2 className="size-4" aria-hidden />} onClick={() => setRemoving(c)} />
                    </span>
                  ) : null}
                </Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {modal ? (
        <ContactModal
          customerId={customerId}
          contact={modal === "new" ? null : modal}
          onClose={() => setModal(null)}
          onSaved={() => {
            setModal(null);
            onChanged();
          }}
        />
      ) : null}
      <ConfirmDialog open={removing !== null} title={t("customers.removeContact")} message={t("customers.removeContactConfirm", { name: removing?.name })} destructive loading={remove.isPending} onCancel={() => setRemoving(null)} onConfirm={() => removing && remove.mutate(removing)} />
    </>
  );
}

function ContactModal({ customerId, contact, onClose, onSaved }: { customerId: string; contact: CustomerContact | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<ContactValues>({
    resolver: zodResolver(contactSchema),
    defaultValues: contact ? { name: contact.name, role: contact.role ?? "", phone: contact.phone ?? "", email: contact.email ?? "", isPrimary: contact.isPrimary } : { name: "", role: "", phone: "", email: "", isPrimary: false },
  });
  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      const body = emptyToNull(values);
      if (contact) await api(`/clients/${customerId}/contacts/${contact.id}`, { method: "PATCH", body });
      else await api(`/clients/${customerId}/contacts`, { method: "POST", body });
      toast.success(t("customers.contactSaved"));
      onSaved();
    } catch (error) {
      setFormError(apiErrorMessage(error, t));
    }
  });
  const errors = form.formState.errors;
  return (
    <Modal
      open
      title={contact ? t("customers.editContact") : t("customers.newContact")}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="contact-form" loading={form.formState.isSubmitting}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <form id="contact-form" onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2" noValidate>
        {formError ? (
          <p className="rounded-md border border-bad-100 bg-bad-50 px-3 py-2 text-sm text-bad-700 sm:col-span-2" role="alert">
            {formError}
          </p>
        ) : null}
        <Input label={t("common.name")} required error={errors.name ? t("common.required") : undefined} {...form.register("name")} />
        <Input label={t("customers.contactRole")} {...form.register("role")} />
        <Input label={t("common.phone")} {...form.register("phone")} />
        <Input label={t("auth.email")} type="email" {...form.register("email")} />
        <div className="sm:col-span-2">
          <Checkbox label={t("customers.primaryContact")} {...form.register("isPrimary")} />
        </div>
      </form>
    </Modal>
  );
}

// --- Adresses de livraison --------------------------------------------------

/** Ventes, retours, règlements et (si l'utilisateur les voit) ordonnances du client. */
function HistoryTab({ id }: { id: string }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const currency = user?.tenantCurrency ?? "XAF";
  const history = useQuery({ queryKey: ["customers", id, "history"], queryFn: () => api<CustomerHistory>(`/clients/${id}/historique`) });
  const data = history.data;
  if (!data) return <TableSkeleton rows={4} columns={4} />;
  const section = (title: string, rows: Array<{ id: string; number: string; status: string; date: string; amount: string | null; caption: string; to?: string }>, emptyHint: string) => (
    <div className="card overflow-hidden">
      <h3 className="text-ink-700 border-ink-100 border-b px-4 py-2.5 text-[11px] font-bold tracking-wider uppercase">{title}</h3>
      {rows.length === 0 ? (
        <p className="text-ink-500 px-4 py-6 text-center text-sm">{emptyHint}</p>
      ) : (
        <table className="w-full text-sm">
          <tbody>
            {rows.map((row) => (
              <Tr key={row.id} onClick={row.to ? () => navigate(row.to!) : undefined}>
                <Td>
                  <p className="text-ink-900 font-semibold">{row.number}</p>
                  <p className="text-ink-500 text-xs">{row.caption}</p>
                </Td>
                <Td className="tabular text-xs">{formatDate(row.date)}</Td>
                <Td align="end" className="tabular font-semibold">{row.amount !== null ? formatMoney(row.amount, currency) : null}</Td>
                <Td align="end"><StatusBadge status={row.status} /></Td>
              </Tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {section(
        t("customers.history.sales"),
        data.sales.map((sale) => ({
          id: sale.id, number: sale.invoiceNumber ?? sale.number, status: sale.paymentStatus, date: sale.date, amount: sale.total,
          caption: `${sale.branchName} · ${t("customers.history.lines", { count: sale.lines })}${Number(sale.balance) > 0 ? ` · ${t("customers.history.balance")} ${formatMoney(sale.balance, currency)}` : ""}`,
          to: `/ventes?id=${sale.id}`,
        })),
        t("customers.history.noSales"),
      )}
      {section(t("customers.history.returns"), data.returns.map((r) => ({ id: r.id, number: r.number, status: r.status, date: r.date, amount: r.totalValue, caption: r.reason, to: `/retours?id=${r.id}` })), t("customers.history.noReturns"))}
      {section(t("customers.history.payments"), data.payments.map((p) => ({ id: p.id, number: p.receiptNumber ?? p.number, status: p.status, date: p.date, amount: p.amount, caption: p.method, to: `/finance/paiements?id=${p.id}` })), t("customers.history.noPayments"))}
      {section(t("customers.history.prescriptions"), data.prescriptions.map((p) => ({ id: p.id, number: p.number, status: p.status, date: p.date, amount: null, caption: `${p.doctorName ?? "—"} · ${t("customers.history.lines", { count: p.lines })}`, to: `/ordonnances?id=${p.id}` })), t("customers.history.noPrescriptions"))}
    </div>
  );
}
