import { FEATURE_CATALOGUE } from "@technova/shared";
import { Lock } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/Table";
import { currentLanguage } from "@/i18n";

/** Un module que le plan de la pharmacie n'inclut pas : on le dit, et on montre où changer de plan. */
export function FeatureLockedPage({ feature }: { feature: string }) {
  const { t } = useTranslation();
  const definition = FEATURE_CATALOGUE.find((f) => f.code === feature);
  const name = definition ? (currentLanguage() === "ar" ? definition.nameAr : definition.name) : feature;
  return (
    <div className="card">
      <EmptyState
        icon={<Lock className="size-6" aria-hidden />}
        title={t("license.featureLockedTitle", { feature: name })}
        description={t("license.featureLocked")}
        action={
          <Link to="/abonnement">
            <Button variant="secondary">{t("license.seeSubscription")}</Button>
          </Link>
        }
      />
    </div>
  );
}
