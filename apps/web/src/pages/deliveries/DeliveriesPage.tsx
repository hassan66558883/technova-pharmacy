import { DELIVERY_STATUSES } from "@medpharma/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Truck } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { WarehousePicker } from "@/components/pickers/WarehousePicker";
import { StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { TableSkeleton } from "@/components/ui/Cards";
import { Input, Select, Textarea } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { PageHeader } from "@/components/ui/PageHeader";
import { ErrorNotice, Spinner } from "@/components/ui/Spinner";
import { EmptyState, Pagination, TableShell, Td, Th, Toolbar, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { useListQuery } from "@/hooks/useListQuery";
import { api, apiList, ApiError } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import type { CustomerAddress } from "@/pages/customers/types";
import { SearchBox } from "@/pages/stock/shared";
import { formatDate, formatMoney, formatQuantity } from "@/utils/format";
import { useDrivers, type DeliveryRow, type OrderOption } from "./types";

/** Bons de livraison (§21) : la liste, ses filtres, et la création depuis une commande réservée. */
export function DeliveriesPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const navigate = useNavigate();
  const list = useListQuery();
  const [creating, setCreating] = useState(false);
  const drivers = useDrivers(can("deliveries.create"));

  const deliveries = useQuery({
    queryKey: ["deliveries", "list", list.page, list.pageSize, list.q, list.filters],
    queryFn: () => apiList<DeliveryRow>("/livraisons", { query: { page: list.page, pageSize: list.pageSize, q: list.q, ...list.filters } }),
  });
  const rows = deliveries.data?.data ?? [];

  return (
    <>
      <PageHeader
        title={t("deliveries.list.title")}
        subtitle={t("deliveries.list.subtitle")}
        actions={can("deliveries.create") ? <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setCreating(true)}>{t("deliveries.list.new")}</Button> : null}
      />
      <Toolbar>
        <SearchBox value={list.search} onChange={list.setSearch} placeholder={t("deliveries.list.searchPlaceholder")} />
        <Select label={t("common.status")} value={list.filters.status ?? ""} onChange={(e) => list.setFilter("status", e.target.value)} wrapperClassName="w-44">
          <option value="">{t("common.all")}</option>
          {DELIVERY_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`status.${s}`)}
            </option>
          ))}
        </Select>
        {can("deliveries.create") ? (
          <Select label={t("deliveries.common.driver")} value={list.filters.driverId ?? ""} onChange={(e) => list.setFilter("driverId", e.target.value)} wrapperClassName="w-48">
            <option value="">{t("common.all")}</option>
            {(drivers.data?.data ?? []).map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
        ) : null}
        <WarehousePicker label={t("deliveries.common.warehouse")} value={list.filters.warehouseId ?? ""} onChange={(id) => list.setFilter("warehouseId", id)} allowAll wrapperClassName="w-52" />
        <Input type="date" label={t("common.from")} value={list.filters.from ?? ""} onChange={(e) => list.setFilter("from", e.target.value)} wrapperClassName="w-40" />
        <Input type="date" label={t("common.to")} value={list.filters.to ?? ""} onChange={(e) => list.setFilter("to", e.target.value)} wrapperClassName="w-40" />
      </Toolbar>

      {deliveries.isLoading ? (
        <TableSkeleton columns={7} />
      ) : deliveries.error ? (
        <ErrorNotice message={apiErrorMessage(deliveries.error, t)} />
      ) : rows.length === 0 ? (
        <div className="card">
          <EmptyState icon={<Truck className="size-6" aria-hidden />} title={t("deliveries.list.empty")} description={t("deliveries.list.emptyHint")} action={can("deliveries.create") ? <Button onClick={() => setCreating(true)}>{t("deliveries.list.new")}</Button> : undefined} />
        </div>
      ) : (
        <TableShell minWidth="64rem">
          <thead>
            <tr>
              <Th>{t("deliveries.common.number")}</Th>
              <Th>{t("deliveries.common.order")}</Th>
              <Th>{t("deliveries.common.customer")}</Th>
              <Th>{t("deliveries.common.warehouse")}</Th>
              <Th>{t("deliveries.common.driver")}</Th>
              <Th align="end">{t("deliveries.common.lines")}</Th>
              <Th>{t("common.status")}</Th>
              <Th>{t("deliveries.common.plannedAt")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Tr key={row.id} onClick={() => navigate(`/livraisons/${row.id}`)}>
                <Td className="text-ink-900 font-semibold">{row.number}</Td>
                <Td className="text-xs">{row.salesOrder.number}</Td>
                <Td>{row.customer.name}</Td>
                <Td>{row.warehouse.name}</Td>
                <Td>{row.driver?.name ?? "—"}</Td>
                <Td align="end" className="tabular">{row.items.length}</Td>
                <Td>
                  <StatusBadge status={row.status} />
                </Td>
                <Td className="tabular text-xs">{row.plannedAt ? formatDate(row.plannedAt) : "—"}</Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {deliveries.data ? <Pagination {...deliveries.data.meta} onPageChange={list.setPage} /> : null}
      {creating ? <CreateDeliveryModal onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); navigate(`/livraisons/${id}`); }} /> : null}
    </>
  );
}

/**
 * Création depuis une commande réservée. La liste des commandes vient du
 * module ventes (`GET /ventes/commandes?status=RESERVED`) ; si elle est
 * indisponible ou vide, l'identifiant de la commande peut être saisi.
 */
function CreateDeliveryModal({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [term, setTerm] = useState("");
  const [order, setOrder] = useState<OrderOption | null>(null);
  const [manualId, setManualId] = useState("");
  const [addressId, setAddressId] = useState("");
  const [plannedAt, setPlannedAt] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const currency = user?.companyCurrency ?? "XAF";

  const orders = useQuery({
    queryKey: ["sales", "orders", "reserved", term],
    queryFn: async () => {
      try {
        const payload = await apiList<OrderOption>("/ventes/commandes", { query: { status: "RESERVED", q: term.trim() || undefined, pageSize: 20 } });
        return { available: true, rows: Array.isArray(payload.data) ? payload.data : [] };
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) return { available: false, rows: [] as OrderOption[] };
        throw err;
      }
    },
  });
  const customerId = order?.customerId ?? order?.customer.id ?? null;
  const addresses = useQuery({
    queryKey: ["customers", customerId, "addresses"],
    queryFn: () => api<CustomerAddress[]>(`/clients/${customerId}/adresses`),
    enabled: Boolean(customerId),
  });

  const create = useMutation({
    mutationFn: (orderId: string) => api<DeliveryRow>(`/livraisons/depuis-commande/${orderId}`, { method: "POST", body: { deliveryAddressId: addressId || null, plannedAt: plannedAt || null, notes: notes.trim() || null } }),
    onSuccess: (created) => {
      toast.success(t("deliveries.create.created", { number: created.number }));
      void queryClient.invalidateQueries({ queryKey: ["deliveries"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      onCreated(created.id);
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });

  const orderId = order?.id ?? manualId.trim();
  const listUnavailable = orders.data && !orders.data.available;
  return (
    <Modal
      open
      title={t("deliveries.create.title")}
      description={t("deliveries.create.subtitle")}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button loading={create.isPending} disabled={!orderId} onClick={() => { setError(null); create.mutate(orderId); }}>
            {t("deliveries.create.submit")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {order ? (
          <div className="border-brand-100 bg-brand-50 flex items-center justify-between gap-3 rounded-xl border px-4 py-3">
            <div>
              <p className="text-ink-900 text-sm font-semibold">{order.number}</p>
              <p className="text-ink-600 text-xs">
                {order.customer.name}
                {order.total ? ` · ${formatMoney(order.total, currency)}` : ""}
              </p>
            </div>
            <Button variant="secondary" size="sm" onClick={() => { setOrder(null); setAddressId(""); }}>{t("common.edit")}</Button>
          </div>
        ) : (
          <>
            <Input label={t("deliveries.create.searchOrder")} value={term} onChange={(e) => setTerm(e.target.value)} placeholder={t("deliveries.create.searchOrderPlaceholder")} />
            {orders.isLoading ? (
              <div className="flex justify-center py-4">
                <Spinner />
              </div>
            ) : orders.error ? (
              <ErrorNotice message={apiErrorMessage(orders.error, t)} />
            ) : listUnavailable ? (
              <p className="text-ink-500 text-sm">{t("deliveries.create.ordersUnavailable")}</p>
            ) : orders.data?.rows.length === 0 ? (
              <p className="text-ink-500 text-sm">{t("deliveries.create.noOrders")}</p>
            ) : (
              <ul className="border-ink-200/70 divide-ink-100 max-h-64 divide-y overflow-y-auto rounded-xl border">
                {orders.data?.rows.map((row) => (
                  <li key={row.id}>
                    <button type="button" onClick={() => setOrder(row)} className="hover:bg-brand-50 flex w-full items-center justify-between gap-3 px-4 py-2.5 text-start">
                      <span>
                        <span className="text-ink-900 block text-sm font-semibold">{row.number}</span>
                        <span className="text-ink-500 block text-xs">{row.customer.name}</span>
                      </span>
                      <span className="flex items-center gap-2">
                        {row.total ? <span className="tabular text-ink-700 text-xs">{formatMoney(row.total, currency)}</span> : null}
                        <StatusBadge status={row.status} />
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {listUnavailable || orders.data?.rows.length === 0 ? <Input label={t("deliveries.create.orderId")} value={manualId} onChange={(e) => setManualId(e.target.value)} hint={t("deliveries.create.orderIdHint")} /> : null}
          </>
        )}
        {customerId && (addresses.data?.length ?? 0) > 0 ? (
          <Select label={t("deliveries.common.address")} value={addressId} onChange={(e) => setAddressId(e.target.value)}>
            <option value="">{t("deliveries.create.defaultAddress")}</option>
            {addresses.data?.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label} — {a.address}
                {a.city ? `, ${a.city}` : ""}
              </option>
            ))}
          </Select>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Input type="date" label={t("deliveries.common.plannedAt")} value={plannedAt} onChange={(e) => setPlannedAt(e.target.value)} />
        </div>
        <Textarea label={t("deliveries.common.notes")} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
        <p className="text-ink-500 text-xs">{t("deliveries.create.partialHint")}</p>
        {error ? <ErrorNotice message={error} /> : null}
      </div>
    </Modal>
  );
}

/** Quantité totale et nombre de lignes, pour les cartes et résumés. */
export function deliverySummary(row: DeliveryRow, t: (key: string, options?: Record<string, unknown>) => string): string {
  return t("deliveries.common.summary", { lines: row.items.length, quantity: formatQuantity(row.totalQuantity) });
}
