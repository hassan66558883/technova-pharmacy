import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Truck } from "lucide-react";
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
import { formatDate, formatDateTime, formatQuantity } from "@/utils/format";
import { addressLines, productLabel, type PortalDelivery } from "./types";

/** Mes livraisons : le suivi, puis la preuve de livraison quand elle existe. */
export function PortalDeliveriesPage() {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);
  const deliveries = useQuery({ queryKey: ["portal", "deliveries", page], queryFn: () => apiList<PortalDelivery>("/portail/livraisons", { query: { page, pageSize: 25 } }) });

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title={t("portal.deliveries.title")} subtitle={t("portal.deliveries.subtitle")} breadcrumbs={false} />

      {deliveries.isLoading ? (
        <TableSkeleton rows={5} columns={4} />
      ) : deliveries.isError ? (
        <ErrorNotice message={apiErrorMessage(deliveries.error, t)} />
      ) : (deliveries.data?.data ?? []).length === 0 ? (
        <div className="card">
          <EmptyState icon={<Truck className="size-6" aria-hidden />} title={t("portal.deliveries.empty")} description={t("portal.deliveries.emptyHint")} />
        </div>
      ) : (
        <div className="card overflow-hidden">
          <TableShell minWidth="36rem">
            <thead>
              <tr>
                <Th>{t("portal.common.number")}</Th>
                <Th>{t("portal.deliveries.order")}</Th>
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
                  <Td className="text-xs">{delivery.salesOrder?.number ?? "—"}</Td>
                  <Td className="tabular text-xs">{formatDate(delivery.plannedAt)}</Td>
                  <Td>
                    <StatusBadge status={delivery.status} />
                  </Td>
                </Tr>
              ))}
            </tbody>
          </TableShell>
          {deliveries.data ? (
            <Pagination page={deliveries.data.meta.page} pageSize={deliveries.data.meta.pageSize} total={deliveries.data.meta.total} totalPages={deliveries.data.meta.totalPages} onPageChange={setPage} />
          ) : null}
        </div>
      )}
    </div>
  );
}

export function PortalDeliveryDetailPage() {
  const { t, i18n } = useTranslation();
  const { id = "" } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const delivery = useQuery({ queryKey: ["portal", "delivery", id], queryFn: () => api<PortalDelivery>(`/portail/livraisons/${id}`), retry: false });

  if (delivery.isLoading) return <TableSkeleton rows={4} columns={3} />;
  if (delivery.isError || !delivery.data) {
    return (
      <div className="card">
        <EmptyState title={t("portal.deliveries.notFound")} description={apiErrorMessage(delivery.error, t)} action={<Button variant="secondary" onClick={() => navigate("/portail/livraisons")}>{t("common.back")}</Button>} />
      </div>
    );
  }

  const d = delivery.data;
  const proven = Boolean(d.proof.at);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={d.number}
        subtitle={d.salesOrder ? t("portal.deliveries.fromOrder", { number: d.salesOrder.number }) : undefined}
        breadcrumbs={false}
        actions={
          <Button variant="secondary" icon={<ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />} onClick={() => navigate("/portail/livraisons")}>
            {t("common.back")}
          </Button>
        }
      />

      <SectionCard title={t("portal.deliveries.tracking")} bodyClassName="p-5">
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Detail label={t("common.status")}>
            <StatusBadge status={d.status} />
          </Detail>
          <Detail label={t("portal.deliveries.plannedAt")}>{formatDate(d.plannedAt)}</Detail>
          <Detail label={t("portal.deliveries.shippedAt")}>{d.shippedAt ? formatDateTime(d.shippedAt) : "—"}</Detail>
          <Detail label={t("portal.deliveries.deliveredAt")}>{d.deliveredAt ? formatDateTime(d.deliveredAt) : "—"}</Detail>
          <Detail label={t("portal.deliveries.address")} className="sm:col-span-2">
            {addressLines(d.address).length === 0 ? "—" : addressLines(d.address).map((line) => <span key={line} className="block">{line}</span>)}
          </Detail>
          <Detail label={t("portal.deliveries.driver")}>{d.driver?.name ?? "—"}</Detail>
          <Detail label={t("portal.deliveries.packages")}>{d.packages ?? "—"}</Detail>
        </dl>
        {d.failedReason ? <p className="bg-bad-50 text-bad-700 mt-4 rounded-lg px-3 py-2 text-sm">{t("portal.deliveries.failed", { reason: d.failedReason })}</p> : null}
      </SectionCard>

      <SectionCard title={t("portal.deliveries.lines")}>
        <TableShell minWidth="30rem">
          <thead>
            <tr>
              <Th>{t("portal.common.product")}</Th>
              <Th align="end">{t("portal.common.quantity")}</Th>
              <Th align="end">{t("portal.common.delivered")}</Th>
            </tr>
          </thead>
          <tbody>
            {d.items.map((item) => (
              <Tr key={item.id}>
                <Td>
                  <p className="text-ink-900 font-medium">{productLabel({ name: item.productName, nameAr: item.productNameAr }, i18n.language)}</p>
                  <p className="text-ink-500 font-mono text-[11px]">{item.productCode}</p>
                </Td>
                <Td align="end" className="tabular">
                  {formatQuantity(item.quantity)} {item.unitSymbol ?? ""}
                </Td>
                <Td align="end" className="tabular font-semibold">
                  {formatQuantity(item.deliveredQuantity)}
                </Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      </SectionCard>

      {proven ? (
        <SectionCard title={t("portal.deliveries.proof")} bodyClassName="p-5">
          <dl className="grid gap-4 sm:grid-cols-3">
            <Detail label={t("portal.deliveries.recipient")}>{d.proof.recipientName ?? "—"}</Detail>
            <Detail label={t("portal.deliveries.provenAt")}>{d.proof.at ? formatDateTime(d.proof.at) : "—"}</Detail>
            <Detail label={t("portal.deliveries.comment")}>{d.proof.comment ?? "—"}</Detail>
          </dl>
          <div className="mt-4 flex flex-wrap gap-4">
            {d.proof.signatureUrl ? (
              <figure>
                <img src={d.proof.signatureUrl} alt={t("portal.deliveries.signature")} className="border-ink-200 h-28 rounded-lg border bg-white object-contain p-1" />
                <figcaption className="text-ink-500 mt-1 text-xs">{t("portal.deliveries.signature")}</figcaption>
              </figure>
            ) : null}
            {d.proof.photoUrl ? (
              <figure>
                <img src={d.proof.photoUrl} alt={t("portal.deliveries.photo")} className="border-ink-200 h-28 rounded-lg border object-cover" />
                <figcaption className="text-ink-500 mt-1 text-xs">{t("portal.deliveries.photo")}</figcaption>
              </figure>
            ) : null}
          </div>
        </SectionCard>
      ) : null}
    </div>
  );
}
