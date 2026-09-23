import { Download, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";

/**
 * La bannière d'installation (§42).
 *
 * Le navigateur décide seul quand l'application mérite d'être proposée : il
 * émet `beforeinstallprompt`, on le met de côté et on affiche une bannière
 * discrète. Un refus est mémorisé — proposer deux fois est une insistance, trois
 * fois une nuisance. La bannière ne réapparaît pas non plus une fois l'application
 * installée.
 */

const DISMISSED_KEY = "medpharma.installPrompt.dismissed";

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

function alreadyDecided(): boolean {
  try {
    if (localStorage.getItem(DISMISSED_KEY) === "1") return true;
  } catch {
    /* stockage indisponible : on proposera, au pire une fois de trop */
  }
  return typeof window !== "undefined" && window.matchMedia?.("(display-mode: standalone)").matches === true;
}

export function InstallPrompt() {
  const { t } = useTranslation();
  const [event, setEvent] = useState<InstallPromptEvent | null>(null);

  useEffect(() => {
    if (alreadyDecided()) return;
    const onBeforeInstall = (raw: Event) => {
      raw.preventDefault();
      setEvent(raw as InstallPromptEvent);
    };
    const onInstalled = () => {
      setEvent(null);
      remember();
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const remember = () => {
    try {
      localStorage.setItem(DISMISSED_KEY, "1");
    } catch {
      /* un refus non mémorisé ne vaut pas une erreur */
    }
  };

  if (!event) return null;

  const install = async () => {
    const pending = event;
    setEvent(null);
    remember();
    await pending.prompt();
    await pending.userChoice;
  };

  return (
    <div
      role="dialog"
      aria-label={t("pwa.install.title")}
      className="card animate-fade-rise fixed inset-x-3 bottom-3 z-40 flex items-center gap-3 p-3 shadow-[var(--shadow-pop)] sm:inset-x-auto sm:end-4 sm:bottom-4 sm:w-96 print:hidden"
    >
      <span className="bg-brand-50 text-brand-600 grid size-10 shrink-0 place-items-center rounded-lg">
        <Download className="size-5" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-ink-900 text-sm font-bold">{t("pwa.install.title")}</p>
        <p className="text-ink-500 text-xs">{t("pwa.install.body")}</p>
      </div>
      <Button size="sm" onClick={() => void install()}>
        {t("pwa.install.action")}
      </Button>
      <button
        type="button"
        onClick={() => {
          setEvent(null);
          remember();
        }}
        aria-label={t("common.close")}
        className="text-ink-400 hover:bg-ink-100 hover:text-ink-700 shrink-0 rounded p-1 transition-colors"
      >
        <X className="size-4" aria-hidden />
      </button>
    </div>
  );
}
