import { Activity, ArrowLeftRight, Award, Banknote, Boxes, Building2, CalendarClock, ChartColumn, ChevronDown, ClipboardCheck, ClipboardPlus, Coins, CreditCard, Factory, FileUp, Handshake, KeyRound, Landmark, Layers, LayoutDashboard, LifeBuoy, LogOut, Menu, Package, PackageOpen, Receipt, RotateCcw, ScanLine, ScrollText, ShieldCheck, ShoppingBag, ShoppingCart, SlidersHorizontal, Sparkles, Store, Tags, Truck, Undo2, Users, Wallet, Warehouse, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { OfflineBadge } from "@/components/pwa/OfflineBadge";
import { Avatar } from "@/components/ui/Cards";
import { LicenseBanner } from "@/components/license/LicenseBanner";
import { NotificationsBell } from "@/components/ui/NotificationsBell";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { useAuth } from "@/contexts/AuthContext";
import { SUPPORTED_LANGUAGES, type LanguageCode } from "@/i18n";

/**
 * L'enveloppe de l'application. Bandeau TECHNOVA PHARMACY en haut, barre
 * latérale claire. La barre ne liste que ce que l'utilisateur peut ouvrir et
 * que le plan de sa pharmacie inclut : un lien qui apparaît fonctionne.
 */

interface NavItem {
  to: string;
  labelKey: string;
  icon: typeof LayoutDashboard;
  permissions: string[];
  anyOf?: boolean;
  /** Fonctionnalité du plan exigée (le lien disparaît sans elle). */
  feature?: string;
  /** Présent dans la navigation dès qu'une phase le livre. */
  ready?: boolean;
}

interface NavSection {
  titleKey?: string;
  items: NavItem[];
}

export const NAV_SECTIONS: NavSection[] = [
  { items: [{ to: "/", labelKey: "nav.dashboard", icon: LayoutDashboard, permissions: [], ready: true }] },
  {
    titleKey: "nav.counter",
    items: [
      { to: "/caisse", labelKey: "nav.pos", icon: ShoppingBag, permissions: ["pos.sell"], feature: "POS", ready: true },
      { to: "/ventes", labelKey: "nav.sales", icon: Receipt, permissions: ["sales.view"], feature: "POS", ready: true },
      { to: "/ordonnances", labelKey: "nav.prescriptions", icon: ClipboardPlus, permissions: ["prescriptions.view"], feature: "PRESCRIPTIONS", ready: true },
      { to: "/retours", labelKey: "nav.customerReturns", icon: Undo2, permissions: ["customer_returns.view"], feature: "RETURNS", ready: true },
      { to: "/clients", labelKey: "nav.customers", icon: Store, permissions: ["customers.view"], feature: "CUSTOMERS", ready: true },
      { to: "/scan", labelKey: "nav.scan", icon: ScanLine, permissions: ["products.view"], feature: "PRODUCTS", ready: true },
    ],
  },
  {
    titleKey: "nav.catalogue",
    items: [
      { to: "/produits", labelKey: "nav.products", icon: Package, permissions: ["products.view"], feature: "PRODUCTS", ready: true },
      { to: "/categories", labelKey: "nav.categories", icon: Tags, permissions: ["categories.view"], feature: "PRODUCTS", ready: true },
      { to: "/marques", labelKey: "nav.brands", icon: Award, permissions: ["brands.view"], feature: "PRODUCTS", ready: true },
      { to: "/fabricants", labelKey: "nav.manufacturers", icon: Factory, permissions: ["manufacturers.view"], feature: "PRODUCTS", ready: true },
    ],
  },
  {
    titleKey: "nav.stock",
    items: [
      { to: "/stocks", labelKey: "nav.stock", icon: Boxes, permissions: ["stock.view"], feature: "STOCK", ready: true },
      { to: "/stocks/lots", labelKey: "nav.batches", icon: Layers, permissions: ["batches.view"], feature: "STOCK", ready: true },
      { to: "/stocks/expiration", labelKey: "nav.expiry", icon: CalendarClock, permissions: ["expiry.view"], feature: "EXPIRY_MANAGEMENT", ready: true },
      { to: "/stocks/mouvements", labelKey: "nav.movements", icon: ArrowLeftRight, permissions: ["stock.view"], feature: "STOCK", ready: true },
      { to: "/stocks/transferts", labelKey: "nav.transfers", icon: Truck, permissions: ["stock.view"], feature: "ADVANCED_STOCK", ready: true },
      { to: "/stocks/inventaires", labelKey: "nav.inventories", icon: ClipboardCheck, permissions: ["inventory.view"], feature: "STOCK", ready: true },
      { to: "/stocks/ajustements", labelKey: "nav.adjustments", icon: SlidersHorizontal, permissions: ["stock.view"], feature: "STOCK", ready: true },
      { to: "/entrepots", labelKey: "nav.warehouses", icon: Warehouse, permissions: ["warehouses.view"], feature: "STOCK", ready: true },
    ],
  },
  {
    titleKey: "nav.procurement",
    items: [
      { to: "/fournisseurs", labelKey: "nav.suppliers", icon: Handshake, permissions: ["suppliers.view"], feature: "PURCHASES", ready: true },
      { to: "/achats/commandes", labelKey: "nav.purchaseOrders", icon: ShoppingCart, permissions: ["purchase_orders.view"], feature: "PURCHASES", ready: true },
      { to: "/achats/receptions", labelKey: "nav.receipts", icon: PackageOpen, permissions: ["goods_receipts.view"], feature: "PURCHASES", ready: true },
      { to: "/achats/retours", labelKey: "nav.purchaseReturns", icon: RotateCcw, permissions: ["purchase_returns.view"], feature: "RETURNS", ready: true },
    ],
  },
  {
    titleKey: "nav.finance",
    items: [
      { to: "/finance/paiements", labelKey: "nav.payments", icon: Banknote, permissions: ["payments.view"], ready: true },
      { to: "/finance/dettes", labelKey: "nav.payables", icon: Wallet, permissions: ["payables.view"], feature: "PURCHASES", ready: true },
      { to: "/finance/depenses", labelKey: "nav.expenses", icon: Receipt, permissions: ["expenses.view"], feature: "EXPENSES", ready: true },
      { to: "/finance/caisse", labelKey: "nav.cash", icon: Coins, permissions: ["cash.view"], feature: "EXPENSES", ready: true },
      { to: "/finance/banque", labelKey: "nav.bank", icon: Landmark, permissions: ["bank.view"], feature: "EXPENSES", ready: true },
      { to: "/finance/modes-paiement", labelKey: "nav.paymentMethods", icon: CreditCard, permissions: ["settings.view", "payments.view"], anyOf: true, ready: true },
      { to: "/rapports", labelKey: "nav.reports", icon: ChartColumn, permissions: ["reports.view"], feature: "BASIC_REPORTS", ready: true },
    ],
  },
  {
    titleKey: "nav.administration",
    items: [
      { to: "/societe", labelKey: "nav.company", icon: Building2, permissions: ["company.view"], ready: true },
      { to: "/agences", labelKey: "nav.branches", icon: Store, permissions: ["branches.view"], ready: true },
      { to: "/utilisateurs", labelKey: "nav.users", icon: Users, permissions: ["users.view"], ready: true },
      { to: "/roles", labelKey: "nav.roles", icon: ShieldCheck, permissions: ["roles.view"], ready: true },
      { to: "/parametres", labelKey: "nav.settings", icon: SlidersHorizontal, permissions: ["settings.view"], ready: true },
      { to: "/audit", labelKey: "nav.audit", icon: ScrollText, permissions: ["audit.view"], feature: "AUDIT_LOG", ready: true },
      { to: "/importation", labelKey: "nav.dataImport", icon: FileUp, permissions: ["data_import.view"], feature: "DATA_IMPORT", ready: true },
      { to: "/cles-api", labelKey: "nav.apiKeys", icon: KeyRound, permissions: ["api_keys.view"], feature: "API", ready: true },
    ],
  },
  {
    titleKey: "nav.account",
    items: [
      { to: "/abonnement", labelKey: "nav.subscription", icon: Sparkles, permissions: [], ready: true },
      { to: "/support", labelKey: "nav.support", icon: LifeBuoy, permissions: [], ready: true },
    ],
  },
];

const APP_VERSION = "1.0";
const COLLAPSE_KEY = "technova.sidebarCollapsed";

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSE_KEY) === "1";
  } catch {
    return false;
  }
}

export function AppLayout() {
  const { t, i18n } = useTranslation();
  const { user, can, hasFeature, signOut, setLanguage, switchBranch } = useAuth();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const userMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      localStorage.setItem(COLLAPSE_KEY, collapsed ? "1" : "0");
    } catch {
      /* préférence non mémorisée */
    }
  }, [collapsed]);

  useEffect(() => {
    if (!userMenuOpen) return;
    const close = (event: MouseEvent) => {
      if (!userMenuRef.current?.contains(event.target as Node)) setUserMenuOpen(false);
    };
    const escape = (event: KeyboardEvent) => event.key === "Escape" && setUserMenuOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [userMenuOpen]);

  const visibleSections = NAV_SECTIONS.map((section) => ({
    ...section,
    items: section.items.filter(
      (item) =>
        item.ready === true &&
        (!item.feature || hasFeature(item.feature)) &&
        (item.permissions.length === 0 ? true : item.anyOf ? item.permissions.some((p) => can(p)) : can(...item.permissions)),
    ),
  })).filter((section) => section.items.length > 0);

  const handleSignOut = async () => {
    await signOut();
    navigate("/connexion", { replace: true });
  };

  const sidebar = (wide: boolean) => (
    <nav className="flex h-full flex-col gap-5 overflow-x-hidden overflow-y-auto px-3 py-4">
      <div className={`flex items-center ${wide ? "px-1.5" : "justify-center"}`}>
        {user?.tenantLogoUrl ? (
          <img src={user.tenantLogoUrl} alt={user.tenantName ?? "TECHNOVA PHARMACY"} className={wide ? "h-11 w-full object-contain object-left rtl:object-right" : "size-9 object-contain"} />
        ) : (
          <span className="flex items-center gap-2.5">
            <img src="/brand/mark.svg" alt={wide ? "" : "TECHNOVA PHARMACY"} className="size-10 shrink-0" />
            {wide ? (
              <span className="flex flex-col leading-tight">
                <span className="text-brand-600 text-[17px] font-extrabold tracking-wide">TECHNOVA PHARMACY</span>
                <span className="text-ink-500 text-[10.5px] font-semibold">{t("common.brandTagline")}</span>
              </span>
            ) : null}
          </span>
        )}
      </div>
      {visibleSections.map((section, index) => (
        <div key={section.titleKey ?? index} className="flex flex-col gap-0.5">
          {section.titleKey && wide ? <p className="text-ink-400 px-2.5 pb-1.5 text-[10px] font-bold tracking-[0.12em] uppercase">{t(section.titleKey)}</p> : null}
          {section.titleKey && !wide ? <span className="bg-ink-200 mx-auto my-1.5 h-px w-6" /> : null}
          {section.items.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === "/"}
              onClick={() => setMobileOpen(false)}
              title={wide ? undefined : t(item.labelKey)}
              className={({ isActive }) =>
                `group relative flex items-center rounded-lg text-[13px] font-medium transition-colors ${wide ? "gap-2.5 px-2.5 py-2" : "justify-center px-2 py-2.5"} ${isActive ? "bg-brand-50 text-brand-700" : "text-ink-600 hover:bg-ink-100 hover:text-ink-900"}`
              }
            >
              {({ isActive }) => (
                <>
                  <span className={`bg-brand-600 absolute inset-y-1.5 start-0 w-1 rounded-e-full transition-opacity ${isActive ? "opacity-100" : "opacity-0"}`} aria-hidden />
                  <item.icon className={`size-[18px] shrink-0 ${isActive ? "text-brand-600" : ""}`} aria-hidden />
                  {wide ? <span className="truncate">{t(item.labelKey)}</span> : null}
                </>
              )}
            </NavLink>
          ))}
        </div>
      ))}
    </nav>
  );

  return (
    <div className="bg-ink-50 flex min-h-dvh flex-col print:block print:min-h-0 print:bg-white">
      <header className="bg-brand-600 sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 px-3 text-white print:hidden">
        <span className="flex items-center gap-2 ps-1 pe-1">
          <Activity className="size-5 shrink-0" aria-hidden />
          <span className="hidden text-[15px] font-bold whitespace-nowrap sm:block">{t("common.appName")}</span>
        </span>
        <button type="button" className="rounded-md p-1.5 transition-colors hover:bg-white/15" onClick={() => (window.innerWidth < 1024 ? setMobileOpen((o) => !o) : setCollapsed((v) => !v))} aria-label={t("common.menu")}>
          {mobileOpen ? <X className="size-5" /> : <Menu className="size-5" />}
        </button>
        <span className="hidden min-w-0 truncate text-sm font-semibold md:block">{user?.tenantName}</span>
        {user && user.branches.length > 1 ? (
          <select
            value={user.branchId ?? ""}
            onChange={(event) => void switchBranch(event.target.value)}
            className="h-9 max-w-44 rounded-lg border border-white/25 bg-white/10 px-2 text-[13px] font-medium text-white transition-colors hover:bg-white/20 [&>option]:text-ink-900"
            aria-label={t("nav.branch")}
          >
            {user.branches.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.name}
              </option>
            ))}
          </select>
        ) : user?.branchName ? (
          <span className="hidden truncate text-[13px] opacity-90 lg:block">· {user.branchName}</span>
        ) : null}

        <div className="ms-auto flex items-center gap-1.5">
          <OfflineBadge />
          <NotificationsBell />
          <ThemeToggle />
          <select
            value={i18n.language}
            onChange={(event) => void setLanguage(event.target.value as LanguageCode)}
            className="h-9 rounded-lg border border-white/25 bg-white/10 px-2 text-[13px] font-medium text-white transition-colors hover:bg-white/20 [&>option]:text-ink-900"
            aria-label={t("common.language")}
          >
            {SUPPORTED_LANGUAGES.map((language) => (
              <option key={language.code} value={language.code}>
                {language.label}
              </option>
            ))}
          </select>

          <div className="relative" ref={userMenuRef}>
            <button type="button" onClick={() => setUserMenuOpen((o) => !o)} aria-expanded={userMenuOpen} aria-haspopup="menu" className="flex items-center gap-2 rounded-lg py-1 ps-1 pe-2 transition-colors hover:bg-white/15">
              <Avatar name={user?.fullName ?? "?"} size="sm" />
              <span className="hidden max-w-32 truncate text-[13px] font-semibold sm:block">{user?.fullName}</span>
              <ChevronDown className="size-4 opacity-80" aria-hidden />
            </button>
            {userMenuOpen ? (
              <div role="menu" className="card animate-fade-rise absolute end-0 z-40 mt-2 w-60 overflow-hidden p-1.5 shadow-[var(--shadow-pop)]">
                <div className="border-ink-100 mb-1.5 border-b px-2.5 pt-1.5 pb-2.5">
                  <p className="text-ink-900 truncate text-sm font-semibold">{user?.fullName}</p>
                  <p className="text-ink-500 truncate text-xs">{user?.email}</p>
                  <p className="text-ink-500 mt-0.5 truncate text-xs">{user?.roles.map((r) => r.name).join(", ")}</p>
                </div>
                <NavLink to="/profil" role="menuitem" onClick={() => setUserMenuOpen(false)} className="text-ink-700 hover:bg-ink-100 flex items-center gap-2.5 rounded-md px-2.5 py-2 text-[13px] font-medium">
                  <ShieldCheck className="size-4" aria-hidden />
                  {t("nav.profile")}
                </NavLink>
                <button type="button" role="menuitem" onClick={handleSignOut} className="text-bad-700 hover:bg-bad-50 flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-[13px] font-medium">
                  <LogOut className="size-4" aria-hidden />
                  {t("auth.signOut")}
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside className={`border-ink-200/70 bg-surface hidden shrink-0 border-e transition-[width] duration-200 ease-out lg:block print:hidden ${collapsed ? "w-[4.5rem]" : "w-64"}`}>
          <div className="sticky top-14 h-[calc(100dvh-3.5rem)]">{sidebar(!collapsed)}</div>
        </aside>

        {mobileOpen ? (
          <div className="fixed inset-x-0 top-14 bottom-0 z-40 lg:hidden">
            <button type="button" className="bg-ink-900/40 absolute inset-0 backdrop-blur-sm" onClick={() => setMobileOpen(false)} aria-label={t("common.close")} />
            <aside className="bg-surface animate-fade-rise relative h-full w-72 shadow-2xl">{sidebar(true)}</aside>
          </div>
        ) : null}

        <div className="flex min-w-0 flex-1 flex-col">
          <main className="min-w-0 flex-1 p-4 sm:p-6 print:p-0">
            <LicenseBanner />
            <Outlet />
          </main>
          <footer className="border-ink-200/70 text-ink-400 border-t px-6 py-2.5 text-end text-[11px] print:hidden">
            {t("common.appName")} · {t("common.footerProduct")} · <span className="tabular font-semibold">{t("common.version", { version: APP_VERSION })}</span>
          </footer>
        </div>
      </div>
    </div>
  );
}
