import { IMPORT_DOCUMENT_TYPES, IMPORT_SHIPMENT_STATUSES, LANDED_COST_ALLOCATION_METHODS, LANDED_COST_TYPES, TRANSPORT_MODES } from "@medpharma/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router-dom";
import { ProductPicker, type ProductOption } from "@/components/pickers/ProductPicker";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { Button, IconButton } from "@/components/ui/Button";
import { Detail, TableSkeleton } from "@/components/ui/Cards";
import { Input, Select, Textarea } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { PageHeader, PageTabs, TabPanel } from "@/components/ui/PageHeader";
import { ErrorNotice, Spinner } from "@/components/ui/Spinner";
import { EmptyState, Pagination, TableShell, Td, Th, Toolbar, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { useListQuery } from "@/hooks/useListQuery";
import { api, apiList, apiUpload } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatDateTime, formatMoney, formatQuantity } from "@/utils/format";
import { SearchBox, useDetailParam } from "../stock/shared";
import { CurrencySelect, ProductCell, ReasonDialog, SupplierPicker, ValueDialog, formatRate } from "./shared";
import type { ImportShipmentRow, LandedCostDetail, PurchaseOrderRow } from "./types";

const FLOW = IMPORT_SHIPMENT_STATUSES.filter((s) => s !== "CANCELLED");

/** Dossiers d'importation (§15) : références, lignes, frais en devise, documents, coût rendu, avancement de statut. */
export function ImportsPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const list = useListQuery();
  const [params, setParams] = useSearchParams();
  const [selected, setSelected] = useDetailParam();
  const [creating, setCreating] = useState(Boolean(params.get("orderId")));

  const shipments = useQuery({
    queryKey: ["procurement", "shipments", list.page, list.pageSize, list.q, list.filters],
    queryFn: () => apiList<ImportShipmentRow>("/achats/importations", { query: { page: list.page, pageSize: list.pageSize, q: list.q, status: list.filters.status, supplierId: list.filters.supplierId } }),
  });
  const rows = shipments.data?.data ?? [];
  const clearSource = () => setParams((c) => { const n = new URLSearchParams(c); n.delete("orderId"); return n; });

  return (
    <>
      <PageHeader title={t("procurement.imports.title")} subtitle={t("procurement.imports.subtitle")} actions={can("imports.create") ? <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setCreating(true)}>{t("procurement.imports.new")}</Button> : null} />
      <Toolbar>
        <SearchBox value={list.search} onChange={list.setSearch} placeholder={t("procurement.imports.search")} />
        <SupplierPicker label={t("procurement.common.supplier")} value={list.filters.supplierId ?? ""} onChange={(id) => list.setFilter("supplierId", id)} allowAll wrapperClassName="w-64" />
        <Select label={t("common.status")} value={list.filters.status ?? ""} onChange={(e) => list.setFilter("status", e.target.value)} wrapperClassName="w-48">
          <option value="">{t("common.all")}</option>
          {IMPORT_SHIPMENT_STATUSES.map((s) => (
            <option key={s} value={s}>{t(`status.${s}`)}</option>
          ))}
        </Select>
      </Toolbar>
      {shipments.isLoading ? (
        <TableSkeleton columns={7} />
      ) : rows.length === 0 ? (
        <div className="card"><EmptyState title={t("procurement.imports.empty")} description={t("procurement.imports.emptyHint")} /></div>
      ) : (
        <TableShell minWidth="60rem">
          <thead>
            <tr>
              <Th>{t("procurement.common.number")}</Th>
              <Th>{t("procurement.common.supplier")}</Th>
              <Th>{t("procurement.imports.container")}</Th>
              <Th>{t("procurement.imports.mode")}</Th>
              <Th align="end">{t("procurement.imports.goodsValue")}</Th>
              <Th align="end">{t("procurement.imports.totalLandedCost")}</Th>
              <Th>{t("common.status")}</Th>
              <Th>{t("common.date")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Tr key={row.id} onClick={() => setSelected(row.id)}>
                <Td className="text-ink-900 font-semibold">{row.number}</Td>
                <Td>{row.supplier.name}</Td>
                <Td className="text-xs">{row.containerNumber ?? "—"}</Td>
                <Td>{t(`procurement.transport.${row.transportMode}`)}</Td>
                <Td align="end" className="tabular">{formatMoney(row.goodsValue, row.currency)}</Td>
                <Td align="end" className="tabular">{row.costsAllocated ? formatMoney(row.totalLandedCost, row.baseCurrency) : "—"}</Td>
                <Td><StatusBadge status={row.status} /></Td>
                <Td className="tabular text-xs">{formatDateTime(row.createdAt)}</Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {shipments.data ? <Pagination {...shipments.data.meta} onPageChange={list.setPage} /> : null}
      {creating ? <ShipmentFormModal orderId={params.get("orderId")} onClose={() => { setCreating(false); clearSource(); }} onCreated={(id) => { setCreating(false); clearSource(); setSelected(id); }} /> : null}
      {selected ? <ShipmentDetailModal id={selected} onClose={() => setSelected(null)} /> : null}
    </>
  );
}

interface FormLine {
  key: number;
  product: ProductOption | null;
  quantity: string;
  unitPrice: string;
  weightKg: string;
}

let lineKey = 1;
const emptyLine = (): FormLine => ({ key: lineKey++, product: null, quantity: "", unitPrice: "", weightKg: "" });

function ShipmentFormModal({ orderId, onClose, onCreated }: { orderId: string | null; onClose: () => void; onCreated: (id: string) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [supplierId, setSupplierId] = useState("");
  const [purchaseOrderId, setPurchaseOrderId] = useState(orderId ?? "");
  const [currency, setCurrency] = useState("USD");
  const [exchangeRate, setExchangeRate] = useState("");
  const [transportMode, setTransportMode] = useState("SEA");
  const [fields, setFields] = useState({ proformaInvoiceRef: "", commercialInvoiceRef: "", packingListRef: "", billOfLadingRef: "", containerNumber: "", departurePort: "", arrivalPort: "", notes: "" });
  const [lines, setLines] = useState<FormLine[]>([emptyLine()]);
  const [error, setError] = useState<string | null>(null);
  const orders = useQuery({ queryKey: ["procurement", "orders", "import-candidates"], queryFn: () => apiList<PurchaseOrderRow>("/achats/commandes", { query: { pageSize: 100 } }) });
  const candidates = (orders.data?.data ?? []).filter((o) => ["APPROVED", "SENT", "PARTIALLY_RECEIVED"].includes(o.status));
  const chosenOrder = candidates.find((o) => o.id === purchaseOrderId);
  const fromOrder = Boolean(purchaseOrderId);
  const field = (key: keyof typeof fields) => ({ value: fields[key], onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setFields((f) => ({ ...f, [key]: e.target.value })) });

  const create = useMutation({
    mutationFn: (body: unknown) => api<ImportShipmentRow>("/achats/importations", { method: "POST", body }),
    onSuccess: (created) => {
      toast.success(t("procurement.imports.created", { number: created.number }));
      void queryClient.invalidateQueries({ queryKey: ["procurement"] });
      onCreated(created.id);
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const effectiveSupplier = chosenOrder?.supplier.id ?? supplierId;
  const valid = effectiveSupplier && (fromOrder || lines.every((l) => l.product && Number(l.quantity) > 0 && l.unitPrice !== ""));
  return (
    <Modal open title={t("procurement.imports.new")} onClose={onClose} size="xl" footer={<><Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button><Button loading={create.isPending} disabled={!valid} onClick={() => { setError(null); create.mutate({ supplierId: effectiveSupplier, purchaseOrderId: purchaseOrderId || null, currency, exchangeRate: exchangeRate || undefined, transportMode, ...Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v.trim() || null])), items: fromOrder ? undefined : lines.map((l) => ({ productId: l.product?.id, quantity: l.quantity, unitPrice: l.unitPrice, weightKg: l.weightKg || null })) }); }}>{t("common.create")}</Button></>}>
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Select label={t("procurement.imports.linkedOrder")} value={purchaseOrderId} onChange={(e) => { setPurchaseOrderId(e.target.value); const o = candidates.find((c) => c.id === e.target.value); if (o) { setCurrency(o.currency); setExchangeRate(o.exchangeRate); } }} wrapperClassName="lg:col-span-2">
            <option value="">{t("procurement.imports.noOrder")}</option>
            {candidates.map((o) => (
              <option key={o.id} value={o.id}>{o.number} · {o.supplier.name} · {formatMoney(o.total, o.currency)}</option>
            ))}
          </Select>
          <SupplierPicker label={t("procurement.common.supplier")} value={chosenOrder?.supplier.id ?? supplierId} onChange={(id, s) => { setSupplierId(id); if (s) setCurrency(s.currency); }} required disabled={fromOrder} wrapperClassName="lg:col-span-2" />
          <CurrencySelect label={t("procurement.common.currency")} value={currency} onChange={(c) => { setCurrency(c); setExchangeRate(""); }} />
          <Input label={t("procurement.common.rateOptional")} value={exchangeRate} onChange={(e) => setExchangeRate(e.target.value)} placeholder={t("procurement.common.rateOfDay")} />
          <Select label={t("procurement.imports.mode")} value={transportMode} onChange={(e) => setTransportMode(e.target.value)}>
            {TRANSPORT_MODES.map((m) => (
              <option key={m} value={m}>{t(`procurement.transport.${m}`)}</option>
            ))}
          </Select>
          <Input label={t("procurement.imports.container")} {...field("containerNumber")} />
          <Input label={t("procurement.imports.proforma")} {...field("proformaInvoiceRef")} />
          <Input label={t("procurement.imports.commercialInvoice")} {...field("commercialInvoiceRef")} />
          <Input label={t("procurement.imports.packingList")} {...field("packingListRef")} />
          <Input label={t("procurement.imports.billOfLading")} {...field("billOfLadingRef")} />
          <Input label={t("procurement.imports.departurePort")} {...field("departurePort")} wrapperClassName="lg:col-span-2" />
          <Input label={t("procurement.imports.arrivalPort")} {...field("arrivalPort")} wrapperClassName="lg:col-span-2" />
        </div>
        {fromOrder ? <p className="text-ink-500 text-sm">{t("procurement.imports.linesFromOrder")}</p> : lines.map((line, index) => (
          <div key={line.key} className="border-ink-200/70 grid gap-3 rounded-xl border p-3 sm:grid-cols-2 lg:grid-cols-[1fr_8rem_9rem_8rem_auto]">
            <ProductPicker label={`${t("procurement.common.product")} ${index + 1}`} value={line.product} onChange={(product) => setLines((c) => c.map((l) => (l.key === line.key ? { ...l, product } : l)))} required />
            <Input type="number" inputMode="decimal" min="0" step="0.001" label={t("procurement.common.quantity")} value={line.quantity} onChange={(e) => setLines((c) => c.map((l) => (l.key === line.key ? { ...l, quantity: e.target.value } : l)))} required />
            <Input type="number" inputMode="decimal" min="0" step="0.01" label={`${t("procurement.common.unitPrice")} (${currency})`} value={line.unitPrice} onChange={(e) => setLines((c) => c.map((l) => (l.key === line.key ? { ...l, unitPrice: e.target.value } : l)))} required />
            <Input type="number" inputMode="decimal" min="0" step="0.001" label={t("procurement.imports.weightKg")} value={line.weightKg} onChange={(e) => setLines((c) => c.map((l) => (l.key === line.key ? { ...l, weightKg: e.target.value } : l)))} />
            <div className="flex items-end pb-0.5"><IconButton label={t("common.delete")} icon={<Trash2 className="size-4" aria-hidden />} disabled={lines.length === 1} onClick={() => setLines((c) => c.filter((l) => l.key !== line.key))} /></div>
          </div>
        ))}
        {!fromOrder ? <div><Button variant="secondary" size="sm" icon={<Plus className="size-4" aria-hidden />} onClick={() => setLines((c) => [...c, emptyLine()])}>{t("procurement.common.addLine")}</Button></div> : null}
        <Textarea label={t("procurement.common.notes")} rows={2} {...field("notes")} />
        {error ? <ErrorNotice message={error} /> : null}
      </div>
    </Modal>
  );
}

type Tab = "info" | "lines" | "costs" | "documents" | "landed";

function ShipmentDetailModal({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>("info");
  const [dialog, setDialog] = useState<"cancel" | "advance" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shipment = useQuery({ queryKey: ["procurement", "shipment", id], queryFn: () => api<ImportShipmentRow>(`/achats/importations/${id}`) });
  const act = useMutation({
    mutationFn: ({ action, body, method = "POST" }: { action: string; body?: unknown; method?: "POST" | "DELETE" }) => api<ImportShipmentRow>(`/achats/importations/${id}/${action}`, { method, body }),
    onSuccess: (_result, { action }) => {
      toast.success(t(`procurement.imports.done.${action.split("/")[0]}`));
      setDialog(null);
      void queryClient.invalidateQueries({ queryKey: ["procurement"] });
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const data = shipment.data;
  const run = (action: string, body?: unknown, method?: "POST" | "DELETE") => { setError(null); act.mutate({ action, body, method }); };
  const next = data ? FLOW[FLOW.indexOf(data.status as (typeof FLOW)[number]) + 1] : undefined;
  const editable = data ? !["RECEIVED", "CLOSED", "CANCELLED"].includes(data.status) : false;

  return (
    <Modal open title={data ? `${t("procurement.imports.one")} ${data.number}` : t("common.loading")} description={data ? `${data.supplier.name} · ${t(`procurement.transport.${data.transportMode}`)}` : undefined} onClose={onClose} size="xl">
      {!data ? (
        <div className="flex justify-center py-10"><Spinner /></div>
      ) : (
        <div className="flex flex-col gap-4">
          <ol className="flex flex-wrap items-center gap-1 text-xs">
            {FLOW.map((s, index) => {
              const current = FLOW.indexOf(data.status as (typeof FLOW)[number]);
              const tone = data.status === "CANCELLED" ? "bg-ink-100 text-ink-400" : index < current ? "bg-good-100 text-good-700" : index === current ? "bg-brand-600 text-white" : "bg-ink-100 text-ink-500";
              return <li key={s} className={`rounded-full px-2.5 py-1 font-semibold ${tone}`}>{t(`status.${s}`)}</li>;
            })}
            {data.status === "CANCELLED" ? <li><StatusBadge status="CANCELLED" /></li> : null}
          </ol>
          <PageTabs<Tab> value={tab} onChange={setTab} label={t("procurement.imports.one")} options={[{ value: "info", label: t("procurement.imports.tabs.info") }, { value: "lines", label: t("procurement.imports.tabs.lines"), count: data.items.length }, { value: "costs", label: t("procurement.imports.tabs.costs"), count: data.landedCosts.length }, { value: "documents", label: t("procurement.imports.tabs.documents"), count: data.documents.length }, { value: "landed", label: t("procurement.imports.tabs.landed") }]} />
          <TabPanel className="p-4">
            {tab === "info" ? (
              <dl className="grid gap-4 sm:grid-cols-3 lg:grid-cols-4">
                <Detail label={t("common.status")}><StatusBadge status={data.status} /></Detail>
                <Detail label={t("procurement.common.currency")}>{data.currency} · {t("procurement.common.rate")} {formatRate(data.exchangeRate)}</Detail>
                <Detail label={t("procurement.imports.goodsValue")}>{formatMoney(data.goodsValue, data.currency)} · {formatMoney(data.goodsValueBase, data.baseCurrency)}</Detail>
                <Detail label={t("procurement.imports.linkedOrder")}>{data.purchaseOrder ? <Link to={`/approvisionnement/commandes?id=${data.purchaseOrder.id}`} className="text-brand-700 hover:underline">{data.purchaseOrder.number}</Link> : "—"}</Detail>
                <Detail label={t("procurement.imports.proforma")}>{data.proformaInvoiceRef ?? "—"}</Detail>
                <Detail label={t("procurement.imports.commercialInvoice")}>{data.commercialInvoiceRef ?? "—"}</Detail>
                <Detail label={t("procurement.imports.packingList")}>{data.packingListRef ?? "—"}</Detail>
                <Detail label={t("procurement.imports.billOfLading")}>{data.billOfLadingRef ?? "—"}</Detail>
                <Detail label={t("procurement.imports.container")}>{data.containerNumber ?? "—"}</Detail>
                <Detail label={t("procurement.imports.route")}>{[data.departurePort, data.arrivalPort].filter(Boolean).join(" → ") || "—"}</Detail>
                <Detail label={t("procurement.imports.shippedAt")}>{formatDate(data.shippedAt)}</Detail>
                <Detail label={t("procurement.imports.arrivedAt")}>{formatDate(data.arrivedAt)}</Detail>
                <Detail label={t("procurement.imports.clearedAt")}>{formatDate(data.clearedAt)}</Detail>
                <Detail label={t("procurement.imports.receivedAt")}>{formatDate(data.receivedAt)}</Detail>
                <Detail label={t("procurement.receipts.title")}>{data.receipts.length ? data.receipts.map((r) => <Link key={r.id} to={`/approvisionnement/receptions?id=${r.id}`} className="text-brand-700 block hover:underline">{r.number} · {t(`status.${r.status}`)}</Link>) : "—"}</Detail>
                <Detail label={t("procurement.common.createdAt")}>{formatDateTime(data.createdAt)}{data.createdByName ? ` · ${data.createdByName}` : ""}</Detail>
                {data.notes ? <Detail label={t("procurement.common.notes")} className="sm:col-span-3 lg:col-span-4"><span className="whitespace-pre-line">{data.notes}</span></Detail> : null}
              </dl>
            ) : null}
            {tab === "lines" ? (
              <TableShell minWidth="52rem">
                <thead>
                  <tr>
                    <Th>{t("procurement.common.product")}</Th>
                    <Th align="end">{t("procurement.common.quantity")}</Th>
                    <Th align="end">{t("procurement.common.unitPrice")}</Th>
                    <Th align="end">{t("procurement.imports.lineValueBase")}</Th>
                    <Th align="end">{t("procurement.imports.weightKg")}</Th>
                    <Th align="end">{t("procurement.imports.allocatedCost")}</Th>
                    <Th align="end">{t("procurement.imports.landedUnitCost")}</Th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((item) => (
                    <Tr key={item.id}>
                      <Td><ProductCell product={item.product} /></Td>
                      <Td align="end" className="tabular">{formatQuantity(item.quantity)}</Td>
                      <Td align="end" className="tabular">{formatMoney(item.unitPrice, data.currency)}</Td>
                      <Td align="end" className="tabular">{formatMoney(item.lineValueBase, data.baseCurrency)}</Td>
                      <Td align="end" className="tabular">{item.weightKg ? formatQuantity(item.weightKg) : "—"}</Td>
                      <Td align="end" className="tabular">{data.costsAllocated ? formatMoney(item.allocatedCost, data.baseCurrency) : "—"}</Td>
                      <Td align="end" className="tabular font-semibold">{data.costsAllocated ? formatMoney(item.landedUnitCost, data.baseCurrency) : "—"}</Td>
                    </Tr>
                  ))}
                </tbody>
              </TableShell>
            ) : null}
            {tab === "costs" ? <CostsTab data={data} editable={editable && !data.costsAllocated && can("imports.update")} onRemove={(costId) => run(`frais/${costId}`, undefined, "DELETE")} pending={act.isPending} /> : null}
            {tab === "documents" ? <DocumentsTab data={data} editable={can("imports.update") && data.status !== "CANCELLED"} onRemove={(docId) => run(`documents/${docId}`, undefined, "DELETE")} /> : null}
            {tab === "landed" ? <LandedCostTab id={id} /> : null}
          </TabPanel>
          {error ? <ErrorNotice message={error} /> : null}
          <div className="flex flex-wrap justify-end gap-2">
            {!data.costsAllocated && editable && can("imports.post") ? <Button loading={act.isPending} onClick={() => run("repartir-frais", { allocationMethod: data.allocationMethod })}>{t("procurement.imports.allocate", { method: t(`procurement.allocation.${data.allocationMethod}`) })}</Button> : null}
            {data.costsAllocated && editable && can("imports.post") ? <Button variant="secondary" loading={act.isPending} onClick={() => run("annuler-repartition")}>{t("procurement.imports.unallocate")}</Button> : null}
            {data.status === "CLEARED" && can("goods_receipts.create") ? <Link to={`/approvisionnement/receptions?shipmentId=${data.id}`}><Button variant="secondary">{t("procurement.imports.receive")}</Button></Link> : null}
            {next && next !== "RECEIVED" && can("imports.update") ? <Button variant={data.costsAllocated || next !== "CLEARED" ? "primary" : "secondary"} onClick={() => setDialog("advance")}>{t("procurement.imports.advanceTo", { status: t(`status.${next}`) })}</Button> : null}
            {editable && can("imports.cancel") ? <Button variant="ghost" onClick={() => setDialog("cancel")}>{t("procurement.common.cancelDoc")}</Button> : null}
          </div>
        </div>
      )}
      {dialog === "cancel" ? <ReasonDialog title={t("procurement.common.cancelTitle")} confirmLabel={t("procurement.common.cancelDoc")} loading={act.isPending} error={error} onClose={() => setDialog(null)} onConfirm={(reason) => run("avancer", { status: "CANCELLED", reason })} /> : null}
      {dialog === "advance" && next ? <ValueDialog title={t("procurement.imports.advanceTo", { status: t(`status.${next}`) })} label={t("common.date")} type="date" defaultValue={new Date().toISOString().slice(0, 10)} confirmLabel={t("common.confirm")} loading={act.isPending} error={error} onClose={() => setDialog(null)} onConfirm={(date) => run("avancer", { status: next, date })} /> : null}
    </Modal>
  );
}

function CostsTab({ data, editable, onRemove, pending }: { data: ImportShipmentRow; editable: boolean; onRemove: (costId: string) => void; pending: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [costType, setCostType] = useState("FREIGHT");
  const [currency, setCurrency] = useState(data.baseCurrency);
  const [exchangeRate, setExchangeRate] = useState("");
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [invoiceRef, setInvoiceRef] = useState("");
  const [supplierName, setSupplierName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const add = useMutation({
    mutationFn: (body: unknown) => api<ImportShipmentRow>(`/achats/importations/${data.id}/frais`, { method: "POST", body }),
    onSuccess: () => { toast.success(t("procurement.imports.costAdded")); setAmount(""); setDescription(""); setInvoiceRef(""); void queryClient.invalidateQueries({ queryKey: ["procurement"] }); },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  return (
    <div className="flex flex-col gap-4">
      {data.costsAllocated ? <Badge tone="info">{t("procurement.imports.costsLocked")}</Badge> : null}
      <TableShell minWidth="44rem">
        <thead>
          <tr>
            <Th>{t("procurement.imports.costType")}</Th>
            <Th>{t("common.description")}</Th>
            <Th align="end">{t("procurement.imports.amountOriginal")}</Th>
            <Th align="end">{t("procurement.common.rate")}</Th>
            <Th align="end">{t("procurement.imports.amountBase")}</Th>
            <Th>{t("procurement.imports.costSupplier")}</Th>
            {editable ? <Th /> : null}
          </tr>
        </thead>
        <tbody>
          {data.landedCosts.length === 0 ? <Tr><Td className="text-ink-500 text-center" >{t("procurement.imports.noCosts")}</Td><Td /><Td /><Td /><Td /><Td />{editable ? <Td /> : null}</Tr> : null}
          {data.landedCosts.map((c) => (
            <Tr key={c.id}>
              <Td className="font-semibold">{t(`procurement.costType.${c.costType}`)}</Td>
              <Td className="text-xs">{c.description ?? "—"}{c.invoiceRef ? ` · ${c.invoiceRef}` : ""}</Td>
              <Td align="end" className="tabular">{formatMoney(c.amountOriginal, c.currency)}</Td>
              <Td align="end" className="tabular">{formatRate(c.exchangeRate)}</Td>
              <Td align="end" className="tabular font-semibold">{formatMoney(c.amount, data.baseCurrency)}</Td>
              <Td className="text-xs">{c.supplierName ?? "—"}</Td>
              {editable ? <Td align="end"><IconButton label={t("common.delete")} icon={<Trash2 className="size-4" aria-hidden />} disabled={pending} onClick={() => onRemove(c.id)} /></Td> : null}
            </Tr>
          ))}
          <Tr className="font-semibold">
            <Td>{t("procurement.imports.totalCosts")}</Td>
            <Td /><Td /><Td />
            <Td align="end" className="tabular">{formatMoney(data.totalCosts, data.baseCurrency)}</Td>
            <Td />
            {editable ? <Td /> : null}
          </Tr>
        </tbody>
      </TableShell>
      {editable ? (
        <div className="border-ink-200/70 grid gap-3 rounded-xl border p-3 sm:grid-cols-2 lg:grid-cols-4">
          <Select label={t("procurement.imports.costType")} value={costType} onChange={(e) => setCostType(e.target.value)}>
            {LANDED_COST_TYPES.map((c) => (
              <option key={c} value={c}>{t(`procurement.costType.${c}`)}</option>
            ))}
          </Select>
          <Input type="number" inputMode="decimal" min="0" step="0.01" label={t("procurement.imports.amountOriginal")} value={amount} onChange={(e) => setAmount(e.target.value)} required />
          <CurrencySelect label={t("procurement.common.currency")} value={currency} onChange={(c) => { setCurrency(c); setExchangeRate(""); }} />
          <Input label={t("procurement.common.rateOptional")} value={exchangeRate} onChange={(e) => setExchangeRate(e.target.value)} placeholder={t("procurement.common.rateOfDay")} disabled={currency === data.baseCurrency} />
          <Input label={t("common.description")} value={description} onChange={(e) => setDescription(e.target.value)} />
          <Input label={t("procurement.receipts.invoiceRef")} value={invoiceRef} onChange={(e) => setInvoiceRef(e.target.value)} />
          <Input label={t("procurement.imports.costSupplier")} value={supplierName} onChange={(e) => setSupplierName(e.target.value)} />
          <div className="flex items-end"><Button loading={add.isPending} disabled={!amount} onClick={() => { setError(null); add.mutate({ costType, currency, exchangeRate: exchangeRate || undefined, amountOriginal: amount, description: description.trim() || null, invoiceRef: invoiceRef.trim() || null, supplierName: supplierName.trim() || null }); }}>{t("procurement.imports.addCost")}</Button></div>
        </div>
      ) : null}
      {error ? <ErrorNotice message={error} /> : null}
    </div>
  );
}

function DocumentsTab({ data, editable, onRemove }: { data: ImportShipmentRow; editable: boolean; onRemove: (docId: string) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [type, setType] = useState("COMMERCIAL_INVOICE");
  const [title, setTitle] = useState("");
  const [reference, setReference] = useState("");
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const add = useMutation({
    mutationFn: async () => {
      const fd = new FormData();
      fd.append("type", type);
      fd.append("title", title.trim());
      if (reference.trim()) fd.append("reference", reference.trim());
      const file = fileRef.current?.files?.[0];
      if (file) fd.append("file", file);
      return apiUpload<ImportShipmentRow>(`/achats/importations/${data.id}/documents`, fd);
    },
    onSuccess: () => { toast.success(t("procurement.imports.documentAdded")); setTitle(""); setReference(""); if (fileRef.current) fileRef.current.value = ""; void queryClient.invalidateQueries({ queryKey: ["procurement"] }); },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  return (
    <div className="flex flex-col gap-4">
      {data.documents.length === 0 ? <EmptyState title={t("procurement.imports.noDocuments")} /> : (
        <TableShell minWidth="36rem">
          <thead>
            <tr>
              <Th>{t("procurement.imports.documentType")}</Th>
              <Th>{t("procurement.imports.documentTitle")}</Th>
              <Th>{t("procurement.imports.reference")}</Th>
              <Th>{t("common.date")}</Th>
              {editable ? <Th /> : null}
            </tr>
          </thead>
          <tbody>
            {data.documents.map((d) => (
              <Tr key={d.id}>
                <Td>{t(`procurement.documentType.${d.type}`)}</Td>
                <Td>{d.fileUrl ? <a href={d.fileUrl} target="_blank" rel="noreferrer" className="text-brand-700 font-semibold hover:underline">{d.title}</a> : d.title}</Td>
                <Td className="text-xs">{d.reference ?? "—"}</Td>
                <Td className="tabular text-xs">{formatDateTime(d.createdAt)}</Td>
                {editable ? <Td align="end"><IconButton label={t("common.delete")} icon={<Trash2 className="size-4" aria-hidden />} onClick={() => onRemove(d.id)} /></Td> : null}
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {editable ? (
        <div className="border-ink-200/70 grid gap-3 rounded-xl border p-3 sm:grid-cols-2 lg:grid-cols-4">
          <Select label={t("procurement.imports.documentType")} value={type} onChange={(e) => setType(e.target.value)}>
            {IMPORT_DOCUMENT_TYPES.map((d) => (
              <option key={d} value={d}>{t(`procurement.documentType.${d}`)}</option>
            ))}
          </Select>
          <Input label={t("procurement.imports.documentTitle")} value={title} onChange={(e) => setTitle(e.target.value)} required />
          <Input label={t("procurement.imports.reference")} value={reference} onChange={(e) => setReference(e.target.value)} />
          <Input type="file" label={t("procurement.imports.file")} ref={fileRef} accept="application/pdf,image/*" />
          <div className="flex items-end"><Button loading={add.isPending} disabled={title.trim().length < 2} onClick={() => { setError(null); add.mutate(); }}>{t("procurement.imports.addDocument")}</Button></div>
        </div>
      ) : null}
      {error ? <ErrorNotice message={error} /> : null}
    </div>
  );
}

/** Le détail du calcul du coût rendu (§15), réparti ou simulé selon la méthode choisie. */
function LandedCostTab({ id }: { id: string }) {
  const { t } = useTranslation();
  const [method, setMethod] = useState<string>("");
  const detail = useQuery({ queryKey: ["procurement", "shipment", id, "landed", method], queryFn: () => api<LandedCostDetail>(`/achats/importations/${id}/cout-rendu`, { query: { allocationMethod: method || undefined } }) });
  const d = detail.data;
  if (!d) return <div className="flex justify-center py-6"><Spinner /></div>;
  const base = d.shipment.baseCurrency;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <Select label={t("procurement.imports.allocationMethod")} value={method || d.allocationMethod} onChange={(e) => setMethod(e.target.value)} disabled={d.shipment.costsAllocated} wrapperClassName="w-56">
          {LANDED_COST_ALLOCATION_METHODS.map((m) => (
            <option key={m} value={m}>{t(`procurement.allocation.${m}`)}</option>
          ))}
        </Select>
        {d.weightMissing ? <Badge tone="warning">{t("procurement.imports.weightMissing")}</Badge> : null}
        {d.shipment.costsAllocated ? <Badge tone="success">{t("procurement.imports.allocated")}</Badge> : <Badge tone="info">{t("procurement.imports.simulation")}</Badge>}
      </div>
      <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Detail label={t("procurement.imports.goodsValue")}>{formatMoney(d.goodsValue, d.shipment.currency)}</Detail>
        <Detail label={t("procurement.imports.goodsValueBase")}>{formatMoney(d.goodsValueBase, base)} ({t("procurement.common.rate")} {formatRate(d.shipment.exchangeRate)})</Detail>
        <Detail label={t("procurement.imports.totalCosts")}>{formatMoney(d.totalCosts, base)}</Detail>
        <Detail label={t("procurement.imports.totalLandedCost")}><span className="font-bold">{formatMoney(d.totalLandedCost, base)}</span></Detail>
      </dl>
      <TableShell minWidth="56rem">
        <thead>
          <tr>
            <Th>{t("procurement.common.product")}</Th>
            <Th align="end">{t("procurement.common.quantity")}</Th>
            <Th align="end">{t("procurement.imports.lineValueBase")}</Th>
            <Th align="end">{t("procurement.imports.weight")}</Th>
            <Th align="end">{t("procurement.imports.allocatedCost")}</Th>
            <Th align="end">{t("procurement.imports.landedTotal")}</Th>
            <Th align="end">{t("procurement.imports.landedUnitCost")}</Th>
          </tr>
        </thead>
        <tbody>
          {d.lines.map((l) => (
            <Tr key={l.itemId}>
              <Td><ProductCell product={l.product} /></Td>
              <Td align="end" className="tabular">{formatQuantity(l.quantity)}</Td>
              <Td align="end" className="tabular">{formatMoney(l.lineValueBase, base)}</Td>
              <Td align="end" className="tabular">{formatQuantity(l.weight)}</Td>
              <Td align="end" className="tabular">{formatMoney(l.allocatedCost, base)}</Td>
              <Td align="end" className="tabular">{formatMoney(l.landedTotal, base)}</Td>
              <Td align="end" className="tabular font-bold">{formatMoney(l.landedUnitCost, base)}</Td>
            </Tr>
          ))}
          <Tr className="font-semibold">
            <Td>{t("procurement.common.total")}</Td>
            <Td /><Td /><Td />
            <Td align="end" className="tabular">{formatMoney(d.allocatedSum, base)}</Td>
            <Td align="end" className="tabular">{formatMoney(d.totalLandedCost, base)}</Td>
            <Td />
          </Tr>
        </tbody>
      </TableShell>
      <p className="text-ink-500 text-xs">{t("procurement.imports.landedFormula")}</p>
    </div>
  );
}
