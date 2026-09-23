import { GOODS_RECEIPT_STATUSES } from "@medpharma/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router-dom";
import { ProductPicker, type ProductOption } from "@/components/pickers/ProductPicker";
import { WarehousePicker } from "@/components/pickers/WarehousePicker";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { Button, IconButton } from "@/components/ui/Button";
import { Detail, TableSkeleton } from "@/components/ui/Cards";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/Field";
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
import { ProductCell, ReasonDialog, SupplierPicker } from "./shared";
import type { GoodsReceiptRow, ImportShipmentRow, PurchaseOrderRow } from "./types";

/** Réceptions (§14) : depuis une commande, un dossier d'importation ou libre ; lots créés à la réception, contrôle qualité ligne par ligne. */
export function GoodsReceiptsPage() {
  const { t } = useTranslation();
  const { can, user } = useAuth();
  const list = useListQuery();
  const [params, setParams] = useSearchParams();
  const [selected, setSelected] = useDetailParam();
  const [creating, setCreating] = useState(Boolean(params.get("orderId") || params.get("shipmentId")));
  const currency = user?.companyCurrency ?? "XAF";

  const receipts = useQuery({
    queryKey: ["procurement", "receipts", list.page, list.pageSize, list.q, list.filters],
    queryFn: () => apiList<GoodsReceiptRow>("/achats/receptions", { query: { page: list.page, pageSize: list.pageSize, q: list.q, status: list.filters.status, warehouseId: list.filters.warehouseId } }),
  });
  const rows = receipts.data?.data ?? [];
  const clearSource = () => setParams((c) => { const n = new URLSearchParams(c); n.delete("orderId"); n.delete("shipmentId"); return n; });

  return (
    <>
      <PageHeader title={t("procurement.receipts.title")} subtitle={t("procurement.receipts.subtitle")} actions={can("goods_receipts.create") ? <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setCreating(true)}>{t("procurement.receipts.new")}</Button> : null} />
      <Toolbar>
        <SearchBox value={list.search} onChange={list.setSearch} placeholder={t("procurement.common.searchNumber")} />
        <WarehousePicker label={t("procurement.common.warehouse")} value={list.filters.warehouseId ?? ""} onChange={(id) => list.setFilter("warehouseId", id)} allowAll wrapperClassName="w-56" />
        <Select label={t("common.status")} value={list.filters.status ?? ""} onChange={(e) => list.setFilter("status", e.target.value)} wrapperClassName="w-48">
          <option value="">{t("common.all")}</option>
          {GOODS_RECEIPT_STATUSES.map((s) => (
            <option key={s} value={s}>{t(`status.${s}`)}</option>
          ))}
        </Select>
      </Toolbar>
      {receipts.isLoading ? (
        <TableSkeleton columns={7} />
      ) : rows.length === 0 ? (
        <div className="card"><EmptyState title={t("procurement.receipts.empty")} description={t("procurement.receipts.emptyHint")} /></div>
      ) : (
        <TableShell minWidth="60rem">
          <thead>
            <tr>
              <Th>{t("procurement.common.number")}</Th>
              <Th>{t("procurement.common.supplier")}</Th>
              <Th>{t("procurement.common.warehouse")}</Th>
              <Th>{t("procurement.receipts.source")}</Th>
              <Th align="end">{t("procurement.common.lines")}</Th>
              <Th align="end">{t("procurement.common.value")}</Th>
              <Th>{t("common.status")}</Th>
              <Th>{t("procurement.receipts.qc")}</Th>
              <Th>{t("common.date")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Tr key={row.id} onClick={() => setSelected(row.id)}>
                <Td className="text-ink-900 font-semibold">{row.number}</Td>
                <Td>{row.supplier.name}</Td>
                <Td>{row.warehouse.name}</Td>
                <Td className="text-xs">{row.purchaseOrder?.number ?? row.importShipment?.number ?? t("procurement.receipts.free")}</Td>
                <Td align="end" className="tabular">{row.items.length}</Td>
                <Td align="end" className="tabular">{formatMoney(row.totalValue, currency)}</Td>
                <Td><StatusBadge status={row.status} /></Td>
                <Td><StatusBadge status={row.qcStatus} /></Td>
                <Td className="tabular text-xs">{formatDateTime(row.receivedAt ?? row.createdAt)}</Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {receipts.data ? <Pagination {...receipts.data.meta} onPageChange={list.setPage} /> : null}
      {creating ? <ReceiptFormModal orderId={params.get("orderId")} shipmentId={params.get("shipmentId")} onClose={() => { setCreating(false); clearSource(); }} onCreated={(id) => { setCreating(false); clearSource(); setSelected(id); }} /> : null}
      {selected ? <ReceiptDetailModal id={selected} onClose={() => setSelected(null)} /> : null}
    </>
  );
}

interface FormLine {
  key: number;
  product: ProductOption | null;
  purchaseOrderItemId: string | null;
  expected: string;
  batchNumber: string;
  expiresAt: string;
  manufacturedAt: string;
  quantityReceived: string;
  unitCost: string;
  locationId: string;
}

let lineKey = 1;
const emptyLine = (): FormLine => ({ key: lineKey++, product: null, purchaseOrderItemId: null, expected: "", batchNumber: "", expiresAt: "", manufacturedAt: "", quantityReceived: "", unitCost: "", locationId: "" });

function ReceiptFormModal({ orderId, shipmentId, onClose, onCreated }: { orderId: string | null; shipmentId: string | null; onClose: () => void; onCreated: (id: string) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [source, setSource] = useState<"order" | "shipment" | "free">(shipmentId ? "shipment" : orderId ? "order" : "order");
  const [purchaseOrderId, setPurchaseOrderId] = useState(orderId ?? "");
  const [importShipmentId, setImportShipmentId] = useState(shipmentId ?? "");
  const [supplierId, setSupplierId] = useState("");
  const [warehouseId, setWarehouseId] = useState("");
  const [deliveryNoteRef, setDeliveryNoteRef] = useState("");
  const [invoiceRef, setInvoiceRef] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<FormLine[]>([emptyLine()]);
  const [error, setError] = useState<string | null>(null);

  const orders = useQuery({ queryKey: ["procurement", "orders", "receivable"], queryFn: () => apiList<PurchaseOrderRow>("/achats/commandes", { query: { receivable: true, pageSize: 100 } }), enabled: source === "order" });
  const shipments = useQuery({ queryKey: ["procurement", "shipments", "cleared"], queryFn: () => apiList<ImportShipmentRow>("/achats/importations", { query: { status: "CLEARED", pageSize: 100 } }), enabled: source === "shipment" });
  const order = useQuery({ queryKey: ["procurement", "order", purchaseOrderId], queryFn: () => api<PurchaseOrderRow>(`/achats/commandes/${purchaseOrderId}`), enabled: source === "order" && Boolean(purchaseOrderId) });
  const shipment = useQuery({ queryKey: ["procurement", "shipment", importShipmentId], queryFn: () => api<ImportShipmentRow>(`/achats/importations/${importShipmentId}`), enabled: source === "shipment" && Boolean(importShipmentId) });

  useEffect(() => {
    if (source === "order" && order.data) {
      setWarehouseId(order.data.warehouse.id);
      setLines(order.data.items.filter((i) => Number(i.remainingQuantity) > 0).map((i) => ({ ...emptyLine(), product: { id: i.product.id, code: i.product.code, name: i.product.name }, purchaseOrderItemId: i.id, expected: i.remainingQuantity, quantityReceived: i.remainingQuantity, unitCost: i.unitCostBase })));
    }
  }, [source, order.data]);
  useEffect(() => {
    if (source === "shipment" && shipment.data) {
      if (shipment.data.purchaseOrder) setWarehouseId(shipment.data.purchaseOrder.warehouseId);
      setLines(shipment.data.items.map((i) => ({ ...emptyLine(), product: { id: i.product.id, code: i.product.code, name: i.product.name }, expected: i.quantity, quantityReceived: i.quantity, unitCost: i.landedUnitCost })));
    }
  }, [source, shipment.data]);
  const update = (key: number, patch: Partial<FormLine>) => setLines((c) => c.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const create = useMutation({
    mutationFn: (body: unknown) => api<GoodsReceiptRow>("/achats/receptions", { method: "POST", body }),
    onSuccess: (created) => {
      toast.success(t("procurement.receipts.created", { number: created.number }));
      void queryClient.invalidateQueries({ queryKey: ["procurement"] });
      onCreated(created.id);
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const sourceOk = source === "order" ? Boolean(purchaseOrderId) : source === "shipment" ? Boolean(importShipmentId && warehouseId) : Boolean(supplierId && warehouseId);
  const valid = sourceOk && lines.length > 0 && lines.every((l) => l.product && l.batchNumber.trim() && l.expiresAt && Number(l.quantityReceived) > 0);
  const submit = () => {
    setError(null);
    create.mutate({
      purchaseOrderId: source === "order" ? purchaseOrderId : null, importShipmentId: source === "shipment" ? importShipmentId : null, supplierId: source === "free" ? supplierId : null, warehouseId: source === "order" ? null : warehouseId || null,
      deliveryNoteRef: deliveryNoteRef.trim() || null, invoiceRef: invoiceRef.trim() || null, notes: notes.trim() || null,
      items: lines.map((l) => ({ productId: l.product?.id, purchaseOrderItemId: l.purchaseOrderItemId, batchNumber: l.batchNumber.trim(), expiresAt: l.expiresAt, manufacturedAt: l.manufacturedAt || null, quantityReceived: l.quantityReceived, locationId: l.locationId || null, unitCost: source === "free" && l.unitCost ? l.unitCost : undefined })),
    });
  };
  return (
    <Modal open title={t("procurement.receipts.new")} onClose={onClose} size="xl" footer={<><Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button><Button loading={create.isPending} disabled={!valid} onClick={submit}>{t("procurement.receipts.prepare")}</Button></>}>
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Select label={t("procurement.receipts.source")} value={source} onChange={(e) => { setSource(e.target.value as typeof source); setLines([emptyLine()]); }}>
            <option value="order">{t("procurement.receipts.fromOrder")}</option>
            <option value="shipment">{t("procurement.receipts.fromShipment")}</option>
            <option value="free">{t("procurement.receipts.free")}</option>
          </Select>
          {source === "order" ? (
            <Select label={t("procurement.orders.one")} value={purchaseOrderId} onChange={(e) => setPurchaseOrderId(e.target.value)} required wrapperClassName="lg:col-span-2">
              <option value="">{t("procurement.receipts.chooseOrder")}</option>
              {(orders.data?.data ?? []).map((o) => (
                <option key={o.id} value={o.id}>{o.number} · {o.supplier.name} · {t(`status.${o.status}`)}</option>
              ))}
            </Select>
          ) : null}
          {source === "shipment" ? (
            <Select label={t("procurement.imports.one")} value={importShipmentId} onChange={(e) => setImportShipmentId(e.target.value)} required wrapperClassName="lg:col-span-2">
              <option value="">{t("procurement.receipts.chooseShipment")}</option>
              {(shipments.data?.data ?? []).map((s) => (
                <option key={s.id} value={s.id}>{s.number} · {s.supplier.name}</option>
              ))}
            </Select>
          ) : null}
          {source === "free" ? <SupplierPicker label={t("procurement.common.supplier")} value={supplierId} onChange={(id) => setSupplierId(id)} required wrapperClassName="lg:col-span-2" /> : null}
          <WarehousePicker label={t("procurement.common.warehouse")} value={warehouseId} onChange={setWarehouseId} required disabled={source === "order"} />
          <Input label={t("procurement.receipts.deliveryNoteRef")} value={deliveryNoteRef} onChange={(e) => setDeliveryNoteRef(e.target.value)} />
          <Input label={t("procurement.receipts.invoiceRef")} value={invoiceRef} onChange={(e) => setInvoiceRef(e.target.value)} hint={t("procurement.receipts.invoiceRefHint")} wrapperClassName="lg:col-span-2" />
        </div>
        {lines.map((line, index) => (
          <div key={line.key} className="border-ink-200/70 grid gap-3 rounded-xl border p-3 sm:grid-cols-2 lg:grid-cols-[1fr_8rem_8rem_8rem_7rem_auto]">
            <ProductPicker label={`${t("procurement.common.product")} ${index + 1}${line.expected ? ` — ${t("procurement.receipts.expected")} ${formatQuantity(line.expected)}` : ""}`} value={line.product} onChange={(product) => update(line.key, { product, unitCost: product?.purchasePrice ?? "" })} required disabled={source !== "free"} />
            <Input label={t("procurement.receipts.batchNumber")} value={line.batchNumber} onChange={(e) => update(line.key, { batchNumber: e.target.value })} required />
            <Input type="date" label={t("procurement.receipts.expiresAt")} value={line.expiresAt} onChange={(e) => update(line.key, { expiresAt: e.target.value })} required />
            <Input type="date" label={t("procurement.receipts.manufacturedAt")} value={line.manufacturedAt} onChange={(e) => update(line.key, { manufacturedAt: e.target.value })} />
            <Input type="number" inputMode="decimal" min="0" step="0.001" label={t("procurement.receipts.quantityReceived")} value={line.quantityReceived} onChange={(e) => update(line.key, { quantityReceived: e.target.value })} required />
            <div className="flex items-end pb-0.5"><IconButton label={t("common.delete")} icon={<Trash2 className="size-4" aria-hidden />} disabled={lines.length === 1} onClick={() => setLines((c) => c.filter((l) => l.key !== line.key))} /></div>
            {source === "free" ? <Input type="number" inputMode="decimal" min="0" step="0.01" label={t("procurement.common.unitCost")} value={line.unitCost} onChange={(e) => update(line.key, { unitCost: e.target.value })} /> : <p className="text-ink-500 self-end pb-2 text-xs">{t("procurement.common.unitCost")} : {line.unitCost || "—"}</p>}
          </div>
        ))}
        <div><Button variant="secondary" size="sm" icon={<Plus className="size-4" aria-hidden />} onClick={() => setLines((c) => [...c, emptyLine()])} disabled={source === "shipment"}>{t("procurement.common.addLine")}</Button></div>
        <Textarea label={t("procurement.common.notes")} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
        {error ? <ErrorNotice message={error} /> : null}
      </div>
    </Modal>
  );
}

interface QcLine {
  accepted: string;
  rejected: string;
  reason: string;
}

function ReceiptDetailModal({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { can, canAny, user } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<"none" | "qc" | "cancel">("none");
  const [qc, setQc] = useState<Record<string, QcLine>>({});
  const [qcNotes, setQcNotes] = useState("");
  const [createInvoice, setCreateInvoice] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const currency = user?.companyCurrency ?? "XAF";
  const receipt = useQuery({ queryKey: ["procurement", "receipt", id], queryFn: () => api<GoodsReceiptRow>(`/achats/receptions/${id}`) });
  const act = useMutation({
    mutationFn: ({ action, body }: { action: string; body?: unknown }) => api<GoodsReceiptRow>(`/achats/receptions/${id}/${action}`, { method: "POST", body }),
    onSuccess: (result, { action }) => {
      toast.success(t(`procurement.receipts.done.${action}`, { number: result.number, status: t(`status.${result.qcStatus}`) }));
      setMode("none");
      void queryClient.invalidateQueries({ queryKey: ["procurement"] });
      void queryClient.invalidateQueries({ queryKey: ["stock"] });
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const data = receipt.data;
  const run = (action: string, body?: unknown) => { setError(null); act.mutate({ action, body }); };
  const startQc = () => { if (!data) return; setQc(Object.fromEntries(data.items.map((i) => [i.id, { accepted: i.quantityReceived, rejected: "0", reason: "" }]))); setMode("qc"); };
  const qcValid = data ? data.items.every((i) => { const l = qc[i.id]; return l && Math.abs(Number(l.accepted) + Number(l.rejected) - Number(i.quantityReceived)) < 0.0005 && (Number(l.rejected) === 0 || l.reason.trim().length > 0); }) : false;

  return (
    <Modal open title={data ? `${t("procurement.receipts.one")} ${data.number}` : t("common.loading")} description={data ? `${data.supplier.name} → ${data.warehouse.name}` : undefined} onClose={onClose} size="xl">
      {!data ? (
        <div className="flex justify-center py-10"><Spinner /></div>
      ) : (
        <div className="flex flex-col gap-5">
          <dl className="grid gap-4 sm:grid-cols-3 lg:grid-cols-4">
            <Detail label={t("common.status")}><StatusBadge status={data.status} /></Detail>
            <Detail label={t("procurement.receipts.qc")}><StatusBadge status={data.qcStatus} /></Detail>
            <Detail label={t("procurement.receipts.source")}>
              {data.purchaseOrder ? <Link to={`/approvisionnement/commandes?id=${data.purchaseOrder.id}`} className="text-brand-700 hover:underline">{data.purchaseOrder.number}</Link> : null}
              {data.importShipment ? <Link to={`/approvisionnement/importations?id=${data.importShipment.id}`} className="text-brand-700 ms-1 hover:underline">{data.importShipment.number}</Link> : null}
              {!data.purchaseOrder && !data.importShipment ? t("procurement.receipts.free") : null}
            </Detail>
            <Detail label={t("procurement.common.value")}>{formatMoney(data.totalValue, currency)}</Detail>
            <Detail label={t("procurement.receipts.receivedAt")}>{data.receivedAt ? `${formatDateTime(data.receivedAt)} · ${data.receivedByName ?? ""}` : "—"}</Detail>
            <Detail label={t("procurement.receipts.qcAt")}>{data.qcAt ? `${formatDateTime(data.qcAt)} · ${data.qcByName ?? ""}` : "—"}</Detail>
            <Detail label={t("procurement.receipts.deliveryNoteRef")}>{data.deliveryNoteRef ?? "—"}</Detail>
            <Detail label={t("procurement.receipts.invoiceRef")}>{data.invoiceRef ?? "—"}</Detail>
            {data.supplierInvoices.length ? (
              <Detail label={t("procurement.receipts.supplierInvoice")} className="sm:col-span-3 lg:col-span-4">
                {data.supplierInvoices.map((inv) => <span key={inv.id} className="me-3">{inv.number} · {formatMoney(inv.total, inv.currency)} · {t("procurement.receipts.dueDate")} {formatDate(inv.dueDate)} · <StatusBadge status={inv.status} /></span>)}
              </Detail>
            ) : null}
            {data.qcNotes ? <Detail label={t("procurement.receipts.qcNotes")} className="sm:col-span-3 lg:col-span-4"><span className="whitespace-pre-line">{data.qcNotes}</span></Detail> : null}
            {data.notes ? <Detail label={t("procurement.common.notes")} className="sm:col-span-3 lg:col-span-4"><span className="whitespace-pre-line">{data.notes}</span></Detail> : null}
          </dl>
          <TableShell minWidth="56rem">
            <thead>
              <tr>
                <Th>{t("procurement.common.product")}</Th>
                <Th>{t("procurement.receipts.batch")}</Th>
                <Th align="end">{t("procurement.receipts.expected")}</Th>
                <Th align="end">{t("procurement.receipts.quantityReceived")}</Th>
                <Th align="end">{t("procurement.receipts.accepted")}</Th>
                <Th align="end">{t("procurement.receipts.rejected")}</Th>
                <Th>{mode === "qc" ? t("procurement.receipts.rejectReason") : t("procurement.receipts.qcResult")}</Th>
                <Th align="end">{t("procurement.common.unitCost")}</Th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => {
                const line = qc[item.id];
                return (
                  <Tr key={item.id}>
                    <Td><ProductCell product={item.product} /></Td>
                    <Td className="text-xs">
                      {item.batchNumber} · {formatDate(item.expiresAt)}
                      {item.batchStatus ? <span className="block"><StatusBadge status={item.batchStatus} /></span> : null}
                      {item.locationCode ? <span className="text-ink-500 block">{item.locationCode}</span> : null}
                    </Td>
                    <Td align="end" className="tabular">{Number(item.quantityExpected) > 0 ? formatQuantity(item.quantityExpected) : "—"}</Td>
                    <Td align="end" className="tabular font-semibold">{formatQuantity(item.quantityReceived)}</Td>
                    <Td align="end" className="tabular">
                      {mode === "qc" && line ? <input type="number" inputMode="decimal" min="0" max={item.quantityReceived} step="0.001" value={line.accepted} onChange={(e) => setQc((c) => ({ ...c, [item.id]: { ...line, accepted: e.target.value, rejected: String(Math.max(0, Number(item.quantityReceived) - Number(e.target.value || 0))) } }))} className="border-ink-200 bg-surface w-24 rounded-lg border px-2 py-1.5 text-end text-sm" aria-label={t("procurement.receipts.accepted")} /> : data.status === "COMPLETED" ? formatQuantity(item.quantityAccepted) : "—"}
                    </Td>
                    <Td align="end" className="tabular">
                      {mode === "qc" && line ? <input type="number" inputMode="decimal" min="0" max={item.quantityReceived} step="0.001" value={line.rejected} onChange={(e) => setQc((c) => ({ ...c, [item.id]: { ...line, rejected: e.target.value, accepted: String(Math.max(0, Number(item.quantityReceived) - Number(e.target.value || 0))) } }))} className="border-ink-200 bg-surface w-24 rounded-lg border px-2 py-1.5 text-end text-sm" aria-label={t("procurement.receipts.rejected")} /> : data.status === "COMPLETED" ? <span className={Number(item.quantityRejected) > 0 ? "text-bad-700 font-semibold" : ""}>{formatQuantity(item.quantityRejected)}</span> : "—"}
                    </Td>
                    <Td>
                      {mode === "qc" && line ? <input value={line.reason} disabled={Number(line.rejected) === 0} onChange={(e) => setQc((c) => ({ ...c, [item.id]: { ...line, reason: e.target.value } }))} placeholder={Number(line.rejected) > 0 ? t("procurement.receipts.reasonRequired") : ""} className="border-ink-200 bg-surface w-44 rounded-lg border px-2 py-1.5 text-sm disabled:opacity-50" aria-label={t("procurement.receipts.rejectReason")} /> : (
                        <>
                          <StatusBadge status={item.qcResult} />
                          {item.rejectReason ? <span className="text-bad-700 block text-xs">{item.rejectReason}</span> : null}
                        </>
                      )}
                    </Td>
                    <Td align="end" className="tabular">{formatMoney(item.unitCost, currency)}</Td>
                  </Tr>
                );
              })}
            </tbody>
          </TableShell>
          {mode === "qc" ? (
            <div className="flex flex-col gap-3">
              <Textarea label={t("procurement.receipts.qcNotes")} value={qcNotes} onChange={(e) => setQcNotes(e.target.value)} rows={2} />
              {!data.invoiceRef ? <Checkbox label={t("procurement.receipts.createInvoice")} description={t("procurement.receipts.createInvoiceHint")} checked={createInvoice} onChange={(e) => setCreateInvoice(e.target.checked)} /> : <Badge tone="info">{t("procurement.receipts.invoiceWillBeCreated", { ref: data.invoiceRef })}</Badge>}
            </div>
          ) : null}
          {error ? <ErrorNotice message={error} /> : null}
          <div className="flex flex-wrap justify-end gap-2">
            {mode !== "none" ? <Button variant="secondary" onClick={() => setMode("none")}>{t("common.cancel")}</Button> : null}
            {mode === "qc" ? <Button loading={act.isPending} disabled={!qcValid} onClick={() => run("controle-qualite", { notes: qcNotes.trim() || null, createSupplierInvoice: createInvoice, items: data.items.map((i) => ({ itemId: i.id, quantityAccepted: qc[i.id]?.accepted ?? "0", quantityRejected: qc[i.id]?.rejected ?? "0", rejectReason: qc[i.id]?.reason.trim() || null })) })}>{t("procurement.receipts.confirmQc")}</Button> : null}
            {mode === "none" && data.status === "DRAFT" && can("goods_receipts.receive") ? <Button loading={act.isPending} onClick={() => run("receptionner", {})}>{t("procurement.receipts.receive")}</Button> : null}
            {mode === "none" && ["RECEIVED", "IN_QUALITY_CONTROL"].includes(data.status) && canAny("quality.release", "quality.block") ? <Button onClick={startQc}>{t("procurement.receipts.startQc")}</Button> : null}
            {mode === "none" && data.status === "DRAFT" && can("goods_receipts.cancel") ? <Button variant="ghost" onClick={() => setMode("cancel")}>{t("procurement.common.cancelDoc")}</Button> : null}
          </div>
        </div>
      )}
      {mode === "cancel" ? <ReasonDialog title={t("procurement.common.cancelTitle")} confirmLabel={t("procurement.common.cancelDoc")} loading={act.isPending} error={error} onClose={() => setMode("none")} onConfirm={(reason) => run("annuler", { reason })} /> : null}
    </Modal>
  );
}
