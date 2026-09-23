import { useQuery } from "@tanstack/react-query";
import { PackageCheck, ShieldAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";
import { StatusBadge } from "@/components/ui/Badge";
import { Detail } from "@/components/ui/Cards";
import { Spinner } from "@/components/ui/Spinner";
import { api } from "@/services/api";
import { formatDate, formatDateTime } from "@/utils/format";
import type { VerifyResult } from "./types";

/**
 * Vérification d'un bon de livraison par le client final (§43) : la page que
 * le QR imprimé ouvre, sans session. Elle ne montre ni prix, ni lots — le
 * numéro, le destinataire, l'état et le nombre de lignes.
 */
export function VerifyDeliveryPage() {
  const { qrToken = "" } = useParams();
  const { t } = useTranslation();
  const check = useQuery({ queryKey: ["deliveries", "verify", qrToken], queryFn: () => api<VerifyResult>(`/livraisons/verifier/${qrToken}`), enabled: Boolean(qrToken), retry: false });

  if (check.isLoading) {
    return (
      <div className="flex justify-center py-8">
        <Spinner />
      </div>
    );
  }
  if (check.error || !check.data) {
    return (
      <div className="flex flex-col items-center gap-3 text-center">
        <span className="bg-bad-50 text-bad-500 grid size-14 place-items-center rounded-full">
          <ShieldAlert className="size-7" aria-hidden />
        </span>
        <h1 className="text-ink-900 text-lg font-bold">{t("deliveries.verify.invalidTitle")}</h1>
        <p className="text-ink-500 text-sm">{t("deliveries.verify.invalidHint")}</p>
      </div>
    );
  }
  const data = check.data;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col items-center gap-2 text-center">
        <span className="bg-good-50 text-good-500 grid size-14 place-items-center rounded-full">
          <PackageCheck className="size-7" aria-hidden />
        </span>
        <h1 className="text-ink-900 text-lg font-bold">{t("deliveries.verify.title")}</h1>
        <p className="text-ink-500 text-sm">{t("deliveries.verify.hint", { company: data.companyName })}</p>
      </div>
      <dl className="grid gap-3">
        <Detail label={t("deliveries.common.number")}>
          <span className="font-mono font-semibold">{data.number}</span>
        </Detail>
        <Detail label={t("deliveries.common.customer")}>{data.customerName}</Detail>
        <Detail label={t("common.status")}>
          <StatusBadge status={data.status} />
        </Detail>
        <Detail label={t("deliveries.common.lines")}>{data.itemCount}</Detail>
        {data.plannedAt ? <Detail label={t("deliveries.common.plannedAt")}>{formatDate(data.plannedAt)}</Detail> : null}
        {data.shippedAt ? <Detail label={t("deliveries.detail.shippedAt")}>{formatDateTime(data.shippedAt)}</Detail> : null}
        {data.deliveredAt ? <Detail label={t("deliveries.detail.deliveredAt")}>{formatDateTime(data.deliveredAt)}</Detail> : null}
        {data.recipientName ? <Detail label={t("deliveries.pod.recipient")}>{data.recipientName}</Detail> : null}
      </dl>
    </div>
  );
}
