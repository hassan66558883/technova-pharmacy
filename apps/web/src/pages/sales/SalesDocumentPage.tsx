import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Printer } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { Button } from "@/components/ui/Button";
import { TableSkeleton } from "@/components/ui/Cards";
import { ErrorNotice } from "@/components/ui/Spinner";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatMoney } from "@/utils/format";
import { SalesPaper, useCurrency, type PaperLine } from "./shared";
import type { CompanyHeader, CreditNoteRow, DocumentSettings, InvoiceRow, QuotationRow, SalesOrderRow } from "./types";

type Kind = "quotation" | "order" | "invoice" | "creditNote";

const ROUTES: Record<Kind, { path: string; back: string; key: string }> = {
  quotation: { path: "/ventes/devis", back: "/ventes/devis", key: "quotation" },
  order: { path: "/ventes/commandes", back: "/ventes/commandes", key: "order" },
  invoice: { path: "/ventes/factures", back: "/ventes/factures", key: "invoice" },
  creditNote: { path: "/ventes/avoirs", back: "/ventes/avoirs", key: "creditNote" },
};

interface DocumentPayload {
  company: CompanyHeader;
  settings: DocumentSettings;
  quotation?: QuotationRow;
  order?: SalesOrderRow;
  invoice?: InvoiceRow;
  creditNote?: CreditNoteRow;
}

/** Document imprimable bilingue (`.paper`) : devis, bon de commande, facture, avoir. En impression, seule la feuille reste. */
export function SalesDocumentPage({ kind }: { kind: Kind }) {
  const { t, i18n } = useTranslation();
  const { id = "" } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const currency = useCurrency();
  const route = ROUTES[kind];
  const doc = useQuery({ queryKey: ["sales", "document", kind, id], queryFn: () => api<DocumentPayload>(`${route.path}/${id}/document`) });
  const arabic = i18n.language === "ar";
  const label = (line: { productName?: string | null; productNameAr?: string | null; description?: string }) => (arabic && line.productNameAr ? line.productNameAr : (line.productName ?? line.description ?? ""));

  const paper = () => {
    const data = doc.data;
    if (!data) return null;
    if (kind === "quotation" && data.quotation) {
      const d = data.quotation;
      return <SalesPaper company={data.company} settings={data.settings} title={t("sales.paper.titles.quotation")} number={d.number} currency={d.currency || currency} customer={d.customer} totals={d} notes={d.terms ?? d.notes}
        meta={[{ label: t("common.date"), value: formatDate(d.quoteDate) }, { label: t("sales.quotations.validUntil"), value: formatDate(d.validUntil) }, ...(d.salesRep ? [{ label: t("sales.common.salesRep"), value: d.salesRep.fullName }] : [])]}
        lines={d.items.map((i): PaperLine => ({ code: i.productCode, label: label(i), quantity: i.quantity, unit: i.unitSymbol, unitPrice: i.unitPrice, discountPercent: i.discountPercent, taxRatePercent: i.taxRatePercent, lineTotal: i.lineTotal }))} />;
    }
    if (kind === "order" && data.order) {
      const d = data.order;
      return <SalesPaper company={data.company} settings={data.settings} title={t("sales.paper.titles.order")} number={d.number} currency={d.currency || currency} customer={d.customer} totals={d} notes={d.notes}
        meta={[{ label: t("common.date"), value: formatDate(d.orderDate) }, { label: t("sales.orders.paymentMode"), value: t(`sales.paymentModes.${d.paymentMode}`) }, { label: t("sales.common.warehouse"), value: d.warehouse.name }, ...(d.customerReference ? [{ label: t("sales.orders.customerReference"), value: d.customerReference }] : []), ...(d.deliveryAddress ? [{ label: t("sales.orders.deliveryAddress"), value: `${d.deliveryAddress.address}${d.deliveryAddress.city ? `, ${d.deliveryAddress.city}` : ""}` }] : [])]}
        lines={d.items.map((i): PaperLine => ({ code: i.productCode, label: label(i), quantity: i.quantity, unit: i.unitSymbol, unitPrice: i.unitPrice, discountPercent: i.discountPercent, taxRatePercent: i.taxRatePercent, lineTotal: i.lineTotal }))} />;
    }
    if (kind === "invoice" && data.invoice) {
      const d = data.invoice;
      return <SalesPaper company={data.company} settings={data.settings} title={d.status === "DRAFT" ? t("sales.paper.titles.invoiceDraft") : t("sales.paper.titles.invoice")} number={d.number} currency={d.currency || currency} customer={d.customer} totals={d} notes={d.notes}
        meta={[{ label: t("sales.invoices.issueDate"), value: formatDate(d.issueDate) }, { label: t("sales.invoices.dueDate"), value: formatDate(d.dueDate) }, { label: t("sales.orders.paymentMode"), value: t(`sales.paymentModes.${d.paymentMode}`) }, ...(d.salesOrder ? [{ label: t("sales.orders.one"), value: d.salesOrder.number }] : []), ...(d.delivery ? [{ label: t("sales.orders.delivery"), value: d.delivery.number }] : []), ...(d.status === "CANCELLED" ? [{ label: t("common.status"), value: t("status.CANCELLED") }] : [])]}
        lines={d.items.map((i): PaperLine => ({ code: i.productCode, label: label(i), batch: i.batchNumber ? `${i.batchNumber}${i.batchExpiresAt ? ` · ${formatDate(i.batchExpiresAt)}` : ""}` : null, quantity: i.quantity, unit: i.unitSymbol, unitPrice: i.unitPrice, discountPercent: i.discountPercent, taxRatePercent: i.taxRatePercent, lineTotal: i.lineTotal }))}
        footerLines={[t("sales.paper.balanceDue", { value: formatMoney(d.balance, d.currency || currency) }), ...(Number(d.creditApplied) > 0 ? [t("sales.paper.creditApplied", { value: formatMoney(d.creditApplied, d.currency || currency) })] : []), ...(Number(d.amountPaid) > 0 ? [t("sales.paper.amountPaid", { value: formatMoney(d.amountPaid, d.currency || currency) })] : [])]} />;
    }
    if (kind === "creditNote" && data.creditNote) {
      const d = data.creditNote;
      return <SalesPaper company={data.company} settings={data.settings} title={t("sales.paper.titles.creditNote")} number={d.number} currency={d.currency || currency} customer={d.customer} totals={null} notes={d.notes}
        meta={[{ label: t("common.date"), value: formatDate(d.issueDate) }, ...(d.invoice ? [{ label: t("sales.invoices.one"), value: d.invoice.number }] : []), ...(d.salesReturn ? [{ label: t("sales.returns.one"), value: d.salesReturn.number }] : [])]}
        lines={d.items.map((i): PaperLine => ({ code: i.productCode, label: i.description, quantity: i.quantity, unitPrice: i.unitPrice, lineTotal: i.lineTotal }))}
        footerLines={[`${t("sales.common.reason")} : ${d.reason}`, t("sales.paper.creditTotal", { value: formatMoney(d.total, d.currency || currency) })]} />;
    }
    return null;
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Button variant="secondary" icon={<ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />} onClick={() => navigate(`${route.back}?id=${id}`)}>{t("common.back")}</Button>
        <Button icon={<Printer className="size-4" aria-hidden />} disabled={!doc.data} onClick={() => window.print()}>{t("sales.common.print")}</Button>
      </div>
      {doc.isLoading ? <TableSkeleton rows={6} columns={4} /> : doc.error ? <ErrorNotice message={apiErrorMessage(doc.error, t)} /> : paper()}
    </div>
  );
}
