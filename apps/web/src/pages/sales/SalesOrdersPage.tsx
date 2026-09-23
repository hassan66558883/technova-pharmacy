import { PAYMENT_MODES, SALES_ORDER_STATUSES } from "@medpharma/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Printer } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { CustomerPicker, type CustomerOption } from "@/components/pickers/CustomerPicker";
import { WarehousePicker } from "@/components/pickers/WarehousePicker";
import { Badge, StatusBadge } from "@/components/ui/Badge";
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
import { formatDate, formatDateTime, formatMoney, formatPercent, formatQuantity } from "@/utils/format";
import { LinesEditor, ReasonDialog, SearchBox, TotalsBlock, linesPayload, linesValid, newLine, totalsOf, useCurrency, useDetailParam, type EditableLine } from "./shared";
import type { InvoiceRow, SalesOrderRow } from "./types";

/** Commandes clients (§19) : éditeur, confirmation avec contrôle crédit et réservation FEFO, allocations par lot, facturation. */
export function SalesOrdersPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const list = useListQuery();
  const [selected, setSelected] = useDetailParam();
  const [creating, setCreating] = useState(false);
  const currency = useCurrency();

  const orders = useQuery({
    queryKey: ["sales", "orders", list.page, list.pageSize, list.q, list.filters],
    queryFn: () => apiList<SalesOrderRow>("/ventes/commandes", { query: { page: list.page, pageSize: list.pageSize, q: list.q, status: list.filters.status, paymentMode: list.filters.paymentMode, warehouseId: list.filters.warehouseId } }),
  });
  const rows = orders.data?.data ?? [];

  return (
    <>
      <PageHeader title={t("sales.orders.title")} subtitle={t("sales.orders.subtitle")} actions={can("sales_orders.create") ? <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setCreating(true)}>{t("sales.orders.new")}</Button> : null} />
      <Toolbar>
        <SearchBox value={list.search} onChange={list.setSearch} placeholder={t("sales.common.searchPlaceholder")} />
        <Select label={t("common.status")} value={list.filters.status ?? ""} onChange={(e) => list.setFilter("status", e.target.value)} wrapperClassName="w-48">
          <option value="">{t("common.all")}</option>
          {SALES_ORDER_STATUSES.map((s) => (
            <option key={s} value={s}>{t(`status.${s}`)}</option>
          ))}
        </Select>
        <Select label={t("sales.orders.paymentMode")} value={list.filters.paymentMode ?? ""} onChange={(e) => list.setFilter("paymentMode", e.target.value)} wrapperClassName="w-40">
          <option value="">{t("common.all")}</option>
          {PAYMENT_MODES.map((m) => (
            <option key={m} value={m}>{t(`sales.paymentModes.${m}`)}</option>
          ))}
        </Select>
        <WarehousePicker label={t("sales.common.warehouse")} value={list.filters.warehouseId ?? ""} onChange={(id) => list.setFilter("warehouseId", id)} allowAll wrapperClassName="w-56" />
      </Toolbar>
      {orders.isLoading ? (
        <TableSkeleton columns={7} />
      ) : rows.length === 0 ? (
        <div className="card"><EmptyState title={t("sales.orders.empty")} description={t("sales.orders.emptyHint")} /></div>
      ) : (
        <TableShell minWidth="60rem">
          <thead>
            <tr>
              <Th>{t("sales.common.number")}</Th>
              <Th>{t("sales.common.customer")}</Th>
              <Th>{t("sales.common.warehouse")}</Th>
              <Th>{t("sales.orders.paymentMode")}</Th>
              <Th align="end">{t("sales.totals.total")}</Th>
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
                <Td><Badge tone={row.paymentMode === "CREDIT" ? "warning" : "neutral"}>{t(`sales.paymentModes.${row.paymentMode}`)}</Badge></Td>
                <Td align="end" className="tabular font-semibold">{formatMoney(row.total, currency)}</Td>
                <Td><StatusBadge status={row.status} /></Td>
                <Td className="tabular text-xs">{formatDate(row.orderDate)}</Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {orders.data ? <Pagination {...orders.data.meta} onPageChange={list.setPage} /> : null}
      {creating ? <OrderFormModal onClose={() => setCreating(false)} onSaved={(id) => { setCreating(false); setSelected(id); }} /> : null}
      {selected ? <OrderDetailModal id={selected} onClose={() => setSelected(null)} /> : null}
    </>
  );
}

function OrderFormModal({ onClose, onSaved }: { onClose: () => void; onSaved: (id: string) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const currency = useCurrency();
  const [customer, setCustomer] = useState<CustomerOption | null>(null);
  const [warehouseId, setWarehouseId] = useState("");
  const [paymentMode, setPaymentMode] = useState("CASH");
  const [requestedDeliveryAt, setRequestedDeliveryAt] = useState("");
  const [customerReference, setCustomerReference] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<EditableLine[]>([newLine()]);
  const [error, setError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: (body: unknown) => api<SalesOrderRow>("/ventes/commandes", { method: "POST", body }),
    onSuccess: (created) => {
      toast.success(t("sales.orders.created", { number: created.number }));
      void queryClient.invalidateQueries({ queryKey: ["sales", "orders"] });
      onSaved(created.id);
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const valid = customer && warehouseId && linesValid(lines);
  return (
    <Modal
      open
      title={t("sales.orders.new")}
      onClose={onClose}
      size="xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button loading={create.isPending} disabled={!valid} onClick={() => { setError(null); create.mutate({ customerId: customer?.id, warehouseId, paymentMode, requestedDeliveryAt: requestedDeliveryAt || null, customerReference: customerReference.trim() || null, notes: notes.trim() || null, items: linesPayload(lines) }); }}>
            {t("common.create")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <CustomerPicker label={t("sales.common.customer")} value={customer} onChange={setCustomer} required />
          <WarehousePicker label={t("sales.common.warehouse")} value={warehouseId} onChange={setWarehouseId} required />
          <Select label={t("sales.orders.paymentMode")} value={paymentMode} onChange={(e) => setPaymentMode(e.target.value)} hint={customer && !customer.allowCredit ? t("sales.orders.cashOnlyHint") : undefined}>
            {PAYMENT_MODES.map((m) => (
              <option key={m} value={m}>{t(`sales.paymentModes.${m}`)}</option>
            ))}
          </Select>
          <Input type="date" label={t("sales.orders.requestedDeliveryAt")} value={requestedDeliveryAt} onChange={(e) => setRequestedDeliveryAt(e.target.value)} />
          <Input label={t("sales.orders.customerReference")} value={customerReference} onChange={(e) => setCustomerReference(e.target.value)} />
        </div>
        <LinesEditor customerId={customer?.id ?? null} lines={lines} onChange={setLines} />
        <TotalsBlock totals={totalsOf(lines)} currency={currency} />
        <Textarea label={t("sales.common.notes")} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
        {error ? <ErrorNotice message={error} /> : null}
      </div>
    </Modal>
  );
}

function OrderDetailModal({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { can, user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const currency = useCurrency();
  const [mode, setMode] = useState<"none" | "release" | "cancel" | "rejectCredit">("none");
  const [creditNote, setCreditNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const order = useQuery({ queryKey: ["sales", "order", id], queryFn: () => api<SalesOrderRow>(`/ventes/commandes/${id}`) });
  const act = useMutation({
    mutationFn: ({ action, body }: { action: string; body?: unknown }) => api<SalesOrderRow>(`/ventes/commandes/${id}/${action}`, { method: "POST", body }),
    onSuccess: (result, { action }) => {
      toast.success(t(`sales.orders.done.${action}`, { number: result.number, status: t(`status.${result.status}`) }));
      setMode("none");
      void queryClient.invalidateQueries({ queryKey: ["sales"] });
      void queryClient.invalidateQueries({ queryKey: ["stock"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const invoice = useMutation({
    mutationFn: () => api<InvoiceRow>(`/ventes/factures/depuis-commande/${id}`, { method: "POST", body: {} }),
    onSuccess: (created) => {
      toast.success(t("sales.invoices.createdFromOrder"));
      void queryClient.invalidateQueries({ queryKey: ["sales"] });
      navigate(`/ventes/factures?id=${created.id}`);
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const run = (action: string, body?: unknown) => { setError(null); act.mutate({ action, body }); };
  const data = order.data;
  const invoiceable = data ? ["CONFIRMED", "RESERVED", "PICKING", "PARTIALLY_DELIVERED", "DELIVERED"].includes(data.status) : false;

  return (
    <Modal open title={data ? `${t("sales.orders.one")} ${data.number}` : t("common.loading")} description={data ? `${data.customer.name} · ${data.warehouse.name}` : undefined} onClose={onClose} size="xl">
      {!data ? (
        <div className="flex justify-center py-10"><Spinner /></div>
      ) : (
        <div className="flex flex-col gap-5">
          <dl className="grid gap-4 sm:grid-cols-3 lg:grid-cols-5">
            <Detail label={t("common.status")}><StatusBadge status={data.status} /></Detail>
            <Detail label={t("sales.orders.paymentMode")}>{t(`sales.paymentModes.${data.paymentMode}`)}</Detail>
            <Detail label={t("sales.orders.creditCheck")}>
              <StatusBadge status={data.creditCheckStatus} label={t(`sales.creditStatus.${data.creditCheckStatus}`)} />
              {data.creditNote ? <p className="text-ink-500 mt-1 text-xs">{data.creditNote}</p> : null}
            </Detail>
            <Detail label={t("sales.orders.confirmedAt")}>{data.confirmedAt ? formatDateTime(data.confirmedAt) : "—"}</Detail>
            <Detail label={t("sales.orders.reservedAt")}>{data.reservedAt ? formatDateTime(data.reservedAt) : "—"}</Detail>
            <Detail label={t("sales.common.salesRep")}>{data.salesRep?.fullName ?? "—"}</Detail>
            <Detail label={t("sales.orders.customerReference")}>{data.customerReference ?? "—"}</Detail>
            <Detail label={t("sales.orders.requestedDeliveryAt")}>{formatDate(data.requestedDeliveryAt)}</Detail>
            <Detail label={t("sales.orders.deliveryAddress")}>{data.deliveryAddress ? `${data.deliveryAddress.label} — ${data.deliveryAddress.address}` : "—"}</Detail>
            <Detail label={t("sales.quotations.one")}>{data.quotation?.number ?? "—"}</Detail>
            {data.cancelReason ? <Detail label={t("sales.common.cancelReason")} className="sm:col-span-3 lg:col-span-5">{data.cancelReason}</Detail> : null}
            {data.notes ? <Detail label={t("sales.common.notes")} className="sm:col-span-3 lg:col-span-5"><span className="whitespace-pre-line">{data.notes}</span></Detail> : null}
          </dl>

          <TableShell minWidth="56rem">
            <thead>
              <tr>
                <Th>{t("sales.lines.product")}</Th>
                <Th align="end">{t("sales.lines.quantity")}</Th>
                <Th align="end">{t("sales.orders.reserved")}</Th>
                <Th align="end">{t("sales.orders.delivered")}</Th>
                <Th align="end">{t("sales.orders.invoiced")}</Th>
                <Th align="end">{t("sales.lines.unitPrice")}</Th>
                <Th align="end">{t("sales.lines.discount")}</Th>
                <Th align="end">{t("sales.lines.lineTotal")}</Th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <Tr key={item.id}>
                  <Td>
                    <p className="text-ink-900 font-semibold">{item.productName}</p>
                    <p className="text-ink-500 text-xs">{item.productCode}{item.promotionCode ? ` · ${t("sales.lines.promotion")} ${item.promotionCode}` : ""}</p>
                    {item.allocations.length > 0 ? (
                      <ul className="mt-1 flex flex-wrap gap-1">
                        {item.allocations.map((a) => (
                          <li key={a.id}>
                            <Badge tone={a.status === "DELIVERED" ? "success" : a.status === "RELEASED" ? "neutral" : "info"}>
                              {a.batchNumber} · {formatDate(a.expiresAt)} · {formatQuantity(a.quantity)}{a.locationCode ? ` · ${a.locationCode}` : ""}
                            </Badge>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </Td>
                  <Td align="end" className="tabular font-semibold">{formatQuantity(item.quantity)} {item.unitSymbol ?? ""}</Td>
                  <Td align="end" className="tabular">{formatQuantity(item.reservedQuantity)}</Td>
                  <Td align="end" className="tabular">{formatQuantity(item.deliveredQuantity)}</Td>
                  <Td align="end" className="tabular">{formatQuantity(item.invoicedQuantity)}</Td>
                  <Td align="end" className="tabular">{formatMoney(item.unitPrice, currency)}</Td>
                  <Td align="end" className="tabular">{formatPercent(item.discountPercent)}</Td>
                  <Td align="end" className="tabular font-semibold">{formatMoney(item.lineTotal, currency)}</Td>
                </Tr>
              ))}
            </tbody>
          </TableShell>
          <TotalsBlock totals={data} currency={currency} />

          {data.deliveries.length > 0 || data.invoices.length > 0 ? (
            <div className="flex flex-wrap gap-2 text-xs">
              {data.deliveries.map((d) => (
                <Badge key={d.id} tone="info">{t("sales.orders.delivery")} {d.number} · {t(`status.${d.status}`)}</Badge>
              ))}
              {data.invoices.map((i) => (
                <button key={i.id} type="button" onClick={() => navigate(`/ventes/factures?id=${i.id}`)}>
                  <Badge tone="progress">{t("sales.invoices.one")} {i.number} · {t(`status.${i.status}`)}</Badge>
                </button>
              ))}
            </div>
          ) : null}

          {mode === "rejectCredit" ? null : null}
          {data.status === "PENDING_CREDIT" && can("sales_orders.approve") ? <Input label={t("sales.orders.creditNote")} value={creditNote} onChange={(e) => setCreditNote(e.target.value)} /> : null}
          {error ? <ErrorNotice message={error} /> : null}

          <div className="flex flex-wrap justify-end gap-2">
            {can("sales_orders.print") ? <Button variant="secondary" icon={<Printer className="size-4" aria-hidden />} onClick={() => navigate(`/ventes/commandes/${id}/document`)}>{t("sales.common.print")}</Button> : null}
            {data.status === "DRAFT" && can("sales_orders.update") ? <Button loading={act.isPending} onClick={() => run("confirmer")}>{t("sales.orders.confirm")}</Button> : null}
            {data.status === "PENDING_CREDIT" && can("sales_orders.approve") && data.createdById !== user?.id ? <Button loading={act.isPending} onClick={() => run("approuver-credit", { note: creditNote.trim() || null })}>{t("sales.orders.approveCredit")}</Button> : null}
            {data.status === "PENDING_CREDIT" && can("sales_orders.approve") ? <Button variant="secondary" onClick={() => setMode("rejectCredit")}>{t("sales.orders.rejectCredit")}</Button> : null}
            {["RESERVED", "CONFIRMED", "PICKING"].includes(data.status) && can("sales_orders.release") ? <Button variant="secondary" onClick={() => setMode("release")}>{t("sales.orders.release")}</Button> : null}
            {invoiceable && can("receivables.create") ? <Button variant="secondary" loading={invoice.isPending} onClick={() => { setError(null); invoice.mutate(); }}>{t("sales.orders.invoice")}</Button> : null}
            {["DELIVERED", "INVOICED", "PARTIALLY_DELIVERED"].includes(data.status) && can("sales_orders.update") ? <Button variant="secondary" loading={act.isPending} onClick={() => run("cloturer")}>{t("sales.orders.close")}</Button> : null}
            {["DRAFT", "PENDING_CREDIT", "CONFIRMED", "RESERVED", "PICKING"].includes(data.status) && can("sales_orders.cancel") ? <Button variant="danger" onClick={() => setMode("cancel")}>{t("sales.common.cancelDoc")}</Button> : null}
          </div>
          <ReasonDialog open={mode === "release"} title={t("sales.orders.release")} confirmLabel={t("sales.orders.release")} loading={act.isPending} error={error} onConfirm={(reason) => run("liberer", { reason })} onClose={() => setMode("none")} />
          <ReasonDialog open={mode === "rejectCredit"} title={t("sales.orders.rejectCredit")} confirmLabel={t("sales.orders.rejectCredit")} destructive loading={act.isPending} error={error} onConfirm={(reason) => run("refuser-credit", { reason })} onClose={() => setMode("none")} />
          <ReasonDialog open={mode === "cancel"} title={t("sales.common.cancelDoc")} confirmLabel={t("sales.common.cancelDoc")} destructive loading={act.isPending} error={error} onConfirm={(reason) => run("annuler", { reason })} onClose={() => setMode("none")} />
        </div>
      )}
    </Modal>
  );
}
