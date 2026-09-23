import { useQuery } from "@tanstack/react-query";
import { PackageSearch, ShieldAlert, ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { Detail } from "@/components/ui/Cards";
import { Spinner } from "@/components/ui/Spinner";
import { api } from "@/services/api";
import { formatDate, formatDateTime } from "@/utils/format";
import { localName } from "./shared";

export interface ProductVerification {
  code: string;
  name: string;
  nameAr: string | null;
  genericName: string | null;
  form: string | null;
  dosage: string | null;
  packaging: string | null;
  productType: string;
  countryOfOrigin: string | null;
  manufacturer: { name: string; nameAr: string | null } | null;
  brand: { name: string; nameAr: string | null } | null;
  registrationNumber: string | null;
  regulatoryStatus: string;
  registration: { reference: string | null; status: string; expiresAt: string | null } | null;
  company: { name: string; licenseNumber: string | null };
  status: string;
  verifiedAt: string;
}

/**
 * Vérification publique d'un produit (§43) : la page que le QR d'enregistrement
 * ouvre, sans session. Elle dit ce qu'est le produit, qui le distribue et où en
 * est son enregistrement ; jamais de prix, jamais de stock.
 */
export function VerifyProductPage() {
  const { qrToken = "" } = useParams();
  const { t, i18n } = useTranslation();
  const check = useQuery({ queryKey: ["products", "verify", qrToken], queryFn: () => api<ProductVerification>(`/produits/verification/${qrToken}`), enabled: Boolean(qrToken), retry: false });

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
        <h1 className="text-ink-900 text-lg font-bold">{t("catalogue.verify.invalidTitle")}</h1>
        <p className="text-ink-500 text-sm">{t("catalogue.verify.invalidHint")}</p>
      </div>
    );
  }
  const data = check.data;
  const registered = data.regulatoryStatus === "REGISTERED" || data.registration?.status === "VALID" || data.registration?.status === "EXPIRING";
  const notRequired = data.regulatoryStatus === "NOT_REQUIRED" && !data.registration;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col items-center gap-2 text-center">
        <span className={`grid size-14 place-items-center rounded-full ${registered ? "bg-good-50 text-good-500" : notRequired ? "bg-brand-50 text-brand-500" : "bg-warn-50 text-warn-500"}`}>
          {registered ? <ShieldCheck className="size-7" aria-hidden /> : <PackageSearch className="size-7" aria-hidden />}
        </span>
        <h1 className="text-ink-900 text-lg font-bold">{registered ? t("catalogue.verify.registeredTitle") : notRequired ? t("catalogue.verify.notRequiredTitle") : t("catalogue.verify.pendingTitle")}</h1>
        <p className="text-ink-500 text-sm">{t("catalogue.verify.hint", { company: data.company.name })}</p>
      </div>
      <dl className="grid gap-3">
        <Detail label={t("catalogue.products.name")}>
          <span className="font-semibold">{localName(data, i18n.language)}</span>
        </Detail>
        <Detail label={t("common.code")}>
          <span className="font-mono font-semibold">{data.code}</span>
        </Detail>
        {data.genericName ? <Detail label={t("catalogue.products.genericName")}>{data.genericName}</Detail> : null}
        {data.dosage || data.form ? <Detail label={t("catalogue.products.form")}>{[data.form, data.dosage].filter(Boolean).join(" · ")}</Detail> : null}
        {data.packaging ? <Detail label={t("catalogue.products.packaging")}>{data.packaging}</Detail> : null}
        <Detail label={t("catalogue.products.type")}>
          <Badge tone="info">{t(`catalogue.types.${data.productType}`)}</Badge>
        </Detail>
        {data.manufacturer ? <Detail label={t("catalogue.products.manufacturer")}>{localName(data.manufacturer, i18n.language)}</Detail> : null}
        {data.brand ? <Detail label={t("catalogue.products.brand")}>{localName(data.brand, i18n.language)}</Detail> : null}
        {data.countryOfOrigin ? <Detail label={t("catalogue.products.countryOfOrigin")}>{data.countryOfOrigin}</Detail> : null}
        <Detail label={t("catalogue.products.regulatoryStatus")}>
          <StatusBadge status={data.regulatoryStatus} />
        </Detail>
        {data.registrationNumber ? (
          <Detail label={t("catalogue.products.registrationNumber")}>
            <span className="font-mono">{data.registrationNumber}</span>
          </Detail>
        ) : null}
        {data.registration ? (
          <Detail label={t("catalogue.verify.registrationDocument")}>
            <span className="flex flex-wrap items-center gap-2">
              <StatusBadge status={data.registration.status} />
              {data.registration.reference ? <span className="font-mono text-sm">{data.registration.reference}</span> : null}
              {data.registration.expiresAt ? <span className="text-ink-500 text-sm">{t("catalogue.verify.validUntil", { date: formatDate(data.registration.expiresAt) })}</span> : null}
            </span>
          </Detail>
        ) : null}
        <Detail label={t("catalogue.verify.distributor")}>
          <span>{data.company.name}</span>
          {data.company.licenseNumber ? <span className="text-ink-500 block text-sm">{t("catalogue.verify.licence", { number: data.company.licenseNumber })}</span> : null}
        </Detail>
        <Detail label={t("catalogue.verify.verifiedAt")}>{formatDateTime(data.verifiedAt)}</Detail>
      </dl>
    </div>
  );
}
