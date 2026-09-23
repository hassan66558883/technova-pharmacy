import { PURCHASE_ORDER_STATUSES } from "@medpharma/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Printer, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router-dom";
import { ProductPicker, type ProductOption } from "@/components/pickers/ProductPicker";
import { WarehousePicker } from "@/components/pickers/WarehousePicker";
import { StatusBadge } from "@/components/ui/Badge";
import { Button, IconButton } from "@/components/ui/Button";
import { Detail, TableSkeleton } from "@/components/ui/Cards";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/Field";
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
import { SearchBox, useDetailParam } from "../stock/shared";
import { CurrencySelect, ProductCell, ReasonDialog, SupplierPicker, formatRate, type SupplierOption } from "./shared";
import type { PurchaseOrderRow, QuotationRow } from "./types";

/** Bons de commande fournisseur (§14, §29, §44) : création à lignes en devise, approbation par seuil, envoi, suivi des réceptions, impression. */
export function PurchaseOrdersPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const list = useListQuery();
  const [params, setParams] = useSearchParams();
  const [selected, setSelected] = useDetailParam();
  const [editing, setEditing] = useState<PurchaseOrderRow | "new" | null>(params.get("requestId") || params.get("quotationId") ? "new" : null);

  const orders = useQuery({
    queryKey: ["procurement", "orders", list.page, list.pageSize, list.q, list.filters],
    queryFn: () => apiList<PurchaseOrderRow>("/achats/commandes", { query: { page: list.page, pageSize: list.pageSize, q: list.q, status: list.filters.status, supplierId: list.filters.supplierId } }),
  });
  const rows = orders.data?.data ?? [];
  const clearSource = () => setParams((c) => { const n = new URLSearchParams(c); n.delete("requestId"); n.delete("quotationId"); return n; });

  return (
    <>
      <PageHeader title={t("procurement.orders.title")} subtitle={t("procurement.orders.subtitle")} actions={can("purchase_orders.create") ? <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setEditing("new")}>{t("procurement.orders.new")}</Button> : null} />
      <Toolbar>
        <SearchBox value={list.search} onChange={list.setSearch} placeholder={t("procurement.common.searchNumber")} />
        <SupplierPicker label={t("procurement.common.supplier")} value={list.filters.supplierId ?? ""} onChange={(id) => list.setFilter("supplierId", id)} allowAll wrapperClassName="w-64" />
        <Select label={t("common.status")} value={list.filters.status ?? ""} onChange={(e) => list.setFilter("status", e.target.value)} wrapperClassName="w-48">
          <option value="">{t("common.all")}</option>
          {PURCHASE_ORDER_STATUSES.map((s) => (
            <option key={s} value={s}>{t(`status.${s}`)}</option>
          ))}
        </Select>
      </Toolbar>
      {orders.isLoading ? (
        <TableSkeleton columns={7} />
      ) : rows.length === 0 ? (
        <div className="card"><EmptyState title={t("procurement.orders.empty")} description={t("procurement.orders.emptyHint")} /></div>
      ) : (
        <TableShell minWidth="60rem">
          <thead>
            <tr>
              <Th>{t("procurement.common.number")}</Th>
              <Th>{t("procurement.common.supplier")}</Th>
              <Th>{t("procurement.common.warehouse")}</Th>
              <Th align="end">{t("procurement.common.total")}</Th>
              <Th align="end">{t("procurement.common.totalBase")}</Th>
              <Th>{t("procurement.orders.expectedAt")}</Th>
              <Th>{t("common.status")}</Th>
              <Th>{t("common.date")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Tr key={row.id} onClick={() => setSelected(row.id)}>
                <Td className="text-ink-900 font-semibold">{row.number}{row.isImport ? <span className="text-ink-500 ms-1 text-[10px] uppercase">{t("procurement.orders.importTag")}</span> : null}</Td>
                <Td>{row.supplier.name}</Td>
                <Td>{row.warehouse.name}</Td>
                <Td align="end" className="tabular">{formatMoney(row.total, row.currency)}</Td>
                <Td align="end" className="tabular">{formatMoney(row.totalBase, row.baseCurrency)}</Td>
                <Td>{formatDate(row.expectedAt)}</Td>
                <Td><StatusBadge status={row.status} /></Td>
                <Td className="tabular text-xs">{formatDate(row.orderDate)}</Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {orders.data ? <Pagination {...orders.data.meta} onPageChange={list.setPage} /> : null}
      {editing ? <OrderFormModal order={editing === "new" ? null : editing} requestId={params.get("requestId")} quotationId={params.get("quotationId")} onClose={() => { setEditing(null); clearSource(); }} onSaved={(id) => { setEditing(null); clearSource(); setSelected(id); }} /> : null}
      {selected ? <OrderDetailModal id={selected} onClose={() => setSelected(null)} onEdit={(row) => { setSelected(null); setEditing(row); }} /> : null}
    </>
  );
}

interface FormLine {
  key: number;
  product: ProductOption | null;
  quantity: string;
  unitPrice: string;
  discountPercent: string;
  taxRatePercent: string;
}

let lineKey = 1;
const emptyLine = (): FormLine => ({ key: lineKey++, product: null, quantity: "", unitPrice: "", discountPercent: "0", taxRatePercent: "0" });

function OrderFormModal({ order, requestId, quotationId, onClose, onSaved }: { order: PurchaseOrderRow | null; requestId: string | null; quotationId: string | null; onClose: () => void; onSaved: (id: string) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [supplierId, setSupplierId] = useState(order?.supplier.id ?? "");
  const [supplier, setSupplier] = useState<SupplierOption | null>(null);
  const [warehouseId, setWarehouseId] = useState(order?.warehouse.id ?? "");
  const [currency, setCurrency] = useState(order?.currency ?? "");
  const [exchangeRate, setExchangeRate] = useState(order?.exchangeRate ?? "");
  const [expectedAt, setExpectedAt] = useState(order?.expectedAt ?? "");
  const [supplierReference, setSupplierReference] = useState(order?.supplierReference ?? "");
  const [isImport, setIsImport] = useState(order?.isImport ?? false);
  const [paymentTermDays, setPaymentTermDays] = useState(order?.paymentTermDays?.toString() ?? "");
  const [notes, setNotes] = useState(order?.notes ?? "");
  const [lines, setLines] = useState<FormLine[]>(order ? order.items.map((i) => ({ key: lineKey++, product: { id: i.product.id, code: i.product.code, name: i.product.name }, quantity: i.quantity, unitPrice: i.unitPrice, discountPercent: i.discountPercent, taxRatePercent: i.taxRatePercent })) : [emptyLine()]);
  const [error, setError] = useState<string | null>(null);
  const fromSource = Boolean(quotationId || requestId) && !order;
  const quotation = useQuery({ queryKey: ["procurement", "quotation", quotationId], queryFn: () => api<QuotationRow>(`/achats/devis/${quotationId}`), enabled: Boolean(quotationId) });
  useEffect(() => {
    if (quotation.data) { setSupplierId(quotation.data.supplier.id); setCurrency(quotation.data.currency); setExchangeRate(quotation.data.exchangeRate); }
  }, [quotation.data]);
  const update = (key: number, patch: Partial<FormLine>) => setLines((c) => c.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const save = useMutation({
    mutationFn: (body: unknown) => (order ? api<PurchaseOrderRow>(`/achats/commandes/${order.id}`, { method: "PATCH", body }) : api<PurchaseOrderRow>("/achats/commandes", { method: "POST", body })),
    onSuccess: (saved) => {
      toast.success(t("procurement.orders.saved", { number: saved.number }));
      void queryClient.invalidateQueries({ queryKey: ["procurement"] });
      onSaved(saved.id);
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const valid = supplierId && warehouseId && (fromSource || lines.every((l) => l.product && Number(l.quantity) > 0 && l.unitPrice !== ""));
  const submit = () => {
    setError(null);
    save.mutate({
      supplierId, warehouseId, purchaseRequestId: order ? undefined : requestId || undefined, supplierQuotationId: order ? undefined : quotationId || undefined,
      currency: currency || undefined, exchangeRate: exchangeRate || undefined, expectedAt: expectedAt || null, supplierReference: supplierReference.trim() || null, isImport, paymentTermDays: paymentTermDays ? Number(paymentTermDays) : undefined, notes: notes.trim() || null,
      items: fromSource ? undefined : lines.map((l) => ({ productId: l.product?.id, quantity: l.quantity, unitPrice: l.unitPrice, discountPercent: l.discountPercent || "0", taxRatePercent: l.taxRatePercent || "0" })),
    });
  };
  return (
    <Modal open title={order ? `${t("procurement.orders.edit")} ${order.number}` : t("procurement.orders.new")} description={quotation.data ? `${t("procurement.orders.fromQuotation")} ${quotation.data.number}` : requestId ? t("procurement.orders.fromRequest") : undefined} onClose={onClose} size="xl" footer={<><Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button><Button loading={save.isPending} disabled={!valid} onClick={submit}>{t("common.save")}</Button></>}>
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <SupplierPicker label={t("procurement.common.supplier")} value={supplierId} onChange={(id, s) => { setSupplierId(id); setSupplier(s); if (s && !currency) setCurrency(s.currency); if (s && !paymentTermDays) setPaymentTermDays(String(s.paymentTermDays)); }} required disabled={Boolean(quotationId)} wrapperClassName="lg:col-span-2" />
          <WarehousePicker label={t("procurement.common.warehouse")} value={warehouseId} onChange={setWarehouseId} required />
          <Input type="date" label={t("procurement.orders.expectedAt")} value={expectedAt} onChange={(e) => setExpectedAt(e.target.value)} />
          <CurrencySelect label={t("procurement.common.currency")} value={currency || supplier?.currency || "XAF"} onChange={(c) => { setCurrency(c); setExchangeRate(""); }} />
          <Input label={t("procurement.common.rateOptional")} value={exchangeRate} onChange={(e) => setExchangeRate(e.target.value)} placeholder={t("procurement.common.rateOfDay")} />
          <Input type="number" min="0" label={t("procurement.orders.paymentTerm")} value={paymentTermDays} onChange={(e) => setPaymentTermDays(e.target.value)} />
          <Input label={t("procurement.orders.supplierReference")} value={supplierReference} onChange={(e) => setSupplierReference(e.target.value)} />
        </div>
        <Checkbox label={t("procurement.orders.isImport")} checked={isImport} onChange={(e) => setIsImport(e.target.checked)} />
        {fromSource ? <p className="text-ink-500 text-sm">{t("procurement.orders.linesFromSource")}</p> : lines.map((line, index) => (
          <div key={line.key} className="border-ink-200/70 grid gap-3 rounded-xl border p-3 sm:grid-cols-2 lg:grid-cols-[1fr_7rem_8rem_6rem_6rem_auto]">
            <ProductPicker label={`${t("procurement.common.product")} ${index + 1}`} value={line.product} onChange={(product) => update(line.key, { product, unitPrice: line.unitPrice || product?.purchasePrice || "" })} required />
            <Input type="number" inputMode="decimal" min="0" step="0.001" label={t("procurement.common.quantity")} value={line.quantity} onChange={(e) => update(line.key, { quantity: e.target.value })} required />
            <Input type="number" inputMode="decimal" min="0" step="0.01" label={t("procurement.common.unitPrice")} value={line.unitPrice} onChange={(e) => update(line.key, { unitPrice: e.target.value })} required />
            <Input type="number" inputMode="decimal" min="0" max="100" step="0.01" label={t("procurement.orders.discount")} value={line.discountPercent} onChange={(e) => update(line.key, { discountPercent: e.target.value })} />
            <Input type="number" inputMode="decimal" min="0" max="100" step="0.01" label={t("procurement.orders.tax")} value={line.taxRatePercent} onChange={(e) => update(line.key, { taxRatePercent: e.target.value })} />
            <div className="flex items-end pb-0.5"><IconButton label={t("common.delete")} icon={<Trash2 className="size-4" aria-hidden />} disabled={lines.length === 1} onClick={() => setLines((c) => c.filter((l) => l.key !== line.key))} /></div>
          </div>
        ))}
        {!fromSource ? <div><Button variant="secondary" size="sm" icon={<Plus className="size-4" aria-hidden />} onClick={() => setLines((c) => [...c, emptyLine()])}>{t("procurement.common.addLine")}</Button></div> : null}
        <Textarea label={t("procurement.common.notes")} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
        {error ? <ErrorNotice message={error} /> : null}
      </div>
    </Modal>
  );
}

function OrderDetailModal({ id, onClose, onEdit }: { id: string; onClose: () => void; onEdit: (row: PurchaseOrderRow) => void }) {
  const { t } = useTranslation();
  const { can, user } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<"reject" | "cancel" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const order = useQuery({ queryKey: ["procurement", "order", id], queryFn: () => api<PurchaseOrderRow>(`/achats/commandes/${id}`) });
  const act = useMutation({
    mutationFn: ({ action, body }: { action: string; body?: unknown }) => api<PurchaseOrderRow>(`/achats/commandes/${id}/${action}`, { method: "POST", body }),
    onSuccess: (result, { action }) => {
      toast.success(t(`procurement.orders.done.${action === "soumettre" && result.status === "APPROVED" ? "approuver" : action}`, { number: result.number }));
      setDialog(null);
      void queryClient.invalidateQueries({ queryKey: ["procurement"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const data = order.data;
  const run = (action: string, body?: unknown) => { setError(null); act.mutate({ action, body }); };
  const isBase = data ? data.currency === data.baseCurrency : true;

  return (
    <Modal open title={data ? `${t("procurement.orders.one")} ${data.number}` : t("common.loading")} description={data ? `${data.supplier.name} → ${data.warehouse.name}` : undefined} onClose={onClose} size="xl">
      {!data ? (
        <div className="flex justify-center py-10"><Spinner /></div>
      ) : (
        <div className="flex flex-col gap-5">
          <dl className="grid gap-4 sm:grid-cols-3 lg:grid-cols-4">
            <Detail label={t("common.status")}><StatusBadge status={data.status} /></Detail>
            <Detail label={t("procurement.orders.orderDate")}>{formatDate(data.orderDate)}</Detail>
            <Detail label={t("procurement.orders.expectedAt")}>{formatDate(data.expectedAt)}</Detail>
            <Detail label={t("procurement.common.currency")}>{data.currency}{isBase ? "" : ` · ${t("procurement.common.rate")} ${formatRate(data.exchangeRate)}`}</Detail>
            <Detail label={t("procurement.common.total")}>{formatMoney(data.total, data.currency)}</Detail>
            <Detail label={t("procurement.common.totalBase")}>{formatMoney(data.totalBase, data.baseCurrency)}</Detail>
            <Detail label={t("procurement.orders.approvedBy")}>{data.approvedByName ? `${data.approvedByName} · ${formatDateTime(data.approvedAt)}` : "—"}</Detail>
            <Detail label={t("procurement.orders.financeApprovedBy")}>{data.financeApprovedByName ? `${data.financeApprovedByName} · ${formatDateTime(data.financeApprovedAt)}` : "—"}</Detail>
            <Detail label={t("procurement.orders.paymentTerm")}>{t("procurement.common.days", { count: data.paymentTermDays })}</Detail>
            <Detail label={t("procurement.orders.supplierReference")}>{data.supplierReference ?? "—"}</Detail>
            <Detail label={t("procurement.orders.source")}>
              {data.purchaseRequest ? <Link to={`/approvisionnement/demandes?id=${data.purchaseRequest.id}`} className="text-brand-700 hover:underline">{data.purchaseRequest.number}</Link> : null}
              {data.purchaseRequest && data.supplierQuotation ? " · " : null}
              {data.supplierQuotation ? <Link to={`/approvisionnement/devis?id=${data.supplierQuotation.id}`} className="text-brand-700 hover:underline">{data.supplierQuotation.number}</Link> : null}
              {!data.purchaseRequest && !data.supplierQuotation ? "—" : null}
            </Detail>
            <Detail label={t("procurement.orders.receipts")}>
              {data.receipts.length === 0 && data.shipments.length === 0 ? "—" : null}
              {data.receipts.map((r) => <Link key={r.id} to={`/approvisionnement/receptions?id=${r.id}`} className="text-brand-700 block hover:underline">{r.number} · {t(`status.${r.status}`)}</Link>)}
              {data.shipments.map((s) => <Link key={s.id} to={`/approvisionnement/importations?id=${s.id}`} className="text-brand-700 block hover:underline">{s.number} · {t(`status.${s.status}`)}</Link>)}
            </Detail>
            {data.cancelReason ? <Detail label={t("procurement.common.rejectedReason")} className="sm:col-span-3 lg:col-span-4"><span className="text-bad-700">{data.cancelReason}</span></Detail> : null}
            {data.notes ? <Detail label={t("procurement.common.notes")} className="sm:col-span-3 lg:col-span-4"><span className="whitespace-pre-line">{data.notes}</span></Detail> : null}
          </dl>
          <TableShell minWidth="52rem">
            <thead>
              <tr>
                <Th>{t("procurement.common.product")}</Th>
                <Th align="end">{t("procurement.common.quantity")}</Th>
                <Th align="end">{t("procurement.orders.received")}</Th>
                <Th align="end">{t("procurement.common.unitPrice")}</Th>
                <Th align="end">{t("procurement.orders.discount")}</Th>
                <Th align="end">{t("procurement.orders.tax")}</Th>
                <Th align="end">{t("procurement.common.total")}</Th>
                <Th align="end">{t("procurement.orders.unitCostBase")}</Th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <Tr key={item.id}>
                  <Td><ProductCell product={item.product} /></Td>
                  <Td align="end" className="tabular">{formatQuantity(item.quantity)}</Td>
                  <Td align="end" className={`tabular ${Number(item.remainingQuantity) > 0 && Number(item.receivedQuantity) > 0 ? "text-warn-700" : ""}`}>{formatQuantity(item.receivedQuantity)}</Td>
                  <Td align="end" className="tabular">{formatMoney(item.unitPrice, data.currency)}</Td>
                  <Td align="end" className="tabular">{Number(item.discountPercent) > 0 ? formatPercent(item.discountPercent) : "—"}</Td>
                  <Td align="end" className="tabular">{Number(item.taxRatePercent) > 0 ? formatPercent(item.taxRatePercent) : "—"}</Td>
                  <Td align="end" className="tabular font-semibold">{formatMoney(item.lineTotal, data.currency)}</Td>
                  <Td align="end" className="tabular">{formatMoney(item.unitCostBase, data.baseCurrency)}</Td>
                </Tr>
              ))}
            </tbody>
          </TableShell>
          <div className="flex justify-end">
            <dl className="w-72 text-sm">
              <div className="flex justify-between py-0.5"><dt>{t("procurement.orders.subtotal")}</dt><dd className="tabular">{formatMoney(data.subtotal, data.currency)}</dd></div>
              <div className="flex justify-between py-0.5"><dt>{t("procurement.orders.discountTotal")}</dt><dd className="tabular">− {formatMoney(data.discountTotal, data.currency)}</dd></div>
              <div className="flex justify-between py-0.5"><dt>{t("procurement.orders.taxTotal")}</dt><dd className="tabular">{formatMoney(data.taxTotal, data.currency)}</dd></div>
              <div className="border-ink-200 mt-1 flex justify-between border-t pt-1 font-bold"><dt>{t("procurement.common.total")}</dt><dd className="tabular">{formatMoney(data.total, data.currency)}</dd></div>
            </dl>
          </div>
          {error ? <ErrorNotice message={error} /> : null}
          <div className="flex flex-wrap justify-end gap-2">
            {can("purchase_orders.print") ? <Link to={`/approvisionnement/commandes/${data.id}/imprimer`}><Button variant="secondary" icon={<Printer className="size-4" aria-hidden />}>{t("procurement.orders.print")}</Button></Link> : null}
            {data.status === "DRAFT" && can("purchase_orders.update") ? <Button variant="secondary" onClick={() => onEdit(data)}>{t("common.edit")}</Button> : null}
            {data.status === "DRAFT" && can("purchase_orders.update") ? <Button loading={act.isPending} onClick={() => run("soumettre")}>{t("procurement.orders.submit")}</Button> : null}
            {data.status === "PENDING_APPROVAL" && can("purchase_orders.approve") && data.createdByName !== user?.fullName ? <Button loading={act.isPending} onClick={() => run("approuver")}>{t("procurement.common.approve")}</Button> : null}
            {data.status === "PENDING_APPROVAL" && can("purchase_orders.reject") ? <Button variant="danger" onClick={() => setDialog("reject")}>{t("procurement.common.reject")}</Button> : null}
            {data.status === "APPROVED" && can("purchase_orders.update") ? <Button loading={act.isPending} onClick={() => run("envoyer")}>{t("procurement.orders.send")}</Button> : null}
            {["SENT", "PARTIALLY_RECEIVED"].includes(data.status) && can("goods_receipts.create") ? <Link to={`/approvisionnement/receptions?orderId=${data.id}`}><Button variant="secondary">{t("procurement.orders.receive")}</Button></Link> : null}
            {data.isImport && ["APPROVED", "SENT", "PARTIALLY_RECEIVED"].includes(data.status) && can("imports.create") ? <Link to={`/approvisionnement/importations?orderId=${data.id}`}><Button variant="secondary">{t("procurement.orders.openImport")}</Button></Link> : null}
            {["SENT", "PARTIALLY_RECEIVED", "RECEIVED"].includes(data.status) && can("purchase_orders.update") ? <Button variant="ghost" loading={act.isPending} onClick={() => run("cloturer")}>{t("procurement.orders.close")}</Button> : null}
            {["DRAFT", "PENDING_APPROVAL", "APPROVED", "SENT"].includes(data.status) && can("purchase_orders.cancel") ? <Button variant="ghost" onClick={() => setDialog("cancel")}>{t("procurement.common.cancelDoc")}</Button> : null}
          </div>
        </div>
      )}
      {dialog ? <ReasonDialog title={dialog === "reject" ? t("procurement.common.rejectTitle") : t("procurement.common.cancelTitle")} confirmLabel={dialog === "reject" ? t("procurement.common.reject") : t("procurement.common.cancelDoc")} loading={act.isPending} error={error} onClose={() => setDialog(null)} onConfirm={(reason) => run(dialog === "reject" ? "rejeter" : "annuler", { reason })} /> : null}
    </Modal>
  );
}
