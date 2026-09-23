import { INVENTORY_COUNT_STATUSES } from "@medpharma/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { WarehousePicker } from "@/components/pickers/WarehousePicker";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Detail, TableSkeleton } from "@/components/ui/Cards";
import { Select, Textarea } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { PageHeader } from "@/components/ui/PageHeader";
import { ErrorNotice, Spinner } from "@/components/ui/Spinner";
import { EmptyState, Pagination, TableShell, Td, Th, Toolbar, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { useListQuery } from "@/hooks/useListQuery";
import { api, apiList } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatDateTime, formatQuantity } from "@/utils/format";
import { SearchBox, SignedQuantity, useDetailParam, type CountRow } from "./shared";

/** Inventaires physiques : comptage ligne par ligne, clôture, approbation qui génère l'ajustement. */
export function InventoryCountsPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const list = useListQuery();
  const [selected, setSelected] = useDetailParam();
  const [creating, setCreating] = useState(false);

  const counts = useQuery({
    queryKey: ["stock", "counts", list.page, list.pageSize, list.q, list.filters],
    queryFn: () => apiList<CountRow>("/stocks/inventaires", { query: { page: list.page, pageSize: list.pageSize, q: list.q, status: list.filters.status, warehouseId: list.filters.warehouseId } }),
  });
  const rows = counts.data?.data ?? [];

  return (
    <>
      <PageHeader
        title={t("stock.counts.title")}
        subtitle={t("stock.counts.subtitle")}
        actions={can("stock.adjust") ? <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setCreating(true)}>{t("stock.counts.new")}</Button> : null}
      />
      <Toolbar>
        <SearchBox value={list.search} onChange={list.setSearch} placeholder={t("stock.common.searchNumber")} />
        <WarehousePicker label={t("stock.common.warehouse")} value={list.filters.warehouseId ?? ""} onChange={(id) => list.setFilter("warehouseId", id)} allowAll wrapperClassName="w-56" />
        <Select label={t("common.status")} value={list.filters.status ?? ""} onChange={(e) => list.setFilter("status", e.target.value)} wrapperClassName="w-48">
          <option value="">{t("common.all")}</option>
          {INVENTORY_COUNT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`status.${s}`)}
            </option>
          ))}
        </Select>
      </Toolbar>

      {counts.isLoading ? (
        <TableSkeleton columns={6} />
      ) : rows.length === 0 ? (
        <div className="card">
          <EmptyState title={t("stock.counts.empty")} description={t("stock.counts.emptyHint")} />
        </div>
      ) : (
        <TableShell minWidth="52rem">
          <thead>
            <tr>
              <Th>{t("stock.common.number")}</Th>
              <Th>{t("stock.common.warehouse")}</Th>
              <Th align="end">{t("stock.counts.progress")}</Th>
              <Th align="end">{t("stock.counts.discrepancies")}</Th>
              <Th>{t("common.status")}</Th>
              <Th>{t("common.date")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Tr key={row.id} onClick={() => setSelected(row.id)}>
                <Td className="text-ink-900 font-semibold">{row.number}</Td>
                <Td>{row.warehouse.name}</Td>
                <Td align="end" className="tabular">
                  {row.countedCount} / {row.itemCount}
                </Td>
                <Td align="end">
                  <Badge tone={row.discrepancyCount > 0 ? "warning" : "success"}>{row.discrepancyCount}</Badge>
                </Td>
                <Td>
                  <StatusBadge status={row.status} />
                </Td>
                <Td className="tabular text-xs">{formatDateTime(row.createdAt)}</Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {counts.data ? <Pagination {...counts.data.meta} onPageChange={list.setPage} /> : null}
      {creating ? <CountFormModal onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); setSelected(id); }} /> : null}
      {selected ? <CountDetailModal id={selected} onClose={() => setSelected(null)} /> : null}
    </>
  );
}

function CountFormModal({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [warehouseId, setWarehouseId] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: () => api<CountRow>("/stocks/inventaires", { method: "POST", body: { warehouseId, notes: notes.trim() || null } }),
    onSuccess: (created) => {
      toast.success(t("stock.counts.created", { number: created.number, count: created.itemCount }));
      void queryClient.invalidateQueries({ queryKey: ["stock", "counts"] });
      onCreated(created.id);
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  return (
    <Modal
      open
      title={t("stock.counts.new")}
      description={t("stock.counts.newHint")}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button loading={create.isPending} disabled={!warehouseId} onClick={() => { setError(null); create.mutate(); }}>{t("stock.counts.create")}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <WarehousePicker label={t("stock.common.warehouse")} value={warehouseId} onChange={setWarehouseId} required />
        <Textarea label={t("stock.common.notes")} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
        {error ? <ErrorNotice message={error} /> : null}
      </div>
    </Modal>
  );
}

function CountDetailModal({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const count = useQuery({ queryKey: ["stock", "count", id], queryFn: () => api<CountRow>(`/stocks/inventaires/${id}`) });
  const act = useMutation({
    mutationFn: ({ action, body }: { action: string; body?: unknown }) => api<CountRow>(`/stocks/inventaires/${id}/${action}`, { method: "POST", body }),
    onSuccess: (result, { action }) => {
      toast.success(t(`stock.counts.done.${action}`, { number: result.number }));
      setEdits({});
      setCancelling(false);
      void queryClient.invalidateQueries({ queryKey: ["stock"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });

  const data = count.data;
  const editable = data?.status === "IN_PROGRESS" && can("stock.adjust");
  const dirty = Object.keys(edits).length > 0;
  const run = (action: string, body?: unknown) => {
    setError(null);
    act.mutate({ action, body });
  };

  return (
    <Modal open title={data ? `${t("stock.counts.one")} ${data.number}` : t("common.loading")} description={data?.warehouse.name} onClose={onClose} size="xl">
      {!data ? (
        <div className="flex justify-center py-10">
          <Spinner />
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          <dl className="grid gap-4 sm:grid-cols-3 lg:grid-cols-5">
            <Detail label={t("common.status")}>
              <StatusBadge status={data.status} />
            </Detail>
            <Detail label={t("stock.counts.startedAt")}>{data.startedAt ? formatDateTime(data.startedAt) : "—"}</Detail>
            <Detail label={t("stock.counts.completedAt")}>{data.completedAt ? formatDateTime(data.completedAt) : "—"}</Detail>
            <Detail label={t("stock.counts.progress")}>
              <span className="tabular">{data.countedCount} / {data.itemCount}</span>
            </Detail>
            <Detail label={t("stock.counts.discrepancies")}>
              <Badge tone={data.discrepancyCount > 0 ? "warning" : "success"}>{data.discrepancyCount}</Badge>
            </Detail>
            {data.adjustmentId ? (
              <Detail label={t("stock.counts.adjustmentLink")}>
                <Link to={`/stocks/ajustements?id=${data.adjustmentId}`} className="text-brand-700 font-semibold hover:underline" onClick={onClose}>
                  {t("stock.counts.openAdjustment")}
                </Link>
              </Detail>
            ) : null}
            {data.notes ? <Detail label={t("stock.common.notes")} className="sm:col-span-3 lg:col-span-4"><span className="whitespace-pre-line">{data.notes}</span></Detail> : null}
          </dl>

          <TableShell minWidth="44rem">
            <thead>
              <tr>
                <Th>{t("stock.common.product")}</Th>
                <Th>{t("stock.common.batch")}</Th>
                <Th align="end">{t("stock.counts.expected")}</Th>
                <Th align="end">{t("stock.counts.counted")}</Th>
                <Th align="end">{t("stock.counts.difference")}</Th>
              </tr>
            </thead>
            <tbody>
              {(data.items ?? []).map((item) => {
                const draft = edits[item.id];
                const countedValue = draft ?? item.countedQuantity ?? "";
                const diff = countedValue === "" ? null : (Number(countedValue) - Number(item.expectedQuantity)).toFixed(3);
                const tone = diff === null ? "" : Number(diff) === 0 ? "" : Number(diff) < 0 ? "bg-bad-50/60" : "bg-warn-50/60";
                return (
                  <Tr key={item.id} className={tone}>
                    <Td>
                      <p className="text-ink-900 font-semibold">{item.productName}</p>
                      <p className="text-ink-500 text-xs">{item.productCode}{item.locationCode ? ` · ${item.locationCode}` : ""}</p>
                    </Td>
                    <Td className="text-xs">{item.batchNumber ? `${item.batchNumber} · ${formatDate(item.batchExpiresAt)}` : "—"}</Td>
                    <Td align="end" className="tabular">{formatQuantity(item.expectedQuantity)}</Td>
                    <Td align="end">
                      {editable ? (
                        <input type="number" inputMode="decimal" min="0" step="0.001" value={countedValue} onChange={(e) => setEdits((c) => ({ ...c, [item.id]: e.target.value }))} className="border-ink-200 bg-surface w-28 rounded-lg border px-2 py-1.5 text-end text-sm" aria-label={t("stock.counts.counted")} />
                      ) : item.countedQuantity === null ? (
                        <Badge tone="neutral">{t("stock.counts.uncounted")}</Badge>
                      ) : (
                        <span className="tabular font-semibold">{formatQuantity(item.countedQuantity)}</span>
                      )}
                    </Td>
                    <Td align="end">{diff === null ? "—" : Number(diff) === 0 ? <span className="text-ink-400">0</span> : <SignedQuantity value={diff} />}</Td>
                  </Tr>
                );
              })}
            </tbody>
          </TableShell>

          {cancelling ? <Textarea label={t("stock.common.cancelReason")} value={reason} onChange={(e) => setReason(e.target.value)} rows={2} required /> : null}
          {error ? <ErrorNotice message={error} /> : null}

          <div className="flex flex-wrap justify-end gap-2">
            {cancelling ? (
              <>
                <Button variant="secondary" onClick={() => setCancelling(false)}>{t("common.cancel")}</Button>
                <Button variant="danger" loading={act.isPending} disabled={reason.trim().length < 3} onClick={() => run("annuler", { reason: reason.trim() })}>{t("stock.counts.confirmCancel")}</Button>
              </>
            ) : (
              <>
                {["IN_PROGRESS", "PENDING_APPROVAL"].includes(data.status) && can("stock.adjust") ? <Button variant="danger" onClick={() => setCancelling(true)}>{t("stock.counts.cancel")}</Button> : null}
                {editable ? (
                  <Button variant="secondary" loading={act.isPending} disabled={!dirty} onClick={() => run("comptages", { entries: Object.entries(edits).filter(([, v]) => v !== "").map(([itemId, countedQuantity]) => ({ itemId, countedQuantity })) })}>
                    {t("stock.counts.saveCounts")}
                  </Button>
                ) : null}
                {editable ? <Button loading={act.isPending} disabled={dirty || data.countedCount < data.itemCount} onClick={() => run("cloturer")} title={data.countedCount < data.itemCount ? t("stock.counts.closeHint") : undefined}>{t("stock.counts.close")}</Button> : null}
                {data.status === "PENDING_APPROVAL" && can("stock.approve") ? <Button loading={act.isPending} onClick={() => run("approuver")}>{t("stock.counts.approve")}</Button> : null}
              </>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
