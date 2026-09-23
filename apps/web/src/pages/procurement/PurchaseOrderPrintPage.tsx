import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Printer } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router-dom";
import { Button } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/PageHeader";
import { ErrorNotice, PageLoader } from "@/components/ui/Spinner";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatDateTime, formatMoney, formatPercent, formatQuantity } from "@/utils/format";
import { formatRate } from "./shared";
import type { PurchaseOrderDocument } from "./types";

/**
 * Le bon de commande imprimable : une feuille `.paper` dans la langue active,
 * rendue côté client depuis `GET /achats/commandes/:id/document`.
 */
export function PurchaseOrderPrintPage() {
  const { t, i18n } = useTranslation();
  const { id = "" } = useParams();
  const doc = useQuery({ queryKey: ["procurement", "order", id, "document"], queryFn: () => api<PurchaseOrderDocument>(`/achats/commandes/${id}/document`), enabled: Boolean(id) });

  if (doc.isLoading) return <PageLoader />;
  if (doc.error || !doc.data) return <ErrorNotice message={apiErrorMessage(doc.error, t)} />;
  const { order, company, footer, printedAt, printedBy } = doc.data;
  const isBase = order.currency === order.baseCurrency;

  return (
    <>
      <div className="print:hidden">
        <PageHeader
          title={`${t("procurement.orders.paperTitle")} ${order.number}`}
          trail={order.number}
          actions={
            <>
              <Link to={`/approvisionnement/commandes?id=${order.id}`}><Button variant="secondary" icon={<ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />}>{t("common.back")}</Button></Link>
              <Button icon={<Printer className="size-4" aria-hidden />} onClick={() => window.print()}>{t("procurement.orders.print")}</Button>
            </>
          }
        />
      </div>
      <article className="paper border-ink-200 mx-auto max-w-4xl rounded-lg border bg-white p-8 text-[13px] text-black print:max-w-none print:border-0 print:p-0" dir={i18n.dir()}>
        <header className="flex flex-wrap items-start justify-between gap-6 border-b border-ink-200 pb-5">
          <div className="flex items-start gap-4">
            {company?.logoUrl ? <img src={company.logoUrl} alt="" className="h-16 w-auto object-contain" /> : null}
            <div>
              <h1 className="text-xl font-bold">{company?.legalName ?? company?.name}</h1>
              <p className="text-ink-600">{[company?.address, company?.city, company?.country].filter(Boolean).join(", ")}</p>
              <p className="text-ink-600">{[company?.phone, company?.email].filter(Boolean).join(" · ")}</p>
              {company?.taxNumber ? <p className="text-ink-600">{t("procurement.paper.taxNumber")} : {company.taxNumber}</p> : null}
              {company?.registrationNumber ? <p className="text-ink-600">{t("procurement.paper.registration")} : {company.registrationNumber}</p> : null}
            </div>
          </div>
          <div className="text-end">
            <p className="text-brand-700 text-2xl font-extrabold tracking-tight">{t("procurement.orders.paperTitle")}</p>
            <p className="text-lg font-semibold">{order.number}</p>
            <p className="text-ink-600">{t("procurement.orders.orderDate")} : {formatDate(order.orderDate)}</p>
            {order.expectedAt ? <p className="text-ink-600">{t("procurement.orders.expectedAt")} : {formatDate(order.expectedAt)}</p> : null}
            <p className="text-ink-600">{t("common.status")} : {t(`status.${order.status}`)}</p>
          </div>
        </header>

        <section className="grid gap-6 py-5 sm:grid-cols-2">
          <div>
            <h2 className="text-ink-500 mb-1 text-[11px] font-bold tracking-wider uppercase">{t("procurement.common.supplier")}</h2>
            <p className="font-semibold">{order.supplier.name}</p>
            <p className="text-ink-600">{order.supplier.code}</p>
            <p className="text-ink-600">{[order.supplier.address, order.supplier.city, order.supplier.country].filter(Boolean).join(", ")}</p>
            <p className="text-ink-600">{[order.supplier.contactName, order.supplier.phone, order.supplier.email].filter(Boolean).join(" · ")}</p>
          </div>
          <div>
            <h2 className="text-ink-500 mb-1 text-[11px] font-bold tracking-wider uppercase">{t("procurement.paper.deliverTo")}</h2>
            <p className="font-semibold">{order.warehouse.name}</p>
            <p className="text-ink-600">{order.warehouse.address ?? "—"}</p>
            <p className="text-ink-600 mt-2">{t("procurement.orders.paymentTerm")} : {t("procurement.common.days", { count: order.paymentTermDays })}</p>
            <p className="text-ink-600">{t("procurement.common.currency")} : {order.currency}{isBase ? "" : ` (${t("procurement.common.rate")} ${formatRate(order.exchangeRate)})`}</p>
            {order.supplierReference ? <p className="text-ink-600">{t("procurement.orders.supplierReference")} : {order.supplierReference}</p> : null}
          </div>
        </section>

        <table className="w-full border-collapse">
          <thead>
            <tr className="bg-ink-50 text-[11px] uppercase tracking-wide">
              <th className="border-ink-200 border px-2 py-1.5 text-start">#</th>
              <th className="border-ink-200 border px-2 py-1.5 text-start">{t("procurement.common.product")}</th>
              <th className="border-ink-200 border px-2 py-1.5 text-end">{t("procurement.common.quantity")}</th>
              <th className="border-ink-200 border px-2 py-1.5 text-end">{t("procurement.common.unitPrice")}</th>
              <th className="border-ink-200 border px-2 py-1.5 text-end">{t("procurement.orders.discount")}</th>
              <th className="border-ink-200 border px-2 py-1.5 text-end">{t("procurement.orders.tax")}</th>
              <th className="border-ink-200 border px-2 py-1.5 text-end">{t("procurement.common.total")}</th>
            </tr>
          </thead>
          <tbody>
            {order.items.map((item, index) => (
              <tr key={item.id}>
                <td className="border-ink-200 border px-2 py-1.5">{index + 1}</td>
                <td className="border-ink-200 border px-2 py-1.5">
                  <span className="font-semibold">{item.product.name}</span>
                  <span className="text-ink-500 block text-[11px]">{item.product.code}{item.notes ? ` — ${item.notes}` : ""}</span>
                </td>
                <td className="border-ink-200 tabular border px-2 py-1.5 text-end">{formatQuantity(item.quantity)} {item.product.unitSymbol ?? ""}</td>
                <td className="border-ink-200 tabular border px-2 py-1.5 text-end">{formatMoney(item.unitPrice, order.currency)}</td>
                <td className="border-ink-200 tabular border px-2 py-1.5 text-end">{Number(item.discountPercent) > 0 ? formatPercent(item.discountPercent) : "—"}</td>
                <td className="border-ink-200 tabular border px-2 py-1.5 text-end">{Number(item.taxRatePercent) > 0 ? formatPercent(item.taxRatePercent) : "—"}</td>
                <td className="border-ink-200 tabular border px-2 py-1.5 text-end font-semibold">{formatMoney(item.lineTotal, order.currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <section className="mt-4 flex justify-end">
          <dl className="w-72 text-sm">
            <div className="flex justify-between py-0.5"><dt>{t("procurement.orders.subtotal")}</dt><dd className="tabular">{formatMoney(order.subtotal, order.currency)}</dd></div>
            <div className="flex justify-between py-0.5"><dt>{t("procurement.orders.discountTotal")}</dt><dd className="tabular">− {formatMoney(order.discountTotal, order.currency)}</dd></div>
            <div className="flex justify-between py-0.5"><dt>{t("procurement.orders.taxTotal")}</dt><dd className="tabular">{formatMoney(order.taxTotal, order.currency)}</dd></div>
            <div className="border-ink-300 mt-1 flex justify-between border-t pt-1 text-base font-bold"><dt>{t("procurement.common.total")}</dt><dd className="tabular">{formatMoney(order.total, order.currency)}</dd></div>
            {!isBase ? <div className="text-ink-600 flex justify-between py-0.5 text-xs"><dt>{t("procurement.common.totalBase")}</dt><dd className="tabular">{formatMoney(order.totalBase, order.baseCurrency)}</dd></div> : null}
          </dl>
        </section>

        {order.notes ? <section className="mt-4"><h2 className="text-ink-500 mb-1 text-[11px] font-bold tracking-wider uppercase">{t("procurement.common.notes")}</h2><p className="whitespace-pre-line">{order.notes}</p></section> : null}

        <section className="mt-8 grid gap-8 sm:grid-cols-3">
          {[t("procurement.paper.preparedBy"), t("procurement.paper.approvedBy"), t("procurement.paper.supplierSignature")].map((label, index) => (
            <div key={label} className="border-ink-300 border-t pt-2 text-xs">
              <p className="font-semibold">{label}</p>
              <p className="text-ink-600">{index === 0 ? order.createdByName ?? "" : index === 1 ? [order.approvedByName, order.financeApprovedByName].filter(Boolean).join(" / ") : ""}</p>
            </div>
          ))}
        </section>

        <footer className="text-ink-500 mt-8 border-t border-ink-200 pt-3 text-[11px]">
          {footer ? <p>{footer}</p> : null}
          <p>{t("procurement.paper.printedBy", { user: printedBy, date: formatDateTime(printedAt) })}</p>
        </footer>
      </article>
    </>
  );
}
