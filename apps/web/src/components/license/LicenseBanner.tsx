import { AlertTriangle, Clock } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";

/**
 * Le bandeau de licence, au-dessus de chaque page. Il se tait tant que tout va
 * bien ; il prévient quinze jours avant l'échéance, puis explique la lecture
 * seule du délai de grâce. L'API refuse les écritures de son côté (402).
 */
export function LicenseBanner() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const license = user?.license;
  if (!license) return null;

  const tone = (text: string, critical: boolean) => (
    <div role="status" className={`mb-4 flex flex-wrap items-center gap-2.5 rounded-lg px-4 py-2.5 text-[13px] font-medium ${critical ? "bg-bad-50 text-bad-800 ring-bad-100 ring-1" : "bg-warn-50 text-warn-800 ring-warn-100 ring-1"}`}>
      {critical ? <AlertTriangle className="size-4 shrink-0" aria-hidden /> : <Clock className="size-4 shrink-0" aria-hidden />}
      <span className="flex-1">{text}</span>
      <Link to="/abonnement" className="font-semibold underline underline-offset-2">
        {t("license.seeSubscription")}
      </Link>
    </div>
  );

  if (license.access === "READ_ONLY") return tone(t("license.readOnly"), true);
  if (license.access === "BLOCKED") return tone(t("license.blocked"), true);
  if (license.status === "TRIAL" && license.daysLeft <= 7) return tone(t("license.trialEnding", { count: Math.max(license.daysLeft, 0) }), false);
  if (license.daysLeft <= 15) return tone(t("license.expiringSoon", { count: Math.max(license.daysLeft, 0) }), false);
  return null;
}
