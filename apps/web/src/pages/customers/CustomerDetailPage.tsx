import { zodResolver } from "@hookform/resolvers/zod";
import { passwordSchema } from "@medpharma/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, Ban, CircleCheck, KeyRound, Pencil, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { z } from "zod";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { Button, IconButton } from "@/components/ui/Button";
import { Detail, StatCard, StatCardSkeleton, TableSkeleton } from "@/components/ui/Cards";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/Field";
import { ConfirmDialog, Modal } from "@/components/ui/Modal";
import { PageHeader, PageTabs, TabPanel } from "@/components/ui/PageHeader";
import { EmptyState, TableShell, Td, Th, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatDateTime, formatMoney, formatPercent } from "@/utils/format";
import type { CustomerAddress, CustomerBalance, CustomerContact, CustomerRow, PortalUser } from "./types";

type Tab = "profile" | "contacts" | "addresses" | "history" | "portal";

const emptyToNull = (values: Record<string, unknown>) => Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v === "" ? null : v]));

export function CustomerDetailPage() {
  const { t } = useTranslation();
  const { id = "" } = useParams<{ id: string }>();
  const { can } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>("profile");
  const [statusTarget, setStatusTarget] = useState<string | null>(null);
  const [archiving, setArchiving] = useState(false);

  const customer = useQuery({ queryKey: ["customers", id], queryFn: () => api<CustomerRow>(`/clients/${id}`) });
  const balance = useQuery({ queryKey: ["customers", id, "balance"], queryFn: () => api<CustomerBalance>(`/clients/${id}/solde`) });
  const contacts = useQuery({ queryKey: ["customers", id, "contacts"], queryFn: () => api<CustomerContact[]>(`/clients/${id}/contacts`) });
  const addresses = useQuery({ queryKey: ["customers", id, "addresses"], queryFn: () => api<CustomerAddress[]>(`/clients/${id}/adresses`) });
  const portalUsers = useQuery({ queryKey: ["customers", id, "portal"], queryFn: () => api<PortalUser[]>(`/clients/${id}/utilisateur-portail`) });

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
  const currency = data?.currency ?? "XAF";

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
                    can("customers.approve") ? (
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

      <PageTabs
        value={tab}
        onChange={setTab}
        label={t("customers.title")}
        options={[
          { value: "profile", label: t("customers.tabs.profile") },
          { value: "contacts", label: t("customers.tabs.contacts"), count: contacts.data?.length },
          { value: "addresses", label: t("customers.tabs.addresses"), count: addresses.data?.length },
          { value: "history", label: t("customers.tabs.history") },
          { value: "portal", label: t("customers.tabs.portal"), count: portalUsers.data?.length },
        ]}
      />
      <TabPanel className="p-5">
        {!data ? (
          <TableSkeleton rows={4} columns={2} />
        ) : tab === "profile" ? (
          <ProfileTab customer={data} />
        ) : tab === "contacts" ? (
          <ContactsTab customerId={id} rows={contacts.data ?? []} loading={contacts.isLoading} onChanged={invalidate} />
        ) : tab === "addresses" ? (
          <AddressesTab customerId={id} rows={addresses.data ?? []} loading={addresses.isLoading} onChanged={invalidate} />
        ) : tab === "history" ? (
          <HistoryTab id={id} />
        ) : (
          <PortalTab customerId={id} rows={portalUsers.data ?? []} loading={portalUsers.isLoading} onChanged={invalidate} />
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
  const licenseExpired = customer.licenseExpiresAt ? new Date(customer.licenseExpiresAt) < new Date() : false;
  return (
    <div className="grid gap-8 lg:grid-cols-2">
      <dl className="grid gap-4 sm:grid-cols-2">
        <Detail label={t("common.status")}>
          <StatusBadge status={customer.status} />
        </Detail>
        <Detail label={t("customers.type")}>{t(`customers.types.${customer.customerType}`, { defaultValue: customer.customerType })}</Detail>
        <Detail label={t("customers.legalName")}>{customer.legalName}</Detail>
        <Detail label={t("customers.contact")}>{customer.contactName}</Detail>
        <Detail label={t("common.phone")}>{customer.phone}</Detail>
        <Detail label={t("auth.email")}>{customer.email}</Detail>
        <Detail label={t("common.address")} className="sm:col-span-2">
          {[customer.address, customer.city, customer.country].filter(Boolean).join(", ") || null}
        </Detail>
        <Detail label={t("customers.salesRep")}>{customer.salesRep?.fullName}</Detail>
        <Detail label={t("customers.createdAt")}>{formatDateTime(customer.createdAt)}</Detail>
      </dl>
      <dl className="grid gap-4 sm:grid-cols-2">
        <Detail label={t("customers.taxNumber")}>{customer.taxNumber}</Detail>
        <Detail label={t("customers.registrationNumber")}>{customer.registrationNumber}</Detail>
        <Detail label={t("customers.licenseNumber")}>{customer.licenseNumber}</Detail>
        <Detail label={t("customers.licenseExpiresAt")}>
          {customer.licenseExpiresAt ? (
            <span className="flex items-center gap-2">
              {formatDate(customer.licenseExpiresAt)}
              {licenseExpired ? <Badge tone="danger">{t("status.EXPIRED")}</Badge> : null}
            </span>
          ) : null}
        </Detail>
        <Detail label={t("customers.paymentTermDays")}>{customer.allowCredit ? t("customers.termsDays", { count: customer.paymentTermDays }) : t("customers.cashOnly")}</Detail>
        <Detail label={t("customers.discountPercent")}>{formatPercent(customer.discountPercent)}</Detail>
        <Detail label={t("customers.currency")}>{customer.currency}</Detail>
        <Detail label={t("customers.allowCredit")}>{customer.allowCredit ? t("customers.yes") : t("customers.no")}</Detail>
        <Detail label={t("customers.notes")} className="sm:col-span-2">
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

const addressSchema = z.object({
  label: z.string().trim().min(1).max(80),
  address: z.string().trim().min(1).max(400),
  city: z.string().trim().max(80),
  country: z.string().trim().max(80),
  phone: z.string().trim().max(24),
  contactName: z.string().trim().max(120),
  latitude: z.string().trim(),
  longitude: z.string().trim(),
  isDefault: z.boolean(),
});
type AddressValues = z.infer<typeof addressSchema>;

function AddressesTab({ customerId, rows, loading, onChanged }: { customerId: string; rows: CustomerAddress[]; loading: boolean; onChanged: () => void }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const [modal, setModal] = useState<CustomerAddress | "new" | null>(null);
  const [removing, setRemoving] = useState<CustomerAddress | null>(null);
  const remove = useMutation({
    mutationFn: (address: CustomerAddress) => api(`/clients/${customerId}/adresses/${address.id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success(t("customers.addressRemoved"));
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
            {t("customers.newAddress")}
          </Button>
        </div>
      ) : null}
      {loading ? (
        <TableSkeleton />
      ) : rows.length === 0 ? (
        <EmptyState title={t("customers.noAddresses")} description={t("customers.noAddressesHint")} />
      ) : (
        <TableShell>
          <thead>
            <tr>
              <Th>{t("customers.addressLabel")}</Th>
              <Th>{t("common.address")}</Th>
              <Th>{t("common.city")}</Th>
              <Th>{t("customers.contact")}</Th>
              <Th>{t("customers.coordinates")}</Th>
              <Th align="end">{t("common.actions")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((a) => (
              <Tr key={a.id} onClick={editable ? () => setModal(a) : undefined}>
                <Td>
                  <span className="text-ink-900 font-semibold">{a.label}</span>
                  {a.isDefault ? <Badge tone="info" className="ms-2">{t("customers.defaultAddress")}</Badge> : null}
                </Td>
                <Td>{a.address}</Td>
                <Td>{[a.city, a.country].filter(Boolean).join(", ") || "—"}</Td>
                <Td>
                  {a.contactName ?? "—"}
                  {a.phone ? <span className="text-ink-500 block text-xs">{a.phone}</span> : null}
                </Td>
                <Td className="tabular text-xs">{a.latitude && a.longitude ? `${a.latitude}, ${a.longitude}` : "—"}</Td>
                <Td align="end">
                  {editable ? (
                    <span onClick={(e) => e.stopPropagation()}>
                      <IconButton label={t("common.delete")} icon={<Trash2 className="size-4" aria-hidden />} onClick={() => setRemoving(a)} />
                    </span>
                  ) : null}
                </Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {modal ? (
        <AddressModal
          customerId={customerId}
          address={modal === "new" ? null : modal}
          onClose={() => setModal(null)}
          onSaved={() => {
            setModal(null);
            onChanged();
          }}
        />
      ) : null}
      <ConfirmDialog open={removing !== null} title={t("customers.removeAddress")} message={t("customers.removeAddressConfirm", { name: removing?.label })} destructive loading={remove.isPending} onCancel={() => setRemoving(null)} onConfirm={() => removing && remove.mutate(removing)} />
    </>
  );
}

function AddressModal({ customerId, address, onClose, onSaved }: { customerId: string; address: CustomerAddress | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<AddressValues>({
    resolver: zodResolver(addressSchema),
    defaultValues: address
      ? { label: address.label, address: address.address, city: address.city ?? "", country: address.country ?? "", phone: address.phone ?? "", contactName: address.contactName ?? "", latitude: address.latitude ?? "", longitude: address.longitude ?? "", isDefault: address.isDefault }
      : { label: "", address: "", city: "", country: "", phone: "", contactName: "", latitude: "", longitude: "", isDefault: false },
  });
  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      const body = { ...emptyToNull(values), latitude: values.latitude ? Number(values.latitude) : null, longitude: values.longitude ? Number(values.longitude) : null };
      if (address) await api(`/clients/${customerId}/adresses/${address.id}`, { method: "PATCH", body });
      else await api(`/clients/${customerId}/adresses`, { method: "POST", body });
      toast.success(t("customers.addressSaved"));
      onSaved();
    } catch (error) {
      setFormError(apiErrorMessage(error, t));
    }
  });
  const errors = form.formState.errors;
  return (
    <Modal
      open
      title={address ? t("customers.editAddress") : t("customers.newAddress")}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="address-form" loading={form.formState.isSubmitting}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <form id="address-form" onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2" noValidate>
        {formError ? (
          <p className="rounded-md border border-bad-100 bg-bad-50 px-3 py-2 text-sm text-bad-700 sm:col-span-2" role="alert">
            {formError}
          </p>
        ) : null}
        <Input label={t("customers.addressLabel")} required hint={t("customers.addressLabelHint")} error={errors.label ? t("common.required") : undefined} {...form.register("label")} />
        <Input label={t("customers.contact")} {...form.register("contactName")} />
        <Input label={t("common.address")} required wrapperClassName="sm:col-span-2" error={errors.address ? t("common.required") : undefined} {...form.register("address")} />
        <Input label={t("common.city")} {...form.register("city")} />
        <Input label={t("common.country")} {...form.register("country")} />
        <Input label={t("common.phone")} {...form.register("phone")} />
        <div className="grid grid-cols-2 gap-3">
          <Input label={t("customers.latitude")} inputMode="decimal" {...form.register("latitude")} />
          <Input label={t("customers.longitude")} inputMode="decimal" {...form.register("longitude")} />
        </div>
        <div className="sm:col-span-2">
          <Checkbox label={t("customers.defaultAddress")} description={t("customers.defaultAddressHint")} {...form.register("isDefault")} />
        </div>
      </form>
    </Modal>
  );
}

// --- Historique -------------------------------------------------------------

interface CustomerHistory {
  orders: Array<{ id: string; number: string; status: string; date: string; paymentMode: string; total: string; warehouseName: string }>;
  invoices: Array<{ id: string; number: string; status: string; issueDate: string; dueDate: string; paymentMode: string; total: string; balance: string }>;
  creditNotes: Array<{ id: string; number: string; status: string; issueDate: string; total: string; amountApplied: string; reason: string }>;
  returns: Array<{ id: string; number: string; status: string; date: string; totalValue: string; reason: string }>;
  payments: unknown[];
}

/** Commandes, factures, avoirs et retours du client ; chaque ligne ouvre la fiche du module ventes. */
function HistoryTab({ id }: { id: string }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const currency = user?.companyCurrency ?? "XAF";
  const history = useQuery({ queryKey: ["customers", id, "history"], queryFn: () => api<CustomerHistory>(`/clients/${id}/historique`) });
  const data = history.data;
  if (!data) return <TableSkeleton rows={4} columns={4} />;
  const section = (title: string, rows: Array<{ id: string; number: string; status: string; date: string; amount: string; caption: string; to: string }>, emptyHint: string) => (
    <div className="card overflow-hidden">
      <h3 className="text-ink-700 border-ink-100 border-b px-4 py-2.5 text-[11px] font-bold tracking-wider uppercase">{title}</h3>
      {rows.length === 0 ? (
        <p className="text-ink-500 px-4 py-6 text-center text-sm">{emptyHint}</p>
      ) : (
        <table className="w-full text-sm">
          <tbody>
            {rows.map((row) => (
              <Tr key={row.id} onClick={() => navigate(row.to)}>
                <Td>
                  <p className="text-ink-900 font-semibold">{row.number}</p>
                  <p className="text-ink-500 text-xs">{row.caption}</p>
                </Td>
                <Td className="tabular text-xs">{formatDate(row.date)}</Td>
                <Td align="end" className="tabular font-semibold">{formatMoney(row.amount, currency)}</Td>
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
      {section(t("customers.history.orders"), data.orders.map((o) => ({ id: o.id, number: o.number, status: o.status, date: o.date, amount: o.total, caption: `${o.warehouseName} · ${t(`sales.paymentModes.${o.paymentMode}`)}`, to: `/ventes/commandes?id=${o.id}` })), t("customers.history.noOrders"))}
      {section(t("customers.history.invoices"), data.invoices.map((i) => ({ id: i.id, number: i.number, status: i.status, date: i.issueDate, amount: i.total, caption: `${t("customers.history.balance")} ${formatMoney(i.balance, currency)} · ${t("customers.history.due")} ${formatDate(i.dueDate)}`, to: `/ventes/factures?id=${i.id}` })), t("customers.history.noInvoices"))}
      {section(t("customers.history.creditNotes"), data.creditNotes.map((c) => ({ id: c.id, number: c.number, status: c.status, date: c.issueDate, amount: c.total, caption: c.reason, to: `/ventes/avoirs?id=${c.id}` })), t("customers.history.noCreditNotes"))}
      {section(t("customers.history.returns"), data.returns.map((r) => ({ id: r.id, number: r.number, status: r.status, date: r.date, amount: r.totalValue, caption: r.reason, to: `/ventes/retours?id=${r.id}` })), t("customers.history.noReturns"))}
      <div className="card lg:col-span-2">
        <EmptyState title={t("customers.history.payments")} description={t("customers.history.financePending")} />
      </div>
    </div>
  );
}

// --- Portail client ---------------------------------------------------------

const portalSchema = z.object({ fullName: z.string().trim().min(2).max(120), email: z.email(), phone: z.string().trim().max(24), password: passwordSchema, language: z.enum(["fr", "ar"]) });
type PortalValues = z.infer<typeof portalSchema>;

function PortalTab({ customerId, rows, loading, onChanged }: { customerId: string; rows: PortalUser[]; loading: boolean; onChanged: () => void }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const [creating, setCreating] = useState(false);
  return (
    <>
      <p className="text-ink-500 mb-4 text-sm">{t("customers.portalHint")}</p>
      {can("customers.approve") ? (
        <div className="mb-4 flex justify-end">
          <Button size="sm" icon={<KeyRound className="size-4" aria-hidden />} onClick={() => setCreating(true)}>
            {t("customers.newPortalUser")}
          </Button>
        </div>
      ) : null}
      {loading ? (
        <TableSkeleton />
      ) : rows.length === 0 ? (
        <EmptyState icon={<ShieldCheck className="size-6" aria-hidden />} title={t("customers.noPortalUsers")} description={t("customers.noPortalUsersHint")} />
      ) : (
        <TableShell>
          <thead>
            <tr>
              <Th>{t("common.name")}</Th>
              <Th>{t("common.status")}</Th>
              <Th>{t("customers.lastLogin")}</Th>
              <Th>{t("customers.createdAt")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((u) => (
              <Tr key={u.id}>
                <Td>
                  <p className="text-ink-900 font-semibold">{u.fullName}</p>
                  <p className="text-ink-500 text-xs">{u.email}</p>
                </Td>
                <Td>
                  <span className="flex flex-wrap gap-1">
                    <StatusBadge status={u.status} />
                    {u.mustChangePassword ? <StatusBadge status="PENDING" label={t("customers.mustChangePassword")} /> : null}
                  </span>
                </Td>
                <Td className="tabular text-xs">{u.lastLoginAt ? formatDateTime(u.lastLoginAt) : "—"}</Td>
                <Td className="tabular text-xs">{formatDateTime(u.createdAt)}</Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {creating ? (
        <PortalUserModal
          customerId={customerId}
          onClose={() => setCreating(false)}
          onSaved={() => {
            setCreating(false);
            onChanged();
          }}
        />
      ) : null}
    </>
  );
}

function PortalUserModal({ customerId, onClose, onSaved }: { customerId: string; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<PortalValues>({ resolver: zodResolver(portalSchema), defaultValues: { fullName: "", email: "", phone: "", password: "", language: "fr" } });
  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      await api(`/clients/${customerId}/utilisateur-portail`, { method: "POST", body: { ...values, phone: values.phone || null } });
      toast.success(t("customers.portalUserCreated"));
      onSaved();
    } catch (error) {
      setFormError(apiErrorMessage(error, t));
    }
  });
  const errors = form.formState.errors;
  return (
    <Modal
      open
      title={t("customers.newPortalUser")}
      description={t("customers.newPortalUserHint")}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="portal-form" loading={form.formState.isSubmitting}>
            {t("common.create")}
          </Button>
        </>
      }
    >
      <form id="portal-form" onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2" noValidate>
        {formError ? (
          <p className="rounded-md border border-bad-100 bg-bad-50 px-3 py-2 text-sm text-bad-700 sm:col-span-2" role="alert">
            {formError}
          </p>
        ) : null}
        <Input label={t("common.name")} required error={errors.fullName ? t("common.required") : undefined} {...form.register("fullName")} />
        <Input label={t("auth.email")} type="email" required error={errors.email ? t("common.invalidEmail") : undefined} {...form.register("email")} />
        <Input label={t("common.phone")} {...form.register("phone")} />
        <Select label={t("common.language")} {...form.register("language")}>
          <option value="fr">Français</option>
          <option value="ar">العربية</option>
        </Select>
        <Input label={t("customers.temporaryPassword")} type="password" autoComplete="new-password" required hint={t("auth.passwordPolicy")} error={errors.password ? t("auth.passwordPolicy") : undefined} wrapperClassName="sm:col-span-2" {...form.register("password")} />
      </form>
    </Modal>
  );
}
