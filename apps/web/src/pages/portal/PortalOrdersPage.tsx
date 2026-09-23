import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, FileText, Truck } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router-dom";
import { StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Detail, SectionCard, TableSkeleton } from "@/components/ui/Cards";
import { PageHeader } from "@/components/ui/PageHeader";
import { ErrorNotice } from "@/components/ui/Spinner";
import { EmptyState, Pagination, TableShell, Td, Th, Tr } from "@/components/ui/Table";
import { api, apiList } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatMoney, formatPercent, formatQuantity } from "@/utils/format";
import { productLabel, type PortalOrder } from "./types";

/** Mes commandes : la liste, puis la fiche avec le suivi des livraisons qu'elle a engendrées. */
export function PortalOrdersPage() {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);
  const orders = useQuery({ queryKey: ["portal", "orders", page], queryFn: () => apiList<PortalOrder>("/portail/commandes", { query: { page, pageSize: 25 } }) });

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t("portal.orders.title")}
        subtitle={t("portal.orders.subtitle")}
        breadcrumbs={false}
        actions={
          <Link to="/portail/catalogue">
            <Button>{t("portal.home.newOrder")}</Button>
          </Link>
        }
      />

      {orders.isLoading ? (
        <TableSkeleton rows={5} columns={5} />
      ) : orders.isError ? (
        <ErrorNotice message={apiErrorMessage(orders.error, t)} />
      ) : (orders.data?.data ?? []).length === 0 ? (
        <div className="card">
          <EmptyState icon={<FileText className="size-6" aria-hidden />} title={t("portal.orders.empty")} description={t("portal.orders.emptyHint")} />
        </div>
      ) : (
        <div className="card overflow-hidden">
          <TableShell minWidth="40rem">
            <thead>
              <tr>
                <Th>{t("portal.common.number")}</Th>
                <Th>{t("common.date")}</Th>
                <Th>{t("portal.orders.reference")}</Th>
                <Th>{t("common.status")}</Th>
                <Th align="end">{t("portal.common.total")}</Th>
              </tr>
            </thead>
            <tbody>
              {(orders.data?.data ?? []).map((order) => (
                <Tr key={order.id}>
                  <Td>
                    <Link to={`/portail/commandes/${order.id}`} className="text-brand-700 font-semibold hover:underline">
                      {order.number}
                    </Link>
                  </Td>
                  <Td className="tabular text-xs">{formatDate(order.orderDate)}</Td>
                  <Td className="text-xs">{order.customerReference ?? "—"}</Td>
                  <Td>
                    <StatusBadge status={order.status} />
                  </Td>
                  <Td align="end" className="tabular font-semibold">
                    {formatMoney(order.total, order.currency)}
                  </Td>
                </Tr>
              ))}
            </tbody>
          </TableShell>
          {orders.data ? (
            <Pagination page={orders.data.meta.page} pageSize={orders.data.meta.pageSize} total={orders.data.meta.total} totalPages={orders.data.meta.totalPages} onPageChange={setPage} />
          ) : null}
        </div>
      )}
    </div>
  );
}

export function PortalOrderDetailPage() {
  const { t, i18n } = useTranslation();
  const { id = "" } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const order = useQuery({ queryKey: ["portal", "order", id], queryFn: () => api<PortalOrder>(`/portail/commandes/${id}`), retry: false });

  if (order.isLoading) return <TableSkeleton rows={5} columns={4} />;
  if (order.isError || !order.data) {
    return (
      <div className="card">
        <EmptyState title={t("portal.orders.notFound")} description={apiErrorMessage(order.error, t)} action={<Button variant="secondary" onClick={() => navigate("/portail/commandes")}>{t("common.back")}</Button>} />
      </div>
    );
  }

  const o = order.data;
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={o.number}
        subtitle={t("portal.orders.detailSubtitle", { date: formatDate(o.orderDate) })}
        breadcrumbs={false}
        actions={
          <Button variant="secondary" icon={<ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />} onClick={() => navigate("/portail/commandes")}>
            {t("common.back")}
          </Button>
        }
      />

      <SectionCard title={t("portal.orders.summary")} bodyClassName="p-5">
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Detail label={t("common.status")}>
            <StatusBadge status={o.status} />
          </Detail>
          <Detail label={t("portal.orders.paymentMode")}>{t(`portal.paymentModes.${o.paymentMode}`, { defaultValue: o.paymentMode })}</Detail>
          <Detail label={t("portal.orders.reference")}>{o.customerReference ?? "—"}</Detail>
          <Detail label={t("portal.orders.requestedDeliveryAt")}>{formatDate(o.requestedDeliveryAt)}</Detail>
          {o.deliveryAddress ? (
            <Detail label={t("portal.orders.deliveryAddress")} className="sm:col-span-2">
              {[o.deliveryAddress.label, o.deliveryAddress.address, o.deliveryAddress.city].filter(Boolean).join(", ")}
            </Detail>
          ) : null}
          {o.notes ? (
            <Detail label={t("portal.cart.notes")} className="sm:col-span-2">
              <span className="whitespace-pre-line">{o.notes}</span>
            </Detail>
          ) : null}
        </dl>
      </SectionCard>

      <SectionCard title={t("portal.orders.lines")}>
        <TableShell minWidth="40rem">
          <thead>
            <tr>
              <Th>{t("portal.common.product")}</Th>
              <Th align="end">{t("portal.common.quantity")}</Th>
              <Th align="end">{t("portal.common.delivered")}</Th>
              <Th align="end">{t("portal.common.unitPrice")}</Th>
              <Th align="end">{t("portal.common.discount")}</Th>
              <Th align="end">{t("portal.common.lineTotal")}</Th>
            </tr>
          </thead>
          <tbody>
            {o.items.map((item) => (
              <Tr key={item.id}>
                <Td>
                  <p className="text-ink-900 font-medium">{productLabel({ name: item.productName, nameAr: item.productNameAr }, i18n.language)}</p>
                  <p className="text-ink-500 font-mono text-[11px]">{item.productCode}</p>
                </Td>
                <Td align="end" className="tabular">
                  {formatQuantity(item.quantity)} {item.unitSymbol ?? ""}
                </Td>
                <Td align="end" className="tabular">
                  {formatQuantity(item.deliveredQuantity)}
                </Td>
                <Td align="end" className="tabular">
                  {formatMoney(item.unitPrice, o.currency)}
                </Td>
                <Td align="end" className="tabular">
                  {formatPercent(item.discountPercent)}
                </Td>
                <Td align="end" className="tabular font-semibold">
                  {formatMoney(item.lineTotal, o.currency)}
                </Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
        <dl className="border-ink-100 flex flex-col items-end gap-1 border-t px-5 py-4 text-sm">
          <div className="flex w-full max-w-xs justify-between">
            <dt className="text-ink-500">{t("portal.common.subtotal")}</dt>
            <dd className="tabular">{formatMoney(o.subtotal, o.currency)}</dd>
          </div>
          <div className="flex w-full max-w-xs justify-between">
            <dt className="text-ink-500">{t("portal.common.discountTotal")}</dt>
            <dd className="tabular">−{formatMoney(o.discountTotal, o.currency)}</dd>
          </div>
          <div className="flex w-full max-w-xs justify-between">
            <dt className="text-ink-500">{t("portal.common.taxTotal")}</dt>
            <dd className="tabular">{formatMoney(o.taxTotal, o.currency)}</dd>
          </div>
          <div className="border-ink-200 flex w-full max-w-xs justify-between border-t pt-1 text-base font-bold">
            <dt>{t("portal.common.total")}</dt>
            <dd className="tabular">{formatMoney(o.total, o.currency)}</dd>
          </div>
        </dl>
      </SectionCard>

      {o.deliveries.length > 0 ? (
        <SectionCard title={t("portal.orders.tracking")}>
          <TableShell minWidth="30rem">
            <thead>
              <tr>
                <Th>{t("portal.common.number")}</Th>
                <Th>{t("common.status")}</Th>
                <Th>{t("portal.deliveries.plannedAt")}</Th>
              </tr>
            </thead>
            <tbody>
              {o.deliveries.map((delivery) => (
                <Tr key={delivery.id}>
                  <Td>
                    <Link to={`/portail/livraisons/${delivery.id}`} className="text-brand-700 font-semibold hover:underline">
                      <Truck className="me-1.5 inline size-3.5" aria-hidden />
                      {delivery.number}
                    </Link>
                  </Td>
                  <Td>
                    <StatusBadge status={delivery.status} />
                  </Td>
                  <Td className="tabular text-xs">{formatDate(delivery.plannedAt)}</Td>
                </Tr>
              ))}
            </tbody>
          </TableShell>
        </SectionCard>
      ) : null}

      {o.invoices.length > 0 ? (
        <SectionCard title={t("portal.orders.invoices")}>
          <TableShell minWidth="30rem">
            <thead>
              <tr>
                <Th>{t("portal.common.number")}</Th>
                <Th>{t("common.status")}</Th>
                <Th align="end">{t("portal.common.total")}</Th>
                <Th align="end">{t("portal.invoices.balance")}</Th>
              </tr>
            </thead>
            <tbody>
              {o.invoices.map((invoice) => (
                <Tr key={invoice.id}>
                  <Td>
                    <Link to={`/portail/factures/${invoice.id}`} className="text-brand-700 font-semibold hover:underline">
                      {invoice.number}
                    </Link>
                  </Td>
                  <Td>
                    <StatusBadge status={invoice.status} />
                  </Td>
                  <Td align="end" className="tabular">
                    {formatMoney(invoice.total, o.currency)}
                  </Td>
                  <Td align="end" className="tabular font-semibold">
                    {formatMoney(invoice.balance, o.currency)}
                  </Td>
                </Tr>
              ))}
            </tbody>
          </TableShell>
        </SectionCard>
      ) : null}
    </div>
  );
}
