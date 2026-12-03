import { Building2, CreditCard, DatabaseBackup, FileClock, Gauge, Layers, LifeBuoy, LogOut, Megaphone, Menu, Settings, ShieldCheck, Users, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { changeLanguage, currentLanguage, SUPPORTED_LANGUAGES, type LanguageCode } from "@/i18n";

interface NavItem {
  to: string;
  labelKey: string;
  icon: typeof Gauge;
  permission?: string;
}

const NAV: NavItem[] = [
  { to: "/", labelKey: "nav.dashboard", icon: Gauge, permission: "monitoring.view" },
  { to: "/pharmacies", labelKey: "nav.tenants", icon: Building2, permission: "tenants.view" },
  { to: "/abonnements", labelKey: "nav.subscriptions", icon: CreditCard, permission: "subscriptions.view" },
  { to: "/plans", labelKey: "nav.plans", icon: Layers, permission: "tenants.view" },
  { to: "/support", labelKey: "nav.support", icon: LifeBuoy, permission: "support.view" },
  { to: "/annonces", labelKey: "nav.announcements", icon: Megaphone, permission: "announcements.manage" },
  { to: "/comptes", labelKey: "nav.users", icon: Users, permission: "platform_users.manage" },
  { to: "/parametres", labelKey: "nav.settings", icon: Settings, permission: "tenants.view" },
  { to: "/sauvegardes", labelKey: "nav.backups", icon: DatabaseBackup, permission: "backups.view" },
  { to: "/journal", labelKey: "nav.audit", icon: FileClock, permission: "audit.view" },
  { to: "/securite", labelKey: "nav.security", icon: ShieldCheck },
];

/** La coquille de l'administration : rail de navigation filtré par les droits du compte. */
export function Layout() {
  const { t } = useTranslation();
  const { user, can, logout } = useAuth();
  const items = NAV.filter((item) => !item.permission || can(item.permission));
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  // Le tiroir se referme dès qu'on change de page.
  const [menuPath, setMenuPath] = useState(location.pathname);
  if (menuPath !== location.pathname) {
    setMenuPath(location.pathname);
    setMenuOpen(false);
  }
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);
  return (
    <div className="flex min-h-dvh">
      <aside className="from-navy-950 to-navy-900 hidden w-64 shrink-0 flex-col bg-gradient-to-b text-white lg:flex">
        <div className="flex flex-col gap-2 px-5 py-5">
          <img src="/brand/logo-white.svg" alt="TECHNOVA PHARMACY — TECHNOTCHAD" className="h-11 w-auto self-start" />
          <p className="bg-accent-500/15 text-accent-300 self-start rounded-full px-2.5 py-0.5 text-[11px] font-bold">{t("app.console")}</p>
        </div>
        <nav className="flex flex-1 flex-col gap-0.5 px-3" aria-label={t("app.navigation")}>
          {items.map((item) => (
            <NavItemLink key={item.to} item={item}>{t(item.labelKey)}</NavItemLink>
          ))}
        </nav>
        <p className="px-5 py-4 text-[11px] text-white/50">{t("app.tagline")}</p>
      </aside>
      {menuOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label={t("app.navigation")}>
          <button type="button" className="bg-navy-950/50 absolute inset-0" onClick={() => setMenuOpen(false)} aria-label={t("app.closeMenu")} tabIndex={-1} />
          <aside id="admin-mobile-nav" className="from-navy-950 to-navy-900 absolute inset-y-0 start-0 flex w-72 max-w-[85vw] flex-col overflow-y-auto bg-gradient-to-b text-white shadow-2xl">
            <div className="flex items-start justify-between gap-2 px-5 py-5">
              <div className="flex flex-col gap-2">
                <img src="/brand/logo-white.svg" alt="TECHNOVA PHARMACY — TECHNOTCHAD" className="h-10 w-auto self-start" />
                <p className="bg-accent-500/15 text-accent-300 self-start rounded-full px-2.5 py-0.5 text-[11px] font-bold">{t("app.console")}</p>
              </div>
              <button type="button" onClick={() => setMenuOpen(false)} className="rounded-lg p-2 text-white/70 hover:bg-white/10 hover:text-white" aria-label={t("app.closeMenu")} autoFocus>
                <X className="size-5" aria-hidden />
              </button>
            </div>
            <nav className="flex flex-1 flex-col gap-0.5 px-3 pb-4" aria-label={t("app.navigation")}>
              {items.map((item) => (
                <NavItemLink key={item.to} item={item}>{t(item.labelKey)}</NavItemLink>
              ))}
            </nav>
            <p className="px-5 py-4 text-[11px] text-white/50">{t("app.tagline")}</p>
          </aside>
        </div>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="border-ink-200 bg-surface flex h-14 items-center justify-between gap-3 border-b px-4 lg:px-6">
          <div className="flex min-w-0 items-center gap-2 lg:hidden">
            <button
              type="button"
              onClick={() => setMenuOpen(true)}
              className="text-ink-700 hover:bg-ink-100 rounded-lg p-2"
              aria-label={t("app.openMenu")}
              aria-expanded={menuOpen}
              aria-controls="admin-mobile-nav"
            >
              <Menu className="size-5" aria-hidden />
            </button>
            <img src="/brand/mark.svg" alt="" className="size-8" />
          </div>
          <span className="hidden lg:block" />
          <div className="flex items-center gap-3">
            <select
              value={currentLanguage()}
              onChange={(e) => void changeLanguage(e.target.value as LanguageCode)}
              className="border-ink-200 h-9 rounded-lg border bg-transparent px-2 text-sm"
              aria-label={t("app.language")}
            >
              {SUPPORTED_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>{l.label}</option>
              ))}
            </select>
            <div className="hidden text-end leading-tight sm:block">
              <p className="text-ink-900 text-sm font-semibold">{user?.fullName}</p>
              <p className="text-ink-500 text-xs">{t(`roles.${user?.role ?? ""}`, { defaultValue: user?.role ?? "" })}</p>
            </div>
            <button type="button" onClick={() => void logout()} className="text-ink-600 hover:bg-ink-100 rounded-lg p-2" title={t("app.logout")} aria-label={t("app.logout")}>
              <LogOut className="size-5" aria-hidden />
            </button>
          </div>
        </header>
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 lg:px-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

function NavItemLink({ item, children }: { item: NavItem; children: ReactNode }) {
  return (
    <NavLink
      to={item.to}
      end={item.to === "/"}
      className={({ isActive }) => `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${isActive ? "bg-brand-600 text-white shadow-[0_6px_16px_rgb(29_87_209_/_0.45)]" : "text-white/70 hover:bg-white/[0.07] hover:text-white"}`}
    >
      <item.icon className="size-4.5 shrink-0" aria-hidden />
      {children}
    </NavLink>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-ink-900 text-xl font-bold tracking-tight">{title}</h1>
        {subtitle ? <p className="text-ink-500 mt-0.5 text-sm">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

