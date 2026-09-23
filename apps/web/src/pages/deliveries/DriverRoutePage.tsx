import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, MapPin, Navigation, Package, Phone, XCircle } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input, Select } from "@/components/ui/Field";
import { PageHeader } from "@/components/ui/PageHeader";
import { ErrorNotice, PageLoader } from "@/components/ui/Spinner";
import { EmptyState } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatQuantity, todayIso } from "@/utils/format";
import { ReasonModal } from "./DeliveryDetailPage";
import { PodModal } from "./PodModal";
import { addressLines, mapsUrl, OUT_STATUSES, useDrivers, type DeliveryRow, type RouteResponse } from "./types";

/**
 * La tournée (§42) : l'écran d'accueil d'un chauffeur, pensé pour un téléphone.
 * Une carte par arrêt, dans l'ordre de route ; le téléphone se compose, l'itinéraire
 * s'ouvre, et deux boutons larges : livré (preuve) ou échec.
 */
export function DriverRoutePage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const dispatcher = can("deliveries.create");
  const [date, setDate] = useState(todayIso());
  const [driverId, setDriverId] = useState("");
  const [proving, setProving] = useState<DeliveryRow | null>(null);
  const [failing, setFailing] = useState<DeliveryRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const drivers = useDrivers(dispatcher);

  const route = useQuery({
    queryKey: ["deliveries", "route", date, driverId],
    queryFn: () => api<RouteResponse>("/livraisons/tournee", { query: { date, driverId: driverId || undefined } }),
  });
  const act = useMutation({
    mutationFn: ({ id, action, body }: { id: string; action: string; body?: unknown }) => api<DeliveryRow>(`/livraisons/${id}/${action}`, { method: "POST", body }),
    onSuccess: (_r, { action }) => {
      toast.success(t(`deliveries.done.${action}`));
      setFailing(null);
      void queryClient.invalidateQueries({ queryKey: ["deliveries"] });
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });

  const stops = route.data?.deliveries ?? [];
  const remaining = stops.filter((d) => ["READY", "SHIPPED", "IN_TRANSIT", "PREPARING"].includes(d.status)).length;

  return (
    <div className="mx-auto max-w-xl">
      <PageHeader
        title={t("deliveries.route.title")}
        subtitle={route.data?.driver ? t("deliveries.route.subtitle", { name: route.data.driver.name, remaining, total: stops.length }) : t("deliveries.route.subtitleNoDriver")}
        actions={
          <div className="flex flex-wrap items-end gap-2">
            {dispatcher ? (
              <Select label={t("deliveries.common.driver")} value={driverId} onChange={(e) => setDriverId(e.target.value)} wrapperClassName="w-44">
                <option value="">{t("deliveries.route.myRoute")}</option>
                {(drivers.data?.data ?? []).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </Select>
            ) : null}
            <Input type="date" label={t("common.date")} value={date} onChange={(e) => setDate(e.target.value)} wrapperClassName="w-40" />
          </div>
        }
      />

      {route.isLoading ? (
        <PageLoader />
      ) : route.error ? (
        <ErrorNotice message={apiErrorMessage(route.error, t)} />
      ) : stops.length === 0 ? (
        <div className="card">
          <EmptyState icon={<Package className="size-6" aria-hidden />} title={t("deliveries.route.empty")} description={t("deliveries.route.emptyHint")} />
        </div>
      ) : (
        <ol className="flex flex-col gap-3">
          {stops.map((stop, index) => {
            const maps = mapsUrl(stop.address);
            const phone = stop.address?.phone ?? stop.customer.phone;
            const out = OUT_STATUSES.includes(stop.status);
            const done = ["DELIVERED", "PARTIALLY_DELIVERED", "FAILED", "RETURNED"].includes(stop.status);
            return (
              <li key={stop.id} className={`card p-4 ${done ? "opacity-70" : ""}`}>
                <div className="flex items-start gap-3">
                  <span className="bg-brand-600 grid size-9 shrink-0 place-items-center rounded-full text-sm font-bold text-white">{stop.routeOrder ?? index + 1}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Link to={`/livraisons/${stop.id}`} className="text-ink-900 truncate text-base font-bold hover:underline">{stop.customer.name}</Link>
                      <StatusBadge status={stop.status} />
                    </div>
                    <p className="text-ink-500 text-xs">
                      {stop.number} · {t("deliveries.common.summary", { lines: stop.items.length, quantity: formatQuantity(stop.totalQuantity) })}
                      {stop.packages ? ` · ${t("deliveries.route.packages", { count: stop.packages })}` : ""}
                    </p>
                    <div className="text-ink-700 mt-2 flex items-start gap-2 text-sm">
                      <MapPin className="text-ink-400 mt-0.5 size-4 shrink-0" aria-hidden />
                      <span>
                        {addressLines(stop.address).map((line) => (
                          <span key={line} className="block">{line}</span>
                        ))}
                        {stop.address?.contactName ? <span className="text-ink-500 block text-xs">{stop.address.contactName}</span> : null}
                      </span>
                    </div>
                    {stop.notes ? <p className="bg-warn-50 text-warn-700 mt-2 rounded-lg px-3 py-2 text-xs whitespace-pre-line">{stop.notes}</p> : null}
                  </div>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  {phone ? (
                    <a href={`tel:${phone}`} className="border-ink-200 bg-surface text-ink-800 hover:bg-ink-50 flex h-11 items-center justify-center gap-2 rounded-lg border text-sm font-semibold">
                      <Phone className="size-4" aria-hidden />
                      {t("deliveries.route.call")}
                    </a>
                  ) : (
                    <span className="border-ink-200 text-ink-400 flex h-11 items-center justify-center gap-2 rounded-lg border border-dashed text-sm">{t("deliveries.route.noPhone")}</span>
                  )}
                  {maps ? (
                    <a href={maps} target="_blank" rel="noreferrer" className="border-ink-200 bg-surface text-ink-800 hover:bg-ink-50 flex h-11 items-center justify-center gap-2 rounded-lg border text-sm font-semibold">
                      <Navigation className="size-4" aria-hidden />
                      {t("deliveries.common.itinerary")}
                    </a>
                  ) : (
                    <span className="border-ink-200 text-ink-400 flex h-11 items-center justify-center rounded-lg border border-dashed text-sm">{t("deliveries.route.noAddress")}</span>
                  )}
                  {stop.status === "SHIPPED" ? (
                    <Button variant="secondary" className="col-span-2 h-12" loading={act.isPending} onClick={() => { setError(null); act.mutate({ id: stop.id, action: "en-transit" }); }}>
                      {t("deliveries.actions.inTransit")}
                    </Button>
                  ) : null}
                  {out ? (
                    <>
                      <Button className="h-12 text-base" icon={<CheckCircle2 className="size-5" aria-hidden />} onClick={() => setProving(stop)}>
                        {t("deliveries.route.delivered")}
                      </Button>
                      <Button variant="danger" className="h-12 text-base" icon={<XCircle className="size-5" aria-hidden />} onClick={() => setFailing(stop)}>
                        {t("deliveries.route.failed")}
                      </Button>
                    </>
                  ) : null}
                  {stop.status === "READY" || stop.status === "PREPARING" ? <p className="text-ink-500 col-span-2 text-center text-xs">{t("deliveries.route.notShipped")}</p> : null}
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {error ? <div className="mt-4"><ErrorNotice message={error} /></div> : null}
      {proving ? <PodModal delivery={proving} onClose={() => setProving(null)} onDone={() => setProving(null)} /> : null}
      {failing ? <ReasonModal kind="fail" loading={act.isPending} error={error} onClose={() => setFailing(null)} onSubmit={(reason, restock) => { setError(null); act.mutate({ id: failing.id, action: "echec", body: { reason, restock } }); }} /> : null}
    </div>
  );
}
