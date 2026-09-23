import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Printer, Receipt } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router-dom";
import { StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { TableSkeleton } from "@/components/ui/Cards";
import { PageHeader } from "@/components/ui/PageHeader";
import { ErrorNotice } from "@/components/ui/Spinner";
import { EmptyState, Pagination, TableShell, Td, Th, Tr } from "@/components/ui/Table";
import { SalesPaper, type PaperLine } from "@/pages/sales/shared";
import type { CompanyHeader, DocumentSettings, InvoiceRow } from "@/pages/sales/types";
import { api, apiList } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatMoney } from "@/utils/format";
import type { PortalInvoice } from "./types";

/** Mes factures : la liste, puis la même feuille imprimable que celle du commercial. */
export function PortalInvoicesPage() {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);
  const invoices = useQuery({ queryKey: ["portal", "invoices", page], queryFn: () => apiList<PortalInvoice>("/portail/factures", { query: { page, pageSize: 25 } }) });

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t("portal.invoices.title")}
        subtitle={t("portal.invoices.subtitle")}
        breadcrumbs={false}
        actions={
          <Link to="/portail/releve">
            <Button variant="secondary">{t("portal.nav.statement")}</Button>
          </Link>
        }
      />

      {invoices.isLoading ? (
        <TableSkeleton rows={5} columns={5} />
      ) : invoices.isError ? (
        <ErrorNotice message={apiErrorMessage(invoices.error, t)} />
      ) : (invoices.data?.data ?? []).length === 0 ? (
        <div className="card">
          <EmptyState icon={<Receipt className="size-6" aria-hidden />} title={t("portal.invoices.empty")} description={t("portal.invoices.emptyHint")} />
        </div>
      ) : (
        <div className="card overflow-hidden">
          <TableShell minWidth="42rem">
            <thead>
              <tr>
                <Th>{t("portal.common.number")}</Th>
                <Th>{t("portal.invoices.issueDate")}</Th>
                <Th>{t("portal.invoices.dueDate")}</Th>
                <Th>{t("common.status")}</Th>
                <Th align="end">{t("portal.common.total")}</Th>
                <Th align="end">{t("portal.invoices.balance")}</Th>
              </tr>
            </thead>
            <tbody>
              {(invoices.data?.data ?? []).map((invoice) => (
                <Tr key={invoice.id}>
                  <Td>
                    <Link to={`/portail/factures/${invoice.id}`} className="text-brand-700 font-semibold hover:underline">
                      {invoice.number}
                    </Link>
                  </Td>
                  <Td className="tabular text-xs">{formatDate(invoice.issueDate)}</Td>
                  <Td className="tabular text-xs">{formatDate(invoice.dueDate)}</Td>
                  <Td>
                    <StatusBadge status={invoice.status} />
                  </Td>
                  <Td align="end" className="tabular">
                    {formatMoney(invoice.total, invoice.currency)}
                  </Td>
                  <Td align="end" className="tabular font-semibold">
                    {formatMoney(invoice.balance, invoice.currency)}
                  </Td>
                </Tr>
              ))}
            </tbody>
          </TableShell>
          {invoices.data ? (
            <Pagination page={invoices.data.meta.page} pageSize={invoices.data.meta.pageSize} total={invoices.data.meta.total} totalPages={invoices.data.meta.totalPages} onPageChange={setPage} />
          ) : null}
        </div>
      )}
    </div>
  );
}

interface InvoiceDocument {
  company: CompanyHeader;
  settings: DocumentSettings;
  invoice: InvoiceRow;
}

export function PortalInvoiceDocumentPage() {
  const { t, i18n } = useTranslation();
  const { id = "" } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const document = useQuery({ queryKey: ["portal", "invoice", id, "document"], queryFn: () => api<InvoiceDocument>(`/portail/factures/${id}/document`), retry: false });

  if (document.isLoading) return <TableSkeleton rows={5} columns={4} />;
  if (document.isError || !document.data) {
    return (
      <div className="card">
        <EmptyState title={t("portal.invoices.notFound")} description={apiErrorMessage(document.error, t)} action={<Button variant="secondary" onClick={() => navigate("/portail/factures")}>{t("common.back")}</Button>} />
      </div>
    );
  }

  const { company, settings, invoice } = document.data;
  const arabic = i18n.language === "ar";

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Button variant="secondary" icon={<ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />} onClick={() => navigate("/portail/factures")}>
          {t("common.back")}
        </Button>
        <Button icon={<Printer className="size-4" aria-hidden />} onClick={() => window.print()}>
          {t("portal.invoices.print")}
        </Button>
      </div>
      <SalesPaper
        company={company}
        settings={settings}
        title={t("portal.invoices.paperTitle")}
        number={invoice.number}
        currency={invoice.currency}
        customer={invoice.customer}
        totals={invoice}
        notes={invoice.notes}
        meta={[
          { label: t("portal.invoices.issueDate"), value: formatDate(invoice.issueDate) },
          { label: t("portal.invoices.dueDate"), value: formatDate(invoice.dueDate) },
          { label: t("portal.orders.paymentMode"), value: t(`portal.paymentModes.${invoice.paymentMode}`, { defaultValue: invoice.paymentMode }) },
          ...(invoice.salesOrder ? [{ label: t("portal.deliveries.order"), value: invoice.salesOrder.number }] : []),
        ]}
        lines={invoice.items.map(
          (item): PaperLine => ({
            code: item.productCode,
            label: arabic && item.productNameAr ? item.productNameAr : (item.productName ?? item.description),
            quantity: item.quantity,
            unit: item.unitSymbol,
            unitPrice: item.unitPrice,
            discountPercent: item.discountPercent,
            taxRatePercent: item.taxRatePercent,
            lineTotal: item.lineTotal,
          }),
        )}
        footerLines={[t("portal.invoices.balanceDue", { value: formatMoney(invoice.balance, invoice.currency) })]}
      />
    </div>
  );
}
