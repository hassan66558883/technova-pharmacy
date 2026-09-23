import { SUPPLIER_DOCUMENT_TYPES, supplierContactSchema, supplierDocumentSchema } from "@medpharma/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArchiveX, Ban, CircleCheck, ExternalLink, Pencil, Plus, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { Button, IconButton } from "@/components/ui/Button";
import { Detail, SectionCard, TableSkeleton } from "@/components/ui/Cards";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/Field";
import { ConfirmDialog, Modal } from "@/components/ui/Modal";
import { PageHeader, PageTabs, TabPanel } from "@/components/ui/PageHeader";
import { EmptyState, TableShell, Td, Th, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { api, apiUpload } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatMoney, formatQuantity } from "@/utils/format";
import { RatingStars } from "./RatingStars";
import type { SupplierContact, SupplierDetail, SupplierDocument, SupplierHistory } from "./types";

type Tab = "profile" | "contacts" | "documents" | "history";

export function SupplierDetailPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { id = "" } = useParams<{ id: string }>();
  const [tab, setTab] = useState<Tab>("profile");
  const [contactModal, setContactModal] = useState<SupplierContact | "new" | null>(null);
  const [contactToDelete, setContactToDelete] = useState<SupplierContact | null>(null);
  const [documentModal, setDocumentModal] = useState(false);
  const [documentToDelete, setDocumentToDelete] = useState<SupplierDocument | null>(null);
  const [statusTarget, setStatusTarget] = useState<string | null>(null);
  const [statusReason, setStatusReason] = useState("");
  const [archiving, setArchiving] = useState(false);

  const supplier = useQuery({ queryKey: ["supplier", id], queryFn: () => api<SupplierDetail>(`/fournisseurs/${id}`) });
  const history = useQuery({ queryKey: ["supplier", id, "history"], queryFn: () => api<SupplierHistory>(`/fournisseurs/${id}/historique`), enabled: tab === "history" });
  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["supplier", id] });
    void queryClient.invalidateQueries({ queryKey: ["suppliers"] });
  };
  const editable = can("suppliers.update");

  const setStatus = useMutation({
    mutationFn: (input: { status: string; reason?: string }) => api(`/fournisseurs/${id}/statut`, { method: "POST", body: input }),
    onSuccess: () => {
      toast.success(t("suppliers.statusUpdated"));
      setStatusTarget(null);
      setStatusReason("");
      invalidate();
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });
  const archive = useMutation({
    mutationFn: () => api(`/fournisseurs/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success(t("suppliers.archived"));
      void queryClient.invalidateQueries({ queryKey: ["suppliers"] });
      navigate("/fournisseurs");
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });
  const deleteContact = useMutation({
    mutationFn: (contactId: string) => api(`/fournisseurs/${id}/contacts/${contactId}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success(t("suppliers.contactDeleted"));
      setContactToDelete(null);
      invalidate();
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });
  const deleteDocument = useMutation({
    mutationFn: (documentId: string) => api(`/fournisseurs/${id}/documents/${documentId}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success(t("suppliers.documentDeleted"));
      setDocumentToDelete(null);
      invalidate();
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });

  if (supplier.isLoading || !supplier.data) {
    return (
      <>
        <PageHeader title={t("suppliers.title")} trail={t("suppliers.sheet")} />
        <TableSkeleton rows={6} columns={2} />
      </>
    );
  }
  const s = supplier.data;
  const unblocking = s.status === "BLOCKED" && statusTarget === "ACTIVE";
  const expiredCount = s.documents.filter((d) => d.expired).length;

  return (
    <>
      <PageHeader
        title={s.name}
        subtitle={`${s.code}${s.legalName ? ` · ${s.legalName}` : ""}`}
        trail={s.name}
        actions={
          <>
            <StatusBadge status={s.status} />
            {editable ? (
              <>
                <Button variant="secondary" icon={<Pencil className="size-4" aria-hidden />} onClick={() => navigate(`/fournisseurs/${id}/modifier`)}>
                  {t("common.edit")}
                </Button>
                {s.status !== "ACTIVE" ? (
                  <Button variant="secondary" icon={<CircleCheck className="size-4" aria-hidden />} onClick={() => setStatusTarget("ACTIVE")}>
                    {t("suppliers.activate")}
                  </Button>
                ) : null}
                {s.status === "ACTIVE" ? (
                  <Button variant="secondary" icon={<Ban className="size-4" aria-hidden />} onClick={() => setStatusTarget("INACTIVE")}>
                    {t("suppliers.deactivate")}
                  </Button>
                ) : null}
                {s.status !== "BLOCKED" ? (
                  <Button variant="danger" icon={<Ban className="size-4" aria-hidden />} onClick={() => setStatusTarget("BLOCKED")}>
                    {t("suppliers.block")}
                  </Button>
                ) : null}
              </>
            ) : null}
            {can("suppliers.delete") ? (
              <Button variant="danger" icon={<ArchiveX className="size-4" aria-hidden />} onClick={() => setArchiving(true)}>
                {t("suppliers.archive")}
              </Button>
            ) : null}
          </>
        }
      />

      <PageTabs
        value={tab}
        onChange={setTab}
        label={t("suppliers.title")}
        options={[
          { value: "profile", label: t("suppliers.sheet") },
          { value: "contacts", label: t("suppliers.contacts"), count: s.contacts.length },
          { value: "documents", label: t("suppliers.documents"), count: s.documents.length },
          { value: "history", label: t("suppliers.history") },
        ]}
      />
      <TabPanel className="p-5">
        {tab === "profile" ? <ProfileTab supplier={s} /> : null}

        {tab === "contacts" ? (
          <SectionCard
            title={t("suppliers.contacts")}
            actions={editable ? <Button size="sm" icon={<Plus className="size-4" aria-hidden />} onClick={() => setContactModal("new")}>{t("suppliers.newContact")}</Button> : null}
          >
            {s.contacts.length === 0 ? (
              <EmptyState title={t("suppliers.noContacts")} description={t("suppliers.noContactsHint")} />
            ) : (
              <TableShell>
                <thead>
                  <tr>
                    <Th>{t("common.name")}</Th>
                    <Th>{t("suppliers.contactRole")}</Th>
                    <Th>{t("common.phone")}</Th>
                    <Th>{t("auth.email")}</Th>
                    {editable ? <Th align="end">{t("common.actions")}</Th> : null}
                  </tr>
                </thead>
                <tbody>
                  {s.contacts.map((c) => (
                    <Tr key={c.id}>
                      <Td>
                        <span className="flex items-center gap-2">
                          <span className="text-ink-900 font-semibold">{c.name}</span>
                          {c.isPrimary ? <Badge tone="info">{t("suppliers.primary")}</Badge> : null}
                        </span>
                      </Td>
                      <Td>{c.role ?? "—"}</Td>
                      <Td className="tabular">{c.phone ?? "—"}</Td>
                      <Td>{c.email ?? "—"}</Td>
                      {editable ? (
                        <Td align="end">
                          <span className="flex justify-end gap-1">
                            <IconButton label={t("common.edit")} icon={<Pencil className="size-4" aria-hidden />} onClick={() => setContactModal(c)} />
                            <IconButton label={t("common.delete")} icon={<Trash2 className="size-4" aria-hidden />} onClick={() => setContactToDelete(c)} />
                          </span>
                        </Td>
                      ) : null}
                    </Tr>
                  ))}
                </tbody>
              </TableShell>
            )}
          </SectionCard>
        ) : null}

        {tab === "documents" ? (
          <SectionCard
            title={t("suppliers.documents")}
            subtitle={expiredCount > 0 ? t("suppliers.expiredCount", { count: expiredCount }) : undefined}
            actions={editable ? <Button size="sm" icon={<Plus className="size-4" aria-hidden />} onClick={() => setDocumentModal(true)}>{t("suppliers.newDocument")}</Button> : null}
          >
            {s.documents.length === 0 ? (
              <EmptyState title={t("suppliers.noDocuments")} description={t("suppliers.noDocumentsHint")} />
            ) : (
              <TableShell>
                <thead>
                  <tr>
                    <Th>{t("suppliers.documentType")}</Th>
                    <Th>{t("suppliers.documentTitle")}</Th>
                    <Th>{t("suppliers.reference")}</Th>
                    <Th>{t("suppliers.issuedAt")}</Th>
                    <Th>{t("suppliers.expiresAt")}</Th>
                    <Th>{t("suppliers.file")}</Th>
                    {editable ? <Th align="end">{t("common.actions")}</Th> : null}
                  </tr>
                </thead>
                <tbody>
                  {s.documents.map((d) => (
                    <Tr key={d.id}>
                      <Td>{t(`suppliers.documentTypes.${d.type}`)}</Td>
                      <Td>
                        <p className="text-ink-900 font-semibold">{d.title}</p>
                        {d.notes ? <p className="text-ink-500 text-xs">{d.notes}</p> : null}
                      </Td>
                      <Td>{d.reference ?? "—"}</Td>
                      <Td className="tabular">{formatDate(d.issuedAt)}</Td>
                      <Td>
                        <span className="flex items-center gap-2">
                          <span className="tabular">{formatDate(d.expiresAt)}</span>
                          {d.expired ? <StatusBadge status="EXPIRED" /> : d.expiringSoon ? <StatusBadge status="EXPIRING" /> : null}
                        </span>
                      </Td>
                      <Td>
                        {d.fileUrl ? (
                          <a href={d.fileUrl} target="_blank" rel="noreferrer" className="text-brand-600 inline-flex items-center gap-1 text-sm font-semibold hover:underline">
                            <ExternalLink className="size-3.5" aria-hidden />
                            {t("common.open")}
                          </a>
                        ) : (
                          "—"
                        )}
                      </Td>
                      {editable ? (
                        <Td align="end">
                          <IconButton label={t("common.delete")} icon={<Trash2 className="size-4" aria-hidden />} onClick={() => setDocumentToDelete(d)} />
                        </Td>
                      ) : null}
                    </Tr>
                  ))}
                </tbody>
              </TableShell>
            )}
          </SectionCard>
        ) : null}

        {tab === "history" ? <HistoryTab data={history.data} loading={history.isLoading} currency={s.currency} /> : null}
      </TabPanel>

      {contactModal ? <ContactModal supplierId={id} contact={contactModal === "new" ? undefined : contactModal} onClose={() => setContactModal(null)} onSaved={() => { setContactModal(null); invalidate(); }} /> : null}
      {documentModal ? <DocumentModal supplierId={id} onClose={() => setDocumentModal(false)} onSaved={() => { setDocumentModal(false); invalidate(); }} /> : null}

      <ConfirmDialog
        open={contactToDelete !== null}
        title={t("suppliers.deleteContact")}
        message={t("suppliers.deleteContactConfirm", { name: contactToDelete?.name })}
        destructive
        loading={deleteContact.isPending}
        onCancel={() => setContactToDelete(null)}
        onConfirm={() => contactToDelete && deleteContact.mutate(contactToDelete.id)}
      />
      <ConfirmDialog
        open={documentToDelete !== null}
        title={t("suppliers.deleteDocument")}
        message={t("suppliers.deleteDocumentConfirm", { title: documentToDelete?.title })}
        destructive
        loading={deleteDocument.isPending}
        onCancel={() => setDocumentToDelete(null)}
        onConfirm={() => documentToDelete && deleteDocument.mutate(documentToDelete.id)}
      />
      <ConfirmDialog
        open={statusTarget !== null}
        title={statusTarget === "BLOCKED" ? t("suppliers.block") : statusTarget === "INACTIVE" ? t("suppliers.deactivate") : t("suppliers.activate")}
        message={t("suppliers.statusConfirm", { name: s.name, status: statusTarget ? t(`status.${statusTarget}`) : "" })}
        destructive={statusTarget === "BLOCKED"}
        loading={setStatus.isPending}
        onCancel={() => {
          setStatusTarget(null);
          setStatusReason("");
        }}
        onConfirm={() => {
          if (unblocking && !statusReason.trim()) return;
          if (statusTarget) setStatus.mutate({ status: statusTarget, reason: statusReason.trim() || undefined });
        }}
      >
        <Textarea
          label={t("suppliers.statusReason")}
          required={unblocking}
          hint={unblocking ? t("suppliers.unblockReasonHint") : undefined}
          value={statusReason}
          onChange={(e) => setStatusReason(e.target.value)}
        />
      </ConfirmDialog>
      <ConfirmDialog
        open={archiving}
        title={t("suppliers.archive")}
        message={t("suppliers.archiveConfirm", { name: s.name })}
        destructive
        loading={archive.isPending}
        onCancel={() => setArchiving(false)}
        onConfirm={() => archive.mutate()}
      />
    </>
  );
}

function ProfileTab({ supplier: s }: { supplier: SupplierDetail }) {
  const { t } = useTranslation();
  const block = (title: string, children: React.ReactNode) => (
    <section>
      <h3 className="text-ink-500 mb-3 text-[11px] font-bold tracking-wider uppercase">{title}</h3>
      <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{children}</dl>
    </section>
  );
  return (
    <div className="flex flex-col gap-6">
      {block(
        t("suppliers.sections.identity"),
        <>
          <Detail label={t("common.code")}>{s.code}</Detail>
          <Detail label={t("common.name")}>{s.name}</Detail>
          <Detail label={t("suppliers.legalName")}>{s.legalName}</Detail>
          <Detail label={t("suppliers.taxNumber")}>{s.taxNumber}</Detail>
          <Detail label={t("suppliers.registrationNumber")}>{s.registrationNumber}</Detail>
          <Detail label={t("suppliers.rating")}>
            <RatingStars value={s.rating} />
          </Detail>
        </>,
      )}
      {block(
        t("suppliers.sections.contact"),
        <>
          <Detail label={t("suppliers.contactName")}>{s.contactName}</Detail>
          <Detail label={t("common.phone")}>{s.phone}</Detail>
          <Detail label={t("auth.email")}>{s.email}</Detail>
          <Detail label={t("suppliers.website")}>{s.website}</Detail>
          <Detail label={t("common.country")}>{[s.city, s.country].filter(Boolean).join(", ") || null}</Detail>
          <Detail label={t("common.address")}>{s.address}</Detail>
        </>,
      )}
      {block(
        t("suppliers.sections.terms"),
        <>
          <Detail label={t("suppliers.paymentTerm")}>{t("suppliers.days", { count: s.paymentTermDays })}</Detail>
          <Detail label={t("suppliers.currency")}>{s.currency}</Detail>
        </>,
      )}
      {block(
        t("suppliers.sections.bank"),
        <>
          <Detail label={t("suppliers.bankName")}>{s.bankName}</Detail>
          <Detail label={t("suppliers.bankAccount")}>{s.bankAccount}</Detail>
          <Detail label={t("suppliers.bankIban")}>{s.bankIban}</Detail>
          <Detail label={t("suppliers.bankSwift")}>{s.bankSwift}</Detail>
        </>,
      )}
      {block(
        t("suppliers.sections.contract"),
        <>
          <Detail label={t("suppliers.contractReference")}>{s.contractReference}</Detail>
          <Detail label={t("suppliers.contractStart")}>{s.contractStart ? formatDate(s.contractStart) : null}</Detail>
          <Detail label={t("suppliers.contractEnd")}>{s.contractEnd ? formatDate(s.contractEnd) : null}</Detail>
          <Detail label={t("suppliers.notes")} className="sm:col-span-2 lg:col-span-3">
            {s.notes}
          </Detail>
        </>,
      )}
    </div>
  );
}

function HistoryTab({ data, loading, currency }: { data: SupplierHistory | undefined; loading: boolean; currency: string }) {
  const { t } = useTranslation();
  if (loading || !data) return <TableSkeleton rows={3} columns={5} />;
  return (
    <div className="flex flex-col gap-5">
      <SectionCard title={t("suppliers.batchesReceived")}>
        {data.batches.length === 0 ? (
          <EmptyState title={t("suppliers.noBatches")} />
        ) : (
          <TableShell>
            <thead>
              <tr>
                <Th>{t("suppliers.batchNumber")}</Th>
                <Th>{t("suppliers.product")}</Th>
                <Th>{t("suppliers.receivedAt")}</Th>
                <Th>{t("suppliers.expiresAt")}</Th>
                <Th align="end">{t("suppliers.receivedQuantity")}</Th>
                <Th align="end">{t("suppliers.unitCost")}</Th>
                <Th>{t("common.status")}</Th>
              </tr>
            </thead>
            <tbody>
              {data.batches.map((b) => (
                <Tr key={b.id}>
                  <Td className="tabular font-semibold">{b.batchNumber}</Td>
                  <Td>
                    <p className="text-ink-900">{b.product.name}</p>
                    <p className="text-ink-500 text-xs">{b.product.code}</p>
                  </Td>
                  <Td className="tabular">{formatDate(b.receivedAt)}</Td>
                  <Td className="tabular">{formatDate(b.expiresAt)}</Td>
                  <Td align="end" className="tabular">{formatQuantity(b.receivedQuantity)}</Td>
                  <Td align="end" className="tabular">{formatMoney(b.unitCost, currency)}</Td>
                  <Td>
                    <StatusBadge status={b.status} />
                  </Td>
                </Tr>
              ))}
            </tbody>
          </TableShell>
        )}
      </SectionCard>
      <SectionCard title={t("suppliers.purchases")}>
        {data.purchases.length === 0 ? (
          <EmptyState title={t("suppliers.noPurchases")} description={t("suppliers.noPurchasesHint")} />
        ) : (
          <TableShell>
            <thead>
              <tr>
                <Th>{t("suppliers.orderNumber")}</Th>
                <Th>{t("common.date")}</Th>
                <Th>{t("suppliers.expectedAt")}</Th>
                <Th align="end">{t("suppliers.orderTotal")}</Th>
                <Th>{t("common.status")}</Th>
              </tr>
            </thead>
            <tbody>
              {data.purchases.map((o) => (
                <Tr key={o.id}>
                  <Td className="tabular font-semibold">{o.number}</Td>
                  <Td className="tabular">{formatDate(o.date)}</Td>
                  <Td className="tabular">{formatDate(o.expectedAt)}</Td>
                  <Td align="end" className="tabular">{formatMoney(o.total, o.currency)}</Td>
                  <Td>
                    <StatusBadge status={o.status} />
                  </Td>
                </Tr>
              ))}
            </tbody>
          </TableShell>
        )}
      </SectionCard>
      <SectionCard title={t("suppliers.payments")}>
        <EmptyState title={t("suppliers.paymentsSoon")} description={t("suppliers.paymentsSoonHint")} />
      </SectionCard>
    </div>
  );
}

interface ContactValues {
  name: string;
  role: string;
  phone: string;
  email: string;
  isPrimary: boolean;
}

function ContactModal({ supplierId, contact, onClose, onSaved }: { supplierId: string; contact?: SupplierContact; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<ContactValues>({
    defaultValues: contact ? { name: contact.name, role: contact.role ?? "", phone: contact.phone ?? "", email: contact.email ?? "", isPrimary: contact.isPrimary } : { name: "", role: "", phone: "", email: "", isPrimary: false },
  });
  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    form.clearErrors();
    const parsed = supplierContactSchema.safeParse({
      name: values.name,
      role: values.role.trim() || null,
      phone: values.phone.trim() || null,
      email: values.email.trim() || null,
      isPrimary: values.isPrimary,
    });
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = String(issue.path[0]) as keyof ContactValues;
        form.setError(field, { message: t(field === "email" ? "common.invalidEmail" : field === "phone" ? "common.invalidPhone" : "common.required") });
      }
      return;
    }
    try {
      if (contact) await api(`/fournisseurs/${supplierId}/contacts/${contact.id}`, { method: "PATCH", body: parsed.data });
      else await api(`/fournisseurs/${supplierId}/contacts`, { method: "POST", body: parsed.data });
      toast.success(t("suppliers.contactSaved"));
      onSaved();
    } catch (error) {
      setFormError(apiErrorMessage(error, t));
    }
  });
  const errors = form.formState.errors;
  return (
    <Modal
      open
      title={contact ? t("suppliers.editContact") : t("suppliers.newContact")}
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
        <Input label={t("common.name")} required error={errors.name?.message} {...form.register("name")} />
        <Input label={t("suppliers.contactRole")} {...form.register("role")} />
        <Input label={t("common.phone")} error={errors.phone?.message} {...form.register("phone")} />
        <Input label={t("auth.email")} type="email" error={errors.email?.message} {...form.register("email")} />
        <div className="sm:col-span-2">
          <Checkbox label={t("suppliers.primaryContact")} description={t("suppliers.primaryContactHint")} {...form.register("isPrimary")} />
        </div>
      </form>
    </Modal>
  );
}

interface DocumentValues {
  type: string;
  title: string;
  reference: string;
  issuedAt: string;
  expiresAt: string;
  notes: string;
}

function DocumentModal({ supplierId, onClose, onSaved }: { supplierId: string; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<DocumentValues>({ defaultValues: { type: "CONTRACT", title: "", reference: "", issuedAt: "", expiresAt: "", notes: "" } });
  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    form.clearErrors();
    const parsed = supplierDocumentSchema.safeParse({
      type: values.type,
      title: values.title,
      reference: values.reference.trim() || null,
      issuedAt: values.issuedAt || null,
      expiresAt: values.expiresAt || null,
      notes: values.notes.trim() || null,
    });
    if (!parsed.success) {
      for (const issue of parsed.error.issues) form.setError(String(issue.path[0]) as keyof DocumentValues, { message: t("common.required") });
      return;
    }
    const fd = new FormData();
    for (const [key, value] of Object.entries(parsed.data)) if (value !== null && value !== undefined) fd.append(key, String(value));
    const file = fileRef.current?.files?.[0];
    if (file) fd.append("file", file);
    try {
      await apiUpload(`/fournisseurs/${supplierId}/documents`, fd);
      toast.success(t("suppliers.documentSaved"));
      onSaved();
    } catch (error) {
      setFormError(apiErrorMessage(error, t));
    }
  });
  const errors = form.formState.errors;
  return (
    <Modal
      open
      title={t("suppliers.newDocument")}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="document-form" loading={form.formState.isSubmitting}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <form id="document-form" onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2" noValidate>
        {formError ? (
          <p className="rounded-md border border-bad-100 bg-bad-50 px-3 py-2 text-sm text-bad-700 sm:col-span-2" role="alert">
            {formError}
          </p>
        ) : null}
        <Select label={t("suppliers.documentType")} required {...form.register("type")}>
          {SUPPLIER_DOCUMENT_TYPES.map((type) => (
            <option key={type} value={type}>
              {t(`suppliers.documentTypes.${type}`)}
            </option>
          ))}
        </Select>
        <Input label={t("suppliers.documentTitle")} required error={errors.title?.message} {...form.register("title")} />
        <Input label={t("suppliers.reference")} {...form.register("reference")} />
        <Input label={t("suppliers.file")} type="file" accept="application/pdf,image/png,image/jpeg,image/webp" hint={t("suppliers.fileHint")} ref={fileRef} />
        <Input label={t("suppliers.issuedAt")} type="date" {...form.register("issuedAt")} />
        <Input label={t("suppliers.expiresAt")} type="date" error={errors.expiresAt?.message} {...form.register("expiresAt")} />
        <Textarea label={t("suppliers.notes")} wrapperClassName="sm:col-span-2" rows={2} {...form.register("notes")} />
      </form>
    </Modal>
  );
}
