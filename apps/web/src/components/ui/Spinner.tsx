import { Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";

export function Spinner({ className = "size-5" }: { className?: string }) {
  return <Loader2 className={`animate-spin text-brand-600 ${className}`} aria-hidden />;
}

export function PageLoader() {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-dvh items-center justify-center bg-ink-100">
      <div className="flex flex-col items-center gap-3 text-ink-500">
        <Spinner className="size-7" />
        <p className="text-sm">{t("common.loading")}</p>
      </div>
    </div>
  );
}

/** Message d'erreur en pleine largeur d'une page ou d'un panneau. */
export function ErrorNotice({ message }: { message: string }) {
  return (
    <p className="rounded-md border border-bad-100 bg-bad-50 px-3 py-2 text-sm text-bad-700" role="alert">
      {message}
    </p>
  );
}
