import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/Badge";

/**
 * Le compte à rebours d'un document : vert au-delà de trois mois, orange en
 * approche, rouge une fois dépassé. Un document sans date n'affiche rien.
 */
export function ExpiryBadge({ days }: { days: number | null }) {
  const { t } = useTranslation();
  if (days === null) return null;
  if (days < 0) return <Badge tone="danger">{t("regulatory.common.overdue", { count: Math.abs(days) })}</Badge>;
  const tone = days <= 30 ? "danger" : days <= 90 ? "warning" : "success";
  return <Badge tone={tone}>{t("regulatory.common.daysLeft", { count: days })}</Badge>;
}

/** La gravité d'un rappel, dans les mêmes tons que les statuts. */
export function SeverityBadge({ severity }: { severity: string }) {
  const { t } = useTranslation();
  const tone = severity === "CRITICAL" ? "danger" : severity === "HIGH" ? "warning" : severity === "MEDIUM" ? "progress" : "neutral";
  return <Badge tone={tone}>{t(`regulatory.severities.${severity}`)}</Badge>;
}
