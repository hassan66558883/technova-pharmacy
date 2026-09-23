import { CREDIT_NOTE_STATUSES } from "@medpharma/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Printer, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { CustomerPicker, type CustomerOption } from "@/components/pickers/CustomerPicker";
import { ProductPicker, type ProductOption } from "@/components/pickers/ProductPicker";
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
import { formatDate, formatMoney, formatQuantity } from "@/utils/format";
import { ReasonDialog, SearchBox, useCurrency, useDetailParam } from "./shared";
import type { CreditNoteRow, InvoiceRow } from "./types";

/** Avoirs : création, émission AV, imputation sur une facture, annulation, impression. */
export function CreditNotesPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const list = useListQuery();
  const [selected, setSelected] = useDetailParam();
  const [creating, setCreating] = useState(false);
  const currency = useCurrency();

  const notes = useQuery({
    queryKey: ["sales", "credit-notes", list.page, list.pageSize, list.q, list.filters],
    queryFn: () => apiList<CreditNoteRow>("/ventes/avoirs", { query: { page: list.page, pageSize: list.pageSize, q: list.q, status: list.filters.status } }),
  });
  const rows = notes.data?.data ?? [];

  return (
    <>
      <PageHeader title={t("sales.creditNotes.title")} subtitle={t("sales.creditNotes.subtitle")} actions={can("receivables.create") ? <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setCreating(true)}>{t("sales.creditNotes.new")}</Button> : null} />
      <Toolbar>
        <SearchBox value={list.search} onChange={list.setSearch} placeholder={t("sales.common.searchPlaceholder")} />
        <Select label={t("common.status")} value={list.filters.status ?? ""} onChange={(e) => list.setFilter("status", e.target.value)} wrapperClassName="w-44">
          <option value="">{t("common.all")}</option>
          {CREDIT_NOTE_STATUSES.map((s) => (
            <option key={s} value={s}>{t(`status.${s}`)}</option>
          ))}
        </Select>
      </Toolbar>
      {notes.isLoading ? (
        <TableSkeleton columns={6} />
      ) : rows.length === 0 ? (
        <div className="card"><EmptyState title={t("sales.creditNotes.empty")} description={t("sales.creditNotes.emptyHint")} /></div>
      ) : (
        <TableShell minWidth="56rem">
          <thead>
            <tr>
              <Th>{t("sales.common.number")}</Th>
              <Th>{t("sales.common.customer")}</Th>
              <Th>{t("sales.invoices.one")}</Th>
              <Th>{t("sales.common.reason")}</Th>
              <Th align="end">{t("sales.totals.total")}</Th>
              <Th align="end">{t("sales.creditNotes.remaining")}</Th>
              <Th>{t("common.status")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Tr key={row.id} onClick={() => setSelected(row.id)}>
                <Td className="text-ink-900 font-semibold">{row.number}</Td>
                <Td>{row.customer.name}</Td>
                <Td className="text-xs">{row.invoice?.number ?? "—"}</Td>
                <Td className="max-w-xs truncate">{row.reason}</Td>
                <Td align="end" className="tabular font-semibold">{formatMoney(row.total, currency)}</Td>
                <Td align="end" className="tabular">{formatMoney(row.remaining, currency)}</Td>
                <Td><StatusBadge status={row.status} /></Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {notes.data ? <Pagination {...notes.data.meta} onPageChange={list.setPage} /> : null}
      {creating ? <CreditNoteFormModal onClose={() => setCreating(false)} onSaved={(id) => { setCreating(false); setSelected(id); }} /> : null}
      {selected ? <CreditNoteDetailModal id={selected} onClose={() => setSelected(null)} /> : null}
    </>
  );
}

interface NoteLine { key: number; product: ProductOption | null; description: string; quantity: string; unitPrice: string }
let noteKey = 1;
const emptyLine = (): NoteLine => ({ key: noteKey++, product: null, description: "", quantity: "1", unitPrice: "" });

function CreditNoteFormModal({ onClose, onSaved }: { onClose: () => void; onSaved: (id: string) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [customer, setCustomer] = useState<CustomerOption | null>(null);
  const [invoiceId, setInvoiceId] = useState("");
  const [reason, setReason] = useState("");
  const [lines, setLines] = useState<NoteLine[]>([emptyLine()]);
  const [error, setError] = useState<string | null>(null);
  const update = (key: number, patch: Partial<NoteLine>) => setLines((c) => c.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const invoices = useQuery({
    queryKey: ["sales", "invoices", "for-credit", customer?.id],
    queryFn: () => apiList<InvoiceRow>("/ventes/factures", { query: { customerId: customer?.id, unpaidOnly: true, pageSize: 100 } }),
    enabled: Boolean(customer),
  });
  const create = useMutation({
    mutationFn: (body: unknown) => api<CreditNoteRow>("/ventes/avoirs", { method: "POST", body }),
    onSuccess: (created) => {
      toast.success(t("sales.creditNotes.created"));
      void queryClient.invalidateQueries({ queryKey: ["sales", "credit-notes"] });
      onSaved(created.id);
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const valid = customer && reason.trim().length >= 3 && lines.every((l) => l.description.trim() && Number(l.quantity) > 0 && l.unitPrice.trim() !== "");
  return (
    <Modal
      open
      title={t("sales.creditNotes.new")}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button loading={create.isPending} disabled={!valid} onClick={() => { setError(null); create.mutate({ customerId: customer?.id, invoiceId: invoiceId || null, reason: reason.trim(), items: lines.map((l) => ({ productId: l.product?.id ?? null, description: l.description.trim(), quantity: l.quantity, unitPrice: Number(l.unitPrice).toFixed(2) })) }); }}>
            {t("common.create")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <CustomerPicker label={t("sales.common.customer")} value={customer} onChange={(c) => { setCustomer(c); setInvoiceId(""); }} required />
        <Select label={t("sales.creditNotes.linkedInvoice")} value={invoiceId} onChange={(e) => setInvoiceId(e.target.value)} disabled={!customer}>
          <option value="">{t("sales.creditNotes.noInvoice")}</option>
          {(invoices.data?.data ?? []).map((i) => (
            <option key={i.id} value={i.id}>{i.number} — {formatMoney(i.balance)}</option>
          ))}
        </Select>
        <Textarea label={t("sales.common.reason")} value={reason} onChange={(e) => setReason(e.target.value)} rows={2} required />
        {lines.map((line, index) => (
          <div key={line.key} className="border-ink-200/70 grid gap-3 rounded-xl border p-3 sm:grid-cols-[1fr_1fr_6rem_8rem_auto]">
            <ProductPicker label={`${t("sales.lines.product")} ${index + 1}`} value={line.product} onChange={(product) => update(line.key, { product, description: product?.name ?? line.description, unitPrice: product?.salePrice ?? line.unitPrice })} />
            <Input label={t("sales.invoices.description")} value={line.description} onChange={(e) => update(line.key, { description: e.target.value })} required />
            <Input type="number" inputMode="decimal" min="0" step="0.001" label={t("sales.lines.quantity")} value={line.quantity} onChange={(e) => update(line.key, { quantity: e.target.value })} required />
            <Input type="number" inputMode="decimal" min="0" step="0.01" label={t("sales.lines.unitPrice")} value={line.unitPrice} onChange={(e) => update(line.key, { unitPrice: e.target.value })} required />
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

function CreditNoteDetailModal({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const currency = useCurrency();
  const [mode, setMode] = useState<"none" | "apply" | "cancel">("none");
  const [invoiceId, setInvoiceId] = useState("");
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | null>(null);

  const note = useQuery({ queryKey: ["sales", "credit-note", id], queryFn: () => api<CreditNoteRow>(`/ventes/avoirs/${id}`) });
  const invoices = useQuery({
    queryKey: ["sales", "invoices", "for-credit", note.data?.customer.id],
    queryFn: () => apiList<InvoiceRow>("/ventes/factures", { query: { customerId: note.data?.customer.id, unpaidOnly: true, pageSize: 100 } }),
    enabled: mode === "apply" && Boolean(note.data),
  });
  const act = useMutation({
    mutationFn: ({ action, body }: { action: string; body?: unknown }) => api<CreditNoteRow>(`/ventes/avoirs/${id}/${action}`, { method: "POST", body }),
    onSuccess: (result, { action }) => {
      toast.success(t(`sales.creditNotes.done.${action}`, { number: result.number }));
      setMode("none");
      void queryClient.invalidateQueries({ queryKey: ["sales"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const run = (action: string, body?: unknown) => { setError(null); act.mutate({ action, body }); };
  const data = note.data;

  return (
    <Modal open title={data ? `${t("sales.creditNotes.one")} ${data.number}` : t("common.loading")} description={data ? data.customer.name : undefined} onClose={onClose} size="lg">
      {!data ? (
        <div className="flex justify-center py-10"><Spinner /></div>
      ) : (
        <div className="flex flex-col gap-5">
          <dl className="grid gap-4 sm:grid-cols-3">
            <Detail label={t("common.status")}><StatusBadge status={data.status} /></Detail>
            <Detail label={t("common.date")}>{formatDate(data.issueDate)}</Detail>
            <Detail label={t("sales.invoices.one")}>{data.invoice ? <button type="button" className="text-brand-700 underline" onClick={() => navigate(`/ventes/factures?id=${data.invoice?.id}`)}>{data.invoice.number}</button> : "—"}</Detail>
            <Detail label={t("sales.totals.total")}><span className="tabular font-bold">{formatMoney(data.total, currency)}</span></Detail>
            <Detail label={t("sales.creditNotes.applied")}>{formatMoney(data.amountApplied, currency)}</Detail>
            <Detail label={t("sales.creditNotes.remaining")}>{formatMoney(data.remaining, currency)}</Detail>
            <Detail label={t("sales.returns.one")}>{data.salesReturn?.number ?? "—"}</Detail>
            <Detail label={t("sales.common.reason")} className="sm:col-span-2">{data.reason}</Detail>
            {data.notes ? <Detail label={t("sales.common.notes")} className="sm:col-span-3"><span className="whitespace-pre-line">{data.notes}</span></Detail> : null}
          </dl>
          <TableShell minWidth="30rem">
            <thead>
              <tr>
                <Th>{t("sales.invoices.description")}</Th>
                <Th align="end">{t("sales.lines.quantity")}</Th>
                <Th align="end">{t("sales.lines.unitPrice")}</Th>
                <Th align="end">{t("sales.lines.lineTotal")}</Th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <Tr key={item.id}>
                  <Td><p className="text-ink-900 font-semibold">{item.description}</p>{item.productCode ? <p className="text-ink-500 text-xs">{item.productCode}</p> : null}</Td>
                  <Td align="end" className="tabular">{formatQuantity(item.quantity)}</Td>
                  <Td align="end" className="tabular">{formatMoney(item.unitPrice, currency)}</Td>
                  <Td align="end" className="tabular font-semibold">{formatMoney(item.lineTotal, currency)}</Td>
                </Tr>
              ))}
            </tbody>
          </TableShell>

          {mode === "apply" ? (
            <div className="border-ink-200/70 grid gap-4 rounded-xl border p-4 sm:grid-cols-2">
              <Select label={t("sales.invoices.one")} value={invoiceId || data.invoiceId || ""} onChange={(e) => setInvoiceId(e.target.value)}>
                <option value="">{t("sales.creditNotes.chooseInvoice")}</option>
                {(invoices.data?.data ?? []).map((i) => (
                  <option key={i.id} value={i.id}>{i.number} — {formatMoney(i.balance, currency)}</option>
                ))}
              </Select>
              <Input type="number" inputMode="decimal" min="0" step="0.01" label={t("sales.creditNotes.amount")} value={amount} onChange={(e) => setAmount(e.target.value)} hint={t("sales.creditNotes.amountHint", { max: formatMoney(data.remaining, currency) })} />
            </div>
          ) : null}
          {error ? <ErrorNotice message={error} /> : null}

          <div className="flex flex-wrap justify-end gap-2">
            {mode === "apply" ? (
              <>
                <Button variant="secondary" onClick={() => setMode("none")}>{t("common.cancel")}</Button>
                <Button loading={act.isPending} disabled={!(invoiceId || data.invoiceId)} onClick={() => run("imputer", { invoiceId: invoiceId || data.invoiceId, ...(amount.trim() ? { amount: Number(amount).toFixed(2) } : {}) })}>{t("sales.creditNotes.confirmApply")}</Button>
              </>
            ) : (
              <>
                {can("receivables.print") ? <Button variant="secondary" icon={<Printer className="size-4" aria-hidden />} onClick={() => navigate(`/ventes/avoirs/${id}/document`)}>{t("sales.common.print")}</Button> : null}
                {data.status === "DRAFT" && can("receivables.create") ? <Button loading={act.isPending} onClick={() => run("emettre")}>{t("sales.creditNotes.issue")}</Button> : null}
                {data.status === "ISSUED" && can("receivables.create") ? <Button onClick={() => setMode("apply")}>{t("sales.creditNotes.apply")}</Button> : null}
                {["DRAFT", "ISSUED"].includes(data.status) && can("receivables.cancel") ? <Button variant="danger" onClick={() => setMode("cancel")}>{t("sales.common.cancelDoc")}</Button> : null}
              </>
            )}
          </div>
          <ReasonDialog open={mode === "cancel"} title={t("sales.common.cancelDoc")} confirmLabel={t("sales.common.cancelDoc")} destructive loading={act.isPending} error={error} onConfirm={(reason) => run("annuler", { reason })} onClose={() => setMode("none")} />
        </div>
      )}
    </Modal>
  );
}
