import { Compass } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/Table";

export function NotFoundPage() {
  const { t } = useTranslation();
  return (
    <div className="card">
      <EmptyState
        icon={<Compass className="size-6" aria-hidden />}
        title={t("errors.notFoundTitle")}
        description={t("errors.routeNotFound")}
        action={
          <Link to="/">
            <Button variant="secondary">{t("common.backHome")}</Button>
          </Link>
        }
      />
    </div>
  );
}
