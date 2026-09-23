import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Printer } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { Button } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/PageHeader";
import { ErrorNotice, PageLoader } from "@/components/ui/Spinner";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatMoney } from "@/utils/format";
import type { PaymentReceipt } from "./types";

/** Reçu de paiement imprimable (§34), rendu dans la langue active (RTL en arabe). */
export function ReceiptPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { id = "" } = useParams();
  const receipt = useQuery({ queryKey: ["finance", "receipt", id], queryFn: () => api<PaymentReceipt>(`/finance/paiements/${id}/recu`) });

  if (receipt.isLoading) return <PageLoader />;
  if (receipt.error || !receipt.data) return <ErrorNotice message={apiErrorMessage(receipt.error, t)} />;
  const { company, settings, payment } = receipt.data;
  const currency = payment.currency;

  return (
    <>
      <div className="print:hidden">
        <PageHeader
          title={t("finance.receipt.title")}
          subtitle={payment.number}
          actions={
            <>
              <Button variant="secondary" icon={<ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />} onClick={() => navigate("/finance/paiements")}>{t("common.back")}</Button>
              <Button icon={<Printer className="size-4" aria-hidden />} onClick={() => window.print()}>{t("finance.common.print")}</Button>
            </>
          }
        />
      </div>

      <article className="paper mx-auto max-w-2xl rounded-lg border border-black/10 bg-white p-8 text-[13px] text-black shadow-sm print:max-w-none print:rounded-none print:border-0 print:p-0 print:shadow-none" dir={i18n.dir()}>
        <header className="flex items-start justify-between gap-6 border-b-2 border-black/80 pb-4">
          <div className="flex items-start gap-4">
            {company.logoUrl ? <img src={company.logoUrl} alt={company.name} className="h-14 w-auto object-contain" /> : null}
            <div>
              <p className="text-lg font-bold">{company.name}</p>
              <p className="text-black/70">{[company.address, company.city, company.country].filter(Boolean).join(", ")}</p>
              <p className="text-black/70">{[company.phone, company.email].filter(Boolean).join(" · ")}</p>
              {company.taxNumber ? <p className="text-black/70">{t("finance.paper.taxNumber")} {company.taxNumber}</p> : null}
            </div>
          </div>
          <div className="text-end">
            <p className="text-2xl font-black tracking-tight uppercase">{t("finance.receipt.title")}</p>
            <p className="text-base font-semibold">{payment.receiptNumber ?? payment.number}</p>
            <p className="text-black/70">{t("finance.common.date")} : <span className="text-black">{formatDate(payment.paidOn)}</span></p>
          </div>
        </header>

        <section className="mt-5 rounded border border-black/15 p-3">
          <p className="text-[11px] font-bold tracking-wider text-black/60 uppercase">{t("finance.receipt.receivedFrom")}</p>
          <p className="font-bold">{payment.partyName ?? t("finance.payments.otherParty")}</p>
          {payment.customer ? (
            <>
              <p className="text-black/70">{payment.customer.code}</p>
              <p>{[payment.customer.address, payment.customer.city, payment.customer.country].filter(Boolean).join(", ")}</p>
              <p className="text-black/70">{[payment.customer.phone, payment.customer.email].filter(Boolean).join(" · ")}</p>
            </>
          ) : null}
        </section>

        <section className="mt-4 rounded border-2 border-black/70 p-4 text-center">
          <p className="text-[11px] font-bold tracking-wider text-black/60 uppercase">{t("finance.receipt.amountReceived")}</p>
          <p className="tabular mt-1 text-3xl font-black">{formatMoney(payment.amount, currency)}</p>
          <p className="mt-1 text-black/70">
            {t("finance.common.method")} : {payment.paymentMethod.name}
            {payment.reference ? ` · ${t("finance.common.reference")} ${payment.reference}` : ""}
          </p>
        </section>

        {payment.allocations.length > 0 ? (
          <table className="mt-5 w-full border-collapse">
            <thead>
              <tr className="border-b border-black/60 text-[11px] tracking-wider uppercase">
                <th className="py-1.5 text-start">{t("finance.receipt.appliedTo")}</th>
                <th className="py-1.5 text-end">{t("finance.common.total")}</th>
                <th className="py-1.5 text-end">{t("finance.payments.allocated")}</th>
                <th className="py-1.5 text-end">{t("finance.common.balance")}</th>
              </tr>
            </thead>
            <tbody>
              {payment.allocations.map((allocation) => (
                <tr key={allocation.id} className="border-b border-black/10">
                  <td className="py-1.5 font-medium">{allocation.documentNumber}</td>
                  <td className="tabular py-1.5 text-end">{formatMoney(allocation.documentTotal, currency)}</td>
                  <td className="tabular py-1.5 text-end font-semibold">{formatMoney(allocation.amount, currency)}</td>
                  <td className="tabular py-1.5 text-end">{formatMoney(allocation.documentBalance, currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}

        {Number(payment.unallocatedAmount) > 0 ? (
          <p className="mt-3 text-sm">{t("finance.receipt.advanceLine", { amount: formatMoney(payment.unallocatedAmount, currency) })}</p>
        ) : null}

        <section className="mt-10 grid grid-cols-2 gap-8 text-[12px]">
          <div>
            <p className="border-t border-black/40 pt-1 text-black/70">{t("finance.receipt.payerSignature")}</p>
          </div>
          <div>
            <p className="border-t border-black/40 pt-1 text-black/70">{t("finance.receipt.cashierSignature")}</p>
          </div>
        </section>

        <footer className="mt-8 border-t border-black/20 pt-3 text-center text-[11px] text-black/60">
          {settings.documentFooter ? <p className="whitespace-pre-line">{settings.documentFooter}</p> : null}
          <p>{t("finance.paper.generated", { date: formatDate(new Date()) })}</p>
        </footer>
      </article>
    </>
  );
}
