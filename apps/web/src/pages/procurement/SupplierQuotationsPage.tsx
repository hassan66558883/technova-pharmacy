import { SUPPLIER_QUOTATION_STATUSES } from "@medpharma/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router-dom";
import { ProductPicker, type ProductOption } from "@/components/pickers/ProductPicker";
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
import { api, apiList, apiUpload } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatDateTime, formatMoney, formatQuantity } from "@/utils/format";
import { SearchBox, useDetailParam } from "../stock/shared";
import { CurrencySelect, ProductCell, ReasonDialog, SupplierPicker, formatRate, type SupplierOption } from "./shared";
import type { Comparison, PurchaseRequestRow, QuotationRow } from "./types";

/** Demandes de prix et devis fournisseurs (§14) : envoi, saisie de l'offre au taux du jour, comparaison, sélection. */
export function SupplierQuotationsPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const list = useListQuery();
  const [params, setParams] = useSearchParams();
  const [selected, setSelected] = useDetailParam();
  const [creating, setCreating] = useState(Boolean(params.get("requestId")));
  const compareId = params.get("compare");

  const quotations = useQuery({
    queryKey: ["procurement", "quotations", list.page, list.pageSize, list.q, list.filters],
    queryFn: () => apiList<QuotationRow>("/achats/devis", { query: { page: list.page, pageSize: list.pageSize, q: list.q, status: list.filters.status, purchaseRequestId: list.filters.purchaseRequestId } }),
  });
  const rows = quotations.data?.data ?? [];
  const setCompare = (id: string | null) => setParams((c) => { const n = new URLSearchParams(c); if (id) n.set("compare", id); else n.delete("compare"); n.delete("requestId"); return n; });

  return (
    <>
      <PageHeader title={t("procurement.quotations.title")} subtitle={t("procurement.quotations.subtitle")} actions={can("supplier_quotations.create") ? <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setCreating(true)}>{t("procurement.quotations.new")}</Button> : null} />
      <Toolbar>
        <SearchBox value={list.search} onChange={list.setSearch} placeholder={t("procurement.common.searchNumber")} />
        <Select label={t("common.status")} value={list.filters.status ?? ""} onChange={(e) => list.setFilter("status", e.target.value)} wrapperClassName="w-48">
          <option value="">{t("common.all")}</option>
          {SUPPLIER_QUOTATION_STATUSES.map((s) => (
            <option key={s} value={s}>{t(`status.${s}`)}</option>
          ))}
        </Select>
      </Toolbar>
      {quotations.isLoading ? (
        <TableSkeleton columns={7} />
      ) : rows.length === 0 ? (
        <div className="card"><EmptyState title={t("procurement.quotations.empty")} description={t("procurement.quotations.emptyHint")} /></div>
      ) : (
        <TableShell minWidth="60rem">
          <thead>
            <tr>
              <Th>{t("procurement.common.number")}</Th>
              <Th>{t("procurement.common.supplier")}</Th>
              <Th>{t("procurement.requests.one")}</Th>
              <Th align="end">{t("procurement.common.total")}</Th>
              <Th align="end">{t("procurement.common.totalBase")}</Th>
              <Th>{t("procurement.quotations.validUntil")}</Th>
              <Th>{t("common.status")}</Th>
              <Th>{t("common.date")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Tr key={row.id} onClick={() => setSelected(row.id)}>
                <Td className="text-ink-900 font-semibold">{row.number}</Td>
                <Td>{row.supplier.name}</Td>
                <Td>
                  {row.purchaseRequest ? (
                    <button type="button" className="text-brand-700 text-xs font-semibold hover:underline" onClick={(e) => { e.stopPropagation(); setCompare(row.purchaseRequest!.id); }}>
                      {row.purchaseRequest.number}
                    </button>
                  ) : "—"}
                </Td>
                <Td align="end" className="tabular">{formatMoney(row.totalAmount, row.currency)}</Td>
                <Td align="end" className="tabular">{formatMoney(row.totalBase, row.baseCurrency)}</Td>
                <Td>{formatDate(row.validUntil)}</Td>
                <Td><StatusBadge status={row.status} /></Td>
                <Td className="tabular text-xs">{formatDateTime(row.createdAt)}</Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {quotations.data ? <Pagination {...quotations.data.meta} onPageChange={list.setPage} /> : null}
      {creating ? <QuotationFormModal requestId={params.get("requestId")} onClose={() => { setCreating(false); setParams((c) => { const n = new URLSearchParams(c); n.delete("requestId"); return n; }); }} onCreated={(id) => { setCreating(false); setSelected(id); }} /> : null}
      {selected ? <QuotationDetailModal id={selected} onClose={() => setSelected(null)} onCompare={(requestId) => { setSelected(null); setCompare(requestId); }} /> : null}
      {compareId ? <ComparisonModal purchaseRequestId={compareId} onClose={() => setCompare(null)} onOpen={(id) => { setCompare(null); setSelected(id); }} /> : null}
    </>
  );
}

interface FormLine {
  key: number;
  product: ProductOption | null;
  quantity: string;
}

let lineKey = 1;

function QuotationFormModal({ requestId, onClose, onCreated }: { requestId: string | null; onClose: () => void; onCreated: (id: string) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [supplierId, setSupplierId] = useState("");
  const [supplier, setSupplier] = useState<SupplierOption | null>(null);
  const [purchaseRequestId, setPurchaseRequestId] = useState(requestId ?? "");
  const [validUntil, setValidUntil] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<FormLine[]>([{ key: lineKey++, product: null, quantity: "" }]);
  const [error, setError] = useState<string | null>(null);
  const approved = useQuery({ queryKey: ["procurement", "requests", "approved"], queryFn: () => apiList<PurchaseRequestRow>("/achats/demandes", { query: { pageSize: 100 } }) });
  const candidates = (approved.data?.data ?? []).filter((r) => ["APPROVED", "QUOTED"].includes(r.status));
  const fromRequest = Boolean(purchaseRequestId);

  const create = useMutation({
    mutationFn: (body: unknown) => api<QuotationRow>("/achats/devis", { method: "POST", body }),
    onSuccess: (created) => {
      toast.success(t("procurement.quotations.created", { number: created.number }));
      void queryClient.invalidateQueries({ queryKey: ["procurement"] });
      onCreated(created.id);
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const valid = supplierId && (fromRequest || lines.every((l) => l.product && Number(l.quantity) > 0));
  return (
    <Modal open title={t("procurement.quotations.new")} onClose={onClose} size="lg" footer={<><Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button><Button loading={create.isPending} disabled={!valid} onClick={() => { setError(null); create.mutate({ supplierId, purchaseRequestId: purchaseRequestId || null, currency: supplier?.currency, validUntil: validUntil || null, notes: notes.trim() || null, items: fromRequest ? undefined : lines.map((l) => ({ productId: l.product?.id, quantity: l.quantity })) }); }}>{t("common.create")}</Button></>}>
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <SupplierPicker label={t("procurement.common.supplier")} value={supplierId} onChange={(id, s) => { setSupplierId(id); setSupplier(s); }} required />
          <Select label={t("procurement.quotations.fromRequest")} value={purchaseRequestId} onChange={(e) => setPurchaseRequestId(e.target.value)}>
            <option value="">{t("procurement.quotations.freeQuotation")}</option>
            {candidates.map((r) => (
              <option key={r.id} value={r.id}>{r.number} · {t(`status.${r.status}`)}</option>
            ))}
          </Select>
          <Input type="date" label={t("procurement.quotations.validUntil")} value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
        </div>
        {fromRequest ? <p className="text-ink-500 text-sm">{t("procurement.quotations.linesFromRequest")}</p> : lines.map((line, index) => (
          <div key={line.key} className="border-ink-200/70 grid gap-3 rounded-xl border p-3 sm:grid-cols-[1fr_8rem_auto]">
            <ProductPicker label={`${t("procurement.common.product")} ${index + 1}`} value={line.product} onChange={(product) => setLines((c) => c.map((l) => (l.key === line.key ? { ...l, product } : l)))} required />
            <Input type="number" inputMode="decimal" min="0" step="0.001" label={t("procurement.common.quantity")} value={line.quantity} onChange={(e) => setLines((c) => c.map((l) => (l.key === line.key ? { ...l, quantity: e.target.value } : l)))} required />
            <div className="flex items-end pb-0.5"><IconButton label={t("common.delete")} icon={<Trash2 className="size-4" aria-hidden />} disabled={lines.length === 1} onClick={() => setLines((c) => c.filter((l) => l.key !== line.key))} /></div>
          </div>
        ))}
        {!fromRequest ? <div><Button variant="secondary" size="sm" icon={<Plus className="size-4" aria-hidden />} onClick={() => setLines((c) => [...c, { key: lineKey++, product: null, quantity: "" }])}>{t("procurement.common.addLine")}</Button></div> : null}
        <Textarea label={t("procurement.common.notes")} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
        {error ? <ErrorNotice message={error} /> : null}
      </div>
    </Modal>
  );
}

function QuotationDetailModal({ id, onClose, onCompare }: { id: string; onClose: () => void; onCompare: (requestId: string) => void }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<"none" | "offer" | "cancel">("none");
  const [currency, setCurrency] = useState("");
  const [exchangeRate, setExchangeRate] = useState("");
  const [leadTimeDays, setLeadTimeDays] = useState("");
  const [validUntil, setValidUntil] = useState("");
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const quotation = useQuery({ queryKey: ["procurement", "quotation", id], queryFn: () => api<QuotationRow>(`/achats/devis/${id}`) });
  const act = useMutation({
    mutationFn: ({ action, body }: { action: string; body?: unknown }) => api<QuotationRow>(`/achats/devis/${id}/${action}`, { method: "POST", body }),
    onSuccess: (result, { action }) => {
      toast.success(t(`procurement.quotations.done.${action}`, { number: result.number }));
      setMode("none");
      void queryClient.invalidateQueries({ queryKey: ["procurement"] });
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const upload = useMutation({
    mutationFn: async (file: File) => { const fd = new FormData(); fd.append("file", file); return apiUpload<QuotationRow>(`/achats/devis/${id}/document`, fd); },
    onSuccess: () => { toast.success(t("procurement.quotations.documentAttached")); void queryClient.invalidateQueries({ queryKey: ["procurement", "quotation", id] }); },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const data = quotation.data;
  const run = (action: string, body?: unknown) => { setError(null); act.mutate({ action, body }); };
  const startOffer = () => { if (!data) return; setCurrency(data.currency); setExchangeRate(""); setLeadTimeDays(data.leadTimeDays?.toString() ?? ""); setValidUntil(data.validUntil ?? ""); setPrices(Object.fromEntries(data.items.map((i) => [i.id, i.unitPrice]))); setMode("offer"); };

  return (
    <Modal open title={data ? `${t("procurement.quotations.one")} ${data.number}` : t("common.loading")} description={data ? data.supplier.name : undefined} onClose={onClose} size="xl">
      {!data ? (
        <div className="flex justify-center py-10"><Spinner /></div>
      ) : (
        <div className="flex flex-col gap-5">
          <dl className="grid gap-4 sm:grid-cols-3 lg:grid-cols-4">
            <Detail label={t("common.status")}><StatusBadge status={data.status} /></Detail>
            <Detail label={t("procurement.common.currency")}>{data.currency} · {t("procurement.common.rate")} {formatRate(data.exchangeRate)}</Detail>
            <Detail label={t("procurement.common.total")}>{formatMoney(data.totalAmount, data.currency)}</Detail>
            <Detail label={t("procurement.common.totalBase")}>{formatMoney(data.totalBase, data.baseCurrency)}</Detail>
            <Detail label={t("procurement.requests.one")}>{data.purchaseRequest ? <button type="button" className="text-brand-700 font-semibold hover:underline" onClick={() => onCompare(data.purchaseRequest!.id)}>{data.purchaseRequest.number}</button> : "—"}</Detail>
            <Detail label={t("procurement.quotations.leadTime")}>{data.leadTimeDays !== null ? t("procurement.common.days", { count: data.leadTimeDays }) : "—"}</Detail>
            <Detail label={t("procurement.quotations.validUntil")}>{formatDate(data.validUntil)}</Detail>
            <Detail label={t("procurement.quotations.receivedAt")}>{data.receivedAt ? formatDateTime(data.receivedAt) : "—"}</Detail>
            <Detail label={t("procurement.quotations.document")} className="sm:col-span-2">
              {data.documentUrl ? <a href={data.documentUrl} target="_blank" rel="noreferrer" className="text-brand-700 font-semibold hover:underline">{t("procurement.quotations.openDocument")}</a> : "—"}
              {can("supplier_quotations.update") && !["CANCELLED"].includes(data.status) ? (
                <>
                  <input ref={fileRef} type="file" accept="application/pdf,image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) upload.mutate(f); e.target.value = ""; }} />
                  <Button variant="ghost" size="sm" className="ms-2" icon={<Upload className="size-4" aria-hidden />} loading={upload.isPending} onClick={() => fileRef.current?.click()}>{t("procurement.quotations.attach")}</Button>
                </>
              ) : null}
            </Detail>
            <Detail label={t("procurement.common.notes")} className="sm:col-span-3 lg:col-span-2"><span className="whitespace-pre-line">{data.notes ?? "—"}</span></Detail>
          </dl>
          {mode === "offer" ? (
            <div className="grid gap-4 sm:grid-cols-4">
              <CurrencySelect label={t("procurement.common.currency")} value={currency} onChange={setCurrency} />
              <Input label={t("procurement.common.rateOptional")} value={exchangeRate} onChange={(e) => setExchangeRate(e.target.value)} placeholder={t("procurement.common.rateOfDay")} />
              <Input type="number" min="0" label={t("procurement.quotations.leadTimeDays")} value={leadTimeDays} onChange={(e) => setLeadTimeDays(e.target.value)} />
              <Input type="date" label={t("procurement.quotations.validUntil")} value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
            </div>
          ) : null}
          <TableShell minWidth="40rem">
            <thead>
              <tr>
                <Th>{t("procurement.common.product")}</Th>
                <Th align="end">{t("procurement.common.quantity")}</Th>
                <Th align="end">{t("procurement.common.unitPrice")}</Th>
                <Th align="end">{t("procurement.common.unitPriceBase")}</Th>
                <Th align="end">{t("procurement.common.total")}</Th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <Tr key={item.id}>
                  <Td><ProductCell product={item.product} /></Td>
                  <Td align="end" className="tabular">{formatQuantity(item.quantity)}</Td>
                  <Td align="end" className="tabular">
                    {mode === "offer" ? <input type="number" inputMode="decimal" min="0" step="0.01" value={prices[item.id] ?? ""} onChange={(e) => setPrices((c) => ({ ...c, [item.id]: e.target.value }))} className="border-ink-200 bg-surface w-28 rounded-lg border px-2 py-1.5 text-end text-sm" aria-label={t("procurement.common.unitPrice")} /> : formatMoney(item.unitPrice, data.currency)}
                  </Td>
                  <Td align="end" className="tabular">{formatMoney(item.unitPriceBase, data.baseCurrency)}</Td>
                  <Td align="end" className="tabular font-semibold">{formatMoney(item.lineTotal, data.currency)}</Td>
                </Tr>
              ))}
            </tbody>
          </TableShell>
          {error ? <ErrorNotice message={error} /> : null}
          <div className="flex flex-wrap justify-end gap-2">
            {mode !== "none" ? <Button variant="secondary" onClick={() => setMode("none")}>{t("common.cancel")}</Button> : null}
            {mode === "offer" ? <Button loading={act.isPending} disabled={!data.items.every((i) => Number(prices[i.id] ?? "") >= 0 && prices[i.id] !== "")} onClick={() => run("enregistrer-offre", { currency, exchangeRate: exchangeRate || undefined, leadTimeDays: leadTimeDays ? Number(leadTimeDays) : null, validUntil: validUntil || null, items: data.items.map((i) => ({ itemId: i.id, unitPrice: prices[i.id] })) })}>{t("procurement.quotations.saveOffer")}</Button> : null}
            {mode === "none" && data.status === "DRAFT" && can("supplier_quotations.update") ? <Button loading={act.isPending} onClick={() => run("envoyer")}>{t("procurement.quotations.send")}</Button> : null}
            {mode === "none" && ["DRAFT", "SENT", "RECEIVED"].includes(data.status) && can("supplier_quotations.update") ? <Button variant={data.status === "RECEIVED" ? "secondary" : "primary"} onClick={startOffer}>{t("procurement.quotations.recordOffer")}</Button> : null}
            {mode === "none" && data.status === "RECEIVED" && can("supplier_quotations.approve") ? <Button loading={act.isPending} onClick={() => run("selectionner")}>{t("procurement.quotations.select")}</Button> : null}
            {mode === "none" && data.status === "SELECTED" && can("purchase_orders.create") ? <Link to={`/approvisionnement/commandes?quotationId=${data.id}`}><Button variant="secondary">{t("procurement.quotations.createOrder")}</Button></Link> : null}
            {mode === "none" && !["CANCELLED"].includes(data.status) && can("supplier_quotations.cancel") ? <Button variant="ghost" onClick={() => setMode("cancel")}>{t("procurement.common.cancelDoc")}</Button> : null}
          </div>
        </div>
      )}
      {mode === "cancel" ? <ReasonDialog title={t("procurement.common.cancelTitle")} confirmLabel={t("procurement.common.cancelDoc")} loading={act.isPending} error={error} onClose={() => setMode("none")} onConfirm={(reason) => run("annuler", { reason })} /> : null}
    </Modal>
  );
}

/** Le tableau comparatif : une colonne par offre reçue, la moins chère par produit marquée. */
function ComparisonModal({ purchaseRequestId, onClose, onOpen }: { purchaseRequestId: string; onClose: () => void; onOpen: (quotationId: string) => void }) {
  const { t } = useTranslation();
  const comparison = useQuery({ queryKey: ["procurement", "comparison", purchaseRequestId], queryFn: () => api<Comparison>("/achats/devis/comparaison", { query: { purchaseRequestId } }) });
  const data = comparison.data;
  return (
    <Modal open title={data ? `${t("procurement.quotations.comparison")} — ${data.purchaseRequest.number}` : t("common.loading")} onClose={onClose} size="xl">
      {!data ? (
        <div className="flex justify-center py-10"><Spinner /></div>
      ) : data.quotations.length === 0 ? (
        <EmptyState title={t("procurement.quotations.noOffers")} description={t("procurement.quotations.noOffersHint")} />
      ) : (
        <div className="flex flex-col gap-4">
          <p className="text-ink-500 text-sm">{t("procurement.quotations.comparisonHint", { currency: data.baseCurrency, count: data.receivedCount })}</p>
          <TableShell minWidth="48rem">
            <thead>
              <tr>
                <Th>{t("procurement.common.product")}</Th>
                <Th align="end">{t("procurement.common.quantity")}</Th>
                {data.quotations.map((qq) => (
                  <Th key={qq.id} align="end">
                    <button type="button" className="hover:text-brand-700 text-start" onClick={() => onOpen(qq.id)}>
                      <span className="block">{qq.supplier.name}</span>
                      <span className="text-ink-500 block text-[11px] font-normal">{qq.number} · {qq.currency} · {t(`status.${qq.status}`)}</span>
                    </button>
                  </Th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row) => (
                <Tr key={row.productId}>
                  <Td><ProductCell product={row.product} /></Td>
                  <Td align="end" className="tabular">{formatQuantity(row.quantity)}</Td>
                  {row.offers.map((offer) => (
                    <Td key={offer.quotationId} align="end" className={`tabular ${offer.cheapest ? "text-good-700 font-semibold" : ""}`}>
                      {offer.unitPriceBase === null ? "—" : (
                        <>
                          {formatMoney(offer.unitPriceBase, data.baseCurrency)}
                          {offer.cheapest ? <Badge tone="success" className="ms-1">{t("procurement.quotations.cheapest")}</Badge> : null}
                        </>
                      )}
                    </Td>
                  ))}
                </Tr>
              ))}
              <Tr className="font-semibold">
                <Td>{t("procurement.common.totalBase")}</Td>
                <Td />
                {data.quotations.map((qq) => (
                  <Td key={qq.id} align="end" className={`tabular ${qq.cheapestTotal ? "text-good-700" : ""}`}>
                    {formatMoney(qq.totalBase, data.baseCurrency)}
                    <span className="text-ink-500 block text-[11px] font-normal">{qq.leadTimeDays !== null ? t("procurement.common.days", { count: qq.leadTimeDays }) : "—"} · {formatDate(qq.validUntil)}</span>
                  </Td>
                ))}
              </Tr>
            </tbody>
          </TableShell>
        </div>
      )}
    </Modal>
  );
}
