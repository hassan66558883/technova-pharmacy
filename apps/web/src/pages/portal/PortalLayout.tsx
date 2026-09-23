import { useQuery } from "@tanstack/react-query";
import { Activity, FileText, Home, LogOut, Receipt, ShoppingBasket, Truck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { OfflineBadge } from "@/components/pwa/OfflineBadge";
import { useAuth } from "@/contexts/AuthContext";
import { SUPPORTED_LANGUAGES, type LanguageCode } from "@/i18n";
import { api } from "@/services/api";
import type { PortalMe } from "./types";

/**
 * L'enveloppe du portail client (§10).
 *
 * Volontairement plus légère que celle de l'application : un bandeau, le nom du
 * client, et sur téléphone une barre de navigation en bas d'écran — le pouce y
 * arrive, la barre latérale non. Un client de pharmacie n'a pas à traverser
 * l'arborescence d'un ERP pour voir sa facture.
 */

const TABS = [
  { to: "/portail", labelKey: "portal.nav.home", icon: Home, end: true },
  { to: "/portail/catalogue", labelKey: "portal.nav.catalogue", icon: ShoppingBasket, end: false },
  { to: "/portail/commandes", labelKey: "portal.nav.orders", icon: FileText, end: false },
  { to: "/portail/livraisons", labelKey: "portal.nav.deliveries", icon: Truck, end: false },
  { to: "/portail/factures", labelKey: "portal.nav.invoices", icon: Receipt, end: false },
] as const;

export function PortalLayout() {
  const { t, i18n } = useTranslation();
  const { user, signOut, setLanguage } = useAuth();
  const navigate = useNavigate();

  const me = useQuery({ queryKey: ["portal", "me"], queryFn: () => api<PortalMe>("/portail/moi"), retry: false });

  const handleSignOut = async () => {
    await signOut();
    navigate("/connexion", { replace: true });
  };

  return (
    <div className="bg-ink-50 flex min-h-dvh flex-col print:block print:min-h-0 print:bg-white">
      <header className="bg-brand-600 sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 px-3 text-white print:hidden">
        <span className="flex items-center gap-2 ps-1">
          <Activity className="size-5 shrink-0" aria-hidden />
          <span className="text-[15px] font-bold whitespace-nowrap">{t("common.appName")}</span>
        </span>
        <span className="ms-2 hidden min-w-0 truncate text-sm font-semibold sm:block">{me.data?.customer.name ?? user?.fullName}</span>

        <div className="ms-auto flex items-center gap-1.5">
          <OfflineBadge />
          <select
            value={i18n.language}
            onChange={(event) => void setLanguage(event.target.value as LanguageCode)}
            className="[&>option]:text-ink-900 h-9 rounded-lg border border-white/25 bg-white/10 px-2 text-[13px] font-medium text-white transition-colors hover:bg-white/20"
            aria-label={t("common.language")}
          >
            {SUPPORTED_LANGUAGES.map((language) => (
              <option key={language.code} value={language.code}>
                {language.label}
              </option>
            ))}
          </select>
          <button type="button" onClick={handleSignOut} className="flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-[13px] font-semibold transition-colors hover:bg-white/15" aria-label={t("auth.signOut")}>
            <LogOut className="size-4" aria-hidden />
            <span className="hidden sm:inline">{t("auth.signOut")}</span>
          </button>
        </div>
      </header>

      {/* Navigation horizontale sur grand écran ; la barre du bas prend le relais sur téléphone. */}
      <nav className="border-ink-200/70 bg-surface hidden shrink-0 border-b px-3 sm:block print:hidden">
        <ul className="mx-auto flex max-w-4xl items-center gap-1">
          {TABS.map((tab) => (
            <li key={tab.to}>
              <NavLink
                to={tab.to}
                end={tab.end}
                className={({ isActive }) =>
                  `flex items-center gap-2 border-b-2 px-3 py-3 text-[13px] font-semibold transition-colors ${isActive ? "border-brand-600 text-brand-700" : "text-ink-600 hover:text-ink-900 border-transparent"}`
                }
              >
                <tab.icon className="size-4" aria-hidden />
                {t(tab.labelKey)}
              </NavLink>
            </li>
          ))}
          <li className="ms-auto">
            <NavLink
              to="/portail/releve"
              className={({ isActive }) => `flex items-center gap-2 border-b-2 px-3 py-3 text-[13px] font-semibold transition-colors ${isActive ? "border-brand-600 text-brand-700" : "text-ink-600 hover:text-ink-900 border-transparent"}`}
            >
              {t("portal.nav.statement")}
            </NavLink>
          </li>
        </ul>
      </nav>

      <main className="mx-auto w-full max-w-4xl flex-1 p-4 pb-24 sm:p-6 sm:pb-6 print:max-w-none print:p-0">
        <Outlet />
      </main>

      <nav className="border-ink-200/70 bg-surface fixed inset-x-0 bottom-0 z-30 border-t sm:hidden print:hidden" aria-label={t("portal.nav.bottomLabel")}>
        <ul className="grid grid-cols-5">
          {TABS.map((tab) => (
            <li key={tab.to}>
              <NavLink
                to={tab.to}
                end={tab.end}
                className={({ isActive }) => `flex flex-col items-center gap-0.5 px-1 py-2 text-[10px] font-semibold transition-colors ${isActive ? "text-brand-700" : "text-ink-500"}`}
              >
                <tab.icon className="size-5" aria-hidden />
                <span className="truncate">{t(tab.labelKey)}</span>
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
