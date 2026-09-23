import { STOCK_ADJUSTMENT_REASON_CODES, STOCK_ADJUSTMENT_STATUSES } from "@medpharma/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { BatchPicker, type BatchOption } from "@/components/pickers/BatchPicker";
import { ProductPicker, type ProductOption } from "@/components/pickers/ProductPicker";
import { WarehousePicker } from "@/components/pickers/WarehousePicker";
import { StatusBadge } from "@/components/ui/Badge";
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
import { formatDateTime, formatMoney, formatQuantity } from "@/utils/format";
import { SearchBox, SignedQuantity, useDetailParam, type AdjustmentRow } from "./shared";

/** Ajustements de stock (§36) : motif obligatoire, approbation au-delà du seuil. */
export function AdjustmentsPage() {
  const { t } = useTranslation();
  const { can, user } = useAuth();
  const list = useListQuery();
  const [selected, setSelected] = useDetailParam();
  const [creating, setCreating] = useState(false);
  const currency = user?.companyCurrency ?? "XAF";

  const adjustments = useQuery({
    queryKey: ["stock", "adjustments", list.page, list.pageSize, list.q, list.filters],
    queryFn: () => apiList<AdjustmentRow>("/stocks/ajustements", { query: { page: list.page, pageSize: list.pageSize, q: list.q, status: list.filters.status, warehouseId: list.filters.warehouseId } }),
  });
  const rows = adjustments.data?.data ?? [];

  return (
    <>
      <PageHeader
        title={t("stock.adjustments.title")}
        subtitle={t("stock.adjustments.subtitle")}
        actions={can("stock.adjust") ? <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setCreating(true)}>{t("stock.adjustments.new")}</Button> : null}
      />
      <Toolbar>
        <SearchBox value={list.search} onChange={list.setSearch} placeholder={t("stock.common.searchNumber")} />
        <WarehousePicker label={t("stock.common.warehouse")} value={list.filters.warehouseId ?? ""} onChange={(id) => list.setFilter("warehouseId", id)} allowAll wrapperClassName="w-56" />
        <Select label={t("common.status")} value={list.filters.status ?? ""} onChange={(e) => list.setFilter("status", e.target.value)} wrapperClassName="w-48">
          <option value="">{t("common.all")}</option>
          {STOCK_ADJUSTMENT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`status.${s}`)}
            </option>
          ))}
        </Select>
      </Toolbar>

      {adjustments.isLoading ? (
        <TableSkeleton columns={6} />
      ) : rows.length === 0 ? (
        <div className="card">
          <EmptyState title={t("stock.adjustments.empty")} description={t("stock.adjustments.emptyHint")} />
        </div>
      ) : (
        <TableShell minWidth="56rem">
          <thead>
            <tr>
              <Th>{t("stock.common.number")}</Th>
              <Th>{t("stock.common.warehouse")}</Th>
              <Th>{t("stock.adjustments.reasonCode")}</Th>
              <Th align="end">{t("stock.common.lines")}</Th>
              <Th align="end">{t("stock.common.value")}</Th>
              <Th>{t("common.status")}</Th>
              <Th>{t("common.date")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Tr key={row.id} onClick={() => setSelected(row.id)}>
                <Td className="text-ink-900 font-semibold">{row.number}</Td>
                <Td>{row.warehouse.name}</Td>
                <Td>
                  <p>{t(`stock.adjustmentReasons.${row.reasonCode}`)}</p>
                  <p className="text-ink-500 max-w-64 truncate text-xs" title={row.reason}>{row.reason}</p>
                </Td>
                <Td align="end" className="tabular">{row.items.length}</Td>
                <Td align="end" className="tabular">{formatMoney(row.totalValue, currency)}</Td>
                <Td>
                  <StatusBadge status={row.status} />
                </Td>
                <Td className="tabular text-xs">{formatDateTime(row.createdAt)}</Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {adjustments.data ? <Pagination {...adjustments.data.meta} onPageChange={list.setPage} /> : null}
      {creating ? <AdjustmentFormModal onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); setSelected(id); }} /> : null}
      {selected ? <AdjustmentDetailModal id={selected} onClose={() => setSelected(null)} /> : null}
    </>
  );
}

interface FormLine {
  key: number;
  product: ProductOption | null;
  batch: BatchOption | null;
  quantityAfter: string;
}

let lineKey = 1;

function AdjustmentFormModal({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [warehouseId, setWarehouseId] = useState("");
  const [reasonCode, setReasonCode] = useState<string>("COUNT_DIFFERENCE");
  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<FormLine[]>([{ key: lineKey++, product: null, batch: null, quantityAfter: "" }]);
  const [error, setError] = useState<string | null>(null);
  const update = (key: number, patch: Partial<FormLine>) => setLines((current) => current.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const create = useMutation({
    mutationFn: (body: unknown) => api<AdjustmentRow>("/stocks/ajustements", { method: "POST", body }),
    onSuccess: (created) => {
      toast.success(created.status === "APPROVED" ? t("stock.adjustments.applied", { number: created.number }) : t("stock.adjustments.pending", { number: created.number }));
      void queryClient.invalidateQueries({ queryKey: ["stock"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      onCreated(created.id);
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });

  const valid = warehouseId && reason.trim().length >= 3 && lines.every((l) => l.product && l.quantityAfter !== "" && Number(l.quantityAfter) >= 0);
  return (
    <Modal
      open
      title={t("stock.adjustments.new")}
      description={t("stock.adjustments.newHint")}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button loading={create.isPending} disabled={!valid} onClick={() => { setError(null); create.mutate({ warehouseId, reasonCode, reason: reason.trim(), notes: notes.trim() || null, items: lines.map((l) => ({ productId: l.product?.id, batchId: l.batch?.id ?? null, quantityAfter: l.quantityAfter })) }); }}>
            {t("stock.adjustments.create")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <WarehousePicker label={t("stock.common.warehouse")} value={warehouseId} onChange={setWarehouseId} required />
          <Select label={t("stock.adjustments.reasonCode")} value={reasonCode} onChange={(e) => setReasonCode(e.target.value)} required>
            {STOCK_ADJUSTMENT_REASON_CODES.map((code) => (
              <option key={code} value={code}>
                {t(`stock.adjustmentReasons.${code}`)}
              </option>
            ))}
          </Select>
        </div>
        <Textarea label={t("stock.adjustments.reason")} value={reason} onChange={(e) => setReason(e.target.value)} rows={2} required hint={t("stock.adjustments.reasonHint")} />
        {lines.map((line, index) => (
          <div key={line.key} className="border-ink-200/70 grid gap-3 rounded-xl border p-3 sm:grid-cols-[1fr_1fr_9rem_auto]">
            <ProductPicker label={`${t("stock.common.product")} ${index + 1}`} value={line.product} onChange={(product) => update(line.key, { product, batch: null })} required />
            <BatchPicker label={t("stock.common.batch")} productId={line.product?.id ?? null} warehouseId={warehouseId || null} value={line.batch?.id ?? ""} onChange={(batch) => update(line.key, { batch })} />
            <Input type="number" inputMode="decimal" min="0" step="0.001" label={t("stock.adjustments.quantityAfter")} value={line.quantityAfter} onChange={(e) => update(line.key, { quantityAfter: e.target.value })} required hint={line.batch ? `${t("stock.levels.onHand")} ${formatQuantity(line.batch.quantityOnHand)}` : undefined} />
            <div className="flex items-end pb-0.5">
              <IconButton label={t("common.delete")} icon={<Trash2 className="size-4" aria-hidden />} disabled={lines.length === 1} onClick={() => setLines((c) => c.filter((l) => l.key !== line.key))} />
            </div>
          </div>
        ))}
        <div>
          <Button variant="secondary" size="sm" icon={<Plus className="size-4" aria-hidden />} onClick={() => setLines((c) => [...c, { key: lineKey++, product: null, batch: null, quantityAfter: "" }])}>
            {t("stock.common.addLine")}
          </Button>
        </div>
        <Textarea label={t("stock.common.notes")} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
        {error ? <ErrorNotice message={error} /> : null}
      </div>
    </Modal>
  );
}

function AdjustmentDetailModal({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { can, user } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const currency = user?.companyCurrency ?? "XAF";

  const adjustment = useQuery({ queryKey: ["stock", "adjustment", id], queryFn: () => api<AdjustmentRow>(`/stocks/ajustements/${id}`) });
  const act = useMutation({
    mutationFn: ({ action, body }: { action: "approuver" | "rejeter"; body?: unknown }) => api<AdjustmentRow>(`/stocks/ajustements/${id}/${action}`, { method: "POST", body }),
    onSuccess: (result, { action }) => {
      toast.success(action === "approuver" ? t("stock.adjustments.approved", { number: result.number }) : t("stock.adjustments.rejected", { number: result.number }));
      setRejecting(false);
      void queryClient.invalidateQueries({ queryKey: ["stock"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });

  const data = adjustment.data;
  const isMine = data?.requestedById === user?.id && !user?.isSuperAdmin;
  return (
    <Modal open title={data ? `${t("stock.adjustments.one")} ${data.number}` : t("common.loading")} description={data ? `${data.warehouse.name} — ${t(`stock.adjustmentReasons.${data.reasonCode}`)}` : undefined} onClose={onClose} size="xl">
      {!data ? (
        <div className="flex justify-center py-10">
          <Spinner />
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          <dl className="grid gap-4 sm:grid-cols-3 lg:grid-cols-4">
            <Detail label={t("common.status")}>
              <StatusBadge status={data.status} />
            </Detail>
            <Detail label={t("stock.common.createdAt")}>{formatDateTime(data.createdAt)}</Detail>
            <Detail label={t("stock.adjustments.approvedAt")}>{data.approvedAt ? formatDateTime(data.approvedAt) : "—"}</Detail>
            <Detail label={t("stock.common.value")}>{formatMoney(data.totalValue, currency)}</Detail>
            <Detail label={t("stock.adjustments.reason")} className="sm:col-span-2">{data.reason}</Detail>
            <Detail label={t("stock.common.notes")} className="sm:col-span-2">{data.notes ?? "—"}</Detail>
            {data.rejectedReason ? <Detail label={t("stock.adjustments.rejectReason")} className="sm:col-span-4">{data.rejectedReason}</Detail> : null}
          </dl>

          <TableShell minWidth="44rem">
            <thead>
              <tr>
                <Th>{t("stock.common.product")}</Th>
                <Th>{t("stock.common.batch")}</Th>
                <Th align="end">{t("stock.adjustments.quantityBefore")}</Th>
                <Th align="end">{t("stock.adjustments.quantityAfter")}</Th>
                <Th align="end">{t("stock.adjustments.difference")}</Th>
                <Th align="end">{t("stock.common.value")}</Th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <Tr key={item.id}>
                  <Td>
                    <p className="text-ink-900 font-semibold">{item.productName}</p>
                    <p className="text-ink-500 text-xs">{item.productCode}</p>
                  </Td>
                  <Td className="text-xs">{item.batchNumber ?? "—"}{item.locationCode ? ` · ${item.locationCode}` : ""}</Td>
                  <Td align="end" className="tabular">{formatQuantity(item.quantityBefore)}</Td>
                  <Td align="end" className="tabular font-semibold">{formatQuantity(item.quantityAfter)}</Td>
                  <Td align="end">
                    <SignedQuantity value={item.difference} unit={item.unitSymbol} />
                  </Td>
                  <Td align="end" className="tabular">{formatMoney(item.value, currency)}</Td>
                </Tr>
              ))}
            </tbody>
          </TableShell>

          {rejecting ? <Textarea label={t("stock.adjustments.rejectReason")} value={reason} onChange={(e) => setReason(e.target.value)} rows={2} required /> : null}
          {error ? <ErrorNotice message={error} /> : null}
          {isMine && data.status === "PENDING_APPROVAL" ? <p className="text-ink-500 text-sm">{t("stock.adjustments.selfApprovalHint")}</p> : null}

          {data.status === "PENDING_APPROVAL" && can("stock.approve") ? (
            <div className="flex flex-wrap justify-end gap-2">
              {rejecting ? (
                <>
                  <Button variant="secondary" onClick={() => setRejecting(false)}>{t("common.cancel")}</Button>
                  <Button variant="danger" loading={act.isPending} disabled={reason.trim().length < 3} onClick={() => { setError(null); act.mutate({ action: "rejeter", body: { reason: reason.trim() } }); }}>
                    {t("stock.adjustments.confirmReject")}
                  </Button>
                </>
              ) : (
                <>
                  <Button variant="danger" onClick={() => setRejecting(true)}>{t("stock.adjustments.reject")}</Button>
                  <Button loading={act.isPending} disabled={isMine} onClick={() => { setError(null); act.mutate({ action: "approuver" }); }}>
                    {t("stock.adjustments.approve")}
                  </Button>
                </>
              )}
            </div>
          ) : null}
        </div>
      )}
    </Modal>
  );
}
