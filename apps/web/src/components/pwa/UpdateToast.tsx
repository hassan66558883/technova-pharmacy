import { RefreshCw, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";

/**
 * « Nouvelle version disponible » (§42).
 *
 * `main.tsx` enregistre le service worker et émet `medpharma:sw-update` quand
 * une version attend ; ce composant l'écoute. Le découplage évite d'appeler
 * `registerSW` deux fois et laisse l'enregistrement là où il doit être : avant
 * le premier rendu.
 */

interface UpdateDetail {
  apply: () => void;
}

export function UpdateToast() {
  const { t } = useTranslation();
  const [apply, setApply] = useState<(() => void) | null>(null);

  useEffect(() => {
    const onUpdate = (event: Event) => {
      const detail = (event as CustomEvent<UpdateDetail>).detail;
      if (detail?.apply) setApply(() => detail.apply);
    };
    window.addEventListener("medpharma:sw-update", onUpdate);
    return () => window.removeEventListener("medpharma:sw-update", onUpdate);
  }, []);

  if (!apply) return null;

  return (
    <div
      role="status"
      className="card animate-fade-rise fixed inset-x-3 top-3 z-50 flex items-center gap-3 p-3 shadow-[var(--shadow-pop)] sm:inset-x-auto sm:end-4 sm:top-16 sm:w-80 print:hidden"
    >
      <span className="bg-brand-50 text-brand-600 grid size-9 shrink-0 place-items-center rounded-lg">
        <RefreshCw className="size-4" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-ink-900 text-sm font-bold">{t("pwa.update.title")}</p>
        <p className="text-ink-500 text-xs">{t("pwa.update.body")}</p>
      </div>
      <Button size="sm" onClick={() => apply()}>
        {t("pwa.update.action")}
      </Button>
      <button type="button" onClick={() => setApply(null)} aria-label={t("common.close")} className="text-ink-400 hover:bg-ink-100 hover:text-ink-700 shrink-0 rounded p-1 transition-colors">
        <X className="size-4" aria-hidden />
      </button>
    </div>
  );
}
