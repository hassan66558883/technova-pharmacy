import { TRANSFER_STATUSES } from "@medpharma/shared";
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
import { SearchBox, useDetailParam, type TransferRow } from "./shared";

/** Transferts entre entrepôts (§16) : création, approbation, expédition, réception avec écarts. */
export function TransfersPage() {
  const { t } = useTranslation();
  const { can, user } = useAuth();
  const list = useListQuery();
  const [selected, setSelected] = useDetailParam();
  const [creating, setCreating] = useState(false);
  const currency = user?.companyCurrency ?? "XAF";

  const transfers = useQuery({
    queryKey: ["stock", "transfers", list.page, list.pageSize, list.q, list.filters],
    queryFn: () => apiList<TransferRow>("/stocks/transferts", { query: { page: list.page, pageSize: list.pageSize, q: list.q, status: list.filters.status, warehouseId: list.filters.warehouseId } }),
  });
  const rows = transfers.data?.data ?? [];

  return (
    <>
      <PageHeader
        title={t("stock.transfers.title")}
        subtitle={t("stock.transfers.subtitle")}
        actions={can("stock.transfer") ? <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setCreating(true)}>{t("stock.transfers.new")}</Button> : null}
      />
      <Toolbar>
        <SearchBox value={list.search} onChange={list.setSearch} placeholder={t("stock.common.searchNumber")} />
        <WarehousePicker label={t("stock.common.warehouse")} value={list.filters.warehouseId ?? ""} onChange={(id) => list.setFilter("warehouseId", id)} allowAll wrapperClassName="w-56" />
        <Select label={t("common.status")} value={list.filters.status ?? ""} onChange={(e) => list.setFilter("status", e.target.value)} wrapperClassName="w-48">
          <option value="">{t("common.all")}</option>
          {TRANSFER_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`status.${s}`)}
            </option>
          ))}
        </Select>
      </Toolbar>

      {transfers.isLoading ? (
        <TableSkeleton columns={6} />
      ) : rows.length === 0 ? (
        <div className="card">
          <EmptyState title={t("stock.transfers.empty")} description={t("stock.transfers.emptyHint")} />
        </div>
      ) : (
        <TableShell minWidth="56rem">
          <thead>
            <tr>
              <Th>{t("stock.common.number")}</Th>
              <Th>{t("stock.transfers.from")}</Th>
              <Th>{t("stock.transfers.to")}</Th>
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
                <Td>{row.fromWarehouse.name}</Td>
                <Td>{row.toWarehouse.name}</Td>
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
      {transfers.data ? <Pagination {...transfers.data.meta} onPageChange={list.setPage} /> : null}
      {creating ? <TransferFormModal onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); setSelected(id); }} /> : null}
      {selected ? <TransferDetailModal id={selected} onClose={() => setSelected(null)} /> : null}
    </>
  );
}

interface FormLine {
  key: number;
  product: ProductOption | null;
  batch: BatchOption | null;
  quantity: string;
}

let lineKey = 1;

function TransferFormModal({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [fromWarehouseId, setFrom] = useState("");
  const [toWarehouseId, setTo] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<FormLine[]>([{ key: lineKey++, product: null, batch: null, quantity: "" }]);
  const [error, setError] = useState<string | null>(null);
  const update = (key: number, patch: Partial<FormLine>) => setLines((current) => current.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const create = useMutation({
    mutationFn: (body: unknown) => api<TransferRow>("/stocks/transferts", { method: "POST", body }),
    onSuccess: (created) => {
      toast.success(t("stock.transfers.created", { number: created.number }));
      void queryClient.invalidateQueries({ queryKey: ["stock", "transfers"] });
      onCreated(created.id);
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });

  const valid = fromWarehouseId && toWarehouseId && fromWarehouseId !== toWarehouseId && lines.every((l) => l.product && Number(l.quantity) > 0);
  return (
    <Modal
      open
      title={t("stock.transfers.new")}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button loading={create.isPending} disabled={!valid} onClick={() => { setError(null); create.mutate({ fromWarehouseId, toWarehouseId, notes: notes.trim() || null, items: lines.map((l) => ({ productId: l.product?.id, batchId: l.batch?.id ?? null, quantity: l.quantity })) }); }}>
            {t("stock.transfers.create")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <WarehousePicker label={t("stock.transfers.from")} value={fromWarehouseId} onChange={setFrom} required />
          <WarehousePicker label={t("stock.transfers.to")} value={toWarehouseId} onChange={setTo} required error={toWarehouseId && toWarehouseId === fromWarehouseId ? t("stock.transfers.sameWarehouse") : undefined} />
        </div>
        {lines.map((line, index) => (
          <div key={line.key} className="border-ink-200/70 grid gap-3 rounded-xl border p-3 sm:grid-cols-[1fr_1fr_8rem_auto]">
            <ProductPicker label={`${t("stock.common.product")} ${index + 1}`} value={line.product} onChange={(product) => update(line.key, { product, batch: null })} required />
            <BatchPicker label={t("stock.common.batch")} productId={line.product?.id ?? null} warehouseId={fromWarehouseId || null} value={line.batch?.id ?? ""} onChange={(batch) => update(line.key, { batch })} allowNone status="RELEASED" />
            <Input type="number" inputMode="decimal" min="0" step="0.001" label={t("stock.common.quantity")} value={line.quantity} onChange={(e) => update(line.key, { quantity: e.target.value })} required />
            <div className="flex items-end pb-0.5">
              <IconButton label={t("common.delete")} icon={<Trash2 className="size-4" aria-hidden />} disabled={lines.length === 1} onClick={() => setLines((c) => c.filter((l) => l.key !== line.key))} />
            </div>
          </div>
        ))}
        <div>
          <Button variant="secondary" size="sm" icon={<Plus className="size-4" aria-hidden />} onClick={() => setLines((c) => [...c, { key: lineKey++, product: null, batch: null, quantity: "" }])}>
            {t("stock.common.addLine")}
          </Button>
        </div>
        <Textarea label={t("stock.common.notes")} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
        {error ? <ErrorNotice message={error} /> : null}
      </div>
    </Modal>
  );
}

function TransferDetailModal({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { can, user } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<"none" | "receive" | "cancel">("none");
  const [received, setReceived] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const currency = user?.companyCurrency ?? "XAF";

  const transfer = useQuery({ queryKey: ["stock", "transfer", id], queryFn: () => api<TransferRow>(`/stocks/transferts/${id}`) });
  const act = useMutation({
    mutationFn: ({ action, body }: { action: string; body?: unknown }) => api<TransferRow & { discrepancies?: unknown[] }>(`/stocks/transferts/${id}/${action}`, { method: "POST", body }),
    onSuccess: (result, { action }) => {
      toast.success(t(`stock.transfers.done.${action}`, { number: result.number }));
      setMode("none");
      void queryClient.invalidateQueries({ queryKey: ["stock"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });

  const data = transfer.data;
  const run = (action: string, body?: unknown) => {
    setError(null);
    act.mutate({ action, body });
  };

  return (
    <Modal open title={data ? `${t("stock.transfers.one")} ${data.number}` : t("common.loading")} description={data ? `${data.fromWarehouse.name} → ${data.toWarehouse.name}` : undefined} onClose={onClose} size="xl">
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
            <Detail label={t("stock.common.createdAt")}>{formatDateTime(data.createdAt)}</Detail>
            <Detail label={t("stock.transfers.approvedAt")}>{data.approvedAt ? formatDateTime(data.approvedAt) : "—"}</Detail>
            <Detail label={t("stock.transfers.shippedAt")}>{data.shippedAt ? formatDateTime(data.shippedAt) : "—"}</Detail>
            <Detail label={t("stock.transfers.receivedAt")}>{data.receivedAt ? formatDateTime(data.receivedAt) : "—"}</Detail>
            <Detail label={t("stock.common.value")}>{formatMoney(data.totalValue, currency)}</Detail>
            <Detail label={t("stock.common.notes")} className="sm:col-span-2 lg:col-span-4">
              <span className="whitespace-pre-line">{data.notes ?? "—"}</span>
            </Detail>
          </dl>

          <TableShell minWidth="40rem">
            <thead>
              <tr>
                <Th>{t("stock.common.product")}</Th>
                <Th>{t("stock.common.batch")}</Th>
                <Th align="end">{t("stock.common.quantity")}</Th>
                <Th align="end">{t("stock.transfers.receivedQuantity")}</Th>
                <Th align="end">{t("stock.common.unitCost")}</Th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => {
                const missing = data.status === "RECEIVED" ? Number(item.quantity) - Number(item.receivedQuantity) : 0;
                return (
                  <Tr key={item.id}>
                    <Td>
                      <p className="text-ink-900 font-semibold">{item.productName}</p>
                      <p className="text-ink-500 text-xs">{item.productCode}</p>
                    </Td>
                    <Td className="text-xs">{item.batchNumber ? `${item.batchNumber} · ${formatDate(item.batchExpiresAt)}` : t("stock.pickers.fefoAuto")}</Td>
                    <Td align="end" className="tabular font-semibold">{formatQuantity(item.quantity)}</Td>
                    <Td align="end" className="tabular">
                      {mode === "receive" ? (
                        <input type="number" inputMode="decimal" min="0" max={item.quantity} step="0.001" value={received[item.id] ?? item.quantity} onChange={(e) => setReceived((c) => ({ ...c, [item.id]: e.target.value }))} className="border-ink-200 bg-surface w-28 rounded-lg border px-2 py-1.5 text-end text-sm" aria-label={t("stock.transfers.receivedQuantity")} />
                      ) : data.status === "RECEIVED" ? (
                        <span className={missing > 0 ? "text-bad-700 font-semibold" : ""}>
                          {formatQuantity(item.receivedQuantity)}
                          {missing > 0 ? ` (−${formatQuantity(String(missing))})` : ""}
                        </span>
                      ) : (
                        "—"
                      )}
                    </Td>
                    <Td align="end" className="tabular">{formatMoney(item.unitCost, currency)}</Td>
                  </Tr>
                );
              })}
            </tbody>
          </TableShell>

          {mode === "cancel" ? <Textarea label={t("stock.common.cancelReason")} value={reason} onChange={(e) => setReason(e.target.value)} rows={2} required /> : null}
          {error ? <ErrorNotice message={error} /> : null}

          <div className="flex flex-wrap justify-end gap-2">
            {mode !== "none" ? <Button variant="secondary" onClick={() => setMode("none")}>{t("common.cancel")}</Button> : null}
            {mode === "receive" ? (
              <Button loading={act.isPending} onClick={() => run("recevoir", { items: data.items.map((i) => ({ itemId: i.id, receivedQuantity: received[i.id] ?? i.quantity })) })}>
                {t("stock.transfers.confirmReceive")}
              </Button>
            ) : null}
            {mode === "cancel" ? (
              <Button variant="danger" loading={act.isPending} disabled={reason.trim().length < 3} onClick={() => run("annuler", { reason: reason.trim() })}>
                {t("stock.transfers.confirmCancel")}
              </Button>
            ) : null}
            {mode === "none" && ["DRAFT", "PENDING_APPROVAL"].includes(data.status) && can("stock.approve") ? <Button loading={act.isPending} onClick={() => run("approuver")}>{t("stock.transfers.approve")}</Button> : null}
            {mode === "none" && data.status === "APPROVED" && can("stock.transfer") ? <Button loading={act.isPending} onClick={() => run("expedier")}>{t("stock.transfers.ship")}</Button> : null}
            {mode === "none" && data.status === "IN_TRANSIT" && can("stock.transfer") ? <Button onClick={() => setMode("receive")}>{t("stock.transfers.receive")}</Button> : null}
            {mode === "none" && ["DRAFT", "PENDING_APPROVAL", "APPROVED"].includes(data.status) && can("stock.transfer") ? <Button variant="danger" onClick={() => setMode("cancel")}>{t("stock.transfers.cancel")}</Button> : null}
          </div>
        </div>
      )}
    </Modal>
  );
}
