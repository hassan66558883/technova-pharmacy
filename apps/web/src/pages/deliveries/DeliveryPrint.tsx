import { useQuery } from "@tanstack/react-query";
import { Printer, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { TableSkeleton } from "@/components/ui/Cards";
import { ErrorNotice } from "@/components/ui/Spinner";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatDateTime, formatQuantity } from "@/utils/format";
import { addressLines, useQrImage, type DeliveryDocument } from "./types";

export type PaperKind = DeliveryDocument["kind"];

const ENDPOINT: Record<PaperKind, string> = { "delivery-note": "document", "picking-list": "liste-preparation", "packing-list": "liste-emballage" };

/**
 * Les trois papiers d'une livraison : bon de livraison (avec le QR de
 * vérification, §43), liste de préparation (par emplacement) et liste
 * d'emballage (par colis). `.paper` reste blanc en mode sombre ; à
 * l'impression, seule la feuille sort.
 */
export function DeliveryPaper({ id, kind, onClose }: { id: string; kind: PaperKind; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const doc = useQuery({ queryKey: ["deliveries", id, "paper", kind], queryFn: () => api<DeliveryDocument>(`/livraisons/${id}/${ENDPOINT[kind]}`) });
  const qr = useQrImage(kind === "delivery-note" ? id : null);
  const data = doc.data;

  return (
    <div className="flex flex-col gap-4">
      <div className="no-print flex flex-wrap items-center justify-between gap-3 print:hidden">
        <h2 className="text-ink-900 text-[15px] font-bold">{t(`deliveries.print.${kind}`)}</h2>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" icon={<X className="size-4" aria-hidden />} onClick={onClose}>{t("deliveries.print.close")}</Button>
          <Button size="sm" icon={<Printer className="size-4" aria-hidden />} disabled={!data} onClick={() => window.print()}>{t("deliveries.print.print")}</Button>
        </div>
      </div>
      {doc.isLoading ? (
        <TableSkeleton rows={4} columns={4} />
      ) : doc.error ? (
        <ErrorNotice message={apiErrorMessage(doc.error, t)} />
      ) : data ? (
        <article className="paper border-ink-200 rounded-lg border bg-white p-6 text-sm text-black print:border-0 print:p-0" dir={i18n.dir()}>
          <header className="flex flex-wrap items-start justify-between gap-4 border-b border-black/20 pb-4">
            <div className="flex items-center gap-3">
              {data.company.logoUrl ? <img src={data.company.logoUrl} alt="" className="h-12 w-auto object-contain" /> : null}
              <div>
                <p className="text-base font-bold">{data.company.legalName ?? data.company.name}</p>
                <p className="text-xs text-black/70">{[data.company.address, data.company.city, data.company.country].filter(Boolean).join(", ")}</p>
                <p className="text-xs text-black/70">{[data.company.phone, data.company.email].filter(Boolean).join(" · ")}</p>
                {data.company.licenseNumber ? <p className="text-xs text-black/70">{t("deliveries.print.license", { number: data.company.licenseNumber })}</p> : null}
              </div>
            </div>
            <div className="text-end">
              <p className="text-lg font-bold">{t(`deliveries.print.${kind}`)}</p>
              <p className="font-mono text-base font-semibold">{data.delivery.number}</p>
              <p className="text-xs text-black/70">{t("deliveries.print.issuedOn", { date: formatDate(data.delivery.createdAt) })}</p>
              <p className="text-xs text-black/70">
                {t("deliveries.common.order")} {data.delivery.salesOrder.number}
              </p>
            </div>
          </header>

          <section className="mt-4 grid gap-4 sm:grid-cols-3">
            <div>
              <p className="text-[11px] font-bold tracking-wider text-black/60 uppercase">{t("deliveries.common.customer")}</p>
              <p className="font-semibold">{data.delivery.customer.name}</p>
              <p className="text-xs text-black/70">{data.delivery.customer.code}</p>
              {data.delivery.address?.contactName ? <p className="text-xs">{data.delivery.address.contactName}</p> : null}
            </div>
            <div>
              <p className="text-[11px] font-bold tracking-wider text-black/60 uppercase">{t("deliveries.common.address")}</p>
              {addressLines(data.delivery.address).map((line) => (
                <p key={line} className="text-xs">{line}</p>
              ))}
              {data.delivery.address?.phone ? <p className="text-xs">{data.delivery.address.phone}</p> : null}
            </div>
            <div>
              <p className="text-[11px] font-bold tracking-wider text-black/60 uppercase">{t("deliveries.print.logistics")}</p>
              <p className="text-xs">
                {t("deliveries.common.warehouse")} : {data.delivery.warehouse.name}
              </p>
              <p className="text-xs">
                {t("deliveries.common.driver")} : {data.delivery.driver?.name ?? "—"}
              </p>
              <p className="text-xs">
                {t("deliveries.common.vehicle")} : {data.delivery.vehicle?.plateNumber ?? "—"}
              </p>
              {data.delivery.routeName ? <p className="text-xs">{t("deliveries.common.route")} : {data.delivery.routeName}{data.delivery.routeOrder != null ? ` · ${data.delivery.routeOrder}` : ""}</p> : null}
              {data.delivery.plannedAt ? <p className="text-xs">{t("deliveries.common.plannedAt")} : {formatDate(data.delivery.plannedAt)}</p> : null}
              {kind !== "picking-list" ? <p className="text-xs">{t("deliveries.common.packages")} : {data.delivery.packages ?? "—"}</p> : null}
            </div>
          </section>

          <table className="mt-5 w-full border-collapse text-xs">
            <thead>
              <tr className="border-y border-black/30 text-start">
                {kind === "picking-list" ? <th className="py-2 pe-2 text-start font-bold">{t("deliveries.common.location")}</th> : null}
                <th className="py-2 pe-2 text-start font-bold">{t("deliveries.common.product")}</th>
                <th className="py-2 pe-2 text-start font-bold">{t("deliveries.common.batch")}</th>
                <th className="py-2 pe-2 text-start font-bold">{t("deliveries.common.expiresAt")}</th>
                {kind === "delivery-note" ? <th className="py-2 pe-2 text-start font-bold">{t("deliveries.common.location")}</th> : null}
                <th className="py-2 text-end font-bold">{t("deliveries.common.quantity")}</th>
                {kind === "picking-list" ? <th className="w-20 py-2 text-end font-bold">{t("deliveries.print.picked")}</th> : null}
                {kind === "packing-list" ? <th className="w-20 py-2 text-end font-bold">{t("deliveries.print.packageNumber")}</th> : null}
                {kind === "delivery-note" ? <th className="w-24 py-2 text-end font-bold">{t("deliveries.print.received")}</th> : null}
              </tr>
            </thead>
            <tbody>
              {data.delivery.items.map((item) => (
                <tr key={item.id} className="border-b border-black/15 align-top">
                  {kind === "picking-list" ? <td className="py-2 pe-2 font-mono font-semibold">{item.locationCode ?? "—"}</td> : null}
                  <td className="py-2 pe-2">
                    <span className="block font-semibold">{item.productName}</span>
                    <span className="block text-black/60">{item.productCode}</span>
                  </td>
                  <td className="py-2 pe-2 font-mono">{item.batchNumber}</td>
                  <td className="py-2 pe-2">{formatDate(item.batchExpiresAt)}</td>
                  {kind === "delivery-note" ? <td className="py-2 pe-2 font-mono">{item.locationCode ?? "—"}</td> : null}
                  <td className="tabular py-2 text-end font-semibold">
                    {formatQuantity(kind === "delivery-note" && Number(item.deliveredQuantity) > 0 ? item.deliveredQuantity : item.quantity)}
                    {item.unitSymbol ? ` ${item.unitSymbol}` : ""}
                  </td>
                  {kind === "picking-list" ? <td className="py-2 text-end"><span className="inline-block size-4 border border-black/60 align-middle" aria-hidden /></td> : null}
                  {kind === "packing-list" ? <td className="py-2 text-end"><span className="inline-block h-4 w-12 border-b border-black/60 align-middle" aria-hidden /></td> : null}
                  {kind === "delivery-note" ? <td className="py-2 text-end"><span className="inline-block h-4 w-16 border-b border-black/60 align-middle" aria-hidden /></td> : null}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={kind === "picking-list" ? 4 : kind === "delivery-note" ? 4 : 3} className="pt-2 text-end font-bold">{t("deliveries.print.total")}</td>
                <td className="tabular pt-2 text-end font-bold">{formatQuantity(data.delivery.totalQuantity)}</td>
                <td />
              </tr>
            </tfoot>
          </table>

          {kind === "packing-list" ? (
            <section className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {Array.from({ length: Math.max(1, data.delivery.packages ?? 1) }).map((_, index) => (
                <div key={index} className="rounded border border-dashed border-black/40 p-2 text-center">
                  <p className="text-[11px] text-black/60">{t("deliveries.print.packageLabel", { index: index + 1, count: Math.max(1, data.delivery.packages ?? 1) })}</p>
                  <p className="font-mono text-xs font-bold">{data.delivery.number}</p>
                  <p className="text-[11px]">{data.delivery.customer.name}</p>
                </div>
              ))}
            </section>
          ) : null}

          <footer className="mt-6 flex flex-wrap items-end justify-between gap-6 border-t border-black/20 pt-4">
            {kind === "delivery-note" ? (
              <div className="flex items-center gap-3">
                {qr.data ? <img src={qr.data} alt={t("deliveries.print.qrAlt")} className="size-24 shrink-0" /> : <span className="size-24 shrink-0 border border-dashed border-black/30" aria-hidden />}
                <div className="max-w-56 text-[11px] text-black/70">
                  <p className="font-semibold text-black">{t("deliveries.print.qrTitle")}</p>
                  <p>{t("deliveries.print.qrHint")}</p>
                  <p className="mt-1 font-mono break-all">{data.verificationUrl}</p>
                </div>
              </div>
            ) : (
              <div className="text-[11px] text-black/70">
                <p>{t("deliveries.print.preparedBy", { name: data.preparedBy ?? "—" })}</p>
                {data.delivery.preparedAt ? <p>{formatDateTime(data.delivery.preparedAt)}</p> : null}
              </div>
            )}
            <div className="grid grid-cols-2 gap-8 text-[11px]">
              <div className="w-40">
                <p className="mb-8 font-semibold">{kind === "delivery-note" ? t("deliveries.print.signDriver") : t("deliveries.print.signPreparer")}</p>
                <p className="border-t border-black/40" />
              </div>
              <div className="w-40">
                <p className="mb-8 font-semibold">{kind === "delivery-note" ? t("deliveries.print.signCustomer") : t("deliveries.print.signChecker")}</p>
                <p className="border-t border-black/40" />
                {kind === "delivery-note" && data.delivery.pod?.recipientName ? <p className="mt-1">{data.delivery.pod.recipientName} · {formatDateTime(data.delivery.pod.at)}</p> : null}
              </div>
            </div>
          </footer>
        </article>
      ) : null}
    </div>
  );
}
