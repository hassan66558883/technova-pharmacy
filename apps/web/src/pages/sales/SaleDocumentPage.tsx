import { money } from "@technova/shared";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Printer } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/PageHeader";
import { ErrorNotice, PageLoader } from "@/components/ui/Spinner";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatDateTime, formatMoney, formatQuantity } from "@/utils/format";
import type { SaleDocument } from "./types";

/**
 * Ticket de caisse (80 mm) ou facture (A4) d'une vente, rendus depuis la vente
 * enregistrée : ce qui s'imprime est ce que la base a figé, jamais le panier.
 */
export function SaleDocumentPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { id = "" } = useParams();
  const [params] = useSearchParams();
  const isInvoice = params.get("format") === "facture";
  const doc = useQuery({ queryKey: ["sales", "document", id], queryFn: () => api<SaleDocument>(`/ventes/${id}/document`) });

  if (doc.isLoading) return <PageLoader />;
  if (doc.error || !doc.data) return <ErrorNotice message={apiErrorMessage(doc.error, t)} />;
  const { company, settings, sale } = doc.data;
  const currency = company.currency;
  const party = sale.customer ? sale.customer.name : (sale.walkInName ?? t("sales.common.walkIn"));

  return (
    <>
      <div className="print:hidden">
        <PageHeader
          title={isInvoice ? t("sales.document.invoice") : t("sales.document.ticket")}
          subtitle={isInvoice ? (sale.invoiceNumber ?? sale.number) : sale.number}
          actions={
            <>
              <Button variant="secondary" icon={<ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />} onClick={() => navigate(-1)}>{t("common.back")}</Button>
              <Button icon={<Printer className="size-4" aria-hidden />} onClick={() => window.print()}>{t("sales.document.print")}</Button>
            </>
          }
        />
        {isInvoice && !sale.invoiceNumber ? <p className="bg-warn-50 text-warn-700 mb-4 rounded-lg px-3 py-2 text-sm">{t("sales.document.noInvoiceNumber")}</p> : null}
      </div>

      {isInvoice ? (
        <article className="paper mx-auto max-w-3xl rounded-lg border border-black/10 bg-white p-8 text-[13px] text-black shadow-sm print:max-w-none print:rounded-none print:border-0 print:p-0 print:shadow-none" dir={i18n.dir()}>
          <header className="flex items-start justify-between gap-6 border-b-2 border-black/80 pb-4">
            <div className="flex items-start gap-4">
              {company.logoUrl ? <img src={company.logoUrl} alt={company.name} className="h-14 w-auto object-contain" /> : null}
              <div>
                <p className="text-lg font-bold">{company.legalName ?? company.name}</p>
                <p className="text-black/70">{[sale.branch.address ?? company.address, company.city, company.country].filter(Boolean).join(", ")}</p>
                <p className="text-black/70">{[sale.branch.phone ?? company.phone, company.email].filter(Boolean).join(" · ")}</p>
                {company.taxNumber ? <p className="text-black/70">{t("sales.document.taxNumber")} {company.taxNumber}</p> : null}
                {company.registrationNumber ? <p className="text-black/70">{t("sales.document.registration")} {company.registrationNumber}</p> : null}
              </div>
            </div>
            <div className="text-end">
              <p className="text-2xl font-black tracking-tight uppercase">{t("sales.document.invoice")}</p>
              <p className="text-base font-semibold">{sale.invoiceNumber ?? "—"}</p>
              <p className="text-black/70">{t("sales.document.ticketRef", { number: sale.number })}</p>
              <p className="text-black/70">{t("sales.common.date")} : <span className="text-black">{formatDate(sale.invoicedAt ?? sale.soldAt)}</span></p>
              {sale.dueDate ? <p className="text-black/70">{t("sales.common.dueDate")} : <span className="text-black">{formatDate(sale.dueDate)}</span></p> : null}
            </div>
          </header>
          {company.invoiceHeader ? <p className="mt-3 whitespace-pre-line text-black/70">{company.invoiceHeader}</p> : null}

          <section className="mt-5 rounded border border-black/15 p-3">
            <p className="text-[11px] font-bold tracking-wider text-black/60 uppercase">{t("sales.document.billedTo")}</p>
            <p className="font-bold">{party}</p>
            {sale.customer ? <p className="text-black/70">{[sale.customer.code, sale.customer.phone].filter(Boolean).join(" · ")}</p> : null}
            {sale.prescription ? <p className="text-black/70">{t("sales.document.prescriptionLine", { number: sale.prescription.number, doctor: sale.prescription.doctorName })}</p> : null}
          </section>

          <table className="mt-5 w-full border-collapse">
            <thead>
              <tr className="border-b border-black/60 text-[11px] tracking-wider uppercase">
                <th className="py-1.5 text-start">{t("sales.common.product")}</th>
                <th className="py-1.5 text-end">{t("sales.common.quantity")}</th>
                <th className="py-1.5 text-end">{t("sales.common.unitPrice")}</th>
                <th className="py-1.5 text-end">{t("sales.common.discount")}</th>
                <th className="py-1.5 text-end">{settings.taxLabel}</th>
                <th className="py-1.5 text-end">{t("sales.common.lineTotal")}</th>
              </tr>
            </thead>
            <tbody>
              {sale.items.map((item) => (
                <tr key={item.id} className="border-b border-black/10 align-top">
                  <td className="py-1.5">
                    <span className="font-medium">{item.productName}</span>
                    {item.batches.length ? <span className="block text-[11px] text-black/60">{item.batches.map((b) => `${t("sales.document.batch")} ${b.batchNumber} · ${t("sales.document.exp")} ${formatDate(b.expiresAt)}`).join(" ; ")}</span> : null}
                  </td>
                  <td className="tabular py-1.5 text-end">{formatQuantity(item.quantity)}</td>
                  <td className="tabular py-1.5 text-end">{formatMoney(item.unitPrice, currency)}</td>
                  <td className="tabular py-1.5 text-end">{money.isPositive(item.discountAmount) ? formatMoney(item.discountAmount, currency) : "—"}</td>
                  <td className="tabular py-1.5 text-end">{Number(item.taxRatePercent) > 0 ? `${Number(item.taxRatePercent)} %` : "—"}</td>
                  <td className="tabular py-1.5 text-end font-semibold">{formatMoney(item.lineTotal, currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <section className="mt-4 ms-auto w-72 text-sm">
            <Line label={t("sales.common.subtotal")} value={formatMoney(sale.subtotal, currency)} />
            {money.isPositive(sale.discountTotal) ? <Line label={t("sales.common.discount")} value={`− ${formatMoney(sale.discountTotal, currency)}`} /> : null}
            <Line label={settings.pricesIncludeTax ? t("sales.document.taxIncluded", { label: settings.taxLabel }) : settings.taxLabel} value={formatMoney(sale.taxTotal, currency)} />
            <div className="mt-1 flex justify-between border-t-2 border-black/80 pt-1 text-base font-black"><span>{t("sales.common.total")}</span><span className="tabular">{formatMoney(sale.total, currency)}</span></div>
            <Line label={t("sales.common.paid")} value={formatMoney(sale.amountPaid, currency)} />
            {money.isPositive(sale.balance) ? <Line label={t("sales.common.balance")} value={formatMoney(sale.balance, currency)} strong /> : null}
          </section>

          {sale.status === "CANCELLED" ? <p className="mt-6 rounded border-2 border-black p-2 text-center text-lg font-black uppercase">{t("sales.document.cancelledStamp")}</p> : null}

          <footer className="mt-10 border-t border-black/20 pt-3 text-center text-[11px] text-black/60">
            {company.invoiceFooter ? <p className="whitespace-pre-line">{company.invoiceFooter}</p> : null}
            <p>{t("sales.document.servedBy", { name: sale.soldBy.fullName, date: formatDateTime(sale.soldAt) })}</p>
          </footer>
        </article>
      ) : (
        <article className="ticket mx-auto w-[80mm] rounded-md border border-black/10 bg-white p-3 font-mono text-[11px] leading-snug text-black shadow-sm print:w-[76mm] print:rounded-none print:border-0 print:p-0 print:shadow-none" dir={i18n.dir()}>
          <header className="text-center">
            {company.logoUrl ? <img src={company.logoUrl} alt="" className="mx-auto mb-1 h-10 w-auto object-contain" /> : null}
            <p className="text-[13px] font-bold">{company.name}</p>
            <p>{sale.branch.name}</p>
            {sale.branch.address ?? company.address ? <p>{sale.branch.address ?? company.address}</p> : null}
            {sale.branch.phone ?? company.phone ? <p>{t("sales.document.phone")} {sale.branch.phone ?? company.phone}</p> : null}
            {company.taxNumber ? <p>{t("sales.document.taxNumber")} {company.taxNumber}</p> : null}
            {company.receiptHeader ? <p className="mt-1 whitespace-pre-line">{company.receiptHeader}</p> : null}
          </header>
          <Divider />
          <p className="flex justify-between"><span>{sale.number}</span><span>{formatDateTime(sale.soldAt)}</span></p>
          <p>{t("sales.document.cashier")} : {sale.soldBy.fullName}{sale.register ? ` · ${sale.register.code}` : ""}</p>
          {sale.customer || sale.walkInName ? <p>{t("sales.common.customer")} : {party}</p> : null}
          <Divider />
          {sale.items.map((item) => (
            <div key={item.id} className="mb-1">
              <p className="font-bold">{item.productName}</p>
              <p className="flex justify-between">
                <span>{formatQuantity(item.quantity)} × {formatMoney(item.unitPrice, currency)}{Number(item.discountPercent) > 0 ? ` −${Number(item.discountPercent)}%` : ""}</span>
                <span className="tabular">{formatMoney(item.lineTotal, currency)}</span>
              </p>
              {item.batches.length ? <p className="text-black/70">{item.batches.map((b) => `${t("sales.document.batch")} ${b.batchNumber} ${t("sales.document.exp")} ${formatDate(b.expiresAt)}`).join(" ; ")}</p> : null}
            </div>
          ))}
          <Divider />
          {money.isPositive(sale.discountTotal) ? <Line label={t("sales.common.discount")} value={`− ${formatMoney(sale.discountTotal, currency)}`} /> : null}
          {money.isPositive(sale.taxTotal) ? <Line label={settings.pricesIncludeTax ? t("sales.document.taxIncluded", { label: settings.taxLabel }) : settings.taxLabel} value={formatMoney(sale.taxTotal, currency)} /> : null}
          <p className="flex justify-between text-[14px] font-black"><span>{t("sales.common.total")}</span><span className="tabular">{formatMoney(sale.total, currency)}</span></p>
          {sale.payments.map((p) => (
            <Line key={p.id} label={p.method.name} value={formatMoney(p.amount, currency)} />
          ))}
          {money.isPositive(sale.amountTendered) && money.isPositive(sale.changeGiven) ? (
            <>
              <Line label={t("sales.document.tendered")} value={formatMoney(sale.amountTendered, currency)} />
              <Line label={t("sales.common.change")} value={formatMoney(sale.changeGiven, currency)} strong />
            </>
          ) : null}
          {money.isPositive(sale.balance) ? <Line label={t("sales.document.dueCredit")} value={formatMoney(sale.balance, currency)} strong /> : null}
          {sale.status === "CANCELLED" ? <p className="mt-2 border border-black text-center font-black uppercase">{t("sales.document.cancelledStamp")}</p> : null}
          <Divider />
          <footer className="text-center">
            {company.receiptFooter ? <p className="whitespace-pre-line">{company.receiptFooter}</p> : <p>{t("sales.document.thanks")}</p>}
            <p className="mt-1 text-black/60">TECHNOVA PHARMACY</p>
          </footer>
        </article>
      )}
    </>
  );
}

function Line({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <p className={`flex justify-between ${strong ? "font-bold" : ""}`}>
      <span>{label}</span>
      <span className="tabular">{value}</span>
    </p>
  );
}

function Divider() {
  return <p className="my-1.5 border-t border-dashed border-black/50" aria-hidden />;
}
