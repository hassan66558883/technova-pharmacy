import { PURCHASE_REQUEST_PRIORITIES, PURCHASE_REQUEST_STATUSES } from "@medpharma/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ProductPicker, type ProductOption } from "@/components/pickers/ProductPicker";
import { WarehousePicker } from "@/components/pickers/WarehousePicker";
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
import { formatDate, formatDateTime, formatMoney, formatQuantity } from "@/utils/format";
import { SearchBox, useDetailParam } from "../stock/shared";
import { ProductCell, ReasonDialog } from "./shared";
import type { PurchaseRequestRow } from "./types";

/** Demandes d'achat (§14) : brouillon à lignes, soumission, approbation par un tiers, rejet, annulation. */
export function PurchaseRequestsPage() {
  const { t } = useTranslation();
  const { can, user } = useAuth();
  const list = useListQuery();
  const [selected, setSelected] = useDetailParam();
  const [editing, setEditing] = useState<PurchaseRequestRow | "new" | null>(null);
  const currency = user?.companyCurrency ?? "XAF";

  const requests = useQuery({
    queryKey: ["procurement", "requests", list.page, list.pageSize, list.q, list.filters],
    queryFn: () => apiList<PurchaseRequestRow>("/achats/demandes", { query: { page: list.page, pageSize: list.pageSize, q: list.q, status: list.filters.status, priority: list.filters.priority } }),
  });
  const rows = requests.data?.data ?? [];

  return (
    <>
      <PageHeader title={t("procurement.requests.title")} subtitle={t("procurement.requests.subtitle")} actions={can("purchase_requests.create") ? <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setEditing("new")}>{t("procurement.requests.new")}</Button> : null} />
      <Toolbar>
        <SearchBox value={list.search} onChange={list.setSearch} placeholder={t("procurement.common.searchNumber")} />
        <Select label={t("common.status")} value={list.filters.status ?? ""} onChange={(e) => list.setFilter("status", e.target.value)} wrapperClassName="w-48">
          <option value="">{t("common.all")}</option>
          {PURCHASE_REQUEST_STATUSES.map((s) => (
            <option key={s} value={s}>{t(`status.${s}`)}</option>
          ))}
        </Select>
        <Select label={t("procurement.requests.priority")} value={list.filters.priority ?? ""} onChange={(e) => list.setFilter("priority", e.target.value)} wrapperClassName="w-40">
          <option value="">{t("common.all")}</option>
          {PURCHASE_REQUEST_PRIORITIES.map((p) => (
            <option key={p} value={p}>{t(`procurement.priority.${p}`)}</option>
          ))}
        </Select>
      </Toolbar>
      {requests.isLoading ? (
        <TableSkeleton columns={6} />
      ) : rows.length === 0 ? (
        <div className="card"><EmptyState title={t("procurement.requests.empty")} description={t("procurement.requests.emptyHint")} /></div>
      ) : (
        <TableShell minWidth="56rem">
          <thead>
            <tr>
              <Th>{t("procurement.common.number")}</Th>
              <Th>{t("procurement.requests.priority")}</Th>
              <Th>{t("procurement.requests.requestedBy")}</Th>
              <Th align="end">{t("procurement.common.lines")}</Th>
              <Th align="end">{t("procurement.requests.estimatedTotal")}</Th>
              <Th>{t("procurement.requests.neededBy")}</Th>
              <Th>{t("common.status")}</Th>
              <Th>{t("common.date")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Tr key={row.id} onClick={() => setSelected(row.id)}>
                <Td className="text-ink-900 font-semibold">{row.number}</Td>
                <Td>{t(`procurement.priority.${row.priority}`)}</Td>
                <Td>{row.requestedByName ?? "—"}</Td>
                <Td align="end" className="tabular">{row.items.length}</Td>
                <Td align="end" className="tabular">{formatMoney(row.estimatedTotal, currency)}</Td>
                <Td>{formatDate(row.neededBy)}</Td>
                <Td><StatusBadge status={row.status} /></Td>
                <Td className="tabular text-xs">{formatDateTime(row.createdAt)}</Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {requests.data ? <Pagination {...requests.data.meta} onPageChange={list.setPage} /> : null}
      {editing ? <RequestFormModal request={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={(id) => { setEditing(null); setSelected(id); }} /> : null}
      {selected ? <RequestDetailModal id={selected} onClose={() => setSelected(null)} onEdit={(row) => { setSelected(null); setEditing(row); }} /> : null}
    </>
  );
}

interface FormLine {
  key: number;
  product: ProductOption | null;
  quantity: string;
  estimatedUnitPrice: string;
}

let lineKey = 1;

function RequestFormModal({ request, onClose, onSaved }: { request: PurchaseRequestRow | null; onClose: () => void; onSaved: (id: string) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [warehouseId, setWarehouseId] = useState(request?.warehouse?.id ?? "");
  const [priority, setPriority] = useState(request?.priority ?? "NORMAL");
  const [neededBy, setNeededBy] = useState(request?.neededBy ?? "");
  const [justification, setJustification] = useState(request?.justification ?? "");
  const [notes, setNotes] = useState(request?.notes ?? "");
  const [lines, setLines] = useState<FormLine[]>(
    request ? request.items.map((i) => ({ key: lineKey++, product: { id: i.product.id, code: i.product.code, name: i.product.name }, quantity: i.quantity, estimatedUnitPrice: i.estimatedUnitPrice })) : [{ key: lineKey++, product: null, quantity: "", estimatedUnitPrice: "" }],
  );
  const [error, setError] = useState<string | null>(null);
  const update = (key: number, patch: Partial<FormLine>) => setLines((c) => c.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const save = useMutation({
    mutationFn: (body: unknown) => (request ? api<PurchaseRequestRow>(`/achats/demandes/${request.id}`, { method: "PATCH", body }) : api<PurchaseRequestRow>("/achats/demandes", { method: "POST", body })),
    onSuccess: (saved) => {
      toast.success(t("procurement.requests.saved", { number: saved.number }));
      void queryClient.invalidateQueries({ queryKey: ["procurement"] });
      onSaved(saved.id);
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });

  const valid = lines.every((l) => l.product && Number(l.quantity) > 0);
  const submit = () => {
    setError(null);
    save.mutate({
      warehouseId: warehouseId || null, priority, neededBy: neededBy || null, justification: justification.trim() || null, notes: notes.trim() || null,
      items: lines.map((l) => ({ productId: l.product?.id, quantity: l.quantity, estimatedUnitPrice: l.estimatedUnitPrice || (l.product?.purchasePrice ?? "0.00") })),
    });
  };
  return (
    <Modal open title={request ? `${t("procurement.requests.edit")} ${request.number}` : t("procurement.requests.new")} onClose={onClose} size="lg" footer={<><Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button><Button loading={save.isPending} disabled={!valid} onClick={submit}>{t("common.save")}</Button></>}>
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <WarehousePicker label={t("procurement.common.warehouse")} value={warehouseId} onChange={setWarehouseId} allowAll />
          <Select label={t("procurement.requests.priority")} value={priority} onChange={(e) => setPriority(e.target.value)}>
            {PURCHASE_REQUEST_PRIORITIES.map((p) => (
              <option key={p} value={p}>{t(`procurement.priority.${p}`)}</option>
            ))}
          </Select>
          <Input type="date" label={t("procurement.requests.neededBy")} value={neededBy} onChange={(e) => setNeededBy(e.target.value)} />
        </div>
        <Textarea label={t("procurement.requests.justification")} value={justification} onChange={(e) => setJustification(e.target.value)} rows={2} />
        {lines.map((line, index) => (
          <div key={line.key} className="border-ink-200/70 grid gap-3 rounded-xl border p-3 sm:grid-cols-[1fr_8rem_10rem_auto]">
            <ProductPicker label={`${t("procurement.common.product")} ${index + 1}`} value={line.product} onChange={(product) => update(line.key, { product, estimatedUnitPrice: product?.purchasePrice ?? line.estimatedUnitPrice })} required />
            <Input type="number" inputMode="decimal" min="0" step="0.001" label={t("procurement.common.quantity")} value={line.quantity} onChange={(e) => update(line.key, { quantity: e.target.value })} required />
            <Input type="number" inputMode="decimal" min="0" step="0.01" label={t("procurement.requests.estimatedUnitPrice")} value={line.estimatedUnitPrice} onChange={(e) => update(line.key, { estimatedUnitPrice: e.target.value })} />
            <div className="flex items-end pb-0.5"><IconButton label={t("common.delete")} icon={<Trash2 className="size-4" aria-hidden />} disabled={lines.length === 1} onClick={() => setLines((c) => c.filter((l) => l.key !== line.key))} /></div>
          </div>
        ))}
        <div><Button variant="secondary" size="sm" icon={<Plus className="size-4" aria-hidden />} onClick={() => setLines((c) => [...c, { key: lineKey++, product: null, quantity: "", estimatedUnitPrice: "" }])}>{t("procurement.common.addLine")}</Button></div>
        <Textarea label={t("procurement.common.notes")} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
        {error ? <ErrorNotice message={error} /> : null}
      </div>
    </Modal>
  );
}

function RequestDetailModal({ id, onClose, onEdit }: { id: string; onClose: () => void; onEdit: (row: PurchaseRequestRow) => void }) {
  const { t } = useTranslation();
  const { can, user } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<"reject" | "cancel" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const currency = user?.companyCurrency ?? "XAF";
  const request = useQuery({ queryKey: ["procurement", "request", id], queryFn: () => api<PurchaseRequestRow>(`/achats/demandes/${id}`) });
  const act = useMutation({
    mutationFn: ({ action, body }: { action: string; body?: unknown }) => api<PurchaseRequestRow>(`/achats/demandes/${id}/${action}`, { method: "POST", body }),
    onSuccess: (result, { action }) => {
      toast.success(t(`procurement.requests.done.${action}`, { number: result.number }));
      setDialog(null);
      void queryClient.invalidateQueries({ queryKey: ["procurement"] });
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const data = request.data;
  const run = (action: string, body?: unknown) => { setError(null); act.mutate({ action, body }); };
  const mine = data?.requestedById === user?.id;

  return (
    <Modal open title={data ? `${t("procurement.requests.one")} ${data.number}` : t("common.loading")} onClose={onClose} size="xl">
      {!data ? (
        <div className="flex justify-center py-10"><Spinner /></div>
      ) : (
        <div className="flex flex-col gap-5">
          <dl className="grid gap-4 sm:grid-cols-3 lg:grid-cols-4">
            <Detail label={t("common.status")}><StatusBadge status={data.status} /></Detail>
            <Detail label={t("procurement.requests.priority")}>{t(`procurement.priority.${data.priority}`)}</Detail>
            <Detail label={t("procurement.requests.requestedBy")}>{data.requestedByName ?? "—"}</Detail>
            <Detail label={t("procurement.requests.neededBy")}>{formatDate(data.neededBy)}</Detail>
            <Detail label={t("procurement.common.warehouse")}>{data.warehouse?.name ?? "—"}</Detail>
            <Detail label={t("procurement.requests.approvedBy")}>{data.approvedByName ? `${data.approvedByName} · ${formatDateTime(data.approvedAt)}` : "—"}</Detail>
            <Detail label={t("procurement.requests.estimatedTotal")}>{formatMoney(data.estimatedTotal, currency)}</Detail>
            <Detail label={t("procurement.common.createdAt")}>{formatDateTime(data.createdAt)}</Detail>
            <Detail label={t("procurement.requests.justification")} className="sm:col-span-3 lg:col-span-4"><span className="whitespace-pre-line">{data.justification ?? "—"}</span></Detail>
            {data.rejectedReason ? <Detail label={t("procurement.common.rejectedReason")} className="sm:col-span-3 lg:col-span-4"><span className="text-bad-700">{data.rejectedReason}</span></Detail> : null}
          </dl>
          <TableShell minWidth="36rem">
            <thead>
              <tr>
                <Th>{t("procurement.common.product")}</Th>
                <Th align="end">{t("procurement.common.quantity")}</Th>
                <Th align="end">{t("procurement.requests.estimatedUnitPrice")}</Th>
                <Th align="end">{t("procurement.common.total")}</Th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <Tr key={item.id}>
                  <Td><ProductCell product={item.product} /></Td>
                  <Td align="end" className="tabular">{formatQuantity(item.quantity)}</Td>
                  <Td align="end" className="tabular">{formatMoney(item.estimatedUnitPrice, currency)}</Td>
                  <Td align="end" className="tabular font-semibold">{formatMoney(item.estimatedTotal, currency)}</Td>
                </Tr>
              ))}
            </tbody>
          </TableShell>
          {data.quotations.length || data.orders.length ? (
            <div className="text-ink-600 flex flex-wrap gap-4 text-xs">
              {data.quotations.map((qq) => (
                <Link key={qq.id} to={`/approvisionnement/devis?id=${qq.id}`} className="hover:text-brand-700">{t("procurement.quotations.one")} {qq.number} · {qq.supplier.name} · {t(`status.${qq.status}`)}</Link>
              ))}
              {data.orders.map((o) => (
                <Link key={o.id} to={`/approvisionnement/commandes?id=${o.id}`} className="hover:text-brand-700">{t("procurement.orders.one")} {o.number} · {t(`status.${o.status}`)}</Link>
              ))}
            </div>
          ) : null}
          {error ? <ErrorNotice message={error} /> : null}
          <div className="flex flex-wrap justify-end gap-2">
            {data.status === "DRAFT" && can("purchase_requests.update") ? <Button variant="secondary" onClick={() => onEdit(data)}>{t("common.edit")}</Button> : null}
            {data.status === "DRAFT" && can("purchase_requests.update") ? <Button loading={act.isPending} onClick={() => run("soumettre")}>{t("procurement.requests.submit")}</Button> : null}
            {data.status === "SUBMITTED" && can("purchase_requests.approve") && !mine ? <Button loading={act.isPending} onClick={() => run("approuver")}>{t("procurement.common.approve")}</Button> : null}
            {data.status === "SUBMITTED" && can("purchase_requests.reject") ? <Button variant="danger" onClick={() => setDialog("reject")}>{t("procurement.common.reject")}</Button> : null}
            {["APPROVED", "QUOTED"].includes(data.status) && can("supplier_quotations.create") ? <Link to={`/approvisionnement/devis?requestId=${data.id}`}><Button variant="secondary">{t("procurement.requests.requestQuotes")}</Button></Link> : null}
            {["APPROVED", "QUOTED"].includes(data.status) && can("purchase_orders.create") ? <Link to={`/approvisionnement/commandes?requestId=${data.id}`}><Button variant="secondary">{t("procurement.requests.createOrder")}</Button></Link> : null}
            {["DRAFT", "SUBMITTED", "APPROVED", "QUOTED"].includes(data.status) && can("purchase_requests.cancel") ? <Button variant="ghost" onClick={() => setDialog("cancel")}>{t("procurement.common.cancelDoc")}</Button> : null}
          </div>
        </div>
      )}
      {dialog ? <ReasonDialog title={dialog === "reject" ? t("procurement.common.rejectTitle") : t("procurement.common.cancelTitle")} confirmLabel={dialog === "reject" ? t("procurement.common.reject") : t("procurement.common.cancelDoc")} loading={act.isPending} error={error} onClose={() => setDialog(null)} onConfirm={(reason) => run(dialog === "reject" ? "rejeter" : "annuler", { reason })} /> : null}
    </Modal>
  );
}
