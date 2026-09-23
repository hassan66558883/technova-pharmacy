import { RECALL_INITIATORS, RECALL_SEVERITIES, RECALL_STATUSES } from "@medpharma/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Printer, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { BatchPicker, type BatchOption } from "@/components/pickers/BatchPicker";
import { ProductPicker, type ProductOption } from "@/components/pickers/ProductPicker";
import { StatusBadge } from "@/components/ui/Badge";
import { Button, IconButton } from "@/components/ui/Button";
import { Detail, SectionCard, TableSkeleton } from "@/components/ui/Cards";
import { Input, Select, Textarea } from "@/components/ui/Field";
import { ConfirmDialog, Modal } from "@/components/ui/Modal";
import { PageHeader } from "@/components/ui/PageHeader";
import { Spinner } from "@/components/ui/Spinner";
import { EmptyState, Pagination, TableShell, Td, Th, Toolbar, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { useListQuery } from "@/hooks/useListQuery";
import { api, apiList } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatDateTime, formatPercent, formatQuantity } from "@/utils/format";
import { SearchBox, useDetailParam } from "@/pages/stock/shared";
import { RecallReportPaper } from "./RecallReport";
import { SeverityBadge } from "./shared";
import type { AffectedCustomer, RecallRow } from "./types";

/**
 * Rappels de produits (§26) : la liste, l'ouverture d'un rappel avec ses lots,
 * et la fiche — clients concernés, récupération, clôture, rapport imprimable.
 */
export function RecallsPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const list = useListQuery();
  const [selected, setSelected] = useDetailParam();
  const [creating, setCreating] = useState(false);

  const recalls = useQuery({
    queryKey: ["regulatory", "recalls", list.page, list.pageSize, list.q, list.filters],
    queryFn: () =>
      apiList<RecallRow>("/reglementation/rappels", {
        query: { page: list.page, pageSize: list.pageSize, q: list.q, status: list.filters.status, severity: list.filters.severity },
      }),
  });
  const rows = recalls.data?.data ?? [];

  return (
    <>
      <PageHeader
        title={t("regulatory.recalls.title")}
        subtitle={t("regulatory.recalls.subtitle")}
        actions={can("regulatory.create") ? <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setCreating(true)}>{t("regulatory.recalls.new")}</Button> : null}
      />
      <Toolbar>
        <SearchBox value={list.search} onChange={list.setSearch} placeholder={t("regulatory.recalls.searchPlaceholder")} />
        <Select label={t("common.status")} value={list.filters.status ?? ""} onChange={(e) => list.setFilter("status", e.target.value)} wrapperClassName="w-48">
          <option value="">{t("common.all")}</option>
          {RECALL_STATUSES.map((status) => (
            <option key={status} value={status}>
              {t(`status.${status}`)}
            </option>
          ))}
        </Select>
        <Select label={t("regulatory.recalls.severity")} value={list.filters.severity ?? ""} onChange={(e) => list.setFilter("severity", e.target.value)} wrapperClassName="w-48">
          <option value="">{t("common.all")}</option>
          {RECALL_SEVERITIES.map((severity) => (
            <option key={severity} value={severity}>
              {t(`regulatory.severities.${severity}`)}
            </option>
          ))}
        </Select>
      </Toolbar>

      {recalls.isLoading ? (
        <TableSkeleton columns={6} />
      ) : rows.length === 0 ? (
        <div className="card">
          <EmptyState title={t("regulatory.recalls.empty")} description={t("regulatory.recalls.emptyHint")} />
        </div>
      ) : (
        <TableShell minWidth="64rem">
          <thead>
            <tr>
              <Th>{t("regulatory.recalls.number")}</Th>
              <Th>{t("regulatory.common.product")}</Th>
              <Th>{t("regulatory.recalls.severity")}</Th>
              <Th align="end">{t("regulatory.recalls.affected")}</Th>
              <Th align="end">{t("regulatory.recalls.recoveryRate")}</Th>
              <Th>{t("common.status")}</Th>
              <Th>{t("regulatory.recalls.openedAt")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Tr key={row.id} onClick={() => setSelected(row.id)}>
                <Td className="text-ink-900 font-semibold">{row.number}</Td>
                <Td>
                  <p className="text-ink-900 font-semibold">{row.product.name}</p>
                  <p className="text-ink-500 max-w-72 truncate text-xs" title={row.reason}>{row.reason}</p>
                </Td>
                <Td>
                  <SeverityBadge severity={row.severity} />
                </Td>
                <Td align="end" className="tabular">{formatQuantity(row.totals.quantityAffected)}</Td>
                <Td align="end" className="tabular">{formatPercent(row.totals.recoveryRate)}</Td>
                <Td>
                  <StatusBadge status={row.status} />
                </Td>
                <Td className="tabular text-xs">{formatDateTime(row.openedAt)}</Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {recalls.data ? <Pagination {...recalls.data.meta} onPageChange={list.setPage} /> : null}

      {creating ? <RecallFormModal onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); setSelected(id); }} /> : null}
      {selected ? <RecallDetailModal id={selected} onClose={() => setSelected(null)} /> : null}
    </>
  );
}

// ---------------------------------------------------------------------------
// Ouverture
// ---------------------------------------------------------------------------

function RecallFormModal({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [product, setProduct] = useState<ProductOption | null>(null);
  const [batchValue, setBatchValue] = useState("");
  const [batches, setBatches] = useState<BatchOption[]>([]);
  const [reason, setReason] = useState("");
  const [severity, setSeverity] = useState<string>("HIGH");
  const [initiatedBy, setInitiatedBy] = useState<string>("INTERNAL");
  const [reference, setReference] = useState("");
  const [actions, setActions] = useState("");
  const [error, setError] = useState<string | null>(null);

  const open = useMutation({
    mutationFn: () =>
      api<RecallRow>("/reglementation/rappels", {
        method: "POST",
        body: {
          productId: product?.id,
          batchIds: batches.map((batch) => batch.id),
          reason: reason.trim(),
          severity,
          initiatedBy,
          reference: reference.trim() || null,
          actions: actions.trim() || null,
        },
      }),
    onSuccess: (created) => {
      toast.success(t("regulatory.recalls.opened", { number: created.number }));
      void queryClient.invalidateQueries({ queryKey: ["regulatory"] });
      void queryClient.invalidateQueries({ queryKey: ["stock"] });
      onCreated(created.id);
    },
    onError: (caught) => setError(apiErrorMessage(caught, t)),
  });

  const addBatch = (batch: BatchOption | null) => {
    setBatchValue("");
    if (!batch || batches.some((existing) => existing.id === batch.id)) return;
    setBatches([...batches, batch]);
  };

  return (
    <Modal
      open
      title={t("regulatory.recalls.new")}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={open.isPending} disabled={!product || batches.length === 0 || reason.trim().length < 3} onClick={() => open.mutate()}>
            {t("regulatory.recalls.new")}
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
        <ProductPicker
          label={t("regulatory.common.product")}
          value={product}
          onChange={(next) => {
            setProduct(next);
            setBatches([]);
          }}
        />
        <BatchPicker label={t("regulatory.recalls.selectBatches")} productId={product?.id ?? null} status="RELEASED" value={batchValue} onChange={addBatch} />
        {batches.length === 0 ? (
          <p className="text-ink-500 text-xs sm:col-span-2">{t("regulatory.recalls.noBatchSelected")}</p>
        ) : (
          <ul className="border-ink-100 divide-ink-100 divide-y rounded-lg border sm:col-span-2">
            {batches.map((batch) => (
              <li key={batch.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <span className="text-ink-900 font-semibold">{batch.batchNumber}</span>
                <span className="text-ink-500 tabular text-xs">
                  {formatDate(batch.expiresAt)} · {formatQuantity(batch.quantityOnHand)}
                </span>
                <IconButton label={t("common.delete")} variant="danger" icon={<Trash2 className="size-4" aria-hidden />} onClick={() => setBatches(batches.filter((b) => b.id !== batch.id))} />
              </li>
            ))}
          </ul>
        )}
        <Select label={t("regulatory.recalls.severity")} value={severity} onChange={(e) => setSeverity(e.target.value)}>
          {RECALL_SEVERITIES.map((code) => (
            <option key={code} value={code}>
              {t(`regulatory.severities.${code}`)}
            </option>
          ))}
        </Select>
        <Select label={t("regulatory.recalls.initiatedBy")} value={initiatedBy} onChange={(e) => setInitiatedBy(e.target.value)}>
          {RECALL_INITIATORS.map((code) => (
            <option key={code} value={code}>
              {t(`regulatory.initiators.${code}`)}
            </option>
          ))}
        </Select>
        <Input label={t("regulatory.recalls.reference")} value={reference} onChange={(e) => setReference(e.target.value)} />
        <Textarea label={t("regulatory.recalls.reason")} required rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        <Textarea label={t("regulatory.recalls.actions")} rows={2} wrapperClassName="sm:col-span-2" value={actions} onChange={(e) => setActions(e.target.value)} />
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Fiche
// ---------------------------------------------------------------------------

function RecallDetailModal({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [recovery, setRecovery] = useState<Record<string, string>>({});
  const [notified, setNotified] = useState<Record<string, string>>({});
  const [closing, setClosing] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const recall = useQuery({ queryKey: ["regulatory", "recall", id], queryFn: () => api<RecallRow>(`/reglementation/rappels/${id}`) });
  const customers = useQuery({ queryKey: ["regulatory", "recall", id, "customers"], queryFn: () => api<AffectedCustomer[]>(`/reglementation/rappels/${id}/clients-concernes`) });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["regulatory"] });
    void queryClient.invalidateQueries({ queryKey: ["stock"] });
  };

  const saveRecovery = useMutation({
    mutationFn: () =>
      api<RecallRow>(`/reglementation/rappels/${id}/enregistrer-recuperation`, {
        method: "POST",
        body: {
          items: (recall.data?.items ?? []).map((item) => ({
            batchId: item.batchId,
            quantityRecovered: recovery[item.batchId] ?? item.quantityRecovered,
            customersNotified: Number(notified[item.batchId] ?? item.customersNotified) || 0,
          })),
        },
      }),
    onSuccess: () => {
      toast.success(t("regulatory.recalls.recoverySaved"));
      setError(null);
      invalidate();
    },
    onError: (caught) => setError(apiErrorMessage(caught, t)),
  });

  const close = useMutation({
    mutationFn: () => api<RecallRow>(`/reglementation/rappels/${id}/cloturer`, { method: "POST", body: {} }),
    onSuccess: () => {
      toast.success(t("regulatory.recalls.closed"));
      setClosing(false);
      invalidate();
    },
    onError: (caught) => {
      setClosing(false);
      toast.error(apiErrorMessage(caught, t));
    },
  });

  const data = recall.data;
  if (printing && data) return <RecallReportPaper id={id} onBack={() => setPrinting(false)} />;

  return (
    <Modal open title={data ? `${t("regulatory.recalls.report")} ${data.number}` : t("common.loading")} description={data?.product.name} onClose={onClose} size="xl">
      {!data ? (
        <div className="flex justify-center py-10">
          <Spinner />
        </div>
      ) : (
        <div className="flex flex-col gap-5 p-5">
          {error ? (
            <p className="border-bad-100 bg-bad-50 text-bad-700 rounded-md border px-3 py-2 text-sm" role="alert">
              {error}
            </p>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-3">
            <Detail label={t("common.status")}>
              <StatusBadge status={data.status} />
            </Detail>
            <Detail label={t("regulatory.recalls.severity")}>
              <SeverityBadge severity={data.severity} />
            </Detail>
            <Detail label={t("regulatory.recalls.initiatedBy")}>{t(`regulatory.initiators.${data.initiatedBy}`)}</Detail>
            <Detail label={t("regulatory.recalls.reason")} className="sm:col-span-2">
              {data.reason}
            </Detail>
            <Detail label={t("regulatory.recalls.reference")}>{data.reference ?? "—"}</Detail>
            <Detail label={t("regulatory.recalls.affected")}>{formatQuantity(data.totals.quantityAffected)}</Detail>
            <Detail label={t("regulatory.recalls.recovered")}>{formatQuantity(data.totals.quantityRecovered)}</Detail>
            <Detail label={t("regulatory.recalls.recoveryRate")}>{formatPercent(data.totals.recoveryRate)}</Detail>
          </div>

          <SectionCard title={t("regulatory.recalls.batches")}>
            <TableShell minWidth="48rem">
              <thead>
                <tr>
                  <Th>{t("regulatory.common.batch")}</Th>
                  <Th>{t("common.status")}</Th>
                  <Th align="end">{t("regulatory.recalls.inStock")}</Th>
                  <Th align="end">{t("regulatory.recalls.sold")}</Th>
                  <Th align="end">{t("regulatory.recalls.recovered")}</Th>
                  <Th align="end">{t("regulatory.recalls.customersNotified")}</Th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((item) => (
                  <Tr key={item.id}>
                    <Td className="text-ink-900 font-semibold">
                      {item.batchNumber}
                      <span className="text-ink-500 block text-xs">{formatDate(item.expiresAt)}</span>
                    </Td>
                    <Td>
                      <StatusBadge status={item.batchStatus} />
                    </Td>
                    <Td align="end" className="tabular">{formatQuantity(item.quantityInStock)}</Td>
                    <Td align="end" className="tabular">{formatQuantity(item.quantitySold)}</Td>
                    <Td align="end">
                      {data.status === "CLOSED" || !can("regulatory.update") ? (
                        <span className="tabular">{formatQuantity(item.quantityRecovered)}</span>
                      ) : (
                        <Input
                          label={t("regulatory.recalls.recovered")}
                          className="w-28 text-end"
                          type="number"
                          min="0"
                          step="0.001"
                          value={recovery[item.batchId] ?? item.quantityRecovered}
                          onChange={(e) => setRecovery({ ...recovery, [item.batchId]: e.target.value })}
                        />
                      )}
                    </Td>
                    <Td align="end">
                      {data.status === "CLOSED" || !can("regulatory.update") ? (
                        <span className="tabular">{item.customersNotified}</span>
                      ) : (
                        <Input
                          label={t("regulatory.recalls.customersNotified")}
                          className="w-24 text-end"
                          type="number"
                          min="0"
                          step="1"
                          value={notified[item.batchId] ?? String(item.customersNotified)}
                          onChange={(e) => setNotified({ ...notified, [item.batchId]: e.target.value })}
                        />
                      )}
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </TableShell>
          </SectionCard>

          <SectionCard title={t("regulatory.recalls.affectedCustomers")}>
            {customers.isLoading ? (
              <div className="flex justify-center py-6">
                <Spinner />
              </div>
            ) : (customers.data ?? []).length === 0 ? (
              <EmptyState title={t("regulatory.recalls.noCustomers")} />
            ) : (
              <TableShell minWidth="44rem">
                <thead>
                  <tr>
                    <Th>{t("regulatory.common.customer")}</Th>
                    <Th>{t("regulatory.common.batch")}</Th>
                    <Th align="end">{t("regulatory.common.quantity")}</Th>
                    <Th>{t("common.date")}</Th>
                  </tr>
                </thead>
                <tbody>
                  {(customers.data ?? []).map((row) => (
                    <Tr key={`${row.batchId}-${row.customerId}`}>
                      <Td>
                        <p className="text-ink-900 font-semibold">{row.customerName}</p>
                        <p className="text-ink-500 text-xs">
                          {row.customerCode} · {row.documentNumber ?? "—"}
                        </p>
                      </Td>
                      <Td>{row.batchNumber}</Td>
                      <Td align="end" className="tabular">{formatQuantity(row.quantity)}</Td>
                      <Td className="tabular text-xs">{formatDate(row.documentDate)}</Td>
                    </Tr>
                  ))}
                </tbody>
              </TableShell>
            )}
          </SectionCard>
        </div>
      )}

      {data ? (
        <footer className="border-ink-100 flex flex-wrap justify-end gap-2 border-t px-5 py-3">
          {can("regulatory.print") ? (
            <Button variant="secondary" icon={<Printer className="size-4" aria-hidden />} onClick={() => setPrinting(true)}>
              {t("regulatory.recalls.print")}
            </Button>
          ) : null}
          {data.status !== "CLOSED" && can("regulatory.update") ? (
            <Button variant="secondary" loading={saveRecovery.isPending} onClick={() => saveRecovery.mutate()}>
              {t("regulatory.recalls.recordRecovery")}
            </Button>
          ) : null}
          {data.status !== "CLOSED" && can("regulatory.approve") ? <Button onClick={() => setClosing(true)}>{t("regulatory.recalls.close")}</Button> : null}
        </footer>
      ) : null}

      <ConfirmDialog
        open={closing}
        title={t("regulatory.recalls.close")}
        message={t("regulatory.recalls.closeConfirm", { number: data?.number ?? "" })}
        loading={close.isPending}
        onCancel={() => setClosing(false)}
        onConfirm={() => close.mutate()}
      />
    </Modal>
  );
}
