import { REGULATORY_DOC_TYPES, REGULATORY_ENTITY_TYPES, REGULATORY_STATUSES } from "@medpharma/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, CalendarClock, FileWarning, Paperclip, Plus, RefreshCw, ShieldAlert, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { Button, IconButton } from "@/components/ui/Button";
import { Detail, SectionCard, StatCard, TableSkeleton } from "@/components/ui/Cards";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/Field";
import { ConfirmDialog, Modal } from "@/components/ui/Modal";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, Pagination, TableShell, Td, Th, Toolbar, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { useListQuery } from "@/hooks/useListQuery";
import { api, apiList, apiUpload } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatNumber } from "@/utils/format";
import { SearchBox, useDetailParam } from "@/pages/stock/shared";
import { ExpiryBadge } from "./shared";
import type { RegulatoryDashboard, RegulatoryDocumentRow } from "./types";

/**
 * Réglementation (§26) : le tableau de bord des documents et leur liste.
 * Une carte par état, puis la liste filtrable — le document qui expire se voit
 * avant d'être expiré.
 */
export function RegulatoryPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const list = useListQuery();
  const [selected, setSelected] = useDetailParam();
  const [editing, setEditing] = useState<RegulatoryDocumentRow | "new" | null>(null);
  const [toDelete, setToDelete] = useState<RegulatoryDocumentRow | null>(null);

  const dashboard = useQuery({ queryKey: ["regulatory", "dashboard"], queryFn: () => api<RegulatoryDashboard>("/reglementation/tableau-de-bord") });
  const documents = useQuery({
    queryKey: ["regulatory", "documents", list.page, list.pageSize, list.q, list.filters],
    queryFn: () =>
      apiList<RegulatoryDocumentRow>("/reglementation/documents", {
        query: {
          page: list.page,
          pageSize: list.pageSize,
          q: list.q,
          docType: list.filters.docType,
          entityType: list.filters.entityType,
          status: list.filters.status,
          expiredOnly: list.filters.expiredOnly === "1" ? true : undefined,
        },
      }),
  });

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ["regulatory"] });

  const refresh = useMutation({
    mutationFn: () => api<{ expired: number; expiring: number; notifications: number }>("/reglementation/documents/rafraichir", { method: "POST", body: {} }),
    onSuccess: (result) => {
      toast.success(t("regulatory.documents.refreshed", result));
      invalidate();
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/reglementation/documents/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success(t("regulatory.documents.deleted"));
      setToDelete(null);
      setSelected(null);
      invalidate();
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });

  const counters = dashboard.data?.counters;
  const rows = documents.data?.data ?? [];
  const detail = selected ? rows.find((row) => row.id === selected) ?? null : null;

  return (
    <>
      <PageHeader
        title={t("regulatory.title")}
        subtitle={t("regulatory.subtitle")}
        actions={
          <>
            {can("regulatory.update") ? (
              <Button variant="secondary" loading={refresh.isPending} icon={<RefreshCw className="size-4" aria-hidden />} onClick={() => refresh.mutate()}>
                {t("regulatory.documents.refresh")}
              </Button>
            ) : null}
            {can("regulatory.create") ? (
              <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setEditing("new")}>
                {t("regulatory.documents.new")}
              </Button>
            ) : null}
          </>
        }
      />

      <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label={t("regulatory.dashboard.valid")} value={formatNumber(counters?.valid ?? 0)} icon={<BadgeCheck className="size-4" aria-hidden />} tone="success" />
        <StatCard
          label={t("regulatory.dashboard.expiring")}
          value={formatNumber(counters?.expiring ?? 0)}
          caption={dashboard.data ? t("regulatory.dashboard.horizon", { count: dashboard.data.horizonDays }) : undefined}
          icon={<CalendarClock className="size-4" aria-hidden />}
          tone="warning"
        />
        <StatCard label={t("regulatory.dashboard.expired")} value={formatNumber(counters?.expired ?? 0)} icon={<FileWarning className="size-4" aria-hidden />} tone="critical" />
        <StatCard label={t("regulatory.dashboard.pending")} value={formatNumber((counters?.pending ?? 0) + (counters?.suspended ?? 0) + (counters?.revoked ?? 0))} icon={<ShieldAlert className="size-4" aria-hidden />} />
      </div>

      {dashboard.data && dashboard.data.byType.length > 0 ? (
        <SectionCard title={t("regulatory.dashboard.byType")} className="mb-5">
          <TableShell minWidth="36rem">
            <thead>
              <tr>
                <Th>{t("regulatory.common.documentType")}</Th>
                <Th align="end">{t("regulatory.dashboard.valid")}</Th>
                <Th align="end">{t("regulatory.dashboard.expiring")}</Th>
                <Th align="end">{t("regulatory.dashboard.expired")}</Th>
              </tr>
            </thead>
            <tbody>
              {dashboard.data.byType.map((row) => (
                <Tr key={row.docType}>
                  <Td className="text-ink-900 font-semibold">{t(`regulatory.docTypes.${row.docType}`)}</Td>
                  <Td align="end" className="tabular">{formatNumber(row.valid)}</Td>
                  <Td align="end" className="tabular">{formatNumber(row.expiring)}</Td>
                  <Td align="end" className="tabular">{formatNumber(row.expired)}</Td>
                </Tr>
              ))}
            </tbody>
          </TableShell>
        </SectionCard>
      ) : null}

      <SectionCard title={t("regulatory.dashboard.unregistered")} className="mb-5">
        {dashboard.data && dashboard.data.unregisteredCount > 0 ? (
          <ul className="divide-ink-100 divide-y">
            {dashboard.data.unregisteredProducts.slice(0, 8).map((product) => (
              <li key={product.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5">
                <span className="text-ink-900 text-sm font-semibold">{product.name}</span>
                <span className="text-ink-500 text-xs">{product.code}</span>
                <StatusBadge status={product.regulatoryStatus} />
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title={t("regulatory.dashboard.unregisteredEmpty")} />
        )}
      </SectionCard>

      <Toolbar>
        <SearchBox value={list.search} onChange={list.setSearch} placeholder={t("regulatory.documents.searchPlaceholder")} />
        <Select label={t("regulatory.common.documentType")} value={list.filters.docType ?? ""} onChange={(e) => list.setFilter("docType", e.target.value)} wrapperClassName="w-56">
          <option value="">{t("common.all")}</option>
          {REGULATORY_DOC_TYPES.map((type) => (
            <option key={type} value={type}>
              {t(`regulatory.docTypes.${type}`)}
            </option>
          ))}
        </Select>
        <Select label={t("regulatory.common.entityType")} value={list.filters.entityType ?? ""} onChange={(e) => list.setFilter("entityType", e.target.value)} wrapperClassName="w-48">
          <option value="">{t("common.all")}</option>
          {REGULATORY_ENTITY_TYPES.map((type) => (
            <option key={type} value={type}>
              {t(`regulatory.entityTypes.${type}`)}
            </option>
          ))}
        </Select>
        <Select label={t("common.status")} value={list.filters.status ?? ""} onChange={(e) => list.setFilter("status", e.target.value)} wrapperClassName="w-44">
          <option value="">{t("common.all")}</option>
          {REGULATORY_STATUSES.map((status) => (
            <option key={status} value={status}>
              {t(`status.${status}`)}
            </option>
          ))}
        </Select>
        <div className="pb-2">
          <Checkbox label={t("regulatory.documents.expiredOnly")} checked={list.filters.expiredOnly === "1"} onChange={(e) => list.setFilter("expiredOnly", e.target.checked ? "1" : null)} />
        </div>
      </Toolbar>

      {documents.isLoading ? (
        <TableSkeleton columns={6} />
      ) : rows.length === 0 ? (
        <div className="card">
          <EmptyState title={t("regulatory.documents.empty")} description={t("regulatory.documents.emptyHint")} />
        </div>
      ) : (
        <TableShell minWidth="64rem">
          <thead>
            <tr>
              <Th>{t("regulatory.common.document")}</Th>
              <Th>{t("regulatory.common.documentType")}</Th>
              <Th>{t("regulatory.common.entity")}</Th>
              <Th>{t("regulatory.common.expiresAt")}</Th>
              <Th>{t("common.status")}</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Tr key={row.id} onClick={() => setSelected(row.id)}>
                <Td>
                  <p className="text-ink-900 font-semibold">{row.title}</p>
                  <p className="text-ink-500 text-xs">{row.reference ?? "—"}</p>
                </Td>
                <Td>{t(`regulatory.docTypes.${row.docType}`)}</Td>
                <Td>
                  <p>{t(`regulatory.entityTypes.${row.entityType}`)}</p>
                  {row.entityLabel ? <p className="text-ink-500 text-xs">{row.entityLabel}</p> : null}
                </Td>
                <Td>
                  <span className="tabular me-2">{formatDate(row.expiresAt)}</span>
                  <ExpiryBadge days={row.daysLeft} />
                </Td>
                <Td>
                  <StatusBadge status={row.status} />
                </Td>
                <Td align="end">{row.fileUrl ? <Paperclip className="text-ink-400 inline size-4" aria-hidden /> : null}</Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {documents.data ? <Pagination {...documents.data.meta} onPageChange={list.setPage} /> : null}

      {editing ? (
        <DocumentModal
          document={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            invalidate();
          }}
        />
      ) : null}

      {detail ? (
        <Modal open title={detail.title} description={t(`regulatory.docTypes.${detail.docType}`)} onClose={() => setSelected(null)} size="lg">
          <div className="grid gap-4 p-5 sm:grid-cols-2">
            <Detail label={t("common.status")}>
              <StatusBadge status={detail.status} />
            </Detail>
            <Detail label={t("regulatory.common.reference")}>{detail.reference ?? "—"}</Detail>
            <Detail label={t("regulatory.common.entity")}>
              {t(`regulatory.entityTypes.${detail.entityType}`)}
              {detail.entityLabel ? ` — ${detail.entityLabel}` : ""}
            </Detail>
            <Detail label={t("regulatory.common.issuedBy")}>{detail.issuedBy ?? "—"}</Detail>
            <Detail label={t("regulatory.common.issuedAt")}>{formatDate(detail.issuedAt)}</Detail>
            <Detail label={t("regulatory.common.expiresAt")}>
              <span className="tabular me-2">{formatDate(detail.expiresAt)}</span>
              <ExpiryBadge days={detail.daysLeft} />
            </Detail>
            <Detail label={t("regulatory.common.file")}>
              {detail.fileUrl ? (
                <a href={detail.fileUrl} target="_blank" rel="noreferrer" className="text-brand-700 inline-flex items-center gap-1.5 font-semibold hover:underline">
                  <Paperclip className="size-4" aria-hidden />
                  {t("regulatory.common.openFile")}
                </a>
              ) : (
                "—"
              )}
            </Detail>
            <Detail label={t("regulatory.common.notes")} className="sm:col-span-2">
              {detail.notes ?? "—"}
            </Detail>
          </div>
          <footer className="border-ink-100 flex flex-wrap justify-end gap-2 border-t px-5 py-3">
            {can("regulatory.delete") ? (
              <IconButton label={t("regulatory.documents.delete")} variant="danger" icon={<Trash2 className="size-4" aria-hidden />} onClick={() => setToDelete(detail)} />
            ) : null}
            {can("regulatory.update") ? <Button variant="secondary" onClick={() => setEditing(detail)}>{t("common.edit")}</Button> : null}
          </footer>
        </Modal>
      ) : null}

      <ConfirmDialog
        open={toDelete !== null}
        title={t("regulatory.documents.delete")}
        message={t("regulatory.documents.deleteConfirm", { title: toDelete?.title ?? "" })}
        destructive
        loading={remove.isPending}
        onCancel={() => setToDelete(null)}
        onConfirm={() => toDelete && remove.mutate(toDelete.id)}
      />
    </>
  );
}

interface EntityOption {
  id: string;
  label: string;
}

/** Les entités que le document peut désigner, par type. */
function useEntityOptions(entityType: string): EntityOption[] {
  const products = useQuery({
    queryKey: ["regulatory", "options", "products"],
    queryFn: () => apiList<{ id: string; code: string; name: string }>("/produits", { query: { pageSize: 200 } }),
    enabled: entityType === "PRODUCT",
  });
  const suppliers = useQuery({
    queryKey: ["regulatory", "options", "suppliers"],
    queryFn: () => apiList<{ id: string; code: string; name: string }>("/fournisseurs", { query: { pageSize: 200 } }),
    enabled: entityType === "SUPPLIER",
  });
  const manufacturers = useQuery({
    queryKey: ["regulatory", "options", "manufacturers"],
    queryFn: () => apiList<{ id: string; code: string; name: string }>("/fabricants", { query: { pageSize: 200 } }),
    enabled: entityType === "MANUFACTURER",
  });
  const customers = useQuery({
    queryKey: ["regulatory", "options", "customers"],
    queryFn: () => apiList<{ id: string; code: string; name: string }>("/clients", { query: { pageSize: 200 } }),
    enabled: entityType === "CUSTOMER",
  });
  const source =
    entityType === "PRODUCT" ? products.data : entityType === "SUPPLIER" ? suppliers.data : entityType === "MANUFACTURER" ? manufacturers.data : entityType === "CUSTOMER" ? customers.data : undefined;
  return (source?.data ?? []).map((row) => ({ id: row.id, label: `${row.name} (${row.code})` }));
}

function DocumentModal({ document, onClose, onSaved }: { document: RegulatoryDocumentRow | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [docType, setDocType] = useState(document?.docType ?? "AUTHORIZATION");
  const [title, setTitle] = useState(document?.title ?? "");
  const [reference, setReference] = useState(document?.reference ?? "");
  const [entityType, setEntityType] = useState(document?.entityType ?? "COMPANY");
  const [entityId, setEntityId] = useState(document?.entityId ?? "");
  const [issuedBy, setIssuedBy] = useState(document?.issuedBy ?? "");
  const [issuedAt, setIssuedAt] = useState(document?.issuedAt ?? "");
  const [expiresAt, setExpiresAt] = useState(document?.expiresAt ?? "");
  const [status, setStatus] = useState(document?.status ?? "VALID");
  const [notes, setNotes] = useState(document?.notes ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const entities = useEntityOptions(entityType);
  const needsEntity = entityType !== "COMPANY";

  const submit = async () => {
    setError(null);
    setSaving(true);
    try {
      const form = new FormData();
      form.append("docType", docType);
      form.append("title", title.trim());
      form.append("entityType", entityType);
      form.append("status", status);
      if (reference.trim()) form.append("reference", reference.trim());
      if (needsEntity && entityId) form.append("entityId", entityId);
      if (issuedBy.trim()) form.append("issuedBy", issuedBy.trim());
      if (issuedAt) form.append("issuedAt", issuedAt);
      if (expiresAt) form.append("expiresAt", expiresAt);
      if (notes.trim()) form.append("notes", notes.trim());
      const file = fileRef.current?.files?.[0];
      if (file) form.append("file", file);
      if (document) await apiUpload(`/reglementation/documents/${document.id}`, form, { method: "PATCH" });
      else await apiUpload("/reglementation/documents", form);
      toast.success(document ? t("regulatory.documents.updated") : t("regulatory.documents.saved"));
      onSaved();
    } catch (caught) {
      setError(apiErrorMessage(caught, t));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      title={document ? t("regulatory.documents.edit") : t("regulatory.documents.new")}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={saving} disabled={title.trim().length < 2 || (needsEntity && !entityId)} onClick={() => void submit()}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 p-5 sm:grid-cols-2">
        {error ? (
          <p className="border-bad-100 bg-bad-50 text-bad-700 rounded-md border px-3 py-2 text-sm sm:col-span-2" role="alert">
            {error}
          </p>
        ) : null}
        <Select label={t("regulatory.common.documentType")} required value={docType} onChange={(e) => setDocType(e.target.value)}>
          {REGULATORY_DOC_TYPES.map((type) => (
            <option key={type} value={type}>
              {t(`regulatory.docTypes.${type}`)}
            </option>
          ))}
        </Select>
        <Input label={t("regulatory.common.document")} required value={title} onChange={(e) => setTitle(e.target.value)} />
        <Select
          label={t("regulatory.common.entityType")}
          required
          value={entityType}
          onChange={(e) => {
            setEntityType(e.target.value);
            setEntityId("");
          }}
        >
          {REGULATORY_ENTITY_TYPES.map((type) => (
            <option key={type} value={type}>
              {t(`regulatory.entityTypes.${type}`)}
            </option>
          ))}
        </Select>
        {needsEntity ? (
          <Select label={t("regulatory.common.entity")} required value={entityId} onChange={(e) => setEntityId(e.target.value)}>
            <option value="">{t("regulatory.common.choose")}</option>
            {entities.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </Select>
        ) : (
          <Input label={t("regulatory.common.reference")} value={reference} onChange={(e) => setReference(e.target.value)} />
        )}
        {needsEntity ? <Input label={t("regulatory.common.reference")} value={reference} onChange={(e) => setReference(e.target.value)} /> : null}
        <Input label={t("regulatory.common.issuedBy")} value={issuedBy} onChange={(e) => setIssuedBy(e.target.value)} />
        <Input label={t("regulatory.common.issuedAt")} type="date" value={issuedAt} onChange={(e) => setIssuedAt(e.target.value)} />
        <Input label={t("regulatory.common.expiresAt")} type="date" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} />
        <Select label={t("common.status")} value={status} onChange={(e) => setStatus(e.target.value)}>
          {REGULATORY_STATUSES.map((code) => (
            <option key={code} value={code}>
              {t(`status.${code}`)}
            </option>
          ))}
        </Select>
        <Input label={t("regulatory.common.file")} type="file" accept="application/pdf,image/png,image/jpeg,image/webp" hint={t("regulatory.common.fileHint")} ref={fileRef} />
        <Textarea label={t("regulatory.common.notes")} rows={2} wrapperClassName="sm:col-span-2" value={notes} onChange={(e) => setNotes(e.target.value)} />
        {document?.fileUrl ? (
          <p className="text-ink-500 text-xs sm:col-span-2">
            <Badge tone="info">{t("regulatory.common.file")}</Badge>{" "}
            <a href={document.fileUrl} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">
              {t("regulatory.common.openFile")}
            </a>
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
