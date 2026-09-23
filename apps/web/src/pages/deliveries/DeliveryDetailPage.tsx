import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Printer } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router-dom";
import { StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Detail, SectionCard } from "@/components/ui/Cards";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { PageHeader } from "@/components/ui/PageHeader";
import { ErrorNotice, PageLoader } from "@/components/ui/Spinner";
import { TableShell, Td, Th, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatDateTime, formatQuantity } from "@/utils/format";
import { DeliveryPaper, type PaperKind } from "./DeliveryPrint";
import { PodModal } from "./PodModal";
import { addressLines, mapsUrl, OUT_STATUSES, useDrivers, useVehicles, type DeliveryRow } from "./types";

type Mode = "none" | "assign" | "prepare" | "fail" | "return" | "cancel" | "pod";

/** La fiche d'un bon de livraison : lignes, affectation, préparation, expédition, preuve, échec, impressions. */
export function DeliveryDetailPage() {
  const { id = "" } = useParams();
  const { t } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<Mode>("none");
  const [paper, setPaper] = useState<PaperKind | null>(null);
  const [error, setError] = useState<string | null>(null);

  const delivery = useQuery({ queryKey: ["deliveries", id], queryFn: () => api<DeliveryRow>(`/livraisons/${id}`), enabled: Boolean(id) });
  const act = useMutation({
    mutationFn: ({ action, body }: { action: string; body?: unknown }) => api<DeliveryRow>(`/livraisons/${id}/${action}`, { method: "POST", body }),
    onSuccess: (_result, { action }) => {
      toast.success(t(`deliveries.done.${action}`));
      setMode("none");
      void queryClient.invalidateQueries({ queryKey: ["deliveries"] });
      void queryClient.invalidateQueries({ queryKey: ["stock"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const run = (action: string, body?: unknown) => {
    setError(null);
    act.mutate({ action, body });
  };

  if (delivery.isLoading) return <PageLoader />;
  if (delivery.error || !delivery.data) return <ErrorNotice message={apiErrorMessage(delivery.error, t)} />;
  const data = delivery.data;
  const update = can("deliveries.update");
  const out = OUT_STATUSES.includes(data.status);
  const maps = mapsUrl(data.address);

  if (paper) {
    return (
      <>
        <PageHeader title={data.number} trail={data.number} breadcrumbs />
        <DeliveryPaper id={id} kind={paper} onClose={() => setPaper(null)} />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={data.number}
        subtitle={`${data.customer.name} · ${data.salesOrder.number}`}
        trail={data.number}
        actions={
          <>
            <StatusBadge status={data.status} />
            {can("deliveries.print") ? (
              <>
                <Button variant="secondary" size="sm" icon={<Printer className="size-4" aria-hidden />} onClick={() => setPaper("picking-list")}>{t("deliveries.print.picking-list")}</Button>
                <Button variant="secondary" size="sm" icon={<Printer className="size-4" aria-hidden />} onClick={() => setPaper("packing-list")}>{t("deliveries.print.packing-list")}</Button>
                <Button variant="secondary" size="sm" icon={<Printer className="size-4" aria-hidden />} onClick={() => setPaper("delivery-note")}>{t("deliveries.print.delivery-note")}</Button>
              </>
            ) : null}
          </>
        }
      />

      <div className="grid gap-5 lg:grid-cols-3">
        <SectionCard title={t("deliveries.detail.recipient")} className="lg:col-span-1">
          <dl className="grid gap-4 p-5">
            <Detail label={t("deliveries.common.customer")}>
              <Link to={`/clients/${data.customer.id}`} className="text-brand-700 font-semibold hover:underline">{data.customer.name}</Link>
              <span className="text-ink-500 block text-xs">{data.customer.code}</span>
            </Detail>
            <Detail label={t("deliveries.common.address")}>
              {data.address?.label ? <span className="text-ink-500 block text-xs">{data.address.label}</span> : null}
              {addressLines(data.address).map((line) => (
                <span key={line} className="block">{line}</span>
              ))}
              {data.address?.contactName ? <span className="text-ink-500 block text-xs">{data.address.contactName}</span> : null}
              {data.address?.phone ? <a href={`tel:${data.address.phone}`} className="text-brand-700 block text-xs hover:underline">{data.address.phone}</a> : null}
              {maps ? (
                <a href={maps} target="_blank" rel="noreferrer" className="text-brand-700 mt-1 inline-flex items-center gap-1 text-xs font-medium hover:underline">
                  <ExternalLink className="size-3.5" aria-hidden />
                  {t("deliveries.common.itinerary")}
                </a>
              ) : null}
            </Detail>
            <Detail label={t("deliveries.common.warehouse")}>{data.warehouse.name}</Detail>
            <Detail label={t("deliveries.common.notes")}>
              <span className="whitespace-pre-line">{data.notes ?? "—"}</span>
            </Detail>
          </dl>
        </SectionCard>

        <SectionCard title={t("deliveries.detail.logistics")} actions={update && ["PREPARING", "READY"].includes(data.status) ? <Button variant="secondary" size="sm" onClick={() => setMode("assign")}>{t("deliveries.actions.assign")}</Button> : null} className="lg:col-span-1">
          <dl className="grid gap-4 p-5 sm:grid-cols-2">
            <Detail label={t("deliveries.common.driver")}>
              {data.driver ? (
                <>
                  {data.driver.name}
                  {data.driver.phone ? <a href={`tel:${data.driver.phone}`} className="text-brand-700 block text-xs hover:underline">{data.driver.phone}</a> : null}
                </>
              ) : (
                "—"
              )}
            </Detail>
            <Detail label={t("deliveries.common.vehicle")}>{data.vehicle ? `${data.vehicle.plateNumber}${data.vehicle.model ? ` · ${data.vehicle.model}` : ""}` : "—"}</Detail>
            <Detail label={t("deliveries.common.route")}>{data.routeName ? `${data.routeName}${data.routeOrder != null ? ` · ${data.routeOrder}` : ""}` : "—"}</Detail>
            <Detail label={t("deliveries.common.plannedAt")}>{data.plannedAt ? formatDate(data.plannedAt) : "—"}</Detail>
            <Detail label={t("deliveries.common.packages")}>{data.packages ?? "—"}</Detail>
            <Detail label={t("deliveries.detail.preparedAt")}>{data.preparedAt ? formatDateTime(data.preparedAt) : "—"}</Detail>
            <Detail label={t("deliveries.detail.shippedAt")}>{data.shippedAt ? formatDateTime(data.shippedAt) : "—"}</Detail>
            <Detail label={t("deliveries.detail.deliveredAt")}>{data.deliveredAt ? formatDateTime(data.deliveredAt) : "—"}</Detail>
            {data.failedReason ? <Detail label={t("deliveries.detail.failedReason")} className="sm:col-span-2"><span className="text-bad-700">{data.failedReason}</span></Detail> : null}
            {data.cancelReason ? <Detail label={t("deliveries.detail.cancelReason")} className="sm:col-span-2">{data.cancelReason}</Detail> : null}
          </dl>
        </SectionCard>

        <SectionCard title={t("deliveries.detail.pod")} className="lg:col-span-1">
          {data.pod ? (
            <dl className="grid gap-4 p-5">
              <Detail label={t("deliveries.pod.recipient")}>{data.pod.recipientName}</Detail>
              <Detail label={t("deliveries.detail.podAt")}>{formatDateTime(data.pod.at)}</Detail>
              {data.pod.comment ? <Detail label={t("deliveries.pod.comment")}>{data.pod.comment}</Detail> : null}
              {data.pod.latitude && data.pod.longitude ? (
                <Detail label={t("deliveries.pod.position")}>
                  <a href={`https://www.google.com/maps/search/?api=1&query=${data.pod.latitude},${data.pod.longitude}`} target="_blank" rel="noreferrer" className="text-brand-700 tabular hover:underline">
                    {data.pod.latitude}, {data.pod.longitude}
                  </a>
                </Detail>
              ) : null}
              <div className="grid grid-cols-2 gap-3">
                {data.pod.signatureUrl ? (
                  <figure>
                    <img src={data.pod.signatureUrl} alt={t("deliveries.pod.signature")} className="border-ink-200 h-24 w-full rounded-lg border bg-white object-contain" />
                    <figcaption className="text-ink-500 mt-1 text-xs">{t("deliveries.pod.signature")}</figcaption>
                  </figure>
                ) : null}
                {data.pod.photoUrl ? (
                  <figure>
                    <a href={data.pod.photoUrl} target="_blank" rel="noreferrer">
                      <img src={data.pod.photoUrl} alt={t("deliveries.pod.photo")} className="border-ink-200 h-24 w-full rounded-lg border object-cover" />
                    </a>
                    <figcaption className="text-ink-500 mt-1 text-xs">{t("deliveries.pod.photo")}</figcaption>
                  </figure>
                ) : null}
              </div>
            </dl>
          ) : (
            <p className="text-ink-500 p-5 text-sm">{t("deliveries.detail.noPod")}</p>
          )}
        </SectionCard>
      </div>

      <SectionCard title={t("deliveries.detail.lines", { count: data.items.length })} className="mt-5">
        <TableShell minWidth="48rem">
          <thead>
            <tr>
              <Th>{t("deliveries.common.product")}</Th>
              <Th>{t("deliveries.common.batch")}</Th>
              <Th>{t("deliveries.common.expiresAt")}</Th>
              <Th>{t("deliveries.common.location")}</Th>
              <Th align="end">{t("deliveries.common.quantity")}</Th>
              <Th align="end">{t("deliveries.detail.picked")}</Th>
              <Th align="end">{t("deliveries.detail.delivered")}</Th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((item) => (
              <Tr key={item.id}>
                <Td>
                  <p className="text-ink-900 font-semibold">{item.productName}</p>
                  <p className="text-ink-500 text-xs">{item.productCode}</p>
                </Td>
                <Td className="font-mono text-xs">
                  {item.batchNumber}
                  {item.batchStatus !== "RELEASED" ? <StatusBadge status={item.batchStatus} /> : null}
                </Td>
                <Td className="tabular text-xs">{formatDate(item.batchExpiresAt)}</Td>
                <Td className="font-mono text-xs">{item.locationCode ?? "—"}</Td>
                <Td align="end" className="tabular font-semibold">{formatQuantity(item.quantity)}{item.unitSymbol ? ` ${item.unitSymbol}` : ""}</Td>
                <Td align="end" className="tabular">{data.status === "PREPARING" ? "—" : formatQuantity(item.pickedQuantity)}</Td>
                <Td align="end" className="tabular">
                  {["DELIVERED", "PARTIALLY_DELIVERED"].includes(data.status) ? (
                    <span className={Number(item.deliveredQuantity) < Number(item.quantity) ? "text-bad-700 font-semibold" : ""}>{formatQuantity(item.deliveredQuantity)}</span>
                  ) : (
                    "—"
                  )}
                </Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      </SectionCard>

      {error ? <div className="mt-4"><ErrorNotice message={error} /></div> : null}

      <div className="mt-5 flex flex-wrap justify-end gap-2">
        {update && data.status === "PREPARING" ? <Button onClick={() => setMode("prepare")}>{t("deliveries.actions.prepare")}</Button> : null}
        {update && data.status === "READY" ? <Button loading={act.isPending} onClick={() => run("expedier")}>{t("deliveries.actions.ship")}</Button> : null}
        {update && data.status === "SHIPPED" ? <Button variant="secondary" loading={act.isPending} onClick={() => run("en-transit")}>{t("deliveries.actions.inTransit")}</Button> : null}
        {out ? <Button onClick={() => setMode("pod")}>{t("deliveries.actions.deliver")}</Button> : null}
        {update && out ? <Button variant="danger" onClick={() => setMode("fail")}>{t("deliveries.actions.fail")}</Button> : null}
        {update && (out || ["DELIVERED", "PARTIALLY_DELIVERED"].includes(data.status)) ? <Button variant="secondary" onClick={() => setMode("return")}>{t("deliveries.actions.return")}</Button> : null}
        {can("deliveries.cancel") && ["PREPARING", "READY"].includes(data.status) ? <Button variant="danger" onClick={() => setMode("cancel")}>{t("deliveries.actions.cancel")}</Button> : null}
      </div>

      {mode === "assign" ? <AssignModal delivery={data} loading={act.isPending} error={error} onClose={() => setMode("none")} onSubmit={(body) => run("affecter", body)} /> : null}
      {mode === "prepare" ? <PrepareModal delivery={data} loading={act.isPending} error={error} onClose={() => setMode("none")} onSubmit={(body) => run("preparer", body)} /> : null}
      {mode === "fail" || mode === "return" || mode === "cancel" ? (
        <ReasonModal
          kind={mode}
          loading={act.isPending}
          error={error}
          onClose={() => setMode("none")}
          onSubmit={(reason, restock) => run(mode === "fail" ? "echec" : mode === "return" ? "retourner" : "annuler", mode === "cancel" ? { reason } : { reason, restock })}
        />
      ) : null}
      {mode === "pod" ? <PodModal delivery={data} onClose={() => setMode("none")} onDone={() => setMode("none")} /> : null}
    </>
  );
}

function AssignModal({ delivery, loading, error, onClose, onSubmit }: { delivery: DeliveryRow; loading: boolean; error: string | null; onClose: () => void; onSubmit: (body: unknown) => void }) {
  const { t } = useTranslation();
  const drivers = useDrivers();
  const vehicles = useVehicles();
  const [driverId, setDriverId] = useState(delivery.driver?.id ?? "");
  const [vehicleId, setVehicleId] = useState(delivery.vehicle?.id ?? "");
  const [routeName, setRouteName] = useState(delivery.routeName ?? "");
  const [routeOrder, setRouteOrder] = useState(delivery.routeOrder?.toString() ?? "");
  const [plannedAt, setPlannedAt] = useState(delivery.plannedAt ?? "");
  return (
    <Modal
      open
      title={t("deliveries.assign.title")}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button loading={loading} onClick={() => onSubmit({ driverId: driverId || null, vehicleId: vehicleId || null, routeName: routeName.trim() || null, routeOrder: routeOrder === "" ? null : Number(routeOrder), plannedAt: plannedAt || null })}>
            {t("deliveries.assign.submit")}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Select label={t("deliveries.common.driver")} value={driverId} onChange={(e) => setDriverId(e.target.value)}>
          <option value="">{t("deliveries.assign.noDriver")}</option>
          {(drivers.data?.data ?? []).map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </Select>
        <Select label={t("deliveries.common.vehicle")} value={vehicleId} onChange={(e) => setVehicleId(e.target.value)}>
          <option value="">{t("deliveries.assign.noVehicle")}</option>
          {(vehicles.data?.data ?? []).map((v) => (
            <option key={v.id} value={v.id}>
              {v.plateNumber}
              {v.model ? ` · ${v.model}` : ""}
              {v.refrigerated ? ` · ${t("deliveries.vehicles.refrigerated")}` : ""}
            </option>
          ))}
        </Select>
        <Input label={t("deliveries.common.route")} value={routeName} onChange={(e) => setRouteName(e.target.value)} />
        <Input type="number" min="0" step="1" label={t("deliveries.assign.routeOrder")} value={routeOrder} onChange={(e) => setRouteOrder(e.target.value)} />
        <Input type="date" label={t("deliveries.common.plannedAt")} value={plannedAt} onChange={(e) => setPlannedAt(e.target.value)} />
        {error ? <div className="sm:col-span-2"><ErrorNotice message={error} /></div> : null}
      </div>
    </Modal>
  );
}

function PrepareModal({ delivery, loading, error, onClose, onSubmit }: { delivery: DeliveryRow; loading: boolean; error: string | null; onClose: () => void; onSubmit: (body: unknown) => void }) {
  const { t } = useTranslation();
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [packages, setPackages] = useState(delivery.packages?.toString() ?? "1");
  const valid = delivery.items.every((item) => {
    const value = picked[item.id];
    return value === undefined || (Number(value) >= 0 && Number(value) <= Number(item.quantity));
  });
  return (
    <Modal
      open
      title={t("deliveries.prepare.title", { number: delivery.number })}
      description={t("deliveries.prepare.subtitle")}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button loading={loading} disabled={!valid} onClick={() => onSubmit({ packages: packages ? Number(packages) : null, items: delivery.items.map((i) => ({ itemId: i.id, pickedQuantity: picked[i.id] ?? i.quantity })) })}>
            {t("deliveries.prepare.submit")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <TableShell minWidth="36rem">
          <thead>
            <tr>
              <Th>{t("deliveries.common.location")}</Th>
              <Th>{t("deliveries.common.product")}</Th>
              <Th>{t("deliveries.common.batch")}</Th>
              <Th align="end">{t("deliveries.common.quantity")}</Th>
              <Th align="end">{t("deliveries.detail.picked")}</Th>
            </tr>
          </thead>
          <tbody>
            {delivery.items.map((item) => (
              <Tr key={item.id}>
                <Td className="font-mono text-xs">{item.locationCode ?? "—"}</Td>
                <Td>
                  <p className="text-ink-900 font-semibold">{item.productName}</p>
                </Td>
                <Td className="font-mono text-xs">{item.batchNumber} · {formatDate(item.batchExpiresAt)}</Td>
                <Td align="end" className="tabular">{formatQuantity(item.quantity)}</Td>
                <Td align="end">
                  <input type="number" inputMode="decimal" min="0" max={item.quantity} step="0.001" value={picked[item.id] ?? item.quantity} onChange={(e) => setPicked((c) => ({ ...c, [item.id]: e.target.value }))} className="border-ink-200 bg-surface w-28 rounded-lg border px-2 py-1.5 text-end text-sm" aria-label={t("deliveries.detail.picked")} />
                </Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
        <Input type="number" min="1" step="1" label={t("deliveries.common.packages")} value={packages} onChange={(e) => setPackages(e.target.value)} wrapperClassName="w-40" />
        <p className="text-ink-500 text-xs">{t("deliveries.prepare.hint")}</p>
        {error ? <ErrorNotice message={error} /> : null}
      </div>
    </Modal>
  );
}

export function ReasonModal({ kind, loading, error, onClose, onSubmit }: { kind: "fail" | "return" | "cancel"; loading: boolean; error: string | null; onClose: () => void; onSubmit: (reason: string, restock: boolean) => void }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState("");
  const [restock, setRestock] = useState(true);
  return (
    <Modal
      open
      title={t(`deliveries.reason.${kind}Title`)}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button variant={kind === "return" ? "primary" : "danger"} loading={loading} disabled={reason.trim().length < 3} onClick={() => onSubmit(reason.trim(), restock)}>
            {t(`deliveries.reason.${kind}Submit`)}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Textarea label={t("deliveries.reason.label")} value={reason} onChange={(e) => setReason(e.target.value)} rows={3} required autoFocus />
        {kind !== "cancel" ? <Checkbox label={t("deliveries.reason.restock")} description={t("deliveries.reason.restockHint")} checked={restock} onChange={(e) => setRestock(e.target.checked)} /> : null}
        {error ? <ErrorNotice message={error} /> : null}
      </div>
    </Modal>
  );
}
