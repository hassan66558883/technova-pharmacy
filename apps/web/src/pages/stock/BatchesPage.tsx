import { BATCH_STATUSES } from "@medpharma/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { WarehousePicker } from "@/components/pickers/WarehousePicker";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Detail, TableSkeleton } from "@/components/ui/Cards";
import { Checkbox, Select, Textarea } from "@/components/ui/Field";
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
import { movementTone } from "./StockMovementsPage";
import { BATCH_TRANSITIONS, DaysLeftBadge, permissionsForTransition, REASON_REQUIRED_STATUSES, SearchBox, SignedQuantity, useDetailParam, type BatchRow } from "./shared";

/** Les lots (§10) : liste filtrable, fiche avec historique, transitions de statut motivées. */
export function BatchesPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const list = useListQuery();
  const [selected, setSelected] = useDetailParam();
  const currency = user?.companyCurrency ?? "XAF";

  const batches = useQuery({
    queryKey: ["stock", "batches", list.page, list.pageSize, list.q, list.filters],
    queryFn: () =>
      apiList<BatchRow>("/stocks/lots", {
        query: { page: list.page, pageSize: list.pageSize, q: list.q, warehouseId: list.filters.warehouseId, status: list.filters.status, inStockOnly: list.filters.inStockOnly === "1" ? true : undefined, productId: list.filters.productId },
      }),
  });
  const rows = batches.data?.data ?? [];

  return (
    <>
      <PageHeader title={t("stock.batches.title")} subtitle={t("stock.batches.subtitle")} />
      <Toolbar>
        <SearchBox value={list.search} onChange={list.setSearch} placeholder={t("stock.batches.searchPlaceholder")} />
        <WarehousePicker label={t("stock.common.warehouse")} value={list.filters.warehouseId ?? ""} onChange={(id) => list.setFilter("warehouseId", id)} allowAll wrapperClassName="w-56" />
        <Select label={t("common.status")} value={list.filters.status ?? ""} onChange={(e) => list.setFilter("status", e.target.value)} wrapperClassName="w-48">
          <option value="">{t("common.all")}</option>
          {BATCH_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`status.${s}`)}
            </option>
          ))}
        </Select>
        <div className="pb-2">
          <Checkbox label={t("stock.batches.inStockOnly")} checked={list.filters.inStockOnly === "1"} onChange={(e) => list.setFilter("inStockOnly", e.target.checked ? "1" : null)} />
        </div>
      </Toolbar>

      {batches.isLoading ? (
        <TableSkeleton columns={7} />
      ) : rows.length === 0 ? (
        <div className="card">
          <EmptyState title={t("stock.batches.empty")} description={t("stock.batches.emptyHint")} />
        </div>
      ) : (
        <TableShell minWidth="64rem">
          <thead>
            <tr>
              <Th>{t("stock.common.batch")}</Th>
              <Th>{t("stock.common.product")}</Th>
              <Th>{t("stock.common.expiresAt")}</Th>
              <Th>{t("common.status")}</Th>
              <Th align="end">{t("stock.levels.onHand")}</Th>
              <Th align="end">{t("stock.common.value")}</Th>
              <Th>{t("stock.batches.supplier")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Tr key={row.id} onClick={() => setSelected(row.id)}>
                <Td className="text-ink-900 font-semibold">{row.batchNumber}</Td>
                <Td>
                  <p className="text-ink-900 font-semibold">{row.product.name}</p>
                  <p className="text-ink-500 text-xs">{row.product.code}</p>
                </Td>
                <Td>
                  <span className="tabular me-2">{formatDate(row.expiresAt)}</span>
                  <DaysLeftBadge days={row.daysLeft} />
                </Td>
                <Td>
                  <StatusBadge status={row.status} />
                </Td>
                <Td align="end" className="tabular font-semibold">
                  {formatQuantity(row.quantityOnHand)} {row.product.unitSymbol ?? ""}
                </Td>
                <Td align="end" className="tabular">{formatMoney(row.value, currency)}</Td>
                <Td className="text-xs">{row.supplier?.name ?? "—"}</Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {batches.data ? <Pagination {...batches.data.meta} onPageChange={list.setPage} /> : null}
      {selected ? <BatchDetailModal id={selected} onClose={() => setSelected(null)} /> : null}
    </>
  );
}

function BatchDetailModal({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { can, user } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [target, setTarget] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const currency = user?.companyCurrency ?? "XAF";

  const batch = useQuery({ queryKey: ["stock", "batch", id], queryFn: () => api<BatchRow>(`/stocks/lots/${id}`) });
  const change = useMutation({
    mutationFn: (body: { status: string; reason?: string; notes?: string | null }) => api<BatchRow>(`/stocks/lots/${id}/statut`, { method: "POST", body }),
    onSuccess: (updated) => {
      toast.success(t("stock.batches.statusUpdated", { batch: updated.batchNumber, status: t(`status.${updated.status}`) }));
      setTarget(null);
      setReason("");
      setNotes("");
      void queryClient.invalidateQueries({ queryKey: ["stock"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });

  const data = batch.data;
  const transitions = data ? (BATCH_TRANSITIONS[data.status] ?? []).filter((to) => permissionsForTransition(data.status, to).some((p) => can(p))) : [];

  return (
    <Modal open title={data ? `${t("stock.common.batch")} ${data.batchNumber}` : t("common.loading")} description={data ? `${data.product.code} — ${data.product.name}` : undefined} onClose={onClose} size="xl">
      {!data ? (
        <div className="flex justify-center py-10">
          <Spinner />
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          <dl className="grid gap-4 sm:grid-cols-3 lg:grid-cols-4">
            <Detail label={t("common.status")}>
              <StatusBadge status={data.status} />
            </Detail>
            <Detail label={t("stock.common.expiresAt")}>
              <span className="tabular me-2">{formatDate(data.expiresAt)}</span>
              <DaysLeftBadge days={data.daysLeft} />
            </Detail>
            <Detail label={t("stock.common.manufacturedAt")}>{data.manufacturedAt ? formatDate(data.manufacturedAt) : "—"}</Detail>
            <Detail label={t("stock.batches.received")}>{formatDateTime(data.receivedAt)}</Detail>
            <Detail label={t("stock.levels.onHand")}>
              <span className="tabular font-semibold">{formatQuantity(data.quantityOnHand)}</span> {data.product.unitSymbol ?? ""}
              {Number(data.quantityReserved) > 0 ? <span className="text-ink-500 ms-2 text-xs">{t("stock.levels.reserved")} {formatQuantity(data.quantityReserved)}</span> : null}
            </Detail>
            <Detail label={t("stock.batches.receivedQuantity")}>{formatQuantity(data.receivedQuantity)}</Detail>
            <Detail label={t("stock.common.unitCost")}>{formatMoney(data.unitCost, currency)}</Detail>
            <Detail label={t("stock.common.value")}>{formatMoney(data.value, currency)}</Detail>
            <Detail label={t("stock.batches.supplier")}>{data.supplier?.name ?? "—"}</Detail>
            <Detail label={t("stock.batches.manufacturer")}>{data.manufacturer?.name ?? "—"}</Detail>
            <Detail label={t("stock.batches.statusReason")}>{data.statusReason ?? "—"}</Detail>
            <Detail label={t("stock.batches.qualityNotes")}>{data.qualityNotes ?? "—"}</Detail>
          </dl>

          {transitions.length > 0 ? (
            <div className="border-ink-200/70 rounded-xl border p-4">
              <p className="text-ink-500 mb-2 text-[11px] font-bold tracking-wider uppercase">{t("stock.batches.actions")}</p>
              <div className="flex flex-wrap gap-2">
                {transitions.map((to) => (
                  <Button key={to} variant={["BLOCKED", "RECALLED", "DESTROYED"].includes(to) ? "danger" : to === "RELEASED" ? "primary" : "secondary"} size="sm" onClick={() => { setTarget(to); setError(null); }}>
                    {t("stock.batches.changeStatus", { status: t(`status.${to}`) })}
                  </Button>
                ))}
              </div>
              {target ? (
                <div className="mt-4 flex flex-col gap-3">
                  <p className="text-ink-700 text-sm">{t("stock.batches.confirmStatus", { status: t(`status.${target}`) })}</p>
                  <Textarea label={t("stock.batches.reason")} value={reason} onChange={(e) => setReason(e.target.value)} rows={2} required={REASON_REQUIRED_STATUSES.has(target)} hint={REASON_REQUIRED_STATUSES.has(target) ? t("stock.batches.reasonRequired") : undefined} />
                  <Textarea label={t("stock.batches.qualityNotes")} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
                  {error ? <ErrorNotice message={error} /> : null}
                  <div className="flex justify-end gap-2">
                    <Button variant="secondary" size="sm" onClick={() => setTarget(null)}>{t("common.cancel")}</Button>
                    <Button size="sm" loading={change.isPending} disabled={REASON_REQUIRED_STATUSES.has(target) && reason.trim().length < 3} onClick={() => change.mutate({ status: target, reason: reason.trim() || undefined, notes: notes.trim() || null })}>
                      {t("common.confirm")}
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          <section>
            <h3 className="text-ink-500 mb-2 text-[11px] font-bold tracking-wider uppercase">{t("stock.batches.levels")}</h3>
            {data.levels.length === 0 ? (
              <p className="text-ink-500 text-sm">{t("stock.batches.noStock")}</p>
            ) : (
              <TableShell minWidth="30rem">
                <thead>
                  <tr>
                    <Th>{t("stock.common.warehouse")}</Th>
                    <Th>{t("stock.common.location")}</Th>
                    <Th align="end">{t("stock.levels.onHand")}</Th>
                    <Th align="end">{t("stock.levels.reserved")}</Th>
                  </tr>
                </thead>
                <tbody>
                  {data.levels.map((level) => (
                    <Tr key={`${level.warehouseId}-${level.locationId ?? ""}`}>
                      <Td>{level.warehouseName}</Td>
                      <Td>{level.locationCode ?? "—"}</Td>
                      <Td align="end" className="tabular font-semibold">{formatQuantity(level.quantityOnHand)}</Td>
                      <Td align="end" className="tabular">{formatQuantity(level.quantityReserved)}</Td>
                    </Tr>
                  ))}
                </tbody>
              </TableShell>
            )}
          </section>

          <section>
            <h3 className="text-ink-500 mb-2 text-[11px] font-bold tracking-wider uppercase">{t("stock.batches.movements")}</h3>
            {!data.movements?.length ? (
              <p className="text-ink-500 text-sm">{t("stock.movements.empty")}</p>
            ) : (
              <TableShell minWidth="40rem">
                <thead>
                  <tr>
                    <Th>{t("common.date")}</Th>
                    <Th>{t("stock.movements.type")}</Th>
                    <Th>{t("stock.common.warehouse")}</Th>
                    <Th align="end">{t("stock.common.quantity")}</Th>
                    <Th align="end">{t("stock.movements.balanceAfter")}</Th>
                    <Th>{t("stock.movements.reference")}</Th>
                  </tr>
                </thead>
                <tbody>
                  {data.movements.map((m) => (
                    <Tr key={m.id}>
                      <Td className="tabular text-xs whitespace-nowrap">{formatDateTime(m.createdAt)}</Td>
                      <Td>
                        <Badge tone={movementTone(m.transactionType, m.quantity)}>{t(`stock.movementTypes.${m.transactionType}`)}</Badge>
                      </Td>
                      <Td>{m.warehouse.name}</Td>
                      <Td align="end">
                        <SignedQuantity value={m.quantity} />
                      </Td>
                      <Td align="end" className="tabular">{m.balanceAfter ? formatQuantity(m.balanceAfter) : "—"}</Td>
                      <Td className="text-xs">{m.referenceNumber ?? m.reason ?? "—"}</Td>
                    </Tr>
                  ))}
                </tbody>
              </TableShell>
            )}
          </section>
        </div>
      )}
    </Modal>
  );
}
