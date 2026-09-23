import { PURCHASE_RETURN_STATUSES } from "@medpharma/shared";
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
import { formatDate, formatDateTime, formatMoney, formatQuantity } from "@/utils/format";
import { SearchBox, useDetailParam } from "../stock/shared";
import { ProductCell, ReasonDialog, SupplierPicker, ValueDialog } from "./shared";
import type { PurchaseReturnRow } from "./types";

/** Retours fournisseurs (§22) : demande motivée, approbation, expédition qui sort le stock, clôture avec l'avoir. */
export function PurchaseReturnsPage() {
  const { t } = useTranslation();
  const { can, user } = useAuth();
  const list = useListQuery();
  const [selected, setSelected] = useDetailParam();
  const [creating, setCreating] = useState(false);
  const currency = user?.companyCurrency ?? "XAF";

  const returns = useQuery({
    queryKey: ["procurement", "returns", list.page, list.pageSize, list.q, list.filters],
    queryFn: () => apiList<PurchaseReturnRow>("/achats/retours", { query: { page: list.page, pageSize: list.pageSize, q: list.q, status: list.filters.status, warehouseId: list.filters.warehouseId } }),
  });
  const rows = returns.data?.data ?? [];

  return (
    <>
      <PageHeader title={t("procurement.returns.title")} subtitle={t("procurement.returns.subtitle")} actions={can("purchase_returns.create") ? <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setCreating(true)}>{t("procurement.returns.new")}</Button> : null} />
      <Toolbar>
        <SearchBox value={list.search} onChange={list.setSearch} placeholder={t("procurement.common.searchNumber")} />
        <WarehousePicker label={t("procurement.common.warehouse")} value={list.filters.warehouseId ?? ""} onChange={(id) => list.setFilter("warehouseId", id)} allowAll wrapperClassName="w-56" />
        <Select label={t("common.status")} value={list.filters.status ?? ""} onChange={(e) => list.setFilter("status", e.target.value)} wrapperClassName="w-48">
          <option value="">{t("common.all")}</option>
          {PURCHASE_RETURN_STATUSES.map((s) => (
            <option key={s} value={s}>{t(`status.${s}`)}</option>
          ))}
        </Select>
      </Toolbar>
      {returns.isLoading ? (
        <TableSkeleton columns={6} />
      ) : rows.length === 0 ? (
        <div className="card"><EmptyState title={t("procurement.returns.empty")} description={t("procurement.returns.emptyHint")} /></div>
      ) : (
        <TableShell minWidth="56rem">
          <thead>
            <tr>
              <Th>{t("procurement.common.number")}</Th>
              <Th>{t("procurement.common.supplier")}</Th>
              <Th>{t("procurement.common.warehouse")}</Th>
              <Th>{t("procurement.common.reason")}</Th>
              <Th align="end">{t("procurement.common.value")}</Th>
              <Th>{t("common.status")}</Th>
              <Th>{t("common.date")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Tr key={row.id} onClick={() => setSelected(row.id)}>
                <Td className="text-ink-900 font-semibold">{row.number}</Td>
                <Td>{row.supplier.name}</Td>
                <Td>{row.warehouse.name}</Td>
                <Td className="max-w-64 truncate text-xs">{row.reason}</Td>
                <Td align="end" className="tabular">{formatMoney(row.totalValue, currency)}</Td>
                <Td><StatusBadge status={row.status} /></Td>
                <Td className="tabular text-xs">{formatDateTime(row.createdAt)}</Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {returns.data ? <Pagination {...returns.data.meta} onPageChange={list.setPage} /> : null}
      {creating ? <ReturnFormModal onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); setSelected(id); }} /> : null}
      {selected ? <ReturnDetailModal id={selected} onClose={() => setSelected(null)} /> : null}
    </>
  );
}

interface FormLine {
  key: number;
  product: ProductOption | null;
  batch: BatchOption | null;
  quantity: string;
  reason: string;
}

let lineKey = 1;

function ReturnFormModal({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [supplierId, setSupplierId] = useState("");
  const [warehouseId, setWarehouseId] = useState("");
  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<FormLine[]>([{ key: lineKey++, product: null, batch: null, quantity: "", reason: "" }]);
  const [error, setError] = useState<string | null>(null);
  const update = (key: number, patch: Partial<FormLine>) => setLines((c) => c.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const create = useMutation({
    mutationFn: (body: unknown) => api<PurchaseReturnRow>("/achats/retours", { method: "POST", body }),
    onSuccess: (created) => {
      toast.success(t("procurement.returns.created", { number: created.number }));
      void queryClient.invalidateQueries({ queryKey: ["procurement"] });
      onCreated(created.id);
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const valid = supplierId && warehouseId && reason.trim().length >= 3 && lines.every((l) => l.product && Number(l.quantity) > 0);
  return (
    <Modal open title={t("procurement.returns.new")} onClose={onClose} size="lg" footer={<><Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button><Button loading={create.isPending} disabled={!valid} onClick={() => { setError(null); create.mutate({ supplierId, warehouseId, reason: reason.trim(), notes: notes.trim() || null, items: lines.map((l) => ({ productId: l.product?.id, batchId: l.batch?.id ?? null, quantity: l.quantity, reason: l.reason.trim() || null })) }); }}>{t("common.create")}</Button></>}>
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <SupplierPicker label={t("procurement.common.supplier")} value={supplierId} onChange={(id) => setSupplierId(id)} required />
          <WarehousePicker label={t("procurement.common.warehouse")} value={warehouseId} onChange={setWarehouseId} required />
        </div>
        <Textarea label={t("procurement.common.reason")} value={reason} onChange={(e) => setReason(e.target.value)} rows={2} required />
        {lines.map((line, index) => (
          <div key={line.key} className="border-ink-200/70 grid gap-3 rounded-xl border p-3 sm:grid-cols-[1fr_1fr_7rem_1fr_auto]">
            <ProductPicker label={`${t("procurement.common.product")} ${index + 1}`} value={line.product} onChange={(product) => update(line.key, { product, batch: null })} required />
            <BatchPicker label={t("procurement.receipts.batch")} productId={line.product?.id ?? null} warehouseId={warehouseId || null} value={line.batch?.id ?? ""} onChange={(batch) => update(line.key, { batch })} allowNone />
            <Input type="number" inputMode="decimal" min="0" step="0.001" label={t("procurement.common.quantity")} value={line.quantity} onChange={(e) => update(line.key, { quantity: e.target.value })} required />
            <Input label={t("procurement.returns.lineReason")} value={line.reason} onChange={(e) => update(line.key, { reason: e.target.value })} />
            <div className="flex items-end pb-0.5"><IconButton label={t("common.delete")} icon={<Trash2 className="size-4" aria-hidden />} disabled={lines.length === 1} onClick={() => setLines((c) => c.filter((l) => l.key !== line.key))} /></div>
          </div>
        ))}
        <div><Button variant="secondary" size="sm" icon={<Plus className="size-4" aria-hidden />} onClick={() => setLines((c) => [...c, { key: lineKey++, product: null, batch: null, quantity: "", reason: "" }])}>{t("procurement.common.addLine")}</Button></div>
        <Textarea label={t("procurement.common.notes")} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
        {error ? <ErrorNotice message={error} /> : null}
      </div>
    </Modal>
  );
}

function ReturnDetailModal({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { can, user } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<"reject" | "cancel" | "close" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const currency = user?.companyCurrency ?? "XAF";
  const row = useQuery({ queryKey: ["procurement", "return", id], queryFn: () => api<PurchaseReturnRow>(`/achats/retours/${id}`) });
  const act = useMutation({
    mutationFn: ({ action, body }: { action: string; body?: unknown }) => api<PurchaseReturnRow>(`/achats/retours/${id}/${action}`, { method: "POST", body }),
    onSuccess: (result, { action }) => {
      toast.success(t(`procurement.returns.done.${action}`, { number: result.number }));
      setDialog(null);
      void queryClient.invalidateQueries({ queryKey: ["procurement"] });
      void queryClient.invalidateQueries({ queryKey: ["stock"] });
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const data = row.data;
  const run = (action: string, body?: unknown) => { setError(null); act.mutate({ action, body }); };
  return (
    <Modal open title={data ? `${t("procurement.returns.one")} ${data.number}` : t("common.loading")} description={data ? `${data.warehouse.name} → ${data.supplier.name}` : undefined} onClose={onClose} size="xl">
      {!data ? (
        <div className="flex justify-center py-10"><Spinner /></div>
      ) : (
        <div className="flex flex-col gap-5">
          <dl className="grid gap-4 sm:grid-cols-3 lg:grid-cols-4">
            <Detail label={t("common.status")}><StatusBadge status={data.status} /></Detail>
            <Detail label={t("procurement.requests.requestedBy")}>{data.requestedByName ?? "—"}</Detail>
            <Detail label={t("procurement.requests.approvedBy")}>{data.approvedByName ? `${data.approvedByName} · ${formatDateTime(data.approvedAt)}` : "—"}</Detail>
            <Detail label={t("procurement.returns.shippedAt")}>{data.shippedAt ? formatDateTime(data.shippedAt) : "—"}</Detail>
            <Detail label={t("procurement.common.value")}>{formatMoney(data.totalValue, currency)}</Detail>
            <Detail label={t("procurement.returns.creditNoteRef")}>{data.creditNoteRef ?? "—"}</Detail>
            <Detail label={t("procurement.receipts.one")}>{data.goodsReceipt?.number ?? "—"}</Detail>
            <Detail label={t("procurement.common.createdAt")}>{formatDateTime(data.createdAt)}</Detail>
            <Detail label={t("procurement.common.reason")} className="sm:col-span-3 lg:col-span-4"><span className="whitespace-pre-line">{data.reason}</span></Detail>
            {data.rejectedReason ? <Detail label={t("procurement.common.rejectedReason")} className="sm:col-span-3 lg:col-span-4"><span className="text-bad-700">{data.rejectedReason}</span></Detail> : null}
            {data.notes ? <Detail label={t("procurement.common.notes")} className="sm:col-span-3 lg:col-span-4"><span className="whitespace-pre-line">{data.notes}</span></Detail> : null}
          </dl>
          <TableShell minWidth="40rem">
            <thead>
              <tr>
                <Th>{t("procurement.common.product")}</Th>
                <Th>{t("procurement.receipts.batch")}</Th>
                <Th align="end">{t("procurement.common.quantity")}</Th>
                <Th align="end">{t("procurement.common.unitCost")}</Th>
                <Th align="end">{t("procurement.common.value")}</Th>
                <Th>{t("procurement.returns.lineReason")}</Th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <Tr key={item.id}>
                  <Td><ProductCell product={item.product} /></Td>
                  <Td className="text-xs">{item.batchNumber ? `${item.batchNumber} · ${formatDate(item.batchExpiresAt)}` : "—"}</Td>
                  <Td align="end" className="tabular font-semibold">{formatQuantity(item.quantity)}</Td>
                  <Td align="end" className="tabular">{formatMoney(item.unitCost, currency)}</Td>
                  <Td align="end" className="tabular">{formatMoney(item.value, currency)}</Td>
                  <Td className="text-xs">{item.reason ?? "—"}</Td>
                </Tr>
              ))}
            </tbody>
          </TableShell>
          {error ? <ErrorNotice message={error} /> : null}
          <div className="flex flex-wrap justify-end gap-2">
            {data.status === "REQUESTED" && can("purchase_returns.approve") && data.requestedByName !== user?.fullName ? <Button loading={act.isPending} onClick={() => run("approuver")}>{t("procurement.common.approve")}</Button> : null}
            {data.status === "REQUESTED" && can("purchase_returns.reject") ? <Button variant="danger" onClick={() => setDialog("reject")}>{t("procurement.common.reject")}</Button> : null}
            {data.status === "APPROVED" && can("purchase_returns.update") ? <Button loading={act.isPending} onClick={() => run("expedier")}>{t("procurement.returns.ship")}</Button> : null}
            {data.status === "RECEIVED" && can("purchase_returns.update") ? <Button onClick={() => setDialog("close")}>{t("procurement.returns.close")}</Button> : null}
            {["REQUESTED", "APPROVED"].includes(data.status) && can("purchase_returns.cancel") ? <Button variant="ghost" onClick={() => setDialog("cancel")}>{t("procurement.common.cancelDoc")}</Button> : null}
          </div>
        </div>
      )}
      {dialog === "reject" || dialog === "cancel" ? <ReasonDialog title={dialog === "reject" ? t("procurement.common.rejectTitle") : t("procurement.common.cancelTitle")} confirmLabel={dialog === "reject" ? t("procurement.common.reject") : t("procurement.common.cancelDoc")} loading={act.isPending} error={error} onClose={() => setDialog(null)} onConfirm={(reason) => run(dialog === "reject" ? "rejeter" : "annuler", { reason })} /> : null}
      {dialog === "close" ? <ValueDialog title={t("procurement.returns.close")} label={t("procurement.returns.creditNoteRef")} confirmLabel={t("procurement.returns.close")} loading={act.isPending} error={error} onClose={() => setDialog(null)} onConfirm={(creditNoteRef) => run("cloturer", { creditNoteRef })} /> : null}
    </Modal>
  );
}
