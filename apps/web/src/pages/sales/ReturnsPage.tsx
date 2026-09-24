import { CUSTOMER_RETURN_STATUSES, RETURN_CONDITIONS, money } from "@technova/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, Check, Plus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { ReasonDialog, SearchBox, useDetailParam } from "@/components/common/ListHelpers";
import { StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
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
import type { CustomerReturnRow, PaymentMethodLite, ReturnableSale, Sale } from "./types";

/** Retours clients (§15) : demande sur une vente et ses lots, approbation qui rend stock et argent. */
export function ReturnsPage() {
  const { t } = useTranslation();
  const { can, user } = useAuth();
  const currency = user?.tenantCurrency ?? "XAF";
  const list = useListQuery();
  const [params, setParams] = useSearchParams();
  const [selected, setSelected] = useDetailParam();
  const presetSale = params.get("vente");
  const [creating, setCreating] = useState(Boolean(presetSale));
  const returns = useQuery({
    queryKey: ["returns", "list", list.page, list.pageSize, list.q, list.filters],
    queryFn: () => apiList<CustomerReturnRow>("/retours", { query: { page: list.page, pageSize: list.pageSize, q: list.q, status: list.filters.status } }),
  });
  const rows = returns.data?.data ?? [];
  const closeCreate = () => {
    setCreating(false);
    if (presetSale) setParams((current) => { const next = new URLSearchParams(current); next.delete("vente"); return next; });
  };
  return (
    <>
      <PageHeader
        title={t("returns.title")}
        subtitle={t("returns.subtitle")}
        actions={can("customer_returns.create") ? <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setCreating(true)}>{t("returns.new")}</Button> : null}
      />
      <Toolbar>
        <SearchBox value={list.search} onChange={list.setSearch} placeholder={t("returns.search")} />
        <Select label={t("common.status")} value={list.filters.status ?? ""} onChange={(e) => list.setFilter("status", e.target.value)} wrapperClassName="w-48">
          <option value="">{t("common.all")}</option>
          {CUSTOMER_RETURN_STATUSES.map((s) => (
            <option key={s} value={s}>{t(`status.${s}`)}</option>
          ))}
        </Select>
      </Toolbar>
      {returns.error ? (
        <ErrorNotice message={apiErrorMessage(returns.error, t)} />
      ) : returns.isLoading ? (
        <TableSkeleton columns={6} />
      ) : rows.length === 0 ? (
        <div className="card"><EmptyState title={t("returns.empty")} description={t("returns.emptyHint")} /></div>
      ) : (
        <TableShell minWidth="56rem">
          <thead>
            <tr>
              <Th>{t("returns.number")}</Th>
              <Th>{t("returns.sale")}</Th>
              <Th>{t("sales.common.customer")}</Th>
              <Th>{t("returns.reason")}</Th>
              <Th align="end">{t("returns.value")}</Th>
              <Th align="end">{t("returns.refund")}</Th>
              <Th>{t("common.status")}</Th>
              <Th>{t("sales.common.date")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Tr key={row.id} onClick={() => setSelected(row.id)}>
                <Td className="text-ink-900 font-semibold">{row.number}</Td>
                <Td>{row.sale.number}</Td>
                <Td>{row.customer?.name ?? <span className="text-ink-400">{t("sales.common.walkIn")}</span>}</Td>
                <Td className="max-w-64 truncate text-xs">{row.reason}</Td>
                <Td align="end" className="tabular">{formatMoney(row.totalValue, currency)}</Td>
                <Td align="end" className="tabular">{money.isPositive(row.refundAmount) ? formatMoney(row.refundAmount, currency) : "—"}</Td>
                <Td><StatusBadge status={row.status} /></Td>
                <Td className="tabular text-xs">{formatDateTime(row.createdAt)}</Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {returns.data ? <Pagination {...returns.data.meta} onPageChange={list.setPage} /> : null}
      {creating ? <ReturnFormModal presetSaleId={presetSale} onClose={closeCreate} onCreated={(id) => { closeCreate(); setSelected(id); }} /> : null}
      {selected ? <ReturnDetailModal id={selected} onClose={() => setSelected(null)} /> : null}
    </>
  );
}

interface Draft {
  quantity: string;
  condition: (typeof RETURN_CONDITIONS)[number];
  reason: string;
}

function ReturnFormModal({ presetSaleId, onClose, onCreated }: { presetSaleId: string | null; onClose: () => void; onCreated: (id: string) => void }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const currency = user?.tenantCurrency ?? "XAF";
  const toast = useToast();
  const queryClient = useQueryClient();
  const [saleId, setSaleId] = useState<string | null>(presetSaleId);
  const [term, setTerm] = useState("");
  const [debounced, setDebounced] = useState("");
  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState("");
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const handle = setTimeout(() => setDebounced(term.trim()), 250);
    return () => clearTimeout(handle);
  }, [term]);

  const found = useQuery({
    queryKey: ["returns", "sale-search", debounced],
    queryFn: () => apiList<Sale>("/ventes", { query: { q: debounced, status: "COMPLETED", pageSize: 10 } }),
    enabled: !saleId && debounced.length >= 2,
  });
  const sale = useQuery({ queryKey: ["returns", "returnable", saleId], queryFn: () => api<ReturnableSale>(`/retours/vente/${saleId}`), enabled: Boolean(saleId) });

  const chosen = (sale.data?.lines ?? []).filter((l) => Number(drafts[l.saleItemBatchId]?.quantity) > 0);
  const value = money.sum(chosen.map((l) => money.multiply(l.unitPrice, drafts[l.saleItemBatchId]!.quantity)));
  const overLimit = chosen.some((l) => Number(drafts[l.saleItemBatchId]!.quantity) > Number(l.returnable));

  const create = useMutation({
    mutationFn: () =>
      api<CustomerReturnRow>("/retours", {
        method: "POST",
        body: {
          saleId,
          reason: reason.trim(),
          notes: notes.trim() || null,
          items: chosen.map((l) => ({ saleItemBatchId: l.saleItemBatchId, quantity: drafts[l.saleItemBatchId]!.quantity, condition: drafts[l.saleItemBatchId]!.condition, reason: drafts[l.saleItemBatchId]!.reason.trim() || null })),
        },
      }),
    onSuccess: (created) => {
      toast.success(t("returns.created", { number: created.number }));
      void queryClient.invalidateQueries({ queryKey: ["returns"] });
      onCreated(created.id);
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });

  const setDraft = (key: string, patch: Partial<Draft>) => setDrafts((d) => ({ ...d, [key]: { quantity: "", condition: "RESALABLE", reason: "", ...d[key], ...patch } }));
  return (
    <Modal
      open
      size="xl"
      title={t("returns.new")}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button loading={create.isPending} disabled={!saleId || chosen.length === 0 || overLimit || reason.trim().length < 3} onClick={() => { setError(null); create.mutate(); }}>{t("returns.request")}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {!saleId ? (
          <>
            <Input label={t("returns.findSale")} value={term} onChange={(e) => setTerm(e.target.value)} placeholder={t("returns.findSaleHint")} autoFocus />
            {found.isLoading && debounced.length >= 2 ? <div className="flex justify-center p-4"><Spinner /></div> : null}
            <ul className="divide-ink-100 divide-y">
              {(found.data?.data ?? []).map((s) => (
                <li key={s.id}>
                  <button type="button" onClick={() => setSaleId(s.id)} className="hover:bg-ink-50 dark:hover:bg-ink-800/50 flex w-full justify-between gap-3 rounded-lg px-3 py-2 text-start">
                    <span>
                      <span className="text-ink-900 block font-medium">{s.number}</span>
                      <span className="text-ink-500 text-xs">{formatDateTime(s.soldAt)} · {s.customer?.name ?? s.walkInName ?? t("sales.common.walkIn")}</span>
                    </span>
                    <span className="tabular font-semibold">{formatMoney(s.total, currency)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : sale.isLoading ? (
          <div className="flex justify-center p-6"><Spinner /></div>
        ) : sale.error || !sale.data ? (
          <ErrorNotice message={apiErrorMessage(sale.error, t)} />
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="grid flex-1 gap-3 sm:grid-cols-4">
                <Detail label={t("returns.sale")}>{sale.data.number}</Detail>
                <Detail label={t("sales.common.date")}>{formatDateTime(sale.data.soldAt)}</Detail>
                <Detail label={t("sales.common.customer")}>{sale.data.customer?.name ?? sale.data.walkInName ?? t("sales.common.walkIn")}</Detail>
                <Detail label={t("sales.common.balance")}>{formatMoney(sale.data.balance, currency)}</Detail>
              </div>
              {!presetSaleId ? <Button variant="ghost" size="sm" onClick={() => { setSaleId(null); setDrafts({}); }}>{t("returns.otherSale")}</Button> : null}
            </div>
            <TableShell minWidth="52rem">
              <thead>
                <tr>
                  <Th>{t("sales.common.product")}</Th>
                  <Th>{t("returns.batch")}</Th>
                  <Th align="end">{t("returns.returnable")}</Th>
                  <Th align="end">{t("sales.common.quantity")}</Th>
                  <Th>{t("returns.condition")}</Th>
                  <Th>{t("returns.lineReason")}</Th>
                </tr>
              </thead>
              <tbody>
                {sale.data.lines.map((l) => {
                  const draft = drafts[l.saleItemBatchId];
                  return (
                    <Tr key={l.saleItemBatchId}>
                      <Td><span className="text-ink-900 font-medium">{l.productName}</span><span className="text-ink-500 block text-xs">{formatMoney(l.unitPrice, currency)}</span></Td>
                      <Td className="text-xs">{l.batchNumber} · {formatDate(l.expiresAt)}</Td>
                      <Td align="end" className="tabular">{formatQuantity(l.returnable)}{Number(l.pending) > 0 ? <span className="text-warn-700 block text-xs">{t("returns.pendingQty", { qty: formatQuantity(l.pending) })}</span> : null}</Td>
                      <Td align="end">
                        <input type="number" inputMode="decimal" min="0" max={Number(l.returnable)} step="1" disabled={Number(l.returnable) <= 0} aria-label={t("sales.common.quantity")} value={draft?.quantity ?? ""} onChange={(e) => setDraft(l.saleItemBatchId, { quantity: e.target.value })} className={`tabular border-ink-200 w-20 rounded-lg border bg-transparent px-2 py-1.5 text-end ${Number(draft?.quantity) > Number(l.returnable) ? "border-bad-500 text-bad-700" : ""}`} />
                      </Td>
                      <Td>
                        <select aria-label={t("returns.condition")} value={draft?.condition ?? "RESALABLE"} onChange={(e) => setDraft(l.saleItemBatchId, { condition: e.target.value as Draft["condition"] })} className="border-ink-200 rounded-lg border bg-transparent px-2 py-1.5 text-sm">
                          {RETURN_CONDITIONS.map((c) => (
                            <option key={c} value={c}>{t(`returns.conditions.${c}`)}</option>
                          ))}
                        </select>
                      </Td>
                      <Td><input aria-label={t("returns.lineReason")} value={draft?.reason ?? ""} onChange={(e) => setDraft(l.saleItemBatchId, { reason: e.target.value })} className="border-ink-200 w-full rounded-lg border bg-transparent px-2 py-1.5 text-sm" /></Td>
                    </Tr>
                  );
                })}
              </tbody>
            </TableShell>
            <Textarea label={t("returns.reason")} value={reason} onChange={(e) => setReason(e.target.value)} rows={2} required />
            <Textarea label={t("returns.notes")} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
            {chosen.length ? (
              <p className="bg-ink-50 dark:bg-ink-800/50 rounded-lg px-3 py-2 text-sm">
                {t("returns.estimate", { value: formatMoney(value, currency) })}{" "}
                {money.greaterThan(value, sale.data.balance) ? t("returns.estimateRefund", { amount: formatMoney(money.subtract(value, sale.data.balance), currency) }) : t("returns.estimateCredit")}
              </p>
            ) : null}
          </>
        )}
        {error ? <p className="text-bad-700 text-sm" role="alert">{error}</p> : null}
      </div>
    </Modal>
  );
}

function ReturnDetailModal({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { can, user } = useAuth();
  const currency = user?.tenantCurrency ?? "XAF";
  const toast = useToast();
  const queryClient = useQueryClient();
  const [refundMethodId, setRefundMethodId] = useState("");
  const [closing, setClosing] = useState<"reject" | "cancel" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const row = useQuery({ queryKey: ["returns", "detail", id], queryFn: () => api<CustomerReturnRow>(`/retours/${id}`) });
  const methods = useQuery({
    queryKey: ["pos", "methods"],
    queryFn: () => apiList<PaymentMethodLite>("/finance/modes-paiement", { query: { pageSize: 100, status: "ACTIVE" } }),
    select: (page) => page.data,
    enabled: can("customer_returns.approve"),
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["returns"] });
    void queryClient.invalidateQueries({ queryKey: ["sales"] });
  };
  const approve = useMutation({
    mutationFn: () => api<CustomerReturnRow>(`/retours/${id}/approuver`, { method: "POST", body: { refundMethodId: refundMethodId || null } }),
    onSuccess: (r) => { toast.success(t("returns.approved", { number: r.number })); refresh(); },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const close = useMutation({
    mutationFn: ({ action, reason }: { action: "rejeter" | "annuler"; reason: string }) => api<CustomerReturnRow>(`/retours/${id}/${action}`, { method: "POST", body: { reason } }),
    onSuccess: (r) => { toast.success(t(r.status === "REJECTED" ? "returns.rejected" : "returns.cancelled", { number: r.number })); setClosing(null); refresh(); },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const data = row.data;
  const refundDue = data && data.status === "REQUESTED" && money.greaterThan(data.totalValue, data.sale.balance) ? money.subtract(data.totalValue, data.sale.balance) : null;
  return (
    <Modal
      open
      size="xl"
      title={data ? t("returns.detailTitle", { number: data.number }) : t("returns.title")}
      onClose={onClose}
      footer={
        data?.status === "REQUESTED" ? (
          <>
            {can("customer_returns.cancel") ? <Button variant="ghost" icon={<Ban className="size-4" aria-hidden />} onClick={() => { setError(null); setClosing("cancel"); }}>{t("returns.cancel")}</Button> : null}
            {can("customer_returns.reject") ? <Button variant="danger" icon={<X className="size-4" aria-hidden />} onClick={() => { setError(null); setClosing("reject"); }}>{t("returns.reject")}</Button> : null}
            <span className="flex-1" />
            {can("customer_returns.approve") ? (
              <Button icon={<Check className="size-4" aria-hidden />} loading={approve.isPending} disabled={Boolean(refundDue) && !refundMethodId} onClick={() => { setError(null); approve.mutate(); }}>{t("returns.approve")}</Button>
            ) : null}
          </>
        ) : null
      }
    >
      {row.isLoading ? (
        <div className="flex justify-center p-8"><Spinner /></div>
      ) : row.error || !data ? (
        <ErrorNotice message={apiErrorMessage(row.error, t)} />
      ) : (
        <div className="flex flex-col gap-5">
          <div className="grid gap-4 sm:grid-cols-4">
            <Detail label={t("common.status")}><StatusBadge status={data.status} /></Detail>
            <Detail label={t("returns.sale")}>{data.sale.number}</Detail>
            <Detail label={t("sales.common.customer")}>{data.customer?.name ?? t("sales.common.walkIn")}</Detail>
            <Detail label={t("sales.common.warehouse")}>{data.warehouse.name}</Detail>
            <Detail label={t("returns.value")}><span className="tabular font-semibold">{formatMoney(data.totalValue, currency)}</span></Detail>
            <Detail label={t("returns.saleBalance")}><span className="tabular">{formatMoney(data.sale.balance, currency)}</span></Detail>
            {data.status === "APPROVED" ? <Detail label={t("returns.refund")}>{money.isPositive(data.refundAmount) ? `${formatMoney(data.refundAmount, currency)} · ${data.refundMethod?.name ?? ""}` : t("returns.noRefund")}</Detail> : null}
            {data.rejectedReason ? <Detail label={t("returns.closedReason")}>{data.rejectedReason}</Detail> : null}
          </div>
          <p className="text-ink-700 text-sm"><span className="font-semibold">{t("returns.reason")} :</span> {data.reason}</p>
          <TableShell minWidth="44rem">
            <thead>
              <tr>
                <Th>{t("sales.common.product")}</Th>
                <Th>{t("returns.batch")}</Th>
                <Th align="end">{t("sales.common.quantity")}</Th>
                <Th>{t("returns.condition")}</Th>
                <Th align="end">{t("returns.value")}</Th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((i) => (
                <Tr key={i.id}>
                  <Td><span className="text-ink-900 font-medium">{i.productName}</span>{i.reason ? <span className="text-ink-500 block text-xs">{i.reason}</span> : null}</Td>
                  <Td className="text-xs">{i.batchNumber} · {formatDate(i.expiresAt)}</Td>
                  <Td align="end" className="tabular">{formatQuantity(i.quantity)}</Td>
                  <Td>{t(`returns.conditions.${i.condition}`)}</Td>
                  <Td align="end" className="tabular">{formatMoney(i.lineTotal, currency)}</Td>
                </Tr>
              ))}
            </tbody>
          </TableShell>
          {data.status === "REQUESTED" && can("customer_returns.approve") ? (
            refundDue ? (
              <div className="bg-warn-50 flex flex-col gap-2 rounded-xl p-3">
                <p className="text-warn-700 text-sm font-medium">{t("returns.refundDue", { amount: formatMoney(refundDue, currency) })}</p>
                <Select label={t("returns.refundMethod")} value={refundMethodId} onChange={(e) => setRefundMethodId(e.target.value)} required wrapperClassName="max-w-xs">
                  <option value="">{t("returns.chooseMethod")}</option>
                  {(methods.data ?? []).map((m) => (
                    <option key={m.id} value={m.id}>{m.name}</option>
                  ))}
                </Select>
              </div>
            ) : (
              <p className="bg-ink-50 dark:bg-ink-800/50 rounded-lg px-3 py-2 text-sm">{t("returns.creditOnly")}</p>
            )
          ) : null}
          {error ? <p className="text-bad-700 text-sm" role="alert">{error}</p> : null}
        </div>
      )}
      <ReasonDialog
        open={closing !== null}
        title={closing === "reject" ? t("returns.rejectTitle") : t("returns.cancelTitle")}
        confirmLabel={closing === "reject" ? t("returns.reject") : t("returns.cancel")}
        destructive
        loading={close.isPending}
        error={error}
        onConfirm={(reason) => close.mutate({ action: closing === "reject" ? "rejeter" : "annuler", reason })}
        onClose={() => setClosing(null)}
      />
    </Modal>
  );
}
