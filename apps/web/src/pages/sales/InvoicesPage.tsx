import { INVOICE_STATUSES, PAYMENT_MODES } from "@medpharma/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Plus, Printer } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { CustomerPicker, type CustomerOption } from "@/components/pickers/CustomerPicker";
import { ProductPicker, type ProductOption } from "@/components/pickers/ProductPicker";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { Button, IconButton } from "@/components/ui/Button";
import { Detail, TableSkeleton } from "@/components/ui/Cards";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { PageHeader, PageTabs, TabPanel } from "@/components/ui/PageHeader";
import { ErrorNotice, Spinner } from "@/components/ui/Spinner";
import { EmptyState, Pagination, TableShell, Td, Th, Toolbar, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { useListQuery } from "@/hooks/useListQuery";
import { api, apiList } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatDateTime, formatMoney, formatPercent, formatQuantity } from "@/utils/format";
import { Trash2 } from "lucide-react";
import { ReasonDialog, SearchBox, TotalsBlock, useCurrency, useDetailParam } from "./shared";
import type { InvoiceRow } from "./types";

type Tab = "all" | "unpaid" | "overdue";

/** Factures clients (§19, §23) : liste filtrable, onglet Échues, fiche, émission (avec sortie de stock comptant), annulation, impression. */
export function InvoicesPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const list = useListQuery();
  const [selected, setSelected] = useDetailParam();
  const [creating, setCreating] = useState(false);
  const toast = useToast();
  const queryClient = useQueryClient();
  const currency = useCurrency();
  const tab = (list.filters.tab as Tab | undefined) ?? "all";

  const invoices = useQuery({
    queryKey: ["sales", "invoices", tab, list.page, list.pageSize, list.q, list.filters],
    queryFn: () =>
      apiList<InvoiceRow>(tab === "overdue" ? "/ventes/factures/echues" : "/ventes/factures", {
        query: { page: list.page, pageSize: list.pageSize, q: list.q, status: list.filters.status, paymentMode: list.filters.paymentMode, from: list.filters.from, to: list.filters.to, unpaidOnly: tab === "unpaid" ? true : undefined },
      }),
  });
  const markOverdue = useMutation({
    mutationFn: () => api<{ marked: number }>("/ventes/factures/marquer-echues", { method: "POST" }),
    onSuccess: (result) => {
      toast.success(t("sales.invoices.overdueMarked", { count: result.marked }));
      void queryClient.invalidateQueries({ queryKey: ["sales", "invoices"] });
    },
    onError: (err) => toast.error(apiErrorMessage(err, t)),
  });
  const rows = invoices.data?.data ?? [];

  return (
    <>
      <PageHeader
        title={t("sales.invoices.title")}
        subtitle={t("sales.invoices.subtitle")}
        actions={
          <>
            {can("receivables.approve") ? <Button variant="secondary" icon={<CalendarClock className="size-4" aria-hidden />} loading={markOverdue.isPending} onClick={() => markOverdue.mutate()}>{t("sales.invoices.markOverdue")}</Button> : null}
            {can("receivables.create") ? <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setCreating(true)}>{t("sales.invoices.new")}</Button> : null}
          </>
        }
      />
      <PageTabs value={tab} onChange={(next) => list.update({ tab: next === "all" ? null : next, status: null })} label={t("sales.invoices.title")} options={[{ value: "all", label: t("common.all") }, { value: "unpaid", label: t("sales.invoices.unpaid") }, { value: "overdue", label: t("sales.invoices.overdue") }]} />
      <TabPanel>
        <Toolbar>
          <SearchBox value={list.search} onChange={list.setSearch} placeholder={t("sales.common.searchPlaceholder")} />
          {tab === "all" ? (
            <Select label={t("common.status")} value={list.filters.status ?? ""} onChange={(e) => list.setFilter("status", e.target.value)} wrapperClassName="w-44">
              <option value="">{t("common.all")}</option>
              {INVOICE_STATUSES.map((s) => (
                <option key={s} value={s}>{t(`status.${s}`)}</option>
              ))}
            </Select>
          ) : null}
          <Select label={t("sales.orders.paymentMode")} value={list.filters.paymentMode ?? ""} onChange={(e) => list.setFilter("paymentMode", e.target.value)} wrapperClassName="w-36">
            <option value="">{t("common.all")}</option>
            {PAYMENT_MODES.map((m) => (
              <option key={m} value={m}>{t(`sales.paymentModes.${m}`)}</option>
            ))}
          </Select>
          <Input type="date" label={t("common.from")} value={list.filters.from ?? ""} onChange={(e) => list.setFilter("from", e.target.value)} wrapperClassName="w-40" />
          <Input type="date" label={t("common.to")} value={list.filters.to ?? ""} onChange={(e) => list.setFilter("to", e.target.value)} wrapperClassName="w-40" />
        </Toolbar>
        {invoices.isLoading ? (
          <TableSkeleton columns={7} />
        ) : rows.length === 0 ? (
          <EmptyState title={t("sales.invoices.empty")} description={t("sales.invoices.emptyHint")} />
        ) : (
          <TableShell minWidth="60rem">
            <thead>
              <tr>
                <Th>{t("sales.common.number")}</Th>
                <Th>{t("sales.common.customer")}</Th>
                <Th>{t("sales.invoices.issueDate")}</Th>
                <Th>{t("sales.invoices.dueDate")}</Th>
                <Th align="end">{t("sales.totals.total")}</Th>
                <Th align="end">{t("sales.invoices.balance")}</Th>
                <Th>{t("common.status")}</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <Tr key={row.id} onClick={() => setSelected(row.id)}>
                  <Td className="text-ink-900 font-semibold">{row.number}</Td>
                  <Td>{row.customer.name}</Td>
                  <Td className="tabular text-xs">{formatDate(row.issueDate)}</Td>
                  <Td className="tabular text-xs">
                    {formatDate(row.dueDate)}
                    {row.daysOverdue > 0 ? <span className="text-bad-700 ms-1 font-semibold">({t("sales.invoices.daysLate", { count: row.daysOverdue })})</span> : null}
                  </Td>
                  <Td align="end" className="tabular font-semibold">{formatMoney(row.total, currency)}</Td>
                  <Td align="end" className="tabular">{formatMoney(row.balance, currency)}</Td>
                  <Td><StatusBadge status={row.status} /></Td>
                </Tr>
              ))}
            </tbody>
          </TableShell>
        )}
        {invoices.data ? <Pagination {...invoices.data.meta} onPageChange={list.setPage} /> : null}
      </TabPanel>
      {creating ? <InvoiceFormModal onClose={() => setCreating(false)} onSaved={(id) => { setCreating(false); setSelected(id); }} /> : null}
      {selected ? <InvoiceDetailModal id={selected} onClose={() => setSelected(null)} /> : null}
    </>
  );
}

interface ManualLine {
  key: number;
  product: ProductOption | null;
  description: string;
  quantity: string;
  unitPrice: string;
  discountPercent: string;
}
let manualKey = 1;
const emptyManual = (): ManualLine => ({ key: manualKey++, product: null, description: "", quantity: "1", unitPrice: "", discountPercent: "0" });

function InvoiceFormModal({ onClose, onSaved }: { onClose: () => void; onSaved: (id: string) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [customer, setCustomer] = useState<CustomerOption | null>(null);
  const [paymentMode, setPaymentMode] = useState("CASH");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<ManualLine[]>([emptyManual()]);
  const [error, setError] = useState<string | null>(null);
  const update = (key: number, patch: Partial<ManualLine>) => setLines((c) => c.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const create = useMutation({
    mutationFn: (body: unknown) => api<InvoiceRow>("/ventes/factures", { method: "POST", body }),
    onSuccess: (created) => {
      toast.success(t("sales.invoices.created"));
      void queryClient.invalidateQueries({ queryKey: ["sales", "invoices"] });
      onSaved(created.id);
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const valid = customer && lines.every((l) => (l.product || l.description.trim()) && Number(l.quantity) > 0 && l.unitPrice.trim() !== "");
  return (
    <Modal
      open
      title={t("sales.invoices.new")}
      description={t("sales.invoices.manualHint")}
      onClose={onClose}
      size="xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button loading={create.isPending} disabled={!valid} onClick={() => { setError(null); create.mutate({ customerId: customer?.id, paymentMode, notes: notes.trim() || null, items: lines.map((l) => ({ productId: l.product?.id ?? null, description: l.description.trim() || undefined, quantity: l.quantity, unitPrice: Number(l.unitPrice).toFixed(2), discountPercent: Number(l.discountPercent || 0).toFixed(2) })) }); }}>
            {t("common.create")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <CustomerPicker label={t("sales.common.customer")} value={customer} onChange={setCustomer} required />
          <Select label={t("sales.orders.paymentMode")} value={paymentMode} onChange={(e) => setPaymentMode(e.target.value)}>
            {PAYMENT_MODES.map((m) => (
              <option key={m} value={m}>{t(`sales.paymentModes.${m}`)}</option>
            ))}
          </Select>
        </div>
        {lines.map((line, index) => (
          <div key={line.key} className="border-ink-200/70 grid gap-3 rounded-xl border p-3 sm:grid-cols-[1fr_1fr_6rem_8rem_6rem_auto]">
            <ProductPicker label={`${t("sales.lines.product")} ${index + 1}`} value={line.product} onChange={(product) => update(line.key, { product, description: product?.name ?? "", unitPrice: product?.salePrice ?? line.unitPrice })} />
            <Input label={t("sales.invoices.description")} value={line.description} onChange={(e) => update(line.key, { description: e.target.value })} />
            <Input type="number" inputMode="decimal" min="0" step="0.001" label={t("sales.lines.quantity")} value={line.quantity} onChange={(e) => update(line.key, { quantity: e.target.value })} required />
            <Input type="number" inputMode="decimal" min="0" step="0.01" label={t("sales.lines.unitPrice")} value={line.unitPrice} onChange={(e) => update(line.key, { unitPrice: e.target.value })} required />
            <Input type="number" inputMode="decimal" min="0" max="100" step="0.01" label={t("sales.lines.discountPct")} value={line.discountPercent} onChange={(e) => update(line.key, { discountPercent: e.target.value })} />
            <div className="flex items-end pb-0.5">
              <IconButton label={t("common.delete")} icon={<Trash2 className="size-4" aria-hidden />} disabled={lines.length === 1} onClick={() => setLines((c) => c.filter((l) => l.key !== line.key))} />
            </div>
          </div>
        ))}
        <div>
          <Button variant="secondary" size="sm" icon={<Plus className="size-4" aria-hidden />} onClick={() => setLines((c) => [...c, emptyManual()])}>{t("sales.lines.add")}</Button>
        </div>
        <Textarea label={t("sales.common.notes")} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
        {error ? <ErrorNotice message={error} /> : null}
      </div>
    </Modal>
  );
}

function InvoiceDetailModal({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const currency = useCurrency();
  const [cancelling, setCancelling] = useState(false);
  const [deductStock, setDeductStock] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const invoice = useQuery({ queryKey: ["sales", "invoice", id], queryFn: () => api<InvoiceRow>(`/ventes/factures/${id}`) });
  const act = useMutation({
    mutationFn: ({ action, body }: { action: string; body?: unknown }) => api<InvoiceRow>(`/ventes/factures/${id}/${action}`, { method: "POST", body }),
    onSuccess: (result, { action }) => {
      toast.success(t(`sales.invoices.done.${action}`, { number: result.number }));
      setCancelling(false);
      void queryClient.invalidateQueries({ queryKey: ["sales"] });
      void queryClient.invalidateQueries({ queryKey: ["stock"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const run = (action: string, body?: unknown) => { setError(null); act.mutate({ action, body }); };
  const data = invoice.data;
  const noDelivery = data ? !data.deliveryId : false;

  return (
    <Modal open title={data ? `${t("sales.invoices.one")} ${data.number}` : t("common.loading")} description={data ? data.customer.name : undefined} onClose={onClose} size="xl">
      {!data ? (
        <div className="flex justify-center py-10"><Spinner /></div>
      ) : (
        <div className="flex flex-col gap-5">
          <dl className="grid gap-4 sm:grid-cols-3 lg:grid-cols-5">
            <Detail label={t("common.status")}><StatusBadge status={data.status} /></Detail>
            <Detail label={t("sales.orders.paymentMode")}>{t(`sales.paymentModes.${data.paymentMode}`)}</Detail>
            <Detail label={t("sales.invoices.issueDate")}>{data.issuedAt ? formatDate(data.issueDate) : "—"}</Detail>
            <Detail label={t("sales.invoices.dueDate")}>
              {data.issuedAt ? formatDate(data.dueDate) : "—"}
              {data.daysOverdue > 0 ? <Badge tone="danger" className="ms-2">{t("sales.invoices.daysLate", { count: data.daysOverdue })}</Badge> : null}
            </Detail>
            <Detail label={t("sales.invoices.balance")}><span className="tabular font-bold">{formatMoney(data.balance, currency)}</span></Detail>
            <Detail label={t("sales.orders.one")}>{data.salesOrder ? <button type="button" className="text-brand-700 underline" onClick={() => navigate(`/ventes/commandes?id=${data.salesOrderId}`)}>{data.salesOrder.number}</button> : "—"}</Detail>
            <Detail label={t("sales.orders.delivery")}>{data.delivery?.number ?? "—"}</Detail>
            <Detail label={t("sales.invoices.amountPaid")}>{formatMoney(data.amountPaid, currency)}</Detail>
            <Detail label={t("sales.invoices.creditApplied")}>{formatMoney(data.creditApplied, currency)}</Detail>
            <Detail label={t("sales.invoices.costOfGoods")}>{formatMoney(data.costOfGoods, currency)}</Detail>
            {data.cancelReason ? <Detail label={t("sales.common.cancelReason")} className="sm:col-span-3 lg:col-span-5">{data.cancelReason}</Detail> : null}
            {data.notes ? <Detail label={t("sales.common.notes")} className="sm:col-span-3 lg:col-span-5"><span className="whitespace-pre-line">{data.notes}</span></Detail> : null}
          </dl>
          <TableShell minWidth="52rem">
            <thead>
              <tr>
                <Th>{t("sales.invoices.description")}</Th>
                <Th>{t("sales.paper.batch")}</Th>
                <Th align="end">{t("sales.lines.quantity")}</Th>
                <Th align="end">{t("sales.lines.unitPrice")}</Th>
                <Th align="end">{t("sales.lines.discount")}</Th>
                <Th align="end">{t("sales.lines.tax")}</Th>
                <Th align="end">{t("sales.lines.lineTotal")}</Th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <Tr key={item.id}>
                  <Td><p className="text-ink-900 font-semibold">{item.description}</p>{item.productCode ? <p className="text-ink-500 text-xs">{item.productCode}</p> : null}</Td>
                  <Td className="text-xs">{item.batchNumber ? `${item.batchNumber} · ${formatDate(item.batchExpiresAt)}` : "—"}</Td>
                  <Td align="end" className="tabular">{formatQuantity(item.quantity)} {item.unitSymbol ?? ""}</Td>
                  <Td align="end" className="tabular">{formatMoney(item.unitPrice, currency)}</Td>
                  <Td align="end" className="tabular">{formatPercent(item.discountPercent)}</Td>
                  <Td align="end" className="tabular">{formatPercent(item.taxRatePercent)}</Td>
                  <Td align="end" className="tabular font-semibold">{formatMoney(item.lineTotal, currency)}</Td>
                </Tr>
              ))}
            </tbody>
          </TableShell>
          <TotalsBlock totals={data} currency={currency} extra={[{ label: t("sales.invoices.balance"), value: data.balance, strong: true }]} />

          {data.creditNotes.length > 0 || data.payments.length > 0 ? (
            <div className="flex flex-wrap gap-2 text-xs">
              {data.creditNotes.map((c) => (
                <button key={c.id} type="button" onClick={() => navigate(`/ventes/avoirs?id=${c.id}`)}>
                  <Badge tone="info">{t("sales.creditNotes.one")} {c.number} · {formatMoney(c.amountApplied, currency)}</Badge>
                </button>
              ))}
              {data.payments.map((p) => (
                <Badge key={p.id} tone="success">{t("sales.invoices.payment")} {p.paymentNumber} · {formatMoney(p.amount, currency)} · {formatDateTime(p.paidAt)}</Badge>
              ))}
            </div>
          ) : null}

          {data.status === "DRAFT" && data.salesOrderId && noDelivery ? <Checkbox label={t("sales.invoices.deductStock")} description={t("sales.invoices.deductStockHint")} checked={deductStock} onChange={(e) => setDeductStock(e.target.checked)} /> : null}
          {error ? <ErrorNotice message={error} /> : null}

          <div className="flex flex-wrap justify-end gap-2">
            {can("receivables.print") ? <Button variant="secondary" icon={<Printer className="size-4" aria-hidden />} onClick={() => navigate(`/ventes/factures/${id}/document`)}>{t("sales.common.print")}</Button> : null}
            {data.status === "DRAFT" && can("receivables.create") ? <Button loading={act.isPending} onClick={() => run("emettre", { deductStock })}>{t("sales.invoices.issue")}</Button> : null}
            {data.status !== "CANCELLED" && can("receivables.cancel") ? <Button variant="danger" onClick={() => setCancelling(true)}>{t("sales.common.cancelDoc")}</Button> : null}
          </div>
          <ReasonDialog open={cancelling} title={t("sales.common.cancelDoc")} confirmLabel={t("sales.common.cancelDoc")} destructive loading={act.isPending} error={error} onConfirm={(reason) => run("annuler", { reason })} onClose={() => setCancelling(false)} />
        </div>
      )}
    </Modal>
  );
}
