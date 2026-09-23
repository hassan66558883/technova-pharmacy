import { ShieldOff } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/Table";

export function ForbiddenPage() {
  const { t } = useTranslation();
  return (
    <div className="card">
      <EmptyState
        icon={<ShieldOff className="size-6" aria-hidden />}
        title={t("errors.forbiddenTitle")}
        description={t("errors.forbidden")}
        action={
          <Link to="/">
            <Button variant="secondary">{t("common.backHome")}</Button>
          </Link>
        }
      />
    </div>
  );
}
