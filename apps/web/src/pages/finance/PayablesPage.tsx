import { SUPPLIER_INVOICE_STATUSES } from "@technova/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Detail, StatCard, TableSkeleton } from "@/components/ui/Cards";
import { Input, Select, Textarea } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { PageHeader, PageTabs, TabPanel } from "@/components/ui/PageHeader";
import { ErrorNotice, Spinner } from "@/components/ui/Spinner";
import { EmptyState, Pagination, TableShell, Td, Th, Toolbar, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { useListQuery } from "@/hooks/useListQuery";
import { SupplierPicker } from "@/pages/procurement/shared";
import { ReasonDialog, SearchBox, useCurrency, useDetailParam } from "@/components/common/ListHelpers";
import { api, apiList } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { currencyLabel, formatDate, formatMoney } from "@/utils/format";
import { AGING_ORDER } from "./shared";
import type { AgingReport, DueScheduleReport, PayableRow, SupplierInvoiceRow } from "./types";

type Tab = "outstanding" | "aging" | "schedule" | "invoices";

/** Dettes fournisseurs (§23) : encours, balance âgée, échéancier, factures fournisseurs. */
export function PayablesPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const list = useListQuery();
  const toast = useToast();
  const queryClient = useQueryClient();
  const currency = useCurrency();
  const [selected, setSelected] = useDetailParam();
  const [creating, setCreating] = useState(false);
  const tab = (list.filters.tab as Tab | undefined) ?? "outstanding";

  const totals = useQuery({
    queryKey: ["finance", "payables", "totals", list.q],
    queryFn: () => api<{ suppliers: number; totalDue: string; totalOverdue: string; totalNotDue: string }>("/finance/dettes/totaux", { query: { q: list.q } }),
  });
  const outstanding = useQuery({
    queryKey: ["finance", "payables", list.page, list.pageSize, list.q],
    queryFn: () => apiList<PayableRow>("/finance/dettes", { query: { page: list.page, pageSize: list.pageSize, q: list.q } }),
    enabled: tab === "outstanding",
  });
  const aging = useQuery({ queryKey: ["finance", "payables", "aging"], queryFn: () => api<AgingReport>("/finance/dettes/balance-agee"), enabled: tab === "aging" });
  const schedule = useQuery({
    queryKey: ["finance", "payables", "schedule", list.filters.days],
    queryFn: () => api<DueScheduleReport>("/finance/dettes/echeances", { query: { days: list.filters.days ?? 30 } }),
    enabled: tab === "schedule",
  });
  const invoices = useQuery({
    queryKey: ["finance", "payables", "invoices", list.page, list.pageSize, list.q, list.filters.status],
    queryFn: () => apiList<SupplierInvoiceRow>("/finance/dettes/factures", { query: { page: list.page, pageSize: list.pageSize, q: list.q, status: list.filters.status } }),
    enabled: tab === "invoices",
  });
  const markOverdue = useMutation({
    mutationFn: () => api<{ marked: number }>("/finance/dettes/marquer-echues", { method: "POST" }),
    onSuccess: (result) => {
      toast.success(t("finance.payables.overdueMarked", { count: result.marked }));
      void queryClient.invalidateQueries({ queryKey: ["finance"] });
    },
    onError: (err) => toast.error(apiErrorMessage(err, t)),
  });

  return (
    <>
      <PageHeader
        title={t("finance.payables.title")}
        subtitle={t("finance.payables.subtitle")}
        actions={
          <>
            {can("payables.approve") ? (
              <Button variant="secondary" icon={<CalendarClock className="size-4" aria-hidden />} loading={markOverdue.isPending} onClick={() => markOverdue.mutate()}>
                {t("finance.payables.markOverdue")}
              </Button>
            ) : null}
            {can("payables.create") ? <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setCreating(true)}>{t("finance.payables.newInvoice")}</Button> : null}
          </>
        }
      />
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <StatCard label={t("finance.payables.totalDue")} value={formatMoney(totals.data?.totalDue ?? "0", currency)} caption={t("finance.payables.supplierCount", { count: totals.data?.suppliers ?? 0 })} />
        <StatCard label={t("finance.payables.totalOverdue")} value={formatMoney(totals.data?.totalOverdue ?? "0", currency)} tone="critical" />
        <StatCard label={t("finance.payables.totalNotDue")} value={formatMoney(totals.data?.totalNotDue ?? "0", currency)} tone="success" />
      </div>

      <PageTabs
        value={tab}
        onChange={(next) => list.update({ tab: next === "outstanding" ? null : next, status: null })}
        label={t("finance.payables.title")}
        options={[
          { value: "outstanding", label: t("finance.payables.tabs.outstanding") },
          { value: "aging", label: t("finance.payables.tabs.aging") },
          { value: "schedule", label: t("finance.payables.tabs.schedule") },
          { value: "invoices", label: t("finance.payables.tabs.invoices") },
        ]}
      />
      <TabPanel>
        {tab === "outstanding" || tab === "invoices" ? (
          <Toolbar>
            <SearchBox value={list.search} onChange={list.setSearch} placeholder={t("finance.common.searchSupplier")} />
            {tab === "invoices" ? (
              <Select label={t("common.status")} value={list.filters.status ?? ""} onChange={(e) => list.setFilter("status", e.target.value)} wrapperClassName="w-44">
                <option value="">{t("common.all")}</option>
                {SUPPLIER_INVOICE_STATUSES.map((status) => (
                  <option key={status} value={status}>{t(`status.${status}`)}</option>
                ))}
              </Select>
            ) : null}
          </Toolbar>
        ) : null}
        {tab === "schedule" ? (
          <Toolbar>
            <Select label={t("finance.payables.horizon")} value={list.filters.days ?? "30"} onChange={(e) => list.setFilter("days", e.target.value)} wrapperClassName="w-44">
              {["7", "15", "30", "60", "90"].map((days) => (
                <option key={days} value={days}>{t("finance.payables.days", { count: Number(days) })}</option>
              ))}
            </Select>
          </Toolbar>
        ) : null}

        {tab === "outstanding" ? (
          outstanding.isLoading ? (
            <TableSkeleton columns={6} />
          ) : (outstanding.data?.data.length ?? 0) === 0 ? (
            <EmptyState title={t("finance.payables.empty")} description={t("finance.payables.emptyHint")} />
          ) : (
            <TableShell minWidth="58rem">
              <thead>
                <tr>
                  <Th>{t("finance.common.supplier")}</Th>
                  <Th align="end">{t("finance.payables.totalDue")}</Th>
                  <Th align="end">{t("finance.receivables.overdue")}</Th>
                  <Th align="end">{t("finance.receivables.notDue")}</Th>
                  <Th>{t("finance.receivables.oldestDue")}</Th>
                  <Th>{t("finance.payables.lastPayment")}</Th>
                </tr>
              </thead>
              <tbody>
                {(outstanding.data?.data ?? []).map((row) => (
                  <Tr key={row.supplierId}>
                    <Td>
                      <p className="text-ink-900 font-semibold">{row.supplier.name}</p>
                      <p className="text-ink-500 text-xs">{row.supplier.code} · {t("finance.receivables.invoiceCount", { count: row.invoices })}</p>
                    </Td>
                    <Td align="end" className="tabular font-semibold">{formatMoney(row.total, currency)}</Td>
                    <Td align="end" className="tabular">
                      {formatMoney(row.overdue, currency)}
                      {row.maxDaysLate > 0 ? <Badge tone="danger" className="ms-2">{t("finance.common.daysLate", { count: row.maxDaysLate })}</Badge> : null}
                    </Td>
                    <Td align="end" className="tabular">{formatMoney(row.notDue, currency)}</Td>
                    <Td className="tabular text-xs">{formatDate(row.oldestDueDate)}</Td>
                    <Td className="tabular text-xs">{formatDate(row.lastPaymentAt)}</Td>
                  </Tr>
                ))}
              </tbody>
            </TableShell>
          )
        ) : null}

        {tab === "aging" ? (
          aging.isLoading ? (
            <TableSkeleton columns={7} />
          ) : (
            <TableShell minWidth="60rem">
              <thead>
                <tr>
                  <Th>{t("finance.common.supplier")}</Th>
                  {AGING_ORDER.map((bucket) => (
                    <Th key={bucket} align="end">{t(`finance.aging.${bucket}`)}</Th>
                  ))}
                  <Th align="end">{t("finance.common.total")}</Th>
                </tr>
              </thead>
              <tbody>
                {(aging.data?.data ?? []).map((row) => (
                  <Tr key={row.supplier?.id ?? row.total}>
                    <Td className="text-ink-900 font-semibold">{row.supplier?.name}</Td>
                    {AGING_ORDER.map((bucket) => (
                      <Td key={bucket} align="end" className="tabular">{formatMoney(row.buckets[bucket], currency)}</Td>
                    ))}
                    <Td align="end" className="tabular font-semibold">{formatMoney(row.total, currency)}</Td>
                  </Tr>
                ))}
              </tbody>
            </TableShell>
          )
        ) : null}

        {tab === "schedule" ? (
          schedule.isLoading ? (
            <TableSkeleton columns={6} />
          ) : (schedule.data?.data.length ?? 0) === 0 ? (
            <EmptyState title={t("finance.payables.noSchedule")} description={t("finance.payables.noScheduleHint")} />
          ) : (
            <>
              <p className="text-ink-600 mb-3 text-sm">
                {t("finance.payables.scheduleTotal", { total: formatMoney(schedule.data?.total ?? "0", currency), overdue: formatMoney(schedule.data?.overdue ?? "0", currency) })}
              </p>
              <TableShell minWidth="56rem">
                <thead>
                  <tr>
                    <Th>{t("finance.common.dueDate")}</Th>
                    <Th>{t("finance.common.number")}</Th>
                    <Th>{t("finance.common.supplier")}</Th>
                    <Th align="end">{t("finance.common.balance")}</Th>
                    <Th>{t("common.status")}</Th>
                  </tr>
                </thead>
                <tbody>
                  {(schedule.data?.data ?? []).map((row) => (
                    <Tr key={row.id} onClick={() => { list.update({ tab: "invoices" }); setSelected(row.id); }}>
                      <Td className="tabular text-xs">
                        {formatDate(row.dueDate)}
                        {row.daysLate > 0 ? <Badge tone="danger" className="ms-2">{t("finance.common.daysLate", { count: row.daysLate })}</Badge> : <span className="text-ink-500 ms-2">{t("finance.payables.inDays", { count: Math.max(0, row.daysToDue) })}</span>}
                      </Td>
                      <Td className="text-ink-900 font-semibold">{row.number}</Td>
                      <Td>{row.supplier.name}</Td>
                      <Td align="end" className="tabular font-semibold">{formatMoney(row.balance, row.currency)}</Td>
                      <Td><StatusBadge status={row.status} /></Td>
                    </Tr>
                  ))}
                </tbody>
              </TableShell>
            </>
          )
        ) : null}

        {tab === "invoices" ? (
          invoices.isLoading ? (
            <TableSkeleton columns={6} />
          ) : (invoices.data?.data.length ?? 0) === 0 ? (
            <EmptyState title={t("finance.payables.noInvoices")} description={t("finance.payables.noInvoicesHint")} />
          ) : (
            <TableShell minWidth="62rem">
              <thead>
                <tr>
                  <Th>{t("finance.common.number")}</Th>
                  <Th>{t("finance.payables.supplierNumber")}</Th>
                  <Th>{t("finance.common.supplier")}</Th>
                  <Th>{t("finance.common.dueDate")}</Th>
                  <Th align="end">{t("finance.common.total")}</Th>
                  <Th align="end">{t("finance.common.balance")}</Th>
                  <Th>{t("common.status")}</Th>
                </tr>
              </thead>
              <tbody>
                {(invoices.data?.data ?? []).map((row) => (
                  <Tr key={row.id} onClick={() => setSelected(row.id)}>
                    <Td className="text-ink-900 font-semibold">{row.number}</Td>
                    <Td className="text-xs">{row.supplierInvoiceNumber ?? "—"}</Td>
                    <Td>{row.supplier.name}</Td>
                    <Td className="tabular text-xs">{formatDate(row.dueDate)}</Td>
                    <Td align="end" className="tabular">{formatMoney(row.total, row.currency)}</Td>
                    <Td align="end" className="tabular font-semibold">{formatMoney(row.balance, row.currency)}</Td>
                    <Td><StatusBadge status={row.status} /></Td>
                  </Tr>
                ))}
              </tbody>
            </TableShell>
          )
        ) : null}

        {tab === "outstanding" && outstanding.data ? <Pagination {...outstanding.data.meta} onPageChange={list.setPage} /> : null}
        {tab === "invoices" && invoices.data ? <Pagination {...invoices.data.meta} onPageChange={list.setPage} /> : null}
      </TabPanel>

      {creating ? <SupplierInvoiceForm onClose={() => setCreating(false)} onSaved={(id) => { setCreating(false); list.update({ tab: "invoices" }); setSelected(id); }} /> : null}
      {selected ? <SupplierInvoiceDetail id={selected} onClose={() => setSelected(null)} /> : null}
    </>
  );
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function SupplierInvoiceForm({ onClose, onSaved }: { onClose: () => void; onSaved: (id: string) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [supplierId, setSupplierId] = useState("");
  const [currency, setCurrency] = useState("XAF");
  const [supplierInvoiceNumber, setSupplierInvoiceNumber] = useState("");
  const [issueDate, setIssueDate] = useState(todayIso());
  const [dueDate, setDueDate] = useState(todayIso());
  const [subtotal, setSubtotal] = useState("");
  const [taxTotal, setTaxTotal] = useState("0");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: (body: unknown) => api<SupplierInvoiceRow>("/finance/dettes/factures", { method: "POST", body }),
    onSuccess: (created) => {
      toast.success(t("finance.payables.invoiceCreated"));
      void queryClient.invalidateQueries({ queryKey: ["finance"] });
      onSaved(created.id);
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const valid = supplierId && Number(subtotal) + Number(taxTotal || 0) > 0 && dueDate >= issueDate;

  return (
    <Modal
      open
      title={t("finance.payables.newInvoice")}
      description={t("finance.payables.newInvoiceHint")}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button
            loading={create.isPending}
            disabled={!valid}
            onClick={() => {
              setError(null);
              create.mutate({ supplierId, supplierInvoiceNumber: supplierInvoiceNumber.trim() || null, issueDate, dueDate, currency, subtotal: Number(subtotal).toFixed(2), taxTotal: Number(taxTotal || 0).toFixed(2), notes: notes.trim() || null });
            }}
          >
            {t("common.create")}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <SupplierPicker label={t("finance.common.supplier")} value={supplierId} onChange={(id, supplier) => { setSupplierId(id); if (supplier) setCurrency(supplier.currency); }} required wrapperClassName="sm:col-span-2" />
        <Input label={t("finance.payables.supplierNumber")} value={supplierInvoiceNumber} onChange={(e) => setSupplierInvoiceNumber(e.target.value)} />
        <Select label={t("finance.common.currency")} value={currency} onChange={(e) => setCurrency(e.target.value)}>
          {["XAF", "USD", "EUR", "CNY"].map((code) => (
            <option key={code} value={code}>{currencyLabel(code)}</option>
          ))}
        </Select>
        <Input type="date" label={t("finance.common.issueDate")} value={issueDate} onChange={(e) => setIssueDate(e.target.value)} required />
        <Input type="date" label={t("finance.common.dueDate")} value={dueDate} onChange={(e) => setDueDate(e.target.value)} required error={dueDate < issueDate ? t("finance.payables.dueBeforeIssue") : undefined} />
        <Input type="number" inputMode="decimal" min="0" step="0.01" label={t("finance.payables.subtotal")} value={subtotal} onChange={(e) => setSubtotal(e.target.value)} required />
        <Input type="number" inputMode="decimal" min="0" step="0.01" label={t("finance.payables.taxTotal")} value={taxTotal} onChange={(e) => setTaxTotal(e.target.value)} />
        <Textarea label={t("finance.common.notes")} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} wrapperClassName="sm:col-span-2" />
        {error ? <div className="sm:col-span-2"><ErrorNotice message={error} /></div> : null}
      </div>
    </Modal>
  );
}

function SupplierInvoiceDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const invoice = useQuery({ queryKey: ["finance", "supplier-invoice", id], queryFn: () => api<SupplierInvoiceRow>(`/finance/dettes/factures/${id}`) });
  const act = useMutation({
    mutationFn: ({ action, body }: { action: string; body?: unknown }) => api<SupplierInvoiceRow>(`/finance/dettes/factures/${id}/${action}`, { method: "POST", body }),
    onSuccess: (result, { action }) => {
      toast.success(t(`finance.payables.done.${action}`, { number: result.number }));
      setCancelling(false);
      void queryClient.invalidateQueries({ queryKey: ["finance"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const data = invoice.data;

  return (
    <Modal open title={data ? `${t("finance.payables.invoiceOne")} ${data.number}` : t("common.loading")} description={data?.supplier.name} onClose={onClose} size="lg">
      {!data ? (
        <div className="flex justify-center py-10"><Spinner /></div>
      ) : (
        <div className="flex flex-col gap-5">
          <dl className="grid gap-4 sm:grid-cols-3">
            <Detail label={t("common.status")}><StatusBadge status={data.status} /></Detail>
            <Detail label={t("finance.common.issueDate")}>{formatDate(data.issueDate)}</Detail>
            <Detail label={t("finance.common.dueDate")}>
              {formatDate(data.dueDate)}
              {data.daysLate > 0 ? <Badge tone="danger" className="ms-2">{t("finance.common.daysLate", { count: data.daysLate })}</Badge> : null}
            </Detail>
            <Detail label={t("finance.payables.supplierNumber")}>{data.supplierInvoiceNumber ?? "—"}</Detail>
            <Detail label={t("finance.payables.subtotal")}>{formatMoney(data.subtotal, data.currency)}</Detail>
            <Detail label={t("finance.payables.taxTotal")}>{formatMoney(data.taxTotal, data.currency)}</Detail>
            <Detail label={t("finance.common.total")}><span className="tabular font-bold">{formatMoney(data.total, data.currency)}</span></Detail>
            <Detail label={t("finance.common.paid")}>{formatMoney(data.amountPaid, data.currency)}</Detail>
            <Detail label={t("finance.common.balance")}><span className="tabular font-bold">{formatMoney(data.balance, data.currency)}</span></Detail>
            <Detail label={t("finance.payables.receipt")}>{data.goodsReceipt?.number ?? "—"}</Detail>
            <Detail label={t("finance.payables.order")}>{data.purchaseOrder?.number ?? "—"}</Detail>
            <Detail label={t("finance.common.baseAmount")}>{formatMoney(data.totalBase, "XAF")}</Detail>
            {data.notes ? <Detail label={t("finance.common.notes")} className="sm:col-span-3"><span className="whitespace-pre-line">{data.notes}</span></Detail> : null}
            {data.cancelReason ? <Detail label={t("finance.common.cancelReason")} className="sm:col-span-3">{data.cancelReason}</Detail> : null}
          </dl>

          {data.payments.length > 0 ? (
            <div className="flex flex-wrap gap-2 text-xs">
              {data.payments.map((payment) => (
                <Badge key={payment.id} tone="success">{payment.paymentNumber} · {formatMoney(payment.amount, data.currency)} · {formatDate(payment.paidAt)}</Badge>
              ))}
            </div>
          ) : null}

          {error ? <ErrorNotice message={error} /> : null}
          <div className="flex flex-wrap justify-end gap-2">
            {data.status === "DRAFT" && can("payables.create") ? <Button loading={act.isPending} onClick={() => { setError(null); act.mutate({ action: "emettre" }); }}>{t("finance.payables.issue")}</Button> : null}
            {data.status !== "CANCELLED" && can("payables.cancel") ? <Button variant="danger" onClick={() => setCancelling(true)}>{t("finance.common.cancelDoc")}</Button> : null}
          </div>
          <ReasonDialog
            open={cancelling}
            title={t("finance.common.cancelDoc")}
            confirmLabel={t("finance.common.cancelDoc")}
            destructive
            loading={act.isPending}
            error={error}
            onConfirm={(reason) => { setError(null); act.mutate({ action: "annuler", body: { reason } }); }}
            onClose={() => setCancelling(false)}
          />
        </div>
      )}
    </Modal>
  );
}
