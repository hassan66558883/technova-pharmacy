import { PAYMENT_STATUSES } from "@technova/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDownLeft, ArrowUpRight, Download, FileDown, Printer } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { CustomerPicker, type CustomerOption } from "@/components/pickers/CustomerPicker";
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
import { api, apiDownload, apiList } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { currencyLabel, formatDate, formatDateTime, formatMoney } from "@/utils/format";
import { PaymentMethodPicker, spreadAmount, treasuryPayload } from "./shared";
import type { OpenDocumentRow, PaymentMethodRow, PaymentRow } from "./types";

type Tab = "all" | "in" | "out" | "pending";

/** Paiements (§23, §29, §36) : encaissements, décaissements, autorisation, reçu. */
export function PaymentsPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const list = useListQuery();
  const toast = useToast();
  const currency = useCurrency();
  const [selected, setSelected] = useDetailParam();
  const [form, setForm] = useState<"IN" | "OUT" | null>(null);
  const tab = (list.filters.tab as Tab | undefined) ?? "all";

  const filters = {
    direction: tab === "in" ? "IN" : tab === "out" ? "OUT" : list.filters.direction,
    status: tab === "pending" ? "PENDING_APPROVAL" : list.filters.status,
    paymentMethodId: list.filters.paymentMethodId,
    from: list.filters.from,
    to: list.filters.to,
  };
  const payments = useQuery({
    queryKey: ["finance", "payments", tab, list.page, list.pageSize, list.q, filters],
    queryFn: () => apiList<PaymentRow>("/finance/paiements", { query: { page: list.page, pageSize: list.pageSize, q: list.q, ...filters } }),
  });
  const totals = useQuery({
    queryKey: ["finance", "payments", "totals", tab, list.q, filters],
    queryFn: () => api<{ total: number; totalIn: string; totalOut: string }>("/finance/paiements/totaux", { query: { q: list.q, ...filters } }),
  });

  return (
    <>
      <PageHeader
        title={t("finance.payments.title")}
        subtitle={t("finance.payments.subtitle")}
        actions={
          <>
            {can("payments.export") ? (
              <Button variant="secondary" icon={<Download className="size-4" aria-hidden />} onClick={() => void apiDownload("/finance/paiements/export", "paiements.xlsx", { format: "xlsx", ...filters, q: list.q }).catch((err) => toast.error(apiErrorMessage(err, t)))}>
                {t("finance.common.export")}
              </Button>
            ) : null}
            {can("payments.export") ? (
              <Button variant="secondary" icon={<FileDown className="size-4" aria-hidden />} onClick={() => void apiDownload("/finance/paiements/export", "paiements.pdf", { format: "pdf", ...filters, q: list.q }).catch((err) => toast.error(apiErrorMessage(err, t)))}>
                {t("common.exportPdf")}
              </Button>
            ) : null}
            {can("payments.create") ? <Button variant="secondary" icon={<ArrowDownLeft className="size-4" aria-hidden />} onClick={() => setForm("IN")}>{t("finance.payments.newIn")}</Button> : null}
            {can("payments.create", "payables.create") ? <Button icon={<ArrowUpRight className="size-4" aria-hidden />} onClick={() => setForm("OUT")}>{t("finance.payments.newOut")}</Button> : null}
          </>
        }
      />
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <StatCard label={t("finance.payments.totalIn")} value={formatMoney(totals.data?.totalIn ?? "0", currency)} tone="success" icon={<ArrowDownLeft className="size-4" aria-hidden />} />
        <StatCard label={t("finance.payments.totalOut")} value={formatMoney(totals.data?.totalOut ?? "0", currency)} tone="warning" icon={<ArrowUpRight className="size-4" aria-hidden />} />
        <StatCard label={t("finance.payments.count")} value={totals.data?.total ?? 0} />
      </div>

      <PageTabs
        value={tab}
        onChange={(next) => list.update({ tab: next === "all" ? null : next, direction: null, status: null })}
        label={t("finance.payments.title")}
        options={[
          { value: "all", label: t("common.all") },
          { value: "in", label: t("finance.payments.tabs.in") },
          { value: "out", label: t("finance.payments.tabs.out") },
          { value: "pending", label: t("finance.payments.tabs.pending") },
        ]}
      />
      <TabPanel>
        <Toolbar>
          <SearchBox value={list.search} onChange={list.setSearch} placeholder={t("finance.payments.searchPlaceholder")} />
          {tab !== "pending" ? (
            <Select label={t("common.status")} value={list.filters.status ?? ""} onChange={(e) => list.setFilter("status", e.target.value)} wrapperClassName="w-44">
              <option value="">{t("common.all")}</option>
              {PAYMENT_STATUSES.map((status) => (
                <option key={status} value={status}>{t(`status.${status}`)}</option>
              ))}
            </Select>
          ) : null}
          <PaymentMethodPicker label={t("finance.common.method")} value={list.filters.paymentMethodId ?? ""} onChange={(id) => list.setFilter("paymentMethodId", id)} wrapperClassName="w-52" />
          <Input type="date" label={t("common.from")} value={list.filters.from ?? ""} onChange={(e) => list.setFilter("from", e.target.value)} wrapperClassName="w-40" />
          <Input type="date" label={t("common.to")} value={list.filters.to ?? ""} onChange={(e) => list.setFilter("to", e.target.value)} wrapperClassName="w-40" />
        </Toolbar>

        {payments.isLoading ? (
          <TableSkeleton columns={7} />
        ) : (payments.data?.data.length ?? 0) === 0 ? (
          <EmptyState title={t("finance.payments.empty")} description={t("finance.payments.emptyHint")} />
        ) : (
          <TableShell minWidth="64rem">
            <thead>
              <tr>
                <Th>{t("finance.common.number")}</Th>
                <Th>{t("finance.common.date")}</Th>
                <Th>{t("finance.payments.party")}</Th>
                <Th>{t("finance.common.method")}</Th>
                <Th align="end">{t("finance.common.amount")}</Th>
                <Th align="end">{t("finance.payments.allocated")}</Th>
                <Th>{t("common.status")}</Th>
              </tr>
            </thead>
            <tbody>
              {(payments.data?.data ?? []).map((row) => (
                <Tr key={row.id} onClick={() => setSelected(row.id)}>
                  <Td>
                    <p className="text-ink-900 font-semibold">{row.number}</p>
                    {row.receiptNumber ? <p className="text-ink-500 text-xs">{row.receiptNumber}</p> : null}
                  </Td>
                  <Td className="tabular text-xs">{formatDate(row.paidOn)}</Td>
                  <Td>
                    <Badge tone={row.direction === "IN" ? "success" : "warning"}>{t(`finance.directions.${row.direction}`)}</Badge>
                    <span className="ms-2">{row.partyName ?? t("finance.payments.otherParty")}</span>
                  </Td>
                  <Td className="text-xs">{row.paymentMethod.name}</Td>
                  <Td align="end" className="tabular font-semibold">{formatMoney(row.amount, row.currency)}</Td>
                  <Td align="end" className="tabular">
                    {formatMoney(row.allocatedAmount, row.currency)}
                    {row.isAdvance ? <Badge tone="info" className="ms-2">{t("finance.payments.advance")}</Badge> : null}
                  </Td>
                  <Td><StatusBadge status={row.status} /></Td>
                </Tr>
              ))}
            </tbody>
          </TableShell>
        )}
        {payments.data ? <Pagination {...payments.data.meta} onPageChange={list.setPage} /> : null}
      </TabPanel>

      {form ? <PaymentForm direction={form} onClose={() => setForm(null)} onSaved={(id) => { setForm(null); setSelected(id); }} /> : null}
      {selected ? <PaymentDetail id={selected} onClose={() => setSelected(null)} /> : null}
    </>
  );
}

interface AllocationDraft {
  document: OpenDocumentRow;
  amount: string;
}

/**
 * Nouvel encaissement ou décaissement : le choix de la partie charge ses
 * factures ouvertes, et le montant se répartit tout seul de la plus ancienne à
 * la plus récente — l'opérateur corrige au besoin.
 */
function PaymentForm({ direction, onClose, onSaved }: { direction: "IN" | "OUT"; onClose: () => void; onSaved: (id: string) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [customer, setCustomer] = useState<CustomerOption | null>(null);
  const [supplierId, setSupplierId] = useState("");
  const [method, setMethod] = useState<PaymentMethodRow | null>(null);
  const [methodId, setMethodId] = useState("");
  const [account, setAccount] = useState("");
  const [currency, setCurrency] = useState("XAF");
  const [amount, setAmount] = useState("");
  const [paidAt, setPaidAt] = useState(new Date().toISOString().slice(0, 10));
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [allocations, setAllocations] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  const partyId = direction === "IN" ? customer?.id : supplierId;
  const documents = useQuery({
    queryKey: ["finance", "open-documents", direction, partyId],
    queryFn: () => api<OpenDocumentRow[]>("/finance/paiements/documents-ouverts", { query: direction === "IN" ? { customerId: partyId } : { supplierId: partyId } }),
    enabled: Boolean(partyId),
  });
  const rows = documents.data ?? [];

  // Le mode de paiement porte souvent son compte : inutile de le redemander.
  useEffect(() => {
    if (!method) return;
    if (method.cashAccountId) setAccount(`CASH:${method.cashAccountId}`);
    else if (method.bankAccountId) setAccount(`BANK:${method.bankAccountId}`);
    else setAccount("");
  }, [method]);

  const drafts: AllocationDraft[] = rows.map((document) => ({ document, amount: allocations[document.id] ?? "" }));
  const allocatedTotal = drafts.reduce((sum, draft) => sum + Number(draft.amount || 0), 0);
  const unallocated = Number(amount || 0) - allocatedTotal;

  const create = useMutation({
    mutationFn: (body: unknown) => api<PaymentRow>(direction === "IN" ? "/finance/paiements/encaissement" : "/finance/paiements/decaissement", { method: "POST", body }),
    onSuccess: (created) => {
      toast.success(direction === "IN" ? t("finance.payments.createdIn", { number: created.number }) : t("finance.payments.createdOut", { number: created.number }));
      void queryClient.invalidateQueries({ queryKey: ["finance"] });
      void queryClient.invalidateQueries({ queryKey: ["sales"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      onSaved(created.id);
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });

  const valid = Boolean(partyId) && Boolean(methodId) && Number(amount) > 0 && unallocated >= -0.004 && (!method?.requiresReference || reference.trim().length > 0);

  return (
    <Modal
      open
      title={direction === "IN" ? t("finance.payments.newIn") : t("finance.payments.newOut")}
      description={direction === "IN" ? t("finance.payments.newInHint") : t("finance.payments.newOutHint")}
      onClose={onClose}
      size="xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button
            loading={create.isPending}
            disabled={!valid}
            onClick={() => {
              setError(null);
              const lines = drafts
                .filter((draft) => Number(draft.amount) > 0)
                .map((draft) => (direction === "IN" ? { saleId: draft.document.id, amount: Number(draft.amount).toFixed(2) } : { supplierInvoiceId: draft.document.id, amount: Number(draft.amount).toFixed(2) }));
              create.mutate({
                ...(direction === "IN" ? { customerId: customer?.id } : { supplierId }),
                paymentMethodId: methodId,
                ...treasuryPayload(account),
                currency,
                amount: Number(amount).toFixed(2),
                paidAt,
                reference: reference.trim() || null,
                notes: notes.trim() || null,
                allocations: lines,
              });
            }}
          >
            {t("common.save")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {direction === "IN" ? (
            <CustomerPicker label={t("finance.common.customer")} value={customer} onChange={(next) => { setCustomer(next); setAllocations({}); if (next) setCurrency(next.currency); }} required />
          ) : (
            <SupplierPicker label={t("finance.common.supplier")} value={supplierId} onChange={(id, supplier) => { setSupplierId(id); setAllocations({}); if (supplier) setCurrency(supplier.currency); }} required />
          )}
          <PaymentMethodPicker label={t("finance.common.method")} value={methodId} onChange={(id, next) => { setMethodId(id); setMethod(next); }} required />
          <Select label={t("finance.common.account")} value={account} onChange={(e) => setAccount(e.target.value)} hint={method?.cashAccount || method?.bankAccount ? t("finance.payments.accountFromMethod") : undefined}>
            <option value="">{t("finance.common.chooseAccount")}</option>
            {method?.cashAccount ? <option value={`CASH:${method.cashAccount.id}`}>{method.cashAccount.name}</option> : null}
            {method?.bankAccount ? <option value={`BANK:${method.bankAccount.id}`}>{method.bankAccount.name}</option> : null}
          </Select>
          <Input type="number" inputMode="decimal" min="0" step="0.01" label={t("finance.common.amount")} value={amount} onChange={(e) => setAmount(e.target.value)} required />
          <Select label={t("finance.common.currency")} value={currency} onChange={(e) => setCurrency(e.target.value)}>
            {["XAF", "USD", "EUR", "CNY"].map((code) => (
              <option key={code} value={code}>{currencyLabel(code)}</option>
            ))}
          </Select>
          <Input type="date" label={t("finance.common.date")} value={paidAt} onChange={(e) => setPaidAt(e.target.value)} />
          <Input
            label={t("finance.common.reference")}
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            required={method?.requiresReference}
            hint={method?.requiresReference ? t("finance.payments.referenceRequired") : undefined}
          />
          <Textarea label={t("finance.common.notes")} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} wrapperClassName="sm:col-span-2" />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-ink-700 text-sm font-semibold">{t("finance.payments.openDocuments")}</p>
          <Button
            variant="secondary"
            size="sm"
            disabled={!partyId || Number(amount) <= 0}
            onClick={() => setAllocations(spreadAmount(amount, rows))}
          >
            {t("finance.payments.spread")}
          </Button>
        </div>

        {!partyId ? (
          <p className="text-ink-500 text-sm">{t("finance.payments.choosePartyFirst")}</p>
        ) : rows.length === 0 ? (
          <p className="text-ink-500 text-sm">{t("finance.payments.noOpenDocuments")}</p>
        ) : (
          <TableShell minWidth="46rem">
            <thead>
              <tr>
                <Th>{t("finance.common.number")}</Th>
                <Th>{t("finance.common.dueDate")}</Th>
                <Th align="end">{t("finance.common.total")}</Th>
                <Th align="end">{t("finance.common.balance")}</Th>
                <Th align="end">{t("finance.payments.allocate")}</Th>
              </tr>
            </thead>
            <tbody>
              {drafts.map((draft) => (
                <Tr key={draft.document.id}>
                  <Td className="text-ink-900 font-semibold">
                    {draft.document.number}
                    {draft.document.supplierInvoiceNumber ? <span className="text-ink-500 ms-2 text-xs">{draft.document.supplierInvoiceNumber}</span> : null}
                  </Td>
                  <Td className="tabular text-xs">{formatDate(draft.document.dueDate)}</Td>
                  <Td align="end" className="tabular">{formatMoney(draft.document.total, draft.document.currency)}</Td>
                  <Td align="end" className="tabular font-semibold">{formatMoney(draft.document.balance, draft.document.currency)}</Td>
                  <Td align="end">
                    <input
                      type="number"
                      inputMode="decimal"
                      min="0"
                      step="0.01"
                      max={draft.document.balance}
                      aria-label={`${t("finance.payments.allocate")} ${draft.document.number}`}
                      value={draft.amount}
                      onChange={(e) => setAllocations((current) => ({ ...current, [draft.document.id]: e.target.value }))}
                      className="border-ink-200 bg-surface text-ink-900 tabular h-9 w-32 rounded-lg border px-2 text-end text-sm"
                    />
                  </Td>
                </Tr>
              ))}
            </tbody>
          </TableShell>
        )}

        <div className="text-ink-700 flex flex-wrap justify-end gap-6 text-sm">
          <span>{t("finance.payments.allocated")} : <span className="tabular font-semibold">{formatMoney(allocatedTotal.toFixed(2), currency)}</span></span>
          <span className={unallocated < -0.004 ? "text-bad-700 font-semibold" : ""}>
            {t("finance.payments.unallocated")} : <span className="tabular font-semibold">{formatMoney(unallocated.toFixed(2), currency)}</span>
          </span>
        </div>
        {unallocated < -0.004 ? <ErrorNotice message={t("finance.payments.overAllocated")} /> : null}
        {error ? <ErrorNotice message={error} /> : null}
      </div>
    </Modal>
  );
}

function PaymentDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<"cancel" | "reject" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const payment = useQuery({ queryKey: ["finance", "payment", id], queryFn: () => api<PaymentRow>(`/finance/paiements/${id}`) });
  const act = useMutation({
    mutationFn: ({ action, body }: { action: string; body?: unknown }) => api<PaymentRow>(`/finance/paiements/${id}/${action}`, { method: "POST", body }),
    onSuccess: (result, { action }) => {
      toast.success(t(`finance.payments.done.${action}`, { number: result.number }));
      setDialog(null);
      void queryClient.invalidateQueries({ queryKey: ["finance"] });
      void queryClient.invalidateQueries({ queryKey: ["sales"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const data = payment.data;

  return (
    <Modal open title={data ? `${t("finance.payments.one")} ${data.number}` : t("common.loading")} description={data?.partyName ?? undefined} onClose={onClose} size="xl">
      {!data ? (
        <div className="flex justify-center py-10"><Spinner /></div>
      ) : (
        <div className="flex flex-col gap-5">
          <dl className="grid gap-4 sm:grid-cols-3 lg:grid-cols-4">
            <Detail label={t("common.status")}><StatusBadge status={data.status} /></Detail>
            <Detail label={t("finance.payments.direction")}><Badge tone={data.direction === "IN" ? "success" : "warning"}>{t(`finance.directions.${data.direction}`)}</Badge></Detail>
            <Detail label={t("finance.common.date")}>{formatDate(data.paidOn)}</Detail>
            <Detail label={t("finance.common.method")}>{data.paymentMethod.name}</Detail>
            <Detail label={t("finance.common.account")}>{data.cashAccount?.name ?? data.bankAccount?.name ?? "—"}</Detail>
            <Detail label={t("finance.common.amount")}><span className="tabular font-bold">{formatMoney(data.amount, data.currency)}</span></Detail>
            <Detail label={t("finance.common.baseAmount")}>{formatMoney(data.amountBase, "XAF")}</Detail>
            <Detail label={t("finance.common.exchangeRate")}>{data.exchangeRate}</Detail>
            <Detail label={t("finance.payments.allocated")}>{formatMoney(data.allocatedAmount, data.currency)}</Detail>
            <Detail label={t("finance.payments.unallocated")}>
              {formatMoney(data.unallocatedAmount, data.currency)}
              {data.isAdvance ? <Badge tone="info" className="ms-2">{t("finance.payments.advance")}</Badge> : null}
            </Detail>
            <Detail label={t("finance.common.reference")}>{data.reference ?? "—"}</Detail>
            <Detail label={t("finance.payments.receiptNumber")}>{data.receiptNumber ?? "—"}</Detail>
            <Detail label={t("finance.payments.createdBy")}>{data.createdByName ?? "—"}</Detail>
            <Detail label={t("finance.payments.approvedBy")}>{data.approvedByName ?? "—"}{data.approvedAt ? ` · ${formatDateTime(data.approvedAt)}` : ""}</Detail>
            {data.cancelReason ? <Detail label={t("finance.common.cancelReason")} className="sm:col-span-3 lg:col-span-4">{data.cancelReason}</Detail> : null}
            {data.notes ? <Detail label={t("finance.common.notes")} className="sm:col-span-3 lg:col-span-4"><span className="whitespace-pre-line">{data.notes}</span></Detail> : null}
          </dl>

          {data.allocations.length > 0 ? (
            <TableShell minWidth="44rem">
              <thead>
                <tr>
                  <Th>{t("finance.payments.document")}</Th>
                  <Th>{t("finance.common.dueDate")}</Th>
                  <Th align="end">{t("finance.common.total")}</Th>
                  <Th align="end">{t("finance.common.balance")}</Th>
                  <Th align="end">{t("finance.payments.allocated")}</Th>
                </tr>
              </thead>
              <tbody>
                {data.allocations.map((allocation) => (
                  <Tr key={allocation.id}>
                    <Td className="text-ink-900 font-semibold">{allocation.documentNumber}{allocation.supplierDocumentNumber ? <span className="text-ink-500 ms-2 text-xs">{allocation.supplierDocumentNumber}</span> : null}</Td>
                    <Td className="tabular text-xs">{formatDate(allocation.dueDate)}</Td>
                    <Td align="end" className="tabular">{formatMoney(allocation.documentTotal, data.currency)}</Td>
                    <Td align="end" className="tabular">{formatMoney(allocation.documentBalance, data.currency)}</Td>
                    <Td align="end" className="tabular font-semibold">{formatMoney(allocation.amount, data.currency)}</Td>
                  </Tr>
                ))}
              </tbody>
            </TableShell>
          ) : null}

          {error ? <ErrorNotice message={error} /> : null}
          <div className="flex flex-wrap justify-end gap-2">
            {data.status === "CONFIRMED" && data.direction === "IN" && can("payments.print") ? (
              <Button variant="secondary" icon={<Printer className="size-4" aria-hidden />} onClick={() => navigate(`/finance/paiements/${id}/recu`)}>{t("finance.payments.printReceipt")}</Button>
            ) : null}
            {data.status === "PENDING_APPROVAL" && can("payments.approve") ? (
              <>
                <Button variant="danger" onClick={() => setDialog("reject")}>{t("finance.payments.reject")}</Button>
                <Button loading={act.isPending} onClick={() => { setError(null); act.mutate({ action: "approuver" }); }}>{t("finance.payments.approve")}</Button>
              </>
            ) : null}
            {data.status === "CONFIRMED" && can("payments.cancel") ? <Button variant="danger" onClick={() => setDialog("cancel")}>{t("finance.payments.cancel")}</Button> : null}
          </div>
          <ReasonDialog
            open={dialog !== null}
            title={dialog === "reject" ? t("finance.payments.reject") : t("finance.payments.cancel")}
            confirmLabel={dialog === "reject" ? t("finance.payments.reject") : t("finance.payments.cancel")}
            destructive
            loading={act.isPending}
            error={error}
            onConfirm={(reason) => { setError(null); act.mutate({ action: dialog === "reject" ? "rejeter" : "annuler", body: { reason } }); }}
            onClose={() => setDialog(null)}
          />
        </div>
      )}
    </Modal>
  );
}
