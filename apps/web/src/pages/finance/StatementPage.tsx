import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Printer } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Field";
import { PageHeader } from "@/components/ui/PageHeader";
import { ErrorNotice, PageLoader } from "@/components/ui/Spinner";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatMoney } from "@/utils/format";
import type { CustomerStatement } from "./types";

/**
 * État de compte client (§34), imprimable. Rendu dans la langue active, en
 * droite-à-gauche en arabe : le même relevé sert au comptoir et au courrier.
 */
export function StatementPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { customerId = "" } = useParams();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const statement = useQuery({
    queryKey: ["finance", "statement", customerId, from, to],
    queryFn: () => api<CustomerStatement>(`/finance/creances/${customerId}/releve`, { query: { from: from || undefined, to: to || undefined } }),
  });

  if (statement.isLoading) return <PageLoader />;
  if (statement.error || !statement.data) return <ErrorNotice message={apiErrorMessage(statement.error, t)} />;
  const data = statement.data;
  const currency = data.customer.currency;

  return (
    <>
      <div className="print:hidden">
        <PageHeader
          title={t("finance.statement.title")}
          subtitle={data.customer.name}
          actions={
            <>
              <Input type="date" label={t("common.from")} value={from} onChange={(e) => setFrom(e.target.value)} wrapperClassName="w-40" />
              <Input type="date" label={t("common.to")} value={to} onChange={(e) => setTo(e.target.value)} wrapperClassName="w-40" />
              <Button variant="secondary" icon={<ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />} onClick={() => navigate("/finance/creances")}>{t("common.back")}</Button>
              <Button icon={<Printer className="size-4" aria-hidden />} onClick={() => window.print()}>{t("finance.common.print")}</Button>
            </>
          }
        />
      </div>

      <article className="paper mx-auto max-w-4xl rounded-lg border border-black/10 bg-white p-8 text-[13px] text-black shadow-sm print:max-w-none print:rounded-none print:border-0 print:p-0 print:shadow-none" dir={i18n.dir()}>
        <header className="flex items-start justify-between gap-6 border-b-2 border-black/80 pb-4">
          <div className="flex items-start gap-4">
            {data.company.logoUrl ? <img src={data.company.logoUrl} alt={data.company.name} className="h-16 w-auto object-contain" /> : null}
            <div>
              <p className="text-lg font-bold">{data.company.name}</p>
              {data.company.legalName && data.company.legalName !== data.company.name ? <p>{data.company.legalName}</p> : null}
              <p className="text-black/70">{[data.company.address, data.company.city, data.company.country].filter(Boolean).join(", ")}</p>
              <p className="text-black/70">{[data.company.phone, data.company.email].filter(Boolean).join(" · ")}</p>
              {data.company.taxNumber ? <p className="text-black/70">{t("finance.paper.taxNumber")} {data.company.taxNumber}</p> : null}
            </div>
          </div>
          <div className="text-end">
            <p className="text-2xl font-black tracking-tight uppercase">{t("finance.statement.title")}</p>
            <p className="text-black/70">{t("finance.statement.period")} : <span className="text-black">{data.from ? formatDate(data.from) : t("finance.statement.origin")} — {formatDate(data.to)}</span></p>
          </div>
        </header>

        <section className="mt-5 grid gap-4 sm:grid-cols-2">
          <div className="rounded border border-black/15 p-3">
            <p className="text-[11px] font-bold tracking-wider text-black/60 uppercase">{t("finance.common.customer")}</p>
            <p className="font-bold">{data.customer.name}</p>
            {data.customer.legalName && data.customer.legalName !== data.customer.name ? <p>{data.customer.legalName}</p> : null}
            <p className="text-black/70">{data.customer.code}</p>
            <p>{[data.customer.address, data.customer.city, data.customer.country].filter(Boolean).join(", ")}</p>
            <p className="text-black/70">{[data.customer.phone, data.customer.email].filter(Boolean).join(" · ")}</p>
          </div>
          <div className="rounded border border-black/15 p-3">
            <p className="text-[11px] font-bold tracking-wider text-black/60 uppercase">{t("finance.statement.summary")}</p>
            <p>{t("finance.statement.openingBalance")} : <span className="tabular font-semibold">{formatMoney(data.openingBalance, currency)}</span></p>
            <p>{t("finance.statement.invoiced")} : <span className="tabular">{formatMoney(data.totalInvoiced, currency)}</span></p>
            <p>{t("finance.statement.credited")} : <span className="tabular">{formatMoney(data.totalCredited, currency)}</span></p>
            <p>{t("finance.statement.paid")} : <span className="tabular">{formatMoney(data.totalPaid, currency)}</span></p>
            <p className="mt-1 border-t border-black/20 pt-1 text-base font-bold">
              {t("finance.statement.closingBalance")} : <span className="tabular">{formatMoney(data.closingBalance, currency)}</span>
            </p>
            {Number(data.unallocatedAdvances) > 0 ? (
              <p className="text-black/70">{t("finance.statement.advances")} : <span className="tabular">{formatMoney(data.unallocatedAdvances, currency)}</span></p>
            ) : null}
          </div>
        </section>

        <table className="mt-5 w-full border-collapse">
          <thead>
            <tr className="border-b border-black/60 text-[11px] tracking-wider uppercase">
              <th className="py-1.5 text-start">{t("finance.common.date")}</th>
              <th className="py-1.5 text-start">{t("finance.statement.document")}</th>
              <th className="py-1.5 text-start">{t("finance.common.number")}</th>
              <th className="py-1.5 text-end">{t("finance.statement.debit")}</th>
              <th className="py-1.5 text-end">{t("finance.statement.credit")}</th>
              <th className="py-1.5 text-end">{t("finance.common.balance")}</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-black/10">
              <td className="py-1.5" colSpan={5}>{t("finance.statement.openingBalance")}</td>
              <td className="tabular py-1.5 text-end font-semibold">{formatMoney(data.openingBalance, currency)}</td>
            </tr>
            {data.entries.map((entry) => (
              <tr key={`${entry.kind}-${entry.id}`} className="border-b border-black/10">
                <td className="tabular py-1.5">{formatDate(entry.date)}</td>
                <td className="py-1.5">{t(`finance.statement.kinds.${entry.kind}`)}</td>
                <td className="py-1.5">
                  {entry.number}
                  {entry.label ? <span className="block text-[11px] text-black/60">{entry.label}</span> : null}
                </td>
                <td className="tabular py-1.5 text-end">{Number(entry.debit) > 0 ? formatMoney(entry.debit, currency) : "—"}</td>
                <td className="tabular py-1.5 text-end">{Number(entry.credit) > 0 ? formatMoney(entry.credit, currency) : "—"}</td>
                <td className="tabular py-1.5 text-end font-semibold">{formatMoney(entry.balance, currency)}</td>
              </tr>
            ))}
            <tr className="border-t-2 border-black/80 text-base font-bold">
              <td className="py-1.5" colSpan={3}>{t("finance.statement.closingBalance")}</td>
              <td className="tabular py-1.5 text-end">{formatMoney(data.totalInvoiced, currency)}</td>
              <td className="tabular py-1.5 text-end">{formatMoney(String(Number(data.totalCredited) + Number(data.totalPaid)), currency)}</td>
              <td className="tabular py-1.5 text-end">{formatMoney(data.closingBalance, currency)}</td>
            </tr>
          </tbody>
        </table>

        <footer className="mt-8 border-t border-black/20 pt-3 text-center text-[11px] text-black/60">
          {data.settings.documentFooter ? <p className="whitespace-pre-line">{data.settings.documentFooter}</p> : null}
          <p>{t("finance.paper.generated", { date: formatDate(new Date()) })}</p>
        </footer>
      </article>
    </>
  );
}
