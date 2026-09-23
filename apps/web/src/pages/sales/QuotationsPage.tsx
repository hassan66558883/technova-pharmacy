import { PAYMENT_MODES, SALES_QUOTATION_STATUSES } from "@medpharma/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Printer } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { CustomerPicker, type CustomerOption } from "@/components/pickers/CustomerPicker";
import { WarehousePicker } from "@/components/pickers/WarehousePicker";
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
import { formatDate, formatMoney, formatPercent, formatQuantity } from "@/utils/format";
import { LinesEditor, ReasonDialog, SearchBox, TotalsBlock, linesPayload, linesValid, newLine, totalsOf, useCurrency, useDetailParam, type EditableLine } from "./shared";
import type { QuotationRow, SalesOrderRow } from "./types";

/** Devis (§19) : liste, éditeur à lignes avec prix proposé, fiche avec envoi, acceptation, conversion et impression. */
export function QuotationsPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const list = useListQuery();
  const [selected, setSelected] = useDetailParam();
  const [creating, setCreating] = useState(false);
  const currency = useCurrency();

  const quotations = useQuery({
    queryKey: ["sales", "quotations", list.page, list.pageSize, list.q, list.filters],
    queryFn: () => apiList<QuotationRow>("/ventes/devis", { query: { page: list.page, pageSize: list.pageSize, q: list.q, status: list.filters.status } }),
  });
  const rows = quotations.data?.data ?? [];

  return (
    <>
      <PageHeader title={t("sales.quotations.title")} subtitle={t("sales.quotations.subtitle")} actions={can("sales_quotations.create") ? <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setCreating(true)}>{t("sales.quotations.new")}</Button> : null} />
      <Toolbar>
        <SearchBox value={list.search} onChange={list.setSearch} placeholder={t("sales.common.searchPlaceholder")} />
        <Select label={t("common.status")} value={list.filters.status ?? ""} onChange={(e) => list.setFilter("status", e.target.value)} wrapperClassName="w-48">
          <option value="">{t("common.all")}</option>
          {SALES_QUOTATION_STATUSES.map((s) => (
            <option key={s} value={s}>{t(`status.${s}`)}</option>
          ))}
        </Select>
      </Toolbar>
      {quotations.isLoading ? (
        <TableSkeleton columns={6} />
      ) : rows.length === 0 ? (
        <div className="card"><EmptyState title={t("sales.quotations.empty")} description={t("sales.quotations.emptyHint")} /></div>
      ) : (
        <TableShell minWidth="56rem">
          <thead>
            <tr>
              <Th>{t("sales.common.number")}</Th>
              <Th>{t("sales.common.customer")}</Th>
              <Th>{t("common.date")}</Th>
              <Th>{t("sales.quotations.validUntil")}</Th>
              <Th align="end">{t("sales.totals.total")}</Th>
              <Th>{t("common.status")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Tr key={row.id} onClick={() => setSelected(row.id)}>
                <Td className="text-ink-900 font-semibold">{row.number}</Td>
                <Td>{row.customer.name}</Td>
                <Td className="tabular text-xs">{formatDate(row.quoteDate)}</Td>
                <Td className="tabular text-xs">{formatDate(row.validUntil)}</Td>
                <Td align="end" className="tabular font-semibold">{formatMoney(row.total, currency)}</Td>
                <Td><StatusBadge status={row.status} /></Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {quotations.data ? <Pagination {...quotations.data.meta} onPageChange={list.setPage} /> : null}
      {creating ? <QuotationFormModal onClose={() => setCreating(false)} onSaved={(id) => { setCreating(false); setSelected(id); }} /> : null}
      {selected ? <QuotationDetailModal id={selected} onClose={() => setSelected(null)} /> : null}
    </>
  );
}

function QuotationFormModal({ onClose, onSaved }: { onClose: () => void; onSaved: (id: string) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const currency = useCurrency();
  const [customer, setCustomer] = useState<CustomerOption | null>(null);
  const [validUntil, setValidUntil] = useState("");
  const [notes, setNotes] = useState("");
  const [terms, setTerms] = useState("");
  const [lines, setLines] = useState<EditableLine[]>([newLine()]);
  const [error, setError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: (body: unknown) => api<QuotationRow>("/ventes/devis", { method: "POST", body }),
    onSuccess: (created) => {
      toast.success(t("sales.quotations.created", { number: created.number }));
      void queryClient.invalidateQueries({ queryKey: ["sales", "quotations"] });
      onSaved(created.id);
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const valid = customer && linesValid(lines);
  return (
    <Modal
      open
      title={t("sales.quotations.new")}
      onClose={onClose}
      size="xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button loading={create.isPending} disabled={!valid} onClick={() => { setError(null); create.mutate({ customerId: customer?.id, validUntil: validUntil || null, notes: notes.trim() || null, terms: terms.trim() || null, items: linesPayload(lines) }); }}>
            {t("common.create")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <CustomerPicker label={t("sales.common.customer")} value={customer} onChange={setCustomer} required />
          <Input type="date" label={t("sales.quotations.validUntil")} value={validUntil} onChange={(e) => setValidUntil(e.target.value)} hint={t("sales.quotations.validityHint")} />
        </div>
        <LinesEditor customerId={customer?.id ?? null} lines={lines} onChange={setLines} />
        <TotalsBlock totals={totalsOf(lines)} currency={currency} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Textarea label={t("sales.common.notes")} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
          <Textarea label={t("sales.quotations.terms")} value={terms} onChange={(e) => setTerms(e.target.value)} rows={2} />
        </div>
        {error ? <ErrorNotice message={error} /> : null}
      </div>
    </Modal>
  );
}

function QuotationDetailModal({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const currency = useCurrency();
  const [mode, setMode] = useState<"none" | "convert" | "reject" | "cancel">("none");
  const [warehouseId, setWarehouseId] = useState("");
  const [paymentMode, setPaymentMode] = useState("CASH");
  const [error, setError] = useState<string | null>(null);

  const quotation = useQuery({ queryKey: ["sales", "quotation", id], queryFn: () => api<QuotationRow>(`/ventes/devis/${id}`) });
  const act = useMutation({
    mutationFn: ({ action, body }: { action: string; body?: unknown }) => api<QuotationRow | SalesOrderRow>(`/ventes/devis/${id}/${action}`, { method: "POST", body }),
    onSuccess: (result, { action }) => {
      toast.success(t(`sales.quotations.done.${action}`, { number: result.number }));
      setMode("none");
      void queryClient.invalidateQueries({ queryKey: ["sales"] });
      if (action === "convertir") navigate(`/ventes/commandes?id=${result.id}`);
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const run = (action: string, body?: unknown) => { setError(null); act.mutate({ action, body }); };
  const data = quotation.data;

  return (
    <Modal open title={data ? `${t("sales.quotations.one")} ${data.number}` : t("common.loading")} description={data ? data.customer.name : undefined} onClose={onClose} size="xl">
      {!data ? (
        <div className="flex justify-center py-10"><Spinner /></div>
      ) : (
        <div className="flex flex-col gap-5">
          <dl className="grid gap-4 sm:grid-cols-3 lg:grid-cols-5">
            <Detail label={t("common.status")}><StatusBadge status={data.status} /></Detail>
            <Detail label={t("common.date")}>{formatDate(data.quoteDate)}</Detail>
            <Detail label={t("sales.quotations.validUntil")}>{formatDate(data.validUntil)}</Detail>
            <Detail label={t("sales.common.salesRep")}>{data.salesRep?.fullName ?? "—"}</Detail>
            <Detail label={t("sales.quotations.sentAt")}>{data.sentAt ? formatDate(data.sentAt) : "—"}</Detail>
            {data.notes ? <Detail label={t("sales.common.notes")} className="sm:col-span-3 lg:col-span-5"><span className="whitespace-pre-line">{data.notes}</span></Detail> : null}
          </dl>
          <TableShell minWidth="40rem">
            <thead>
              <tr>
                <Th>{t("sales.lines.product")}</Th>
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
                  <Td><p className="text-ink-900 font-semibold">{item.productName}</p><p className="text-ink-500 text-xs">{item.productCode}</p></Td>
                  <Td align="end" className="tabular">{formatQuantity(item.quantity)} {item.unitSymbol ?? ""}</Td>
                  <Td align="end" className="tabular">{formatMoney(item.unitPrice, currency)}</Td>
                  <Td align="end" className="tabular">{formatPercent(item.discountPercent)}</Td>
                  <Td align="end" className="tabular">{formatPercent(item.taxRatePercent)}</Td>
                  <Td align="end" className="tabular font-semibold">{formatMoney(item.lineTotal, currency)}</Td>
                </Tr>
              ))}
            </tbody>
          </TableShell>
          <TotalsBlock totals={data} currency={currency} />

          {mode === "convert" ? (
            <div className="border-ink-200/70 grid gap-4 rounded-xl border p-4 sm:grid-cols-2">
              <WarehousePicker label={t("sales.common.warehouse")} value={warehouseId} onChange={setWarehouseId} required />
              <Select label={t("sales.orders.paymentMode")} value={paymentMode} onChange={(e) => setPaymentMode(e.target.value)}>
                {PAYMENT_MODES.map((m) => (
                  <option key={m} value={m}>{t(`sales.paymentModes.${m}`)}</option>
                ))}
              </Select>
            </div>
          ) : null}
          {error ? <ErrorNotice message={error} /> : null}

          <div className="flex flex-wrap justify-end gap-2">
            {mode === "convert" ? (
              <>
                <Button variant="secondary" onClick={() => setMode("none")}>{t("common.cancel")}</Button>
                <Button loading={act.isPending} disabled={!warehouseId} onClick={() => run("convertir", { warehouseId, paymentMode })}>{t("sales.quotations.confirmConvert")}</Button>
              </>
            ) : (
              <>
                {can("sales_quotations.print") ? <Button variant="secondary" icon={<Printer className="size-4" aria-hidden />} onClick={() => navigate(`/ventes/devis/${id}/document`)}>{t("sales.common.print")}</Button> : null}
                {data.status === "DRAFT" && can("sales_quotations.update") ? <Button variant="secondary" loading={act.isPending} onClick={() => run("envoyer")}>{t("sales.quotations.send")}</Button> : null}
                {["DRAFT", "SENT"].includes(data.status) && can("sales_quotations.update") ? <Button variant="secondary" loading={act.isPending} onClick={() => run("accepter")}>{t("sales.quotations.accept")}</Button> : null}
                {["DRAFT", "SENT"].includes(data.status) && can("sales_quotations.update") ? <Button variant="secondary" onClick={() => setMode("reject")}>{t("sales.quotations.reject")}</Button> : null}
                {["DRAFT", "SENT", "ACCEPTED"].includes(data.status) && can("sales_orders.create") ? <Button onClick={() => setMode("convert")}>{t("sales.quotations.convert")}</Button> : null}
                {data.convertedOrderId ? <Button variant="secondary" onClick={() => navigate(`/ventes/commandes?id=${data.convertedOrderId}`)}>{t("sales.quotations.openOrder")}</Button> : null}
                {["DRAFT", "SENT", "ACCEPTED"].includes(data.status) && can("sales_quotations.cancel") ? <Button variant="danger" onClick={() => setMode("cancel")}>{t("sales.common.cancelDoc")}</Button> : null}
              </>
            )}
          </div>
          <ReasonDialog open={mode === "reject"} title={t("sales.quotations.reject")} confirmLabel={t("sales.quotations.reject")} loading={act.isPending} error={error} onConfirm={(reason) => run("refuser", { reason })} onClose={() => setMode("none")} />
          <ReasonDialog open={mode === "cancel"} title={t("sales.common.cancelDoc")} confirmLabel={t("sales.common.cancelDoc")} destructive loading={act.isPending} error={error} onConfirm={(reason) => run("annuler", { reason })} onClose={() => setMode("none")} />
        </div>
      )}
    </Modal>
  );
}
