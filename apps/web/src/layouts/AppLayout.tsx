import { ArrowLeftRight, Award, Banknote, Boxes, Building2, CalendarClock, ChartColumn, ChevronDown, ClipboardCheck, ClipboardPlus, Coins, CreditCard, Factory, FileUp, Handshake, KeyRound, Landmark, Layers, LayoutDashboard, LifeBuoy, LogOut, Menu, Package, PackageOpen, Receipt, RotateCcw, ScanLine, ScrollText, Search, ShieldCheck, ShoppingBag, ShoppingCart, SlidersHorizontal, Sparkles, Store, Tags, Truck, Undo2, Users, Wallet, Warehouse, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { OfflineBadge } from "@/components/pwa/OfflineBadge";
import { Avatar } from "@/components/ui/Cards";
import { LicenseBanner } from "@/components/license/LicenseBanner";
import { NotificationsBell } from "@/components/ui/NotificationsBell";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { useAuth } from "@/contexts/AuthContext";
import { SUPPORTED_LANGUAGES, type LanguageCode } from "@/i18n";

/**
 * L'enveloppe de l'application aux couleurs de TECHNOTCHAD : barre latérale
 * bleu nuit, en-tête blanc avec la recherche produit. La barre ne liste que ce que l'utilisateur peut ouvrir et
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
  const [search, setSearch] = useState("");
  // La caisse occupe exactement l'écran : pas de défilement de page, chaque zone défile chez elle.
  const location = useLocation();
  const fullHeight = location.pathname === "/caisse";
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
    <nav className="flex h-full flex-col gap-5 overflow-x-hidden overflow-y-auto px-3 pt-5 pb-4">
      <div className={`flex flex-col gap-3 ${wide ? "px-1.5" : "items-center"}`}>
        {wide ? <img src="/brand/logo-white.svg" alt="TECHNOVA PHARMACY — TECHNOTCHAD" className="h-12 w-auto self-start" /> : <img src="/brand/mark.svg" alt="TECHNOVA PHARMACY" className="size-10" />}
        {wide && user?.tenantName ? (
          <div className="flex items-center gap-2.5 rounded-xl bg-white/[0.06] px-2.5 py-2 ring-1 ring-white/10">
            {user.tenantLogoUrl ? <img src={user.tenantLogoUrl} alt="" className="size-8 shrink-0 rounded-lg bg-white object-contain p-0.5" /> : <Avatar name={user.tenantName} size="sm" />}
            <span className="min-w-0 leading-tight">
              <span className="block truncate text-[13px] font-semibold text-white">{user.tenantName}</span>
              {user.branchName ? <span className="block truncate text-[11px] text-white/55">{user.branchName}</span> : null}
            </span>
          </div>
        ) : null}
      </div>
      {visibleSections.map((section, index) => (
        <div key={section.titleKey ?? index} className="flex flex-col gap-0.5">
          {section.titleKey && wide ? <p className="px-2.5 pb-1.5 text-[10px] font-bold tracking-[0.14em] text-white/35 uppercase">{t(section.titleKey)}</p> : null}
          {section.titleKey && !wide ? <span className="mx-auto my-1.5 h-px w-6 bg-white/15" /> : null}
          {section.items.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === "/"}
              onClick={() => setMobileOpen(false)}
              title={wide ? undefined : t(item.labelKey)}
              className={({ isActive }) =>
                `group relative flex items-center rounded-xl text-[13px] font-medium transition-all duration-150 ${wide ? "gap-3 px-3 py-2.5" : "justify-center px-2 py-2.5"} ${
                  isActive ? "bg-brand-600 text-white shadow-[0_6px_16px_rgb(29_87_209_/_0.45)]" : "text-white/70 hover:bg-white/[0.07] hover:text-white"
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <item.icon className={`size-[18px] shrink-0 ${isActive ? "text-white" : "text-white/60 group-hover:text-white"}`} aria-hidden />
                  {wide ? <span className="truncate">{t(item.labelKey)}</span> : null}
                  {isActive && wide ? <span className="bg-accent-500 ms-auto size-1.5 rounded-full" aria-hidden /> : null}
                </>
              )}
            </NavLink>
          ))}
        </div>
      ))}
      {wide ? <p className="mt-auto px-2.5 pt-4 text-[10.5px] leading-snug text-white/35">{t("common.brandTagline")}</p> : null}
    </nav>
  );

  const searchProducts = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const term = search.trim();
    navigate(term ? `/produits?q=${encodeURIComponent(term)}` : "/produits");
    setSearch("");
  };

  return (
    <div className="bg-ink-50 flex min-h-dvh print:block print:min-h-0 print:bg-white">
      <aside className={`from-navy-950 to-navy-900 hidden shrink-0 bg-gradient-to-b transition-[width] duration-200 ease-out lg:block print:hidden ${collapsed ? "w-[4.75rem]" : "w-[17rem]"}`}>
        <div className="sticky top-0 h-dvh">{sidebar(!collapsed)}</div>
      </aside>

      {mobileOpen ? (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button type="button" className="bg-navy-950/50 absolute inset-0 backdrop-blur-sm" onClick={() => setMobileOpen(false)} aria-label={t("common.close")} />
          <aside className="from-navy-950 to-navy-900 animate-fade-rise relative h-full w-72 bg-gradient-to-b shadow-2xl">{sidebar(true)}</aside>
        </div>
      ) : null}

      <div className={`flex min-w-0 flex-1 flex-col ${fullHeight ? "lg:h-dvh" : ""}`}>
        <header className="border-ink-200/70 bg-surface/90 sticky top-0 z-30 flex h-16 shrink-0 items-center gap-3 border-b px-3 backdrop-blur-md sm:px-5 print:hidden">
          <button type="button" className="text-ink-600 hover:bg-ink-100 grid size-10 place-items-center rounded-full transition-colors" onClick={() => (window.innerWidth < 1024 ? setMobileOpen((o) => !o) : setCollapsed((v) => !v))} aria-label={t("common.menu")}>
            {mobileOpen ? <X className="size-5" /> : <Menu className="size-5" />}
          </button>
          {can("products.view") ? (
            <form onSubmit={searchProducts} className="relative hidden max-w-md flex-1 md:block" role="search">
              <Search className="text-ink-400 pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2" aria-hidden />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t("layout.searchProducts")}
                aria-label={t("layout.searchProducts")}
                className="bg-ink-50 border-ink-200 focus:border-brand-500 focus:ring-brand-500/15 focus:bg-surface h-10 w-full rounded-full border ps-10 pe-4 text-sm outline-none transition-all focus:ring-4"
              />
            </form>
          ) : (
            <span className="flex-1" />
          )}
          {user && user.branches.length > 1 ? (
            <select
              value={user.branchId ?? ""}
              onChange={(event) => void switchBranch(event.target.value)}
              className="border-ink-200 bg-surface text-ink-700 hidden h-10 max-w-48 rounded-full border px-3 text-[13px] font-medium sm:block"
              aria-label={t("nav.branch")}
            >
              {user.branches.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.name}
                </option>
              ))}
            </select>
          ) : null}

          <div className="ms-auto flex items-center gap-1.5">
            <OfflineBadge />
            <NotificationsBell />
            <ThemeToggle />
            <select
              value={i18n.language}
              onChange={(event) => void setLanguage(event.target.value as LanguageCode)}
              className="border-ink-200 bg-surface text-ink-700 hidden h-10 rounded-full border px-3 text-[13px] font-medium sm:block"
              aria-label={t("common.language")}
            >
              {SUPPORTED_LANGUAGES.map((language) => (
                <option key={language.code} value={language.code}>
                  {language.label}
                </option>
              ))}
            </select>

            <div className="relative" ref={userMenuRef}>
              <button type="button" onClick={() => setUserMenuOpen((o) => !o)} aria-expanded={userMenuOpen} aria-haspopup="menu" className="hover:bg-ink-100 flex items-center gap-2.5 rounded-full py-1 ps-1 pe-2.5 transition-colors">
                <Avatar name={user?.fullName ?? "?"} size="sm" />
                <span className="hidden text-start leading-tight sm:block">
                  <span className="text-ink-900 block max-w-36 truncate text-[13px] font-semibold">{user?.fullName}</span>
                  <span className="text-ink-500 block max-w-36 truncate text-[11px]">{user?.roles[0]?.name ?? ""}</span>
                </span>
                <ChevronDown className="text-ink-400 size-4" aria-hidden />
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

        <main className={`min-w-0 flex-1 print:p-0 ${fullHeight ? "flex min-h-0 flex-col p-3 sm:p-4 lg:overflow-hidden" : "p-4 sm:p-6 lg:p-8"}`}>
          <LicenseBanner />
          <Outlet />
        </main>
        <footer className={`border-ink-200/70 text-ink-400 items-center justify-between gap-3 border-t px-6 py-3 text-[11px] print:hidden ${fullHeight ? "hidden" : "flex"}`}>
          <span>
            <span className="text-navy-900 font-bold dark:text-white">TECHN<span className="text-accent-500">O</span>TCHAD</span> · {t("common.brandTagline")}
          </span>
          <span>
            {t("common.appName")} · <span className="tabular font-semibold">{t("common.version", { version: APP_VERSION })}</span>
          </span>
        </footer>
      </div>
    </div>
  );
}
