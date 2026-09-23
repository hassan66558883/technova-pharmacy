import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Printer } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/PageHeader";
import { ErrorNotice, PageLoader } from "@/components/ui/Spinner";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatDateTime, formatPercent, formatQuantity } from "@/utils/format";
import type { RecallReport } from "./types";

/**
 * Le rapport de rappel imprimable : une feuille `.paper` dans la langue
 * active, rendue depuis `GET /reglementation/rappels/:id/rapport`. Elle porte
 * ce qu'une autorité demande — lots, quantités, clients, taux de récupération.
 */
export function RecallReportPaper({ id, onBack }: { id: string; onBack: () => void }) {
  const { t, i18n } = useTranslation();
  const report = useQuery({ queryKey: ["regulatory", "recall", id, "report"], queryFn: () => api<RecallReport>(`/reglementation/rappels/${id}/rapport`) });

  if (report.isLoading) return <PageLoader />;
  if (report.error || !report.data) return <ErrorNotice message={apiErrorMessage(report.error, t)} />;
  const { recall, customers, customerCount, company, footer, printedAt, printedBy } = report.data;
  const cell = "border-ink-200 border px-2 py-1.5";

  return (
    <>
      <div className="print:hidden">
        <PageHeader
          title={`${t("regulatory.recalls.report")} ${recall.number}`}
          breadcrumbs={false}
          actions={
            <>
              <Button variant="secondary" icon={<ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />} onClick={onBack}>
                {t("common.back")}
              </Button>
              <Button icon={<Printer className="size-4" aria-hidden />} onClick={() => window.print()}>
                {t("regulatory.recalls.print")}
              </Button>
            </>
          }
        />
      </div>

      <article className="paper border-ink-200 mx-auto max-w-4xl rounded-lg border bg-white p-8 text-[13px] text-black print:max-w-none print:border-0 print:p-0" dir={i18n.dir()}>
        <header className="border-ink-200 flex flex-wrap items-start justify-between gap-6 border-b pb-5">
          <div className="flex items-start gap-4">
            {company?.logoUrl ? <img src={company.logoUrl} alt="" className="h-16 w-auto object-contain" /> : null}
            <div>
              <h1 className="text-xl font-bold">{company?.legalName ?? company?.name}</h1>
              <p className="text-ink-600">{[company?.address, company?.city, company?.country].filter(Boolean).join(", ")}</p>
              <p className="text-ink-600">{[company?.phone, company?.email].filter(Boolean).join(" · ")}</p>
            </div>
          </div>
          <div className="text-end">
            <p className="text-brand-700 text-2xl font-extrabold tracking-tight">{t("regulatory.recalls.paperTitle")}</p>
            <p className="text-lg font-semibold">{recall.number}</p>
            <p className="text-ink-600">
              {t("regulatory.recalls.openedAt")} : {formatDate(recall.openedAt)}
            </p>
            <p className="text-ink-600">
              {t("common.status")} : {t(`status.${recall.status}`)}
            </p>
          </div>
        </header>

        <section className="grid gap-6 py-5 sm:grid-cols-2">
          <div>
            <h2 className="text-ink-500 mb-1 text-[11px] font-bold tracking-wider uppercase">{t("regulatory.common.product")}</h2>
            <p className="font-semibold">{recall.product.name}</p>
            <p className="text-ink-600">{recall.product.code}</p>
            <p className="text-ink-600">
              {t("regulatory.recalls.severity")} : {t(`regulatory.severities.${recall.severity}`)}
            </p>
            <p className="text-ink-600">
              {t("regulatory.recalls.initiatedBy")} : {t(`regulatory.initiators.${recall.initiatedBy}`)}
            </p>
            {recall.reference ? (
              <p className="text-ink-600">
                {t("regulatory.recalls.reference")} : {recall.reference}
              </p>
            ) : null}
          </div>
          <div>
            <h2 className="text-ink-500 mb-1 text-[11px] font-bold tracking-wider uppercase">{t("regulatory.recalls.summary")}</h2>
            <p className="text-ink-600">
              {t("regulatory.recalls.affected")} : <span className="tabular font-semibold">{formatQuantity(recall.totals.quantityAffected)}</span>
            </p>
            <p className="text-ink-600">
              {t("regulatory.recalls.recovered")} : <span className="tabular font-semibold">{formatQuantity(recall.totals.quantityRecovered)}</span>
            </p>
            <p className="text-ink-600">
              {t("regulatory.recalls.recoveryRate")} : <span className="tabular font-semibold">{formatPercent(recall.totals.recoveryRate)}</span>
            </p>
            <p className="text-ink-600">
              {t("regulatory.recalls.affectedCustomers")} : <span className="tabular font-semibold">{customerCount}</span>
            </p>
          </div>
        </section>

        <section className="mb-5">
          <h2 className="text-ink-500 mb-1 text-[11px] font-bold tracking-wider uppercase">{t("regulatory.recalls.reason")}</h2>
          <p>{recall.reason}</p>
          {recall.actions ? (
            <>
              <h2 className="text-ink-500 mt-3 mb-1 text-[11px] font-bold tracking-wider uppercase">{t("regulatory.recalls.actions")}</h2>
              <p>{recall.actions}</p>
            </>
          ) : null}
        </section>

        <h2 className="text-ink-500 mb-1 text-[11px] font-bold tracking-wider uppercase">{t("regulatory.recalls.batches")}</h2>
        <table className="mb-5 w-full border-collapse">
          <thead>
            <tr className="bg-ink-50 text-[11px] tracking-wide uppercase">
              <th className={`${cell} text-start`}>{t("regulatory.common.batch")}</th>
              <th className={`${cell} text-start`}>{t("regulatory.common.expiresAt")}</th>
              <th className={`${cell} text-end`}>{t("regulatory.recalls.inStock")}</th>
              <th className={`${cell} text-end`}>{t("regulatory.recalls.sold")}</th>
              <th className={`${cell} text-end`}>{t("regulatory.recalls.recovered")}</th>
              <th className={`${cell} text-end`}>{t("regulatory.recalls.customersNotified")}</th>
            </tr>
          </thead>
          <tbody>
            {recall.items.map((item) => (
              <tr key={item.id}>
                <td className={`${cell} font-semibold`}>{item.batchNumber}</td>
                <td className={`${cell} tabular`}>{formatDate(item.expiresAt)}</td>
                <td className={`${cell} tabular text-end`}>{formatQuantity(item.quantityInStock)}</td>
                <td className={`${cell} tabular text-end`}>{formatQuantity(item.quantitySold)}</td>
                <td className={`${cell} tabular text-end`}>{formatQuantity(item.quantityRecovered)}</td>
                <td className={`${cell} tabular text-end`}>{item.customersNotified}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <h2 className="text-ink-500 mb-1 text-[11px] font-bold tracking-wider uppercase">{t("regulatory.recalls.affectedCustomers")}</h2>
        {customers.length === 0 ? (
          <p className="text-ink-600 mb-5">{t("regulatory.recalls.noCustomers")}</p>
        ) : (
          <table className="mb-5 w-full border-collapse">
            <thead>
              <tr className="bg-ink-50 text-[11px] tracking-wide uppercase">
                <th className={`${cell} text-start`}>{t("regulatory.common.customer")}</th>
                <th className={`${cell} text-start`}>{t("regulatory.common.batch")}</th>
                <th className={`${cell} text-end`}>{t("regulatory.common.quantity")}</th>
                <th className={`${cell} text-start`}>{t("regulatory.common.document")}</th>
                <th className={`${cell} text-start`}>{t("common.date")}</th>
              </tr>
            </thead>
            <tbody>
              {customers.map((row) => (
                <tr key={`${row.batchId}-${row.customerId}`}>
                  <td className={cell}>
                    <span className="font-semibold">{row.customerName}</span>
                    <span className="text-ink-500 block text-[11px]">{row.customerCode}</span>
                  </td>
                  <td className={cell}>{row.batchNumber}</td>
                  <td className={`${cell} tabular text-end`}>{formatQuantity(row.quantity)}</td>
                  <td className={cell}>{row.documentNumber ?? "—"}</td>
                  <td className={`${cell} tabular`}>{formatDate(row.documentDate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <footer className="border-ink-200 text-ink-600 mt-6 flex flex-wrap justify-between gap-3 border-t pt-4 text-[11px]">
          <span>
            {t("regulatory.recalls.printedBy")} : {printedBy} · {t("regulatory.recalls.printedAt")} : {formatDateTime(printedAt)}
          </span>
          {footer ? <span>{footer}</span> : null}
        </footer>
      </article>
    </>
  );
}
