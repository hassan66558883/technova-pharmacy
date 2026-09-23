import { WifiOff } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

/**
 * L'indicateur « hors ligne » de l'en-tête (§42).
 *
 * `navigator.onLine` ne prouve pas qu'Internet répond — il dit seulement que la
 * machine a une interface réseau. C'est suffisant ici : le but n'est pas de
 * diagnostiquer, c'est d'expliquer à un magasinier pourquoi sa page ne se
 * rafraîchit plus. Rien ne s'affiche tant que tout va bien.
 */
export function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));

  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);

  return online;
}

export function OfflineBadge({ className = "" }: { className?: string }) {
  const { t } = useTranslation();
  const online = useOnline();
  if (online) return null;
  return (
    <span
      role="status"
      className={`bg-warn-500 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold whitespace-nowrap text-white ${className}`}
      title={t("pwa.offlineHint")}
    >
      <WifiOff className="size-3.5" aria-hidden />
      <span className="hidden sm:inline">{t("pwa.offline")}</span>
    </span>
  );
}
