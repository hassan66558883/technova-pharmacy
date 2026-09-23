import { RETURN_CONDITIONS, RETURN_STATUSES } from "@medpharma/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { BatchPicker, type BatchOption } from "@/components/pickers/BatchPicker";
import { CustomerPicker, type CustomerOption } from "@/components/pickers/CustomerPicker";
import { ProductPicker, type ProductOption } from "@/components/pickers/ProductPicker";
import { WarehousePicker } from "@/components/pickers/WarehousePicker";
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
import { formatDate, formatDateTime, formatMoney, formatQuantity } from "@/utils/format";
import { ReasonDialog, SearchBox, useCurrency, useDetailParam } from "./shared";
import type { CreditNoteRow, InvoiceRow, SalesReturnRow } from "./types";

/** Retours clients (§22) : demande, approbation, réception en quarantaine, contrôle qualité ligne par ligne, avoir. */
export function SalesReturnsPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const list = useListQuery();
  const [selected, setSelected] = useDetailParam();
  const [creating, setCreating] = useState(false);
  const currency = useCurrency();

  const returns = useQuery({
    queryKey: ["sales", "returns", list.page, list.pageSize, list.q, list.filters],
    queryFn: () => apiList<SalesReturnRow>("/ventes/retours", { query: { page: list.page, pageSize: list.pageSize, q: list.q, status: list.filters.status, warehouseId: list.filters.warehouseId } }),
  });
  const rows = returns.data?.data ?? [];

  return (
    <>
      <PageHeader title={t("sales.returns.title")} subtitle={t("sales.returns.subtitle")} actions={can("sales_returns.create") ? <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setCreating(true)}>{t("sales.returns.new")}</Button> : null} />
      <Toolbar>
        <SearchBox value={list.search} onChange={list.setSearch} placeholder={t("sales.common.searchPlaceholder")} />
        <Select label={t("common.status")} value={list.filters.status ?? ""} onChange={(e) => list.setFilter("status", e.target.value)} wrapperClassName="w-48">
          <option value="">{t("common.all")}</option>
          {RETURN_STATUSES.map((s) => (
            <option key={s} value={s}>{t(`status.${s}`)}</option>
          ))}
        </Select>
        <WarehousePicker label={t("sales.common.warehouse")} value={list.filters.warehouseId ?? ""} onChange={(id) => list.setFilter("warehouseId", id)} allowAll wrapperClassName="w-56" />
      </Toolbar>
      {returns.isLoading ? (
        <TableSkeleton columns={6} />
      ) : rows.length === 0 ? (
        <div className="card"><EmptyState title={t("sales.returns.empty")} description={t("sales.returns.emptyHint")} /></div>
      ) : (
        <TableShell minWidth="56rem">
          <thead>
            <tr>
              <Th>{t("sales.common.number")}</Th>
              <Th>{t("sales.common.customer")}</Th>
              <Th>{t("sales.common.warehouse")}</Th>
              <Th>{t("sales.common.reason")}</Th>
              <Th align="end">{t("sales.returns.value")}</Th>
              <Th>{t("common.status")}</Th>
              <Th>{t("common.date")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Tr key={row.id} onClick={() => setSelected(row.id)}>
                <Td className="text-ink-900 font-semibold">{row.number}</Td>
                <Td>{row.customer.name}</Td>
                <Td>{row.warehouse.name}</Td>
                <Td className="max-w-xs truncate">{row.reason}</Td>
                <Td align="end" className="tabular font-semibold">{formatMoney(row.totalValue, currency)}</Td>
                <Td><StatusBadge status={row.status} /></Td>
                <Td className="tabular text-xs">{formatDateTime(row.createdAt)}</Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {returns.data ? <Pagination {...returns.data.meta} onPageChange={list.setPage} /> : null}
      {creating ? <ReturnFormModal onClose={() => setCreating(false)} onSaved={(id) => { setCreating(false); setSelected(id); }} /> : null}
      {selected ? <ReturnDetailModal id={selected} onClose={() => setSelected(null)} /> : null}
    </>
  );
}

interface ReturnLine { key: number; product: ProductOption | null; batch: BatchOption | null; quantity: string; condition: string; notes: string }
let returnKey = 1;
const emptyLine = (): ReturnLine => ({ key: returnKey++, product: null, batch: null, quantity: "1", condition: "GOOD", notes: "" });

function ReturnFormModal({ onClose, onSaved }: { onClose: () => void; onSaved: (id: string) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [customer, setCustomer] = useState<CustomerOption | null>(null);
  const [warehouseId, setWarehouseId] = useState("");
  const [invoiceId, setInvoiceId] = useState("");
  const [reason, setReason] = useState("");
  const [lines, setLines] = useState<ReturnLine[]>([emptyLine()]);
  const [error, setError] = useState<string | null>(null);
  const update = (key: number, patch: Partial<ReturnLine>) => setLines((c) => c.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const invoices = useQuery({
    queryKey: ["sales", "invoices", "for-return", customer?.id],
    queryFn: () => apiList<InvoiceRow>("/ventes/factures", { query: { customerId: customer?.id, pageSize: 100 } }),
    enabled: Boolean(customer),
  });
  const create = useMutation({
    mutationFn: (body: unknown) => api<SalesReturnRow>("/ventes/retours", { method: "POST", body }),
    onSuccess: (created) => {
      toast.success(t("sales.returns.created", { number: created.number }));
      void queryClient.invalidateQueries({ queryKey: ["sales", "returns"] });
      onSaved(created.id);
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const valid = customer && warehouseId && reason.trim().length >= 3 && lines.every((l) => l.product && Number(l.quantity) > 0);
  return (
    <Modal
      open
      title={t("sales.returns.new")}
      description={t("sales.returns.newHint")}
      onClose={onClose}
      size="xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button loading={create.isPending} disabled={!valid} onClick={() => { setError(null); create.mutate({ customerId: customer?.id, warehouseId, invoiceId: invoiceId || null, reason: reason.trim(), items: lines.map((l) => ({ productId: l.product?.id, batchId: l.batch?.id ?? null, quantity: l.quantity, condition: l.condition, notes: l.notes.trim() || null })) }); }}>
            {t("common.create")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <CustomerPicker label={t("sales.common.customer")} value={customer} onChange={(c) => { setCustomer(c); setInvoiceId(""); }} required />
          <WarehousePicker label={t("sales.common.warehouse")} value={warehouseId} onChange={setWarehouseId} required />
          <Select label={t("sales.returns.originInvoice")} value={invoiceId} onChange={(e) => setInvoiceId(e.target.value)} disabled={!customer}>
            <option value="">{t("sales.creditNotes.noInvoice")}</option>
            {(invoices.data?.data ?? []).filter((i) => i.status !== "DRAFT" && i.status !== "CANCELLED").map((i) => (
              <option key={i.id} value={i.id}>{i.number} — {formatDate(i.issueDate)}</option>
            ))}
          </Select>
        </div>
        <Textarea label={t("sales.common.reason")} value={reason} onChange={(e) => setReason(e.target.value)} rows={2} required />
        {lines.map((line, index) => (
          <div key={line.key} className="border-ink-200/70 grid gap-3 rounded-xl border p-3 sm:grid-cols-[1fr_1fr_6rem_9rem_1fr_auto]">
            <ProductPicker label={`${t("sales.lines.product")} ${index + 1}`} value={line.product} onChange={(product) => update(line.key, { product, batch: null })} required />
            <BatchPicker label={t("sales.returns.originBatch")} productId={line.product?.id ?? null} value={line.batch?.id ?? ""} onChange={(batch) => update(line.key, { batch })} allowNone />
            <Input type="number" inputMode="decimal" min="0" step="0.001" label={t("sales.lines.quantity")} value={line.quantity} onChange={(e) => update(line.key, { quantity: e.target.value })} required />
            <Select label={t("sales.returns.condition")} value={line.condition} onChange={(e) => update(line.key, { condition: e.target.value })}>
              {RETURN_CONDITIONS.map((c) => (
                <option key={c} value={c}>{t(`sales.returns.conditions.${c}`)}</option>
              ))}
            </Select>
            <Input label={t("sales.common.notes")} value={line.notes} onChange={(e) => update(line.key, { notes: e.target.value })} />
            <div className="flex items-end pb-0.5">
              <IconButton label={t("common.delete")} icon={<Trash2 className="size-4" aria-hidden />} disabled={lines.length === 1} onClick={() => setLines((c) => c.filter((l) => l.key !== line.key))} />
            </div>
          </div>
        ))}
        <div>
          <Button variant="secondary" size="sm" icon={<Plus className="size-4" aria-hidden />} onClick={() => setLines((c) => [...c, emptyLine()])}>{t("sales.lines.add")}</Button>
        </div>
        {error ? <ErrorNotice message={error} /> : null}
      </div>
    </Modal>
  );
}

function ReturnDetailModal({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const currency = useCurrency();
  const [mode, setMode] = useState<"none" | "receive" | "qc" | "reject" | "cancel">("none");
  const [receive, setReceive] = useState<Record<string, { returnBatchNumber: string; expiresAt: string; quantity: string }>>({});
  const [qc, setQc] = useState<Record<string, { result: string; reason: string }>>({});
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  const ret = useQuery({ queryKey: ["sales", "return", id], queryFn: () => api<SalesReturnRow>(`/ventes/retours/${id}`) });
  const act = useMutation({
    mutationFn: ({ action, body }: { action: string; body?: unknown }) => api<SalesReturnRow | CreditNoteRow>(`/ventes/retours/${id}/${action}`, { method: "POST", body }),
    onSuccess: (result, { action }) => {
      toast.success(t(`sales.returns.done.${action}`, { number: result.number }));
      setMode("none");
      void queryClient.invalidateQueries({ queryKey: ["sales"] });
      void queryClient.invalidateQueries({ queryKey: ["stock"] });
      if (action === "generer-avoir") navigate(`/ventes/avoirs?id=${result.id}`);
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const run = (action: string, body?: unknown) => { setError(null); act.mutate({ action, body }); };
  const data = ret.data;
  const canQc = can("sales_returns.release") || can("sales_returns.block");

  return (
    <Modal open title={data ? `${t("sales.returns.one")} ${data.number}` : t("common.loading")} description={data ? `${data.customer.name} · ${data.warehouse.name}` : undefined} onClose={onClose} size="xl">
      {!data ? (
        <div className="flex justify-center py-10"><Spinner /></div>
      ) : (
        <div className="flex flex-col gap-5">
          <dl className="grid gap-4 sm:grid-cols-3 lg:grid-cols-5">
            <Detail label={t("common.status")}><StatusBadge status={data.status} /></Detail>
            <Detail label={t("sales.invoices.one")}>{data.invoice?.number ?? "—"}</Detail>
            <Detail label={t("sales.returns.value")}>{formatMoney(data.totalValue, currency)}</Detail>
            <Detail label={t("sales.returns.receivedAt")}>{data.receivedAt ? formatDateTime(data.receivedAt) : "—"}</Detail>
            <Detail label={t("sales.returns.qcAt")}>{data.qcAt ? formatDateTime(data.qcAt) : "—"}</Detail>
            <Detail label={t("sales.common.reason")} className="sm:col-span-3 lg:col-span-5">{data.reason}</Detail>
            {data.rejectedReason ? <Detail label={t("sales.returns.rejectedReason")} className="sm:col-span-3 lg:col-span-5">{data.rejectedReason}</Detail> : null}
            {data.qcNotes ? <Detail label={t("sales.returns.qcNotes")} className="sm:col-span-3 lg:col-span-5">{data.qcNotes}</Detail> : null}
          </dl>
          <TableShell minWidth="56rem">
            <thead>
              <tr>
                <Th>{t("sales.lines.product")}</Th>
                <Th>{t("sales.returns.originBatch")}</Th>
                <Th align="end">{t("sales.lines.quantity")}</Th>
                <Th>{t("sales.returns.condition")}</Th>
                <Th>{t("sales.returns.returnBatch")}</Th>
                <Th>{t("sales.returns.qcResult")}</Th>
                <Th align="end">{t("sales.returns.value")}</Th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <Tr key={item.id}>
                  <Td><p className="text-ink-900 font-semibold">{item.productName}</p><p className="text-ink-500 text-xs">{item.productCode}</p></Td>
                  <Td className="text-xs">{item.batchNumber ? `${item.batchNumber} · ${formatDate(item.batchExpiresAt)}` : "—"}</Td>
                  <Td align="end" className="tabular">
                    {mode === "receive" ? (
                      <input type="number" inputMode="decimal" min="0" max={item.quantity} step="0.001" value={receive[item.id]?.quantity ?? item.quantity} onChange={(e) => setReceive((c) => ({ ...c, [item.id]: { returnBatchNumber: c[item.id]?.returnBatchNumber ?? "", expiresAt: c[item.id]?.expiresAt ?? "", quantity: e.target.value } }))} className="border-ink-200 bg-surface w-24 rounded-lg border px-2 py-1.5 text-end text-sm" aria-label={t("sales.lines.quantity")} />
                    ) : (
                      formatQuantity(item.quantity)
                    )}
                  </Td>
                  <Td><Badge tone={item.condition === "GOOD" ? "success" : "danger"}>{t(`sales.returns.conditions.${item.condition}`)}</Badge></Td>
                  <Td className="text-xs">
                    {mode === "receive" ? (
                      <div className="flex flex-col gap-1">
                        <input placeholder={t("sales.returns.autoBatch")} value={receive[item.id]?.returnBatchNumber ?? ""} onChange={(e) => setReceive((c) => ({ ...c, [item.id]: { quantity: c[item.id]?.quantity ?? item.quantity, expiresAt: c[item.id]?.expiresAt ?? "", returnBatchNumber: e.target.value } }))} className="border-ink-200 bg-surface w-40 rounded-lg border px-2 py-1.5 text-sm" aria-label={t("sales.returns.returnBatch")} />
                        {!item.batchId ? <input type="date" value={receive[item.id]?.expiresAt ?? ""} onChange={(e) => setReceive((c) => ({ ...c, [item.id]: { quantity: c[item.id]?.quantity ?? item.quantity, returnBatchNumber: c[item.id]?.returnBatchNumber ?? "", expiresAt: e.target.value } }))} className="border-ink-200 bg-surface w-40 rounded-lg border px-2 py-1.5 text-sm" aria-label={t("sales.common.expiresAt")} /> : null}
                      </div>
                    ) : item.returnBatchNumber ? (
                      <>
                        {item.returnBatchNumber}
                        {item.returnBatchStatus ? <StatusBadge status={item.returnBatchStatus} /> : null}
                      </>
                    ) : (
                      "—"
                    )}
                  </Td>
                  <Td>
                    {mode === "qc" && item.qcResult === "PENDING" ? (
                      <div className="flex flex-col gap-1">
                        <select value={qc[item.id]?.result ?? (item.condition === "GOOD" ? "RELEASED" : "BLOCKED")} disabled={item.condition !== "GOOD"} onChange={(e) => setQc((c) => ({ ...c, [item.id]: { reason: c[item.id]?.reason ?? "", result: e.target.value } }))} className="border-ink-200 bg-surface rounded-lg border px-2 py-1.5 text-sm" aria-label={t("sales.returns.qcResult")}>
                          {can("sales_returns.release") ? <option value="RELEASED">{t("status.RELEASED")}</option> : null}
                          {can("sales_returns.block") || item.condition !== "GOOD" ? <option value="BLOCKED">{t("status.BLOCKED")}</option> : null}
                        </select>
                        {item.condition !== "GOOD" ? <span className="text-ink-500 text-xs">{t("sales.returns.forcedBlock")}</span> : null}
                      </div>
                    ) : (
                      <StatusBadge status={item.qcResult} />
                    )}
                  </Td>
                  <Td align="end" className="tabular">{formatMoney(item.lineValue, currency)}</Td>
                </Tr>
              ))}
            </tbody>
          </TableShell>

          {mode === "receive" || mode === "qc" ? <Textarea label={t("sales.common.notes")} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} /> : null}
          {data.creditNotes.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {data.creditNotes.map((c) => (
                <button key={c.id} type="button" onClick={() => navigate(`/ventes/avoirs?id=${c.id}`)}><Badge tone="info">{t("sales.creditNotes.one")} {c.number} · {formatMoney(c.total, currency)}</Badge></button>
              ))}
            </div>
          ) : null}
          {error ? <ErrorNotice message={error} /> : null}

          <div className="flex flex-wrap justify-end gap-2">
            {mode === "receive" ? (
              <>
                <Button variant="secondary" onClick={() => setMode("none")}>{t("common.cancel")}</Button>
                <Button loading={act.isPending} onClick={() => run("receptionner", { notes: notes.trim() || null, items: data.items.map((i) => ({ itemId: i.id, ...(receive[i.id]?.returnBatchNumber?.trim() ? { returnBatchNumber: receive[i.id]!.returnBatchNumber.trim() } : {}), ...(receive[i.id]?.expiresAt ? { expiresAt: receive[i.id]!.expiresAt } : {}), ...(receive[i.id]?.quantity ? { quantity: receive[i.id]!.quantity } : {}) })) })}>{t("sales.returns.confirmReceive")}</Button>
              </>
            ) : mode === "qc" ? (
              <>
                <Button variant="secondary" onClick={() => setMode("none")}>{t("common.cancel")}</Button>
                <Button loading={act.isPending} onClick={() => run("controle-qualite", { notes: notes.trim() || null, items: data.items.filter((i) => i.qcResult === "PENDING").map((i) => ({ itemId: i.id, result: qc[i.id]?.result ?? (i.condition === "GOOD" ? "RELEASED" : "BLOCKED"), reason: qc[i.id]?.reason || undefined })) })}>{t("sales.returns.confirmQc")}</Button>
              </>
            ) : (
              <>
                {data.status === "REQUESTED" && can("sales_returns.approve") ? <Button loading={act.isPending} onClick={() => run("approuver")}>{t("sales.returns.approve")}</Button> : null}
                {data.status === "REQUESTED" && can("sales_returns.reject") ? <Button variant="secondary" onClick={() => setMode("reject")}>{t("sales.returns.reject")}</Button> : null}
                {data.status === "APPROVED" && can("sales_returns.receive") ? <Button onClick={() => setMode("receive")}>{t("sales.returns.receive")}</Button> : null}
                {["QUARANTINE", "QUALITY_CONTROL"].includes(data.status) && canQc ? <Button onClick={() => setMode("qc")}>{t("sales.returns.qc")}</Button> : null}
                {["QUARANTINE", "QUALITY_CONTROL", "RELEASED", "BLOCKED", "CLOSED"].includes(data.status) && data.creditNotes.every((c) => c.status === "CANCELLED") && can("sales_returns.approve") ? <Button variant="secondary" loading={act.isPending} onClick={() => run("generer-avoir")}>{t("sales.returns.generateCredit")}</Button> : null}
                {["RELEASED", "BLOCKED"].includes(data.status) && can("sales_returns.update") ? <Button variant="secondary" loading={act.isPending} onClick={() => run("cloturer")}>{t("sales.returns.close")}</Button> : null}
                {["REQUESTED", "APPROVED"].includes(data.status) && can("sales_returns.cancel") ? <Button variant="danger" onClick={() => setMode("cancel")}>{t("sales.common.cancelDoc")}</Button> : null}
              </>
            )}
          </div>
          <ReasonDialog open={mode === "reject"} title={t("sales.returns.reject")} confirmLabel={t("sales.returns.reject")} destructive loading={act.isPending} error={error} onConfirm={(reason) => run("rejeter", { reason })} onClose={() => setMode("none")} />
          <ReasonDialog open={mode === "cancel"} title={t("sales.common.cancelDoc")} confirmLabel={t("sales.common.cancelDoc")} destructive loading={act.isPending} error={error} onConfirm={(reason) => run("annuler", { reason })} onClose={() => setMode("none")} />
        </div>
      )}
    </Modal>
  );
}
