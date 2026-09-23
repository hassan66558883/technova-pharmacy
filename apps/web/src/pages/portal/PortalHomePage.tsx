import { useQuery } from "@tanstack/react-query";
import { CircleAlert, FileText, Receipt, ShoppingBasket, Truck, Wallet } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { SectionCard, StatCard, StatCardSkeleton, TableSkeleton } from "@/components/ui/Cards";
import { PageHeader } from "@/components/ui/PageHeader";
import { ErrorNotice } from "@/components/ui/Spinner";
import { EmptyState, TableShell, Td, Th, Tr } from "@/components/ui/Table";
import { api, apiList } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatMoney } from "@/utils/format";
import type { PortalDelivery, PortalInvoice, PortalMe, PortalOrder } from "./types";

/** L'accueil du portail : où en est mon compte, mes dernières commandes, ce qui m'attend. */
export function PortalHomePage() {
  const { t } = useTranslation();

  const me = useQuery({ queryKey: ["portal", "me"], queryFn: () => api<PortalMe>("/portail/moi"), retry: false });
  const orders = useQuery({ queryKey: ["portal", "orders", "recent"], queryFn: () => apiList<PortalOrder>("/portail/commandes", { query: { pageSize: 5 } }) });
  const deliveries = useQuery({ queryKey: ["portal", "deliveries", "recent"], queryFn: () => apiList<PortalDelivery>("/portail/livraisons", { query: { pageSize: 5 } }) });
  const invoices = useQuery({ queryKey: ["portal", "invoices", "recent"], queryFn: () => apiList<PortalInvoice>("/portail/factures", { query: { pageSize: 20 } }) });

  if (me.isError) return <ErrorNotice message={apiErrorMessage(me.error, t)} />;

  const currency = me.data?.balance.currency ?? "XAF";
  const overdue = (invoices.data?.data ?? []).filter((invoice) => invoice.status === "OVERDUE");

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={me.data ? t("portal.home.greeting", { name: me.data.customer.name }) : t("portal.home.title")}
        subtitle={me.data ? t("portal.home.subtitle", { code: me.data.customer.code }) : undefined}
        breadcrumbs={false}
        actions={
          <Link to="/portail/catalogue">
            <Button icon={<ShoppingBasket className="size-4" aria-hidden />}>{t("portal.home.newOrder")}</Button>
          </Link>
        }
      />

      {overdue.length > 0 ? (
        <div className="border-bad-100 bg-bad-50 text-bad-700 flex items-start gap-3 rounded-xl border px-4 py-3">
          <CircleAlert className="mt-0.5 size-5 shrink-0" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold">{t("portal.home.overdueTitle", { count: overdue.length })}</p>
            <p className="text-xs">
              {t("portal.home.overdueBody", { value: formatMoney(String(overdue.reduce((sum, invoice) => sum + Number(invoice.balance), 0)), currency) })}
            </p>
          </div>
          <Link to="/portail/factures" className="shrink-0 text-xs font-bold underline">
            {t("portal.home.seeInvoices")}
          </Link>
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {me.isLoading || !me.data ? (
          <>
            <StatCardSkeleton />
            <StatCardSkeleton />
            <StatCardSkeleton />
            <StatCardSkeleton />
          </>
        ) : (
          <>
            <StatCard label={t("portal.home.balance")} value={formatMoney(me.data.balance.balance, currency)} icon={<Wallet className="size-4" aria-hidden />} tone={Number(me.data.balance.overdue) > 0 ? "warning" : "default"} caption={t("portal.home.overdueCaption", { value: formatMoney(me.data.balance.overdue, currency) })} />
            <StatCard label={t("portal.home.available")} value={formatMoney(me.data.balance.available, currency)} tone={Number(me.data.balance.available) < 0 ? "critical" : "success"} caption={t("portal.home.creditLimit", { value: formatMoney(me.data.balance.creditLimit, currency) })} />
            <StatCard label={t("portal.home.pendingOrders")} value={me.data.counters.pendingOrders} icon={<FileText className="size-4" aria-hidden />} to="/portail/commandes" />
            <StatCard label={t("portal.home.openDeliveries")} value={me.data.counters.openDeliveries} icon={<Truck className="size-4" aria-hidden />} to="/portail/livraisons" />
          </>
        )}
      </div>

      <SectionCard title={t("portal.home.lastOrders")} actions={<Link to="/portail/commandes" className="text-brand-700 text-[13px] font-semibold hover:underline">{t("portal.home.seeAll")}</Link>}>
        {orders.isLoading ? (
          <TableSkeleton rows={3} columns={4} />
        ) : (orders.data?.data ?? []).length === 0 ? (
          <EmptyState icon={<FileText className="size-6" aria-hidden />} title={t("portal.orders.empty")} description={t("portal.orders.emptyHint")} action={<Link to="/portail/catalogue"><Button>{t("portal.home.newOrder")}</Button></Link>} />
        ) : (
          <TableShell minWidth="34rem">
            <thead>
              <tr>
                <Th>{t("portal.common.number")}</Th>
                <Th>{t("common.date")}</Th>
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
        )}
      </SectionCard>

      <SectionCard title={t("portal.home.lastDeliveries")} actions={<Link to="/portail/livraisons" className="text-brand-700 text-[13px] font-semibold hover:underline">{t("portal.home.seeAll")}</Link>}>
        {deliveries.isLoading ? (
          <TableSkeleton rows={3} columns={3} />
        ) : (deliveries.data?.data ?? []).length === 0 ? (
          <EmptyState icon={<Truck className="size-6" aria-hidden />} title={t("portal.deliveries.empty")} description={t("portal.deliveries.emptyHint")} />
        ) : (
          <TableShell minWidth="30rem">
            <thead>
              <tr>
                <Th>{t("portal.common.number")}</Th>
                <Th>{t("portal.deliveries.plannedAt")}</Th>
                <Th>{t("common.status")}</Th>
              </tr>
            </thead>
            <tbody>
              {(deliveries.data?.data ?? []).map((delivery) => (
                <Tr key={delivery.id}>
                  <Td>
                    <Link to={`/portail/livraisons/${delivery.id}`} className="text-brand-700 font-semibold hover:underline">
                      {delivery.number}
                    </Link>
                  </Td>
                  <Td className="tabular text-xs">{formatDate(delivery.plannedAt)}</Td>
                  <Td>
                    <StatusBadge status={delivery.status} />
                  </Td>
                </Tr>
              ))}
            </tbody>
          </TableShell>
        )}
      </SectionCard>

      {me.data?.customer.salesRep ? (
        <SectionCard title={t("portal.home.contact")} bodyClassName="p-5">
          <p className="text-ink-800 text-sm font-semibold">{me.data.customer.salesRep.fullName}</p>
          <p className="text-ink-500 text-xs">{me.data.customer.salesRep.email}</p>
          {me.data.customer.salesRep.phone ? (
            <a href={`tel:${me.data.customer.salesRep.phone}`} className="text-brand-700 mt-1 inline-block text-sm font-semibold hover:underline">
              {me.data.customer.salesRep.phone}
            </a>
          ) : null}
        </SectionCard>
      ) : null}

      <div className="flex justify-center print:hidden">
        <Link to="/portail/releve" className="text-brand-700 inline-flex items-center gap-2 text-[13px] font-semibold hover:underline">
          <Receipt className="size-4" aria-hidden />
          {t("portal.home.seeStatement")}
        </Link>
      </div>
    </div>
  );
}
