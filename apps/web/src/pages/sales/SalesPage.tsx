import { SALE_PAYMENT_STATUSES, SALE_STATUSES, money } from "@technova/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, FileText, Printer, Undo2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ReasonDialog, SearchBox, useDetailParam } from "@/components/common/ListHelpers";
import { StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Detail, TableSkeleton } from "@/components/ui/Cards";
import { Input, Select } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { PageHeader, PageTabs } from "@/components/ui/PageHeader";
import { ErrorNotice, Spinner } from "@/components/ui/Spinner";
import { EmptyState, Pagination, TableShell, Td, Th, Toolbar, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { useListQuery } from "@/hooks/useListQuery";
import { api, apiList } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatDateTime, formatMoney, formatQuantity } from "@/utils/format";
import type { PosSessionRow, Sale } from "./types";

type Tab = "sales" | "sessions";

/** Historique des ventes (§13) et des sessions de caisse : détail, lots servis, facture, annulation motivée. */
export function SalesPage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get("onglet") === "sessions" ? "sessions" : "sales";
  const setTab = (next: Tab) => setParams(next === "sessions" ? { onglet: "sessions" } : {});
  return (
    <>
      <PageHeader title={t("sales.list.title")} subtitle={t("sales.list.subtitle")} />
      <PageTabs value={tab} onChange={setTab} label={t("sales.list.title")} options={[{ value: "sales", label: t("sales.list.tabSales") }, { value: "sessions", label: t("sales.list.tabSessions") }]} />
      {tab === "sales" ? <SalesTab /> : <SessionsTab />}
    </>
  );
}

function SalesTab() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const currency = user?.tenantCurrency ?? "XAF";
  const list = useListQuery();
  const [selected, setSelected] = useDetailParam();
  const sales = useQuery({
    queryKey: ["sales", "list", list.page, list.pageSize, list.q, list.filters],
    queryFn: () =>
      apiList<Sale>("/ventes", {
        query: { page: list.page, pageSize: list.pageSize, q: list.q, status: list.filters.status, paymentStatus: list.filters.paymentStatus, from: list.filters.from, to: list.filters.to, sessionId: list.filters.sessionId },
      }),
  });
  const rows = sales.data?.data ?? [];
  return (
    <>
      <Toolbar>
        <SearchBox value={list.search} onChange={list.setSearch} placeholder={t("sales.list.search")} />
        <Select label={t("common.status")} value={list.filters.status ?? ""} onChange={(e) => list.setFilter("status", e.target.value)} wrapperClassName="w-40">
          <option value="">{t("common.all")}</option>
          {SALE_STATUSES.map((s) => (
            <option key={s} value={s}>{t(`status.${s}`)}</option>
          ))}
        </Select>
        <Select label={t("sales.common.payment")} value={list.filters.paymentStatus ?? ""} onChange={(e) => list.setFilter("paymentStatus", e.target.value)} wrapperClassName="w-44">
          <option value="">{t("common.all")}</option>
          {SALE_PAYMENT_STATUSES.map((s) => (
            <option key={s} value={s}>{t(`status.${s}`)}</option>
          ))}
        </Select>
        <Input type="date" label={t("sales.common.from")} value={list.filters.from ?? ""} onChange={(e) => list.setFilter("from", e.target.value)} wrapperClassName="w-40" />
        <Input type="date" label={t("sales.common.to")} value={list.filters.to ?? ""} onChange={(e) => list.setFilter("to", e.target.value)} wrapperClassName="w-40" />
      </Toolbar>
      {sales.error ? (
        <ErrorNotice message={apiErrorMessage(sales.error, t)} />
      ) : sales.isLoading ? (
        <TableSkeleton columns={7} />
      ) : rows.length === 0 ? (
        <div className="card"><EmptyState title={t("sales.list.empty")} description={t("sales.list.emptyHint")} /></div>
      ) : (
        <TableShell minWidth="60rem">
          <thead>
            <tr>
              <Th>{t("sales.common.number")}</Th>
              <Th>{t("sales.common.date")}</Th>
              <Th>{t("sales.common.customer")}</Th>
              <Th>{t("sales.common.seller")}</Th>
              <Th align="end">{t("sales.common.total")}</Th>
              <Th align="end">{t("sales.common.balance")}</Th>
              <Th>{t("sales.common.payment")}</Th>
              <Th>{t("common.status")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Tr key={row.id} onClick={() => setSelected(row.id)}>
                <Td className="text-ink-900 font-semibold">
                  {row.number}
                  {row.invoiceNumber ? <span className="text-ink-500 block text-xs font-normal">{row.invoiceNumber}</span> : null}
                </Td>
                <Td className="tabular text-xs">{formatDateTime(row.soldAt)}</Td>
                <Td>{row.customer?.name ?? row.walkInName ?? <span className="text-ink-400">{t("sales.common.walkIn")}</span>}</Td>
                <Td className="text-xs">{row.soldBy.fullName}</Td>
                <Td align="end" className="tabular font-semibold">{formatMoney(row.total, currency)}</Td>
                <Td align="end" className="tabular">{money.isPositive(row.balance) ? formatMoney(row.balance, currency) : "—"}</Td>
                <Td><StatusBadge status={row.paymentStatus} /></Td>
                <Td><StatusBadge status={row.status} /></Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {sales.data ? <Pagination {...sales.data.meta} onPageChange={list.setPage} /> : null}
      {selected ? <SaleDetailModal id={selected} onClose={() => setSelected(null)} /> : null}
    </>
  );
}

export function SaleDetailModal({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { can, hasFeature, user } = useAuth();
  const currency = user?.tenantCurrency ?? "XAF";
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sale = useQuery({ queryKey: ["sales", "detail", id], queryFn: () => api<Sale>(`/ventes/${id}`) });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["sales"] });
    void queryClient.invalidateQueries({ queryKey: ["pos"] });
  };
  const invoice = useMutation({
    mutationFn: () => api<Sale>(`/ventes/${id}/facture`, { method: "POST" }),
    onSuccess: (s) => {
      toast.success(t("sales.detail.invoiced", { number: s.invoiceNumber }));
      refresh();
      navigate(`/ventes/${id}/imprimer?format=facture`);
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const cancel = useMutation({
    mutationFn: (reason: string) => api<Sale>(`/ventes/${id}/annuler`, { method: "POST", body: { reason } }),
    onSuccess: (s) => {
      toast.success(t("sales.detail.cancelled", { number: s.number }));
      setCancelling(false);
      refresh();
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });

  const data = sale.data;
  return (
    <Modal
      open
      size="xl"
      title={data ? t("sales.detail.title", { number: data.number }) : t("sales.detail.loading")}
      onClose={onClose}
      footer={
        data ? (
          <>
            {can("sales.cancel") && data.status === "COMPLETED" ? (
              <Button variant="danger" icon={<Ban className="size-4" aria-hidden />} onClick={() => { setError(null); setCancelling(true); }}>{t("sales.detail.cancel")}</Button>
            ) : null}
            {can("customer_returns.create") && hasFeature("RETURNS") && data.status === "COMPLETED" ? (
              <Button variant="secondary" icon={<Undo2 className="size-4" aria-hidden />} onClick={() => navigate(`/retours?vente=${id}`)}>{t("sales.detail.makeReturn")}</Button>
            ) : null}
            <span className="flex-1" />
            <Button variant="secondary" icon={<Printer className="size-4" aria-hidden />} onClick={() => navigate(`/ventes/${id}/imprimer`)}>{t("sales.document.printTicket")}</Button>
            {can("sales.print") && (data.invoiceNumber || data.status === "COMPLETED") ? (
              <Button icon={<FileText className="size-4" aria-hidden />} loading={invoice.isPending} onClick={() => (data.invoiceNumber ? navigate(`/ventes/${id}/imprimer?format=facture`) : invoice.mutate())}>
                {data.invoiceNumber ? t("sales.document.printInvoice") : t("sales.detail.makeInvoice")}
              </Button>
            ) : null}
          </>
        ) : null
      }
    >
      {sale.isLoading ? (
        <div className="flex justify-center p-8"><Spinner /></div>
      ) : sale.error || !data ? (
        <ErrorNotice message={apiErrorMessage(sale.error, t)} />
      ) : (
        <div className="flex flex-col gap-5">
          <div className="grid gap-4 sm:grid-cols-4">
            <Detail label={t("common.status")}><StatusBadge status={data.status} /></Detail>
            <Detail label={t("sales.common.payment")}><StatusBadge status={data.paymentStatus} /></Detail>
            <Detail label={t("sales.common.date")}>{formatDateTime(data.soldAt)}</Detail>
            <Detail label={t("sales.common.seller")}>{data.soldBy.fullName}</Detail>
            <Detail label={t("sales.common.customer")}>{data.customer ? `${data.customer.name} (${data.customer.code})` : (data.walkInName ?? t("sales.common.walkIn"))}</Detail>
            <Detail label={t("sales.common.register")}>{data.register ? data.register.name : "—"}{data.session ? ` · ${data.session.number}` : ""}</Detail>
            <Detail label={t("sales.common.warehouse")}>{data.warehouse.name}</Detail>
            {data.invoiceNumber ? <Detail label={t("sales.common.invoice")}>{data.invoiceNumber}</Detail> : null}
            {data.prescription ? <Detail label={t("sales.common.prescription")}>{`${data.prescription.number} · ${data.prescription.patientName}`}</Detail> : null}
            {data.dueDate ? <Detail label={t("sales.common.dueDate")}>{formatDate(data.dueDate)}</Detail> : null}
          </div>
          {data.status === "CANCELLED" ? (
            <p className="bg-bad-50 text-bad-700 rounded-lg px-3 py-2 text-sm">{t("sales.detail.cancelledOn", { date: formatDateTime(data.cancelledAt), reason: data.cancelReason ?? "" })}</p>
          ) : null}

          <TableShell minWidth="44rem">
            <thead>
              <tr>
                <Th>{t("sales.common.product")}</Th>
                <Th>{t("sales.common.batches")}</Th>
                <Th align="end">{t("sales.common.quantity")}</Th>
                <Th align="end">{t("sales.common.unitPrice")}</Th>
                <Th align="end">{t("sales.common.discount")}</Th>
                <Th align="end">{t("sales.common.lineTotal")}</Th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <Tr key={item.id}>
                  <Td>
                    <span className="text-ink-900 font-medium">{item.productName}</span>
                    <span className="text-ink-500 block text-xs">{item.productCode}</span>
                  </Td>
                  <Td className="text-xs">
                    {item.batches.length ? item.batches.map((b) => `${b.batchNumber} (${formatQuantity(b.quantity)}, ${formatDate(b.expiresAt)})`).join(" · ") : "—"}
                  </Td>
                  <Td align="end" className="tabular">
                    {formatQuantity(item.quantity)}
                    {Number(item.returnedQuantity) > 0 ? <span className="text-warn-700 block text-xs">{t("sales.detail.returned", { qty: formatQuantity(item.returnedQuantity) })}</span> : null}
                  </Td>
                  <Td align="end" className="tabular">{formatMoney(item.unitPrice, currency)}</Td>
                  <Td align="end" className="tabular">{Number(item.discountPercent) > 0 ? `${Number(item.discountPercent)} %` : "—"}</Td>
                  <Td align="end" className="tabular font-semibold">{formatMoney(item.lineTotal, currency)}</Td>
                </Tr>
              ))}
            </tbody>
          </TableShell>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="border-ink-200/70 rounded-xl border p-3">
              <p className="text-ink-900 mb-2 text-sm font-semibold">{t("sales.pos.payments")}</p>
              {data.payments.length === 0 ? (
                <p className="text-ink-500 text-sm">{t("sales.detail.noPayment")}</p>
              ) : (
                <ul className="flex flex-col gap-1 text-sm">
                  {data.payments.map((p) => (
                    <li key={p.id} className="flex justify-between gap-2">
                      <span>{p.method.name}{p.reference ? <span className="text-ink-500"> · {p.reference}</span> : null}</span>
                      <span className="tabular">{formatMoney(p.amount, currency)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <dl className="border-ink-200/70 grid grid-cols-2 gap-1 rounded-xl border p-3 text-sm">
              <dt className="text-ink-600">{t("sales.common.subtotal")}</dt><dd className="tabular text-end">{formatMoney(data.subtotal, currency)}</dd>
              <dt className="text-ink-600">{t("sales.common.discount")}</dt><dd className="tabular text-end">{formatMoney(data.discountTotal, currency)}</dd>
              <dt className="text-ink-600">{t("sales.common.tax")}</dt><dd className="tabular text-end">{formatMoney(data.taxTotal, currency)}</dd>
              <dt className="text-ink-900 font-semibold">{t("sales.common.total")}</dt><dd className="tabular text-end font-bold">{formatMoney(data.total, currency)}</dd>
              <dt className="text-ink-600">{t("sales.common.paid")}</dt><dd className="tabular text-end">{formatMoney(data.amountPaid, currency)}</dd>
              {money.isPositive(data.returnedAmount) ? (<><dt className="text-ink-600">{t("sales.common.returned")}</dt><dd className="tabular text-end">{formatMoney(data.returnedAmount, currency)}</dd></>) : null}
              {money.isPositive(data.balance) ? (<><dt className="text-warn-700 font-semibold">{t("sales.common.balance")}</dt><dd className="tabular text-warn-700 text-end font-semibold">{formatMoney(data.balance, currency)}</dd></>) : null}
              {can("reports.view") ? (<><dt className="text-ink-500 text-xs">{t("sales.common.margin")}</dt><dd className="tabular text-ink-500 text-end text-xs">{formatMoney(money.subtract(money.subtract(data.total, data.taxTotal), data.costTotal), currency)}</dd></>) : null}
            </dl>
          </div>
          {error ? <p className="text-bad-700 text-sm" role="alert">{error}</p> : null}
        </div>
      )}
      <ReasonDialog open={cancelling} title={t("sales.detail.cancelTitle")} confirmLabel={t("sales.detail.cancel")} destructive loading={cancel.isPending} error={error} onConfirm={(reason) => cancel.mutate(reason)} onClose={() => setCancelling(false)} />
    </Modal>
  );
}

function SessionsTab() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const currency = user?.tenantCurrency ?? "XAF";
  const list = useListQuery();
  const sessions = useQuery({
    queryKey: ["pos", "sessions", list.page, list.pageSize, list.q, list.filters],
    queryFn: () => apiList<PosSessionRow>("/caisse/sessions", { query: { page: list.page, pageSize: list.pageSize, q: list.q, status: list.filters.status } }),
  });
  const rows = sessions.data?.data ?? [];
  return (
    <>
      <Toolbar>
        <SearchBox value={list.search} onChange={list.setSearch} placeholder={t("sales.sessions.search")} />
        <Select label={t("common.status")} value={list.filters.status ?? ""} onChange={(e) => list.setFilter("status", e.target.value)} wrapperClassName="w-40">
          <option value="">{t("common.all")}</option>
          <option value="OPEN">{t("status.OPEN")}</option>
          <option value="CLOSED">{t("status.CLOSED")}</option>
        </Select>
      </Toolbar>
      {sessions.error ? (
        <ErrorNotice message={apiErrorMessage(sessions.error, t)} />
      ) : sessions.isLoading ? (
        <TableSkeleton columns={7} />
      ) : rows.length === 0 ? (
        <div className="card"><EmptyState title={t("sales.sessions.empty")} /></div>
      ) : (
        <TableShell minWidth="62rem">
          <thead>
            <tr>
              <Th>{t("sales.common.number")}</Th>
              <Th>{t("sales.common.register")}</Th>
              <Th>{t("sales.sessions.openedAt")}</Th>
              <Th align="end">{t("sales.sessions.salesTotal")}</Th>
              <Th align="end">{t("sales.sessions.expectedCash")}</Th>
              <Th align="end">{t("sales.sessions.countedCash")}</Th>
              <Th align="end">{t("sales.sessions.differenceShort")}</Th>
              <Th>{t("common.status")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Tr key={row.id}>
                <Td className="text-ink-900 font-semibold">{row.number}</Td>
                <Td>{row.register.name}<span className="text-ink-500 block text-xs">{row.openedBy.fullName}</span></Td>
                <Td className="tabular text-xs">{formatDateTime(row.openedAt)}{row.closedAt ? <span className="block">{formatDateTime(row.closedAt)}</span> : null}</Td>
                <Td align="end" className="tabular">{formatMoney(row.totals.salesTotal, currency)}<span className="text-ink-500 block text-xs">{t("sales.sessions.salesCount", { count: row.totals.salesCount })}</span></Td>
                <Td align="end" className="tabular">{formatMoney(row.expectedCash, currency)}</Td>
                <Td align="end" className="tabular">{row.countedCash ? formatMoney(row.countedCash, currency) : "—"}</Td>
                <Td align="end" className={`tabular font-semibold ${row.cashDifference && !money.isZero(row.cashDifference) ? "text-warn-700" : ""}`}>{row.cashDifference ? formatMoney(row.cashDifference, currency) : "—"}</Td>
                <Td><StatusBadge status={row.status} /></Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {sessions.data ? <Pagination {...sessions.data.meta} onPageChange={list.setPage} /> : null}
    </>
  );
}
