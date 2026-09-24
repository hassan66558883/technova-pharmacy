import { PRESCRIPTION_STATUSES } from "@technova/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ReasonDialog, SearchBox, useDetailParam } from "@/components/common/ListHelpers";
import { CustomerPicker, type CustomerOption } from "@/components/pickers/CustomerPicker";
import { ProductPicker, type ProductOption } from "@/components/pickers/ProductPicker";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { Button, IconButton } from "@/components/ui/Button";
import { Detail, TableSkeleton } from "@/components/ui/Cards";
import { Input, Select, Textarea } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { PageHeader } from "@/components/ui/PageHeader";
import { ErrorNotice, Spinner } from "@/components/ui/Spinner";
import { EmptyState, Pagination, TableShell, Td, Th, Toolbar, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { useListQuery } from "@/hooks/useListQuery";
import { api, apiList } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatDateTime, formatMoney, formatQuantity, todayIso } from "@/utils/format";
import type { PrescriptionRow } from "./types";

/** Ordonnances (§14) : enregistrement, suivi des délivrances ligne par ligne, annulation motivée. */
export function PrescriptionsPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const list = useListQuery();
  const [selected, setSelected] = useDetailParam();
  const [editing, setEditing] = useState<PrescriptionRow | "new" | null>(null);
  const prescriptions = useQuery({
    queryKey: ["prescriptions", "list", list.page, list.pageSize, list.q, list.filters],
    queryFn: () =>
      apiList<PrescriptionRow>("/ordonnances", {
        query: { page: list.page, pageSize: list.pageSize, q: list.q, status: list.filters.status === "DISPENSABLE" ? undefined : list.filters.status, dispensable: list.filters.status === "DISPENSABLE" ? true : undefined },
      }),
  });
  const rows = prescriptions.data?.data ?? [];
  return (
    <>
      <PageHeader
        title={t("prescriptions.title")}
        subtitle={t("prescriptions.subtitle")}
        actions={can("prescriptions.create") ? <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setEditing("new")}>{t("prescriptions.new")}</Button> : null}
      />
      <Toolbar>
        <SearchBox value={list.search} onChange={list.setSearch} placeholder={t("prescriptions.search")} />
        <Select label={t("common.status")} value={list.filters.status ?? ""} onChange={(e) => list.setFilter("status", e.target.value)} wrapperClassName="w-52">
          <option value="">{t("common.all")}</option>
          <option value="DISPENSABLE">{t("prescriptions.dispensableFilter")}</option>
          {PRESCRIPTION_STATUSES.map((s) => (
            <option key={s} value={s}>{t(`prescriptions.status.${s}`)}</option>
          ))}
        </Select>
      </Toolbar>
      {prescriptions.error ? (
        <ErrorNotice message={apiErrorMessage(prescriptions.error, t)} />
      ) : prescriptions.isLoading ? (
        <TableSkeleton columns={6} />
      ) : rows.length === 0 ? (
        <div className="card"><EmptyState title={t("prescriptions.empty")} description={t("prescriptions.emptyHint")} /></div>
      ) : (
        <TableShell minWidth="56rem">
          <thead>
            <tr>
              <Th>{t("prescriptions.number")}</Th>
              <Th>{t("prescriptions.patient")}</Th>
              <Th>{t("prescriptions.doctor")}</Th>
              <Th>{t("prescriptions.prescribedAt")}</Th>
              <Th>{t("prescriptions.validUntil")}</Th>
              <Th>{t("prescriptions.progress")}</Th>
              <Th>{t("common.status")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const served = row.items.filter((i) => Number(i.quantityRemaining) <= 0).length;
              return (
                <Tr key={row.id} onClick={() => setSelected(row.id)}>
                  <Td className="text-ink-900 font-semibold">{row.number}</Td>
                  <Td>{row.patientName}{row.customer ? <span className="text-ink-500 block text-xs">{row.customer.code}</span> : null}</Td>
                  <Td>{row.doctorName}{row.facility ? <span className="text-ink-500 block text-xs">{row.facility}</span> : null}</Td>
                  <Td className="tabular text-xs">{formatDate(row.prescribedAt)}</Td>
                  <Td className="tabular text-xs">{row.validUntil ? formatDate(row.validUntil) : "—"}{row.expired ? <Badge tone="danger" className="ms-2">{t("prescriptions.expired")}</Badge> : null}</Td>
                  <Td className="tabular text-xs">{t("prescriptions.linesServed", { served, total: row.items.length })}</Td>
                  <Td><StatusBadge status={row.status} label={t(`prescriptions.status.${row.status}`)} /></Td>
                </Tr>
              );
            })}
          </tbody>
        </TableShell>
      )}
      {prescriptions.data ? <Pagination {...prescriptions.data.meta} onPageChange={list.setPage} /> : null}
      {selected ? <PrescriptionDetailModal id={selected} onClose={() => setSelected(null)} onEdit={(rx) => { setSelected(null); setEditing(rx); }} /> : null}
      {editing ? <PrescriptionFormModal prescription={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={(id) => { setEditing(null); setSelected(id); }} /> : null}
    </>
  );
}

function PrescriptionDetailModal({ id, onClose, onEdit }: { id: string; onClose: () => void; onEdit: (rx: PrescriptionRow) => void }) {
  const { t } = useTranslation();
  const { can, user } = useAuth();
  const currency = user?.tenantCurrency ?? "XAF";
  const toast = useToast();
  const queryClient = useQueryClient();
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rx = useQuery({ queryKey: ["prescriptions", "detail", id], queryFn: () => api<PrescriptionRow>(`/ordonnances/${id}`) });
  const cancel = useMutation({
    mutationFn: (reason: string) => api<PrescriptionRow>(`/ordonnances/${id}/annuler`, { method: "POST", body: { reason } }),
    onSuccess: (p) => {
      toast.success(t("prescriptions.cancelled", { number: p.number }));
      setCancelling(false);
      void queryClient.invalidateQueries({ queryKey: ["prescriptions"] });
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const data = rx.data;
  const untouched = data ? data.status === "OPEN" && data.items.every((i) => Number(i.quantityDispensed) === 0) : false;
  return (
    <Modal
      open
      size="xl"
      title={data ? t("prescriptions.detailTitle", { number: data.number }) : t("prescriptions.title")}
      onClose={onClose}
      footer={
        data ? (
          <>
            {can("prescriptions.cancel") && (data.status === "OPEN" || data.status === "PARTIALLY_DISPENSED") ? (
              <Button variant="danger" icon={<Ban className="size-4" aria-hidden />} onClick={() => { setError(null); setCancelling(true); }}>{t("prescriptions.cancel")}</Button>
            ) : null}
            <span className="flex-1" />
            {can("prescriptions.update") && untouched ? <Button variant="secondary" icon={<Pencil className="size-4" aria-hidden />} onClick={() => onEdit(data)}>{t("common.edit")}</Button> : null}
          </>
        ) : null
      }
    >
      {rx.isLoading ? (
        <div className="flex justify-center p-8"><Spinner /></div>
      ) : rx.error || !data ? (
        <ErrorNotice message={apiErrorMessage(rx.error, t)} />
      ) : (
        <div className="flex flex-col gap-5">
          <div className="grid gap-4 sm:grid-cols-4">
            <Detail label={t("common.status")}><StatusBadge status={data.status} label={t(`prescriptions.status.${data.status}`)} /></Detail>
            <Detail label={t("prescriptions.patient")}>{data.patientName}{data.patientPhone ? ` · ${data.patientPhone}` : ""}</Detail>
            <Detail label={t("prescriptions.doctor")}>{data.doctorName}{data.doctorLicenseNumber ? ` (${data.doctorLicenseNumber})` : ""}</Detail>
            <Detail label={t("prescriptions.facility")}>{data.facility ?? "—"}</Detail>
            <Detail label={t("prescriptions.prescribedAt")}>{formatDate(data.prescribedAt)}</Detail>
            <Detail label={t("prescriptions.validUntil")}>{data.validUntil ? formatDate(data.validUntil) : "—"}{data.expired ? ` · ${t("prescriptions.expired")}` : ""}</Detail>
            <Detail label={t("prescriptions.branch")}>{data.branch.name}</Detail>
            {data.customer?.allergies ? <Detail label={t("prescriptions.allergies")}><span className="text-bad-700 font-medium">{data.customer.allergies}</span></Detail> : null}
          </div>
          <TableShell minWidth="44rem">
            <thead>
              <tr>
                <Th>{t("prescriptions.medication")}</Th>
                <Th>{t("prescriptions.posology")}</Th>
                <Th align="end">{t("prescriptions.prescribed")}</Th>
                <Th align="end">{t("prescriptions.dispensed")}</Th>
                <Th align="end">{t("prescriptions.remaining")}</Th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <Tr key={item.id}>
                  <Td>
                    <span className="text-ink-900 font-medium">{item.medicationName}</span>
                    <span className="text-ink-500 block text-xs">{item.productCode ?? t("prescriptions.notInCatalogue")}{item.dosage ? ` · ${item.dosage}` : ""}</span>
                  </Td>
                  <Td className="text-xs">{[item.frequency, item.durationDays ? t("prescriptions.days", { count: item.durationDays }) : null, item.instructions].filter(Boolean).join(" · ") || "—"}</Td>
                  <Td align="end" className="tabular">{formatQuantity(item.quantityPrescribed)}</Td>
                  <Td align="end" className="tabular">{formatQuantity(item.quantityDispensed)}</Td>
                  <Td align="end" className="tabular font-semibold">{formatQuantity(item.quantityRemaining)}</Td>
                </Tr>
              ))}
            </tbody>
          </TableShell>
          {data.sales.length ? (
            <div>
              <p className="text-ink-900 mb-2 text-sm font-semibold">{t("prescriptions.dispensings")}</p>
              <ul className="flex flex-col gap-1 text-sm">
                {data.sales.map((s) => (
                  <li key={s.id} className="flex justify-between gap-2">
                    <span>{s.number} · {formatDateTime(s.soldAt)} {s.status === "CANCELLED" ? <Badge tone="danger">{t("status.CANCELLED")}</Badge> : null}</span>
                    <span className="tabular">{formatMoney(s.total, currency)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {data.notes ? <p className="text-ink-600 text-sm whitespace-pre-line">{data.notes}</p> : null}
          {error ? <p className="text-bad-700 text-sm" role="alert">{error}</p> : null}
        </div>
      )}
      <ReasonDialog open={cancelling} title={t("prescriptions.cancelTitle")} confirmLabel={t("prescriptions.cancel")} destructive loading={cancel.isPending} error={error} onConfirm={(reason) => cancel.mutate(reason)} onClose={() => setCancelling(false)} />
    </Modal>
  );
}

interface FormLine {
  key: number;
  product: ProductOption | null;
  medicationName: string;
  dosage: string;
  frequency: string;
  durationDays: string;
  quantity: string;
  instructions: string;
}

let lineKey = 1;
const emptyLine = (): FormLine => ({ key: lineKey++, product: null, medicationName: "", dosage: "", frequency: "", durationDays: "", quantity: "1", instructions: "" });

function PrescriptionFormModal({ prescription, onClose, onSaved }: { prescription: PrescriptionRow | null; onClose: () => void; onSaved: (id: string) => void }) {
  const { t } = useTranslation();
  const { hasFeature } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [customer, setCustomer] = useState<CustomerOption | null>(null);
  const [patientName, setPatientName] = useState(prescription?.patientName ?? "");
  const [patientPhone, setPatientPhone] = useState(prescription?.patientPhone ?? "");
  const [patientBirthDate, setPatientBirthDate] = useState(prescription?.patientBirthDate ?? "");
  const [doctorName, setDoctorName] = useState(prescription?.doctorName ?? "");
  const [doctorLicenseNumber, setDoctorLicenseNumber] = useState(prescription?.doctorLicenseNumber ?? "");
  const [facility, setFacility] = useState(prescription?.facility ?? "");
  const [prescribedAt, setPrescribedAt] = useState(prescription?.prescribedAt ?? todayIso());
  const [validUntil, setValidUntil] = useState(prescription?.validUntil ?? "");
  const [notes, setNotes] = useState(prescription?.notes ?? "");
  const [lines, setLines] = useState<FormLine[]>(
    prescription
      ? prescription.items.map((i) => ({
          key: lineKey++,
          product: i.productId ? { id: i.productId, code: i.productCode ?? "", name: i.productName ?? i.medicationName } : null,
          medicationName: i.medicationName,
          dosage: i.dosage ?? "",
          frequency: i.frequency ?? "",
          durationDays: i.durationDays ? String(i.durationDays) : "",
          quantity: String(Number(i.quantityPrescribed)),
          instructions: i.instructions ?? "",
        }))
      : [emptyLine()],
  );
  const [error, setError] = useState<string | null>(null);
  const update = (key: number, patch: Partial<FormLine>) => setLines((c) => c.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const save = useMutation({
    mutationFn: () => {
      const body = {
        customerId: customer?.id ?? (prescription?.customer?.id || null),
        patientName: patientName.trim() || undefined,
        patientPhone: patientPhone.trim() || null,
        patientBirthDate: patientBirthDate || null,
        doctorName: doctorName.trim(),
        doctorLicenseNumber: doctorLicenseNumber.trim() || null,
        facility: facility.trim() || null,
        prescribedAt,
        validUntil: validUntil || null,
        notes: notes.trim() || null,
        items: lines.map((l) => ({
          productId: l.product?.id ?? null,
          medicationName: l.medicationName.trim() || undefined,
          dosage: l.dosage.trim() || null,
          frequency: l.frequency.trim() || null,
          durationDays: l.durationDays ? Number(l.durationDays) : null,
          quantityPrescribed: l.quantity,
          instructions: l.instructions.trim() || null,
        })),
      };
      return prescription ? api<PrescriptionRow>(`/ordonnances/${prescription.id}`, { method: "PATCH", body }) : api<PrescriptionRow>("/ordonnances", { method: "POST", body });
    },
    onSuccess: (saved) => {
      toast.success(t("prescriptions.saved", { number: saved.number }));
      void queryClient.invalidateQueries({ queryKey: ["prescriptions"] });
      onSaved(saved.id);
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });

  const valid =
    doctorName.trim().length >= 2 &&
    (customer || prescription?.customer || patientName.trim().length >= 2) &&
    prescribedAt &&
    (!validUntil || validUntil >= prescribedAt) &&
    lines.length > 0 &&
    lines.every((l) => (l.product || l.medicationName.trim().length >= 2) && Number(l.quantity) > 0);

  return (
    <Modal
      open
      size="xl"
      title={prescription ? t("prescriptions.editTitle", { number: prescription.number }) : t("prescriptions.new")}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button loading={save.isPending} disabled={!valid} onClick={() => { setError(null); save.mutate(); }}>{t("common.save")}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-3">
          {hasFeature("CUSTOMERS") ? <CustomerPicker label={t("prescriptions.customer")} value={customer} onChange={(c) => { setCustomer(c); if (c && !patientName) setPatientName(c.name); }} wrapperClassName="sm:col-span-3" /> : null}
          <Input label={t("prescriptions.patient")} value={patientName} onChange={(e) => setPatientName(e.target.value)} required={!customer} />
          <Input label={t("prescriptions.patientPhone")} value={patientPhone} onChange={(e) => setPatientPhone(e.target.value)} />
          <Input type="date" label={t("prescriptions.birthDate")} value={patientBirthDate} onChange={(e) => setPatientBirthDate(e.target.value)} />
          <Input label={t("prescriptions.doctor")} value={doctorName} onChange={(e) => setDoctorName(e.target.value)} required />
          <Input label={t("prescriptions.license")} value={doctorLicenseNumber} onChange={(e) => setDoctorLicenseNumber(e.target.value)} />
          <Input label={t("prescriptions.facility")} value={facility} onChange={(e) => setFacility(e.target.value)} />
          <Input type="date" label={t("prescriptions.prescribedAt")} value={prescribedAt} onChange={(e) => setPrescribedAt(e.target.value)} required />
          <Input type="date" label={t("prescriptions.validUntil")} value={validUntil} onChange={(e) => setValidUntil(e.target.value)} min={prescribedAt} />
        </div>
        {lines.map((line, index) => (
          <div key={line.key} className="border-ink-200/70 grid gap-3 rounded-xl border p-3 sm:grid-cols-6">
            <ProductPicker label={`${t("prescriptions.medication")} ${index + 1}`} value={line.product} onChange={(product) => update(line.key, { product, medicationName: product?.name ?? line.medicationName })} wrapperClassName="sm:col-span-3" />
            <Input label={t("prescriptions.medicationName")} value={line.medicationName} onChange={(e) => update(line.key, { medicationName: e.target.value })} hint={t("prescriptions.medicationHint")} wrapperClassName="sm:col-span-3" />
            <Input label={t("prescriptions.dosage")} value={line.dosage} onChange={(e) => update(line.key, { dosage: e.target.value })} />
            <Input label={t("prescriptions.frequency")} value={line.frequency} onChange={(e) => update(line.key, { frequency: e.target.value })} wrapperClassName="sm:col-span-2" />
            <Input type="number" min="1" label={t("prescriptions.duration")} value={line.durationDays} onChange={(e) => update(line.key, { durationDays: e.target.value })} />
            <Input type="number" inputMode="decimal" min="0" step="0.001" label={t("prescriptions.prescribed")} value={line.quantity} onChange={(e) => update(line.key, { quantity: e.target.value })} required />
            <div className="flex items-end pb-0.5"><IconButton label={t("common.delete")} icon={<Trash2 className="size-4" aria-hidden />} disabled={lines.length === 1} onClick={() => setLines((c) => c.filter((l) => l.key !== line.key))} /></div>
            <Input label={t("prescriptions.instructions")} value={line.instructions} onChange={(e) => update(line.key, { instructions: e.target.value })} wrapperClassName="sm:col-span-6" />
          </div>
        ))}
        <Button variant="ghost" icon={<Plus className="size-4" aria-hidden />} onClick={() => setLines((c) => [...c, emptyLine()])}>{t("prescriptions.addLine")}</Button>
        <Textarea label={t("prescriptions.notes")} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
        {error ? <p className="text-bad-700 text-sm" role="alert">{error}</p> : null}
      </div>
    </Modal>
  );
}
