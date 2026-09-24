import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Banknote,
  BarChart3,
  Bell,
  Boxes,
  CalendarClock,
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  DatabaseBackup,
  FileText,
  HandCoins,
  KeyRound,
  LogIn,
  PackageCheck,
  PackagePlus,
  PackageX,
  Receipt,
  ShoppingCart,
  Truck,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { BarChart, DonutChart, LineChart, SERIES_COLOURS, Sparkline } from "@/components/charts/Charts";
import { ChartCard, StatCard, StatCardSkeleton } from "@/components/ui/Cards";
import { ErrorNotice } from "@/components/ui/Spinner";
import { useAuth } from "@/contexts/AuthContext";
import { periodShortcut, type ReportPayload } from "@/pages/reports/shared";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatDateTime, formatMoney, formatNumber, formatRelative } from "@/utils/format";

interface Overview {
  generatedAt: string;
  sales: {
    today: string;
    week: string;
    month: string;
    year: string;
    orderCount: number;
    averageOrder: string;
    revenue: string;
    discounts: string;
    returns: string;
    net: string;
    trend: Array<{ label: string; value: string }>;
    previous: { today: string; month: string; year: string };
    ordersByStatus: Array<{ status: string; count: number }>;
  };
  stock: { totalValue: string; productCount: number; lowStock: number; outOfStock: number; expired: number; expiring30: number; expiring60: number; expiring90: number; slowMoving: number };
  finance: { receivables: string; overdueReceivables: string; payables: string; cashBalance: string; bankBalance: string; collections: string; unpaidInvoices: number };
  operations: { pendingPurchaseOrders: number; pendingSalesOrders: number; pendingDeliveries: number; pendingApprovals: number; transfers: number; pendingReturns: number };
  system: { users: number; activeUsers: number; mfaUsers: number; logins24h: number; failedLogins24h: number; lastVerifiedBackupAt: string | null; unreadNotifications: number };
}

/** Un rapport lu pour une seule carte du tableau de bord : peu de lignes, pas de rafraîchissement serré. */
function useDashboardReport(slug: string, query: Record<string, string>, enabled: boolean) {
  return useQuery({
    queryKey: ["dashboard", "report", slug, query],
    queryFn: () => api<ReportPayload>(`/rapports/${slug}`, { query }),
    enabled,
    staleTime: 300_000,
  });
}

/** Variation en pour cent entre deux montants ; `null` quand la référence est nulle. */
function changePct(current: string, previous: string): number | null {
  const prev = Number(previous);
  const cur = Number(current);
  if (!Number.isFinite(prev) || prev === 0) return null;
  return ((cur - prev) / Math.abs(prev)) * 100;
}

/** La couleur d'un statut de commande dans l'anneau : ouvert en bleu (l'accent : le vert de
 * marque se confondrait avec le vert « livré »), livré en vert, annulé en rouge. */
function statusColour(status: string): string {
  if (status === "DELIVERED" || status === "INVOICED" || status === "COMPLETED") return "var(--color-good-500)";
  if (status === "CANCELLED") return "var(--color-bad-500)";
  if (status === "PENDING_CREDIT" || status === "PENDING_APPROVAL") return "var(--color-warn-500)";
  if (status === "DRAFT") return "var(--color-ink-400)";
  if (status === "PARTIALLY_DELIVERED" || status === "PICKING") return "var(--color-accent-300)";
  return "var(--color-accent-500)";
}

/** Une tuile du bandeau : un chiffre clé, sa variation et une étincelle. */
function HeroTile({ label, value, change, changeLabel, icon, spark, noComparison }: { label: string; value: string; change: number | null; changeLabel: string; icon: ReactNode; spark?: number[]; noComparison: string }) {
  const up = change !== null && change >= 0;
  return (
    <div className="hero-tile">
      <div className="flex items-start justify-between gap-3">
        <span className="text-[11px] font-bold tracking-wider text-white/70 uppercase">{label}</span>
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-white/15 text-white">{icon}</span>
      </div>
      <p className="tabular mt-3 text-[26px] leading-none font-bold text-white">{value}</p>
      <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1">
        {change === null ? (
          <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-semibold text-white/70">{noComparison}</span>
        ) : (
          <span className={`inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px] font-bold text-white ${up ? "bg-good-500/40" : "bg-bad-500/45"}`}>
            {up ? <ArrowUpRight className="size-3" aria-hidden /> : <ArrowDownRight className="size-3" aria-hidden />}
            {`${up ? "+" : ""}${change.toFixed(1)} %`}
          </span>
        )}
        <span className="text-xs text-white/60">{changeLabel}</span>
      </div>
      {spark && spark.length > 1 && spark.some((p) => p !== 0) ? <Sparkline points={spark} colour="rgba(255,255,255,0.9)" className="mt-3" /> : null}
    </div>
  );
}

function HeroTileSkeleton() {
  return (
    <div className="hero-tile" aria-hidden>
      <div className="h-3 w-24 rounded bg-white/15" />
      <div className="mt-4 h-7 w-32 rounded bg-white/20" />
      <div className="mt-4 h-4 w-20 rounded bg-white/10" />
    </div>
  );
}

/** Une ligne d'alerte : une icône teintée, un texte, un lien. */
function AlertRow({ icon: Icon, tone, children, to }: { icon: LucideIcon; tone: "warning" | "critical" | "info"; children: ReactNode; to: string }) {
  const colour = tone === "critical" ? "bg-bad-50 text-bad-500" : tone === "warning" ? "bg-warn-50 text-warn-500" : "bg-brand-50 text-brand-500";
  return (
    <li>
      <Link to={to} className="hover:bg-ink-50 -mx-2 flex items-center gap-3 rounded-lg px-2 py-2 transition-colors">
        <span className={`grid size-8 shrink-0 place-items-center rounded-lg ${colour}`}>
          <Icon className="size-4" aria-hidden />
        </span>
        <span className="text-ink-800 flex-1 text-sm">{children}</span>
        <ChevronRight className="text-ink-400 size-4 shrink-0 rtl:rotate-180" aria-hidden />
      </Link>
    </li>
  );
}

function Shortcut({ icon: Icon, label, to }: { icon: LucideIcon; label: string; to: string }) {
  return (
    <Link to={to} className="group border-ink-200/60 hover:border-brand-300 hover:bg-brand-50/60 flex flex-col items-center gap-2 rounded-xl border px-3 py-4 text-center transition-colors">
      <span className="bg-brand-50 text-brand-600 group-hover:bg-brand-600 grid size-11 place-items-center rounded-xl transition-colors group-hover:text-white">
        <Icon className="size-5" aria-hidden />
      </span>
      <span className="text-ink-800 text-xs font-semibold">{label}</span>
    </Link>
  );
}

export function DashboardPage() {
  const { t } = useTranslation();
  const { user, can } = useAuth();
  const currency = user?.companyCurrency ?? "XAF";
  const { data, isLoading, error } = useQuery({ queryKey: ["dashboard"], queryFn: () => api<Overview>("/dashboard"), refetchInterval: 120_000 });

  const money = (v: string) => formatMoney(v, currency);

  // Les cartes de rapports (§8) ne s'affichent que pour qui a le droit de lire un rapport.
  const showReports = can("reports.view");
  const month = periodShortcut("month");
  const topProducts = useDashboardReport("ventes/par-produit", { ...month, limit: "8" }, showReports);
  const stockByCategory = useDashboardReport("stocks/valorisation", {}, showReports);
  const receivables = useDashboardReport("finance/creances", {}, showReports);

  /** Les points d'une carte : les étiquettes en double sont additionnées (une catégorie tenue dans deux entrepôts). */
  const cellsOf = (report: ReportPayload | undefined, labelKey: string, valueKey: string, limit: number) => {
    const merged = new Map<string, number>();
    for (const row of report?.rows ?? []) {
      const label = String(row[labelKey] ?? "—");
      merged.set(label, (merged.get(label) ?? 0) + Number(row[valueKey] ?? 0));
    }
    return [...merged.entries()]
      .map(([label, value]) => ({ label, value }))
      .filter((point) => point.value > 0)
      .sort((a, b) => b.value - a.value)
      .slice(0, limit);
  };

  const topProductPoints = cellsOf(topProducts.data, "productName", "revenue", 8);
  const topProductMax = topProductPoints[0]?.value ?? 0;
  const categoryPoints = cellsOf(stockByCategory.data, "categoryName", "value", 6);
  const agingPoints = (["a0_30", "a31_60", "a61_90", "a90_plus"] as const).map((key) => ({
    label: t(`reports.columns.${key}`),
    value: Number(receivables.data?.totals?.[key] ?? 0),
  }));

  const trendPoints = (data?.sales.trend ?? []).map((p) => Number(p.value));
  const orderSlices = (data?.sales.ordersByStatus ?? []).map((row) => ({ label: t(`status.${row.status}`, { defaultValue: row.status }), value: row.count, colour: statusColour(row.status) }));
  const totalOrders = orderSlices.reduce((sum, slice) => sum + slice.value, 0);

  // Les points d'attention : seulement ce qui réclame vraiment une action.
  const alerts: Array<{ key: string; icon: LucideIcon; tone: "warning" | "critical" | "info"; text: string; to: string }> = [];
  if (data) {
    if (data.stock.expired > 0) alerts.push({ key: "expired", icon: CalendarClock, tone: "critical", text: t("dashboard.alertExpired", { count: data.stock.expired }), to: "/stocks/expiration" });
    if (Number(data.finance.overdueReceivables) > 0) alerts.push({ key: "overdue", icon: HandCoins, tone: "critical", text: t("dashboard.alertOverdue", { value: money(data.finance.overdueReceivables) }), to: "/finance/creances" });
    if (data.stock.lowStock > 0) alerts.push({ key: "low", icon: AlertTriangle, tone: "warning", text: t("dashboard.alertLowStock", { count: data.stock.lowStock }), to: "/stocks?filter=low" });
    if (data.operations.pendingApprovals > 0) alerts.push({ key: "approvals", icon: ClipboardList, tone: "warning", text: t("dashboard.alertApprovals", { count: data.operations.pendingApprovals }), to: "/approbations" });
    if (data.system.failedLogins24h > 0) alerts.push({ key: "logins", icon: KeyRound, tone: "warning", text: t("dashboard.alertFailedLogins", { count: data.system.failedLogins24h }), to: "/audit" });
    if (!data.system.lastVerifiedBackupAt) alerts.push({ key: "backup", icon: DatabaseBackup, tone: "warning", text: t("dashboard.alertBackup"), to: "/systeme" });
    if (data.operations.pendingDeliveries > 0) alerts.push({ key: "deliveries", icon: Truck, tone: "info", text: t("dashboard.alertDeliveries", { count: data.operations.pendingDeliveries }), to: "/livraisons" });
  }

  const shortcuts: Array<{ key: string; icon: LucideIcon; label: string; to: string; permission: string }> = [
    { key: "order", icon: ShoppingCart, label: t("dashboard.shortcutNewOrder"), to: "/ventes/commandes", permission: "sales_orders.view" },
    { key: "product", icon: PackagePlus, label: t("dashboard.shortcutNewProduct"), to: "/produits/nouveau", permission: "products.create" },
    { key: "receipts", icon: PackageCheck, label: t("dashboard.shortcutReceipts"), to: "/approvisionnement/receptions", permission: "goods_receipts.view" },
    { key: "invoices", icon: FileText, label: t("dashboard.shortcutInvoices"), to: "/ventes/factures", permission: "invoices.view" },
    { key: "payments", icon: Receipt, label: t("dashboard.shortcutPayments"), to: "/finance/paiements", permission: "payments.view" },
    { key: "deliveries", icon: Truck, label: t("dashboard.shortcutDeliveries"), to: "/livraisons", permission: "deliveries.view" },
    { key: "stock", icon: Boxes, label: t("dashboard.shortcutStock"), to: "/stocks", permission: "stock.view" },
    { key: "reports", icon: BarChart3, label: t("dashboard.shortcutReports"), to: "/rapports", permission: "reports.view" },
  ].filter((shortcut) => can(shortcut.permission));

  return (
    <>
      {error ? <ErrorNotice message={apiErrorMessage(error, t)} /> : null}

      {/* Le bandeau : le centre de pilotage, en vert TECHNOVA PHARMACY profond. */}
      <section className="hero mb-6">
        <div className="relative z-10 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-[11px] font-bold tracking-[0.2em] text-white/60 uppercase">{t("dashboard.commandCenter")}</p>
            <h1 className="mt-1 text-2xl font-bold text-white sm:text-[28px]">{t("dashboard.subtitle", { name: user?.fullName ?? "" })}</h1>
            <p className="mt-1 text-sm text-white/70">{t("dashboard.liveOverview")}</p>
          </div>
          <div className="text-end text-xs text-white/60">
            <p className="text-sm font-semibold text-white/90">{formatDate(new Date(), { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</p>
            {data ? <p className="mt-0.5">{t("dashboard.refreshedAt", { time: formatDateTime(data.generatedAt) })}</p> : null}
          </div>
        </div>
        <div className="relative z-10 mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {isLoading || !data ? (
            Array.from({ length: 4 }).map((_, i) => <HeroTileSkeleton key={i} />)
          ) : (
            <>
              <HeroTile label={t("dashboard.revenueMonth")} value={money(data.sales.month)} change={changePct(data.sales.month, data.sales.previous.month)} changeLabel={t("dashboard.vsPreviousMonth")} icon={<Banknote className="size-4" aria-hidden />} spark={trendPoints} noComparison={t("dashboard.noComparison")} />
              <HeroTile label={t("dashboard.ordersMonth")} value={formatNumber(data.sales.orderCount)} change={null} changeLabel={t("dashboard.averageOrder", { value: money(data.sales.averageOrder) })} icon={<ShoppingCart className="size-4" aria-hidden />} noComparison={t("dashboard.weekSales", { value: money(data.sales.week) })} />
              <HeroTile label={t("dashboard.salesToday")} value={money(data.sales.today)} change={changePct(data.sales.today, data.sales.previous.today)} changeLabel={t("dashboard.vsYesterday")} icon={<CalendarClock className="size-4" aria-hidden />} noComparison={t("dashboard.noComparison")} />
              <HeroTile label={t("dashboard.revenueYear")} value={money(data.sales.year)} change={changePct(data.sales.year, data.sales.previous.year)} changeLabel={t("dashboard.vsPreviousYear")} icon={<BarChart3 className="size-4" aria-hidden />} noComparison={t("dashboard.noComparison")} />
            </>
          )}
        </div>
      </section>

      {/* La courbe et les commandes par statut. */}
      <div className="mb-6 grid gap-4 xl:grid-cols-3">
        <ChartCard title={t("dashboard.salesTrend")} subtitle={t("dashboard.salesTrendSubtitle")} className="xl:col-span-2">
          <LineChart
            series={[{ label: t("dashboard.sales"), colour: SERIES_COLOURS[0]!, points: trendPoints }]}
            labels={(data?.sales.trend ?? []).map((p) => p.label)}
            emptyMessage={t("dashboard.noSalesYet")}
            formatValue={(n) => formatNumber(n)}
            height={240}
          />
        </ChartCard>
        <ChartCard title={t("dashboard.ordersByStatus")} subtitle={t("dashboard.ordersByStatusSubtitle")}>
          <DonutChart slices={orderSlices} emptyMessage={t("dashboard.noOrdersYet")} centre={totalOrders > 0 ? formatNumber(totalOrders) : undefined} />
        </ChartCard>
      </div>

      {/* Les chiffres du stock et de la finance. */}
      <h2 className="text-ink-500 mb-2 text-[11px] font-bold tracking-wider uppercase">{t("dashboard.stock")}</h2>
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {isLoading || !data ? (
          Array.from({ length: 4 }).map((_, i) => <StatCardSkeleton key={i} />)
        ) : (
          <>
            <StatCard label={t("dashboard.stockValue")} value={money(data.stock.totalValue)} icon={<Boxes className="size-4" aria-hidden />} caption={t("dashboard.products", { count: data.stock.productCount })} to="/stocks" />
            <StatCard label={t("dashboard.lowStock")} value={formatNumber(data.stock.lowStock)} tone={data.stock.lowStock > 0 ? "warning" : "default"} icon={<AlertTriangle className="size-4" aria-hidden />} caption={t("dashboard.outOfStock", { count: data.stock.outOfStock })} to="/stocks?filter=low" />
            <StatCard label={t("dashboard.expired")} value={formatNumber(data.stock.expired)} tone={data.stock.expired > 0 ? "critical" : "default"} icon={<CalendarClock className="size-4" aria-hidden />} caption={t("dashboard.expiring30", { count: data.stock.expiring30 })} to="/stocks/expiration" />
            <StatCard label={t("dashboard.expiring90")} value={formatNumber(data.stock.expiring90)} tone={data.stock.expiring90 > 0 ? "warning" : "default"} icon={<CalendarClock className="size-4" aria-hidden />} caption={t("dashboard.slowMoving", { count: data.stock.slowMoving })} to="/stocks/expiration" />
          </>
        )}
      </div>

      <h2 className="text-ink-500 mb-2 text-[11px] font-bold tracking-wider uppercase">{t("dashboard.finance")}</h2>
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {isLoading || !data ? (
          Array.from({ length: 4 }).map((_, i) => <StatCardSkeleton key={i} />)
        ) : (
          <>
            <StatCard label={t("dashboard.receivables")} value={money(data.finance.receivables)} icon={<HandCoins className="size-4" aria-hidden />} caption={t("dashboard.overdue", { value: money(data.finance.overdueReceivables) })} tone={Number(data.finance.overdueReceivables) > 0 ? "warning" : "default"} to="/finance/creances" />
            <StatCard label={t("dashboard.payables")} value={money(data.finance.payables)} icon={<Wallet className="size-4" aria-hidden />} caption={t("dashboard.unpaidInvoices", { count: data.finance.unpaidInvoices })} to="/finance/dettes" />
            <StatCard label={t("dashboard.cashBank")} value={money(data.finance.cashBalance)} icon={<Banknote className="size-4" aria-hidden />} caption={t("dashboard.bank", { value: money(data.finance.bankBalance) })} to="/finance/caisse" />
            <StatCard label={t("dashboard.collections")} value={money(data.finance.collections)} tone="success" icon={<HandCoins className="size-4" aria-hidden />} caption={`${t("dashboard.returns")} ${money(data.sales.returns)}`} to="/finance/paiements" />
          </>
        )}
      </div>

      {/* Meilleurs produits, stock par catégorie, créances par ancienneté. */}
      {showReports ? (
        <div className="mb-6 grid gap-4 xl:grid-cols-3">
          <ChartCard title={t("dashboard.topProducts")} subtitle={t("dashboard.topProductsSubtitle")}>
            {topProductPoints.length === 0 ? (
              <div className="text-ink-400 flex min-h-40 items-center justify-center text-sm">{t("reports.table.empty")}</div>
            ) : (
              <ol className="flex flex-col gap-3">
                {topProductPoints.map((point, index) => (
                  <li key={point.label}>
                    <div className="flex items-center gap-3 text-sm">
                      <span className="bg-brand-50 text-brand-700 tabular grid size-6 shrink-0 place-items-center rounded-md text-[11px] font-bold">{index + 1}</span>
                      <span className="text-ink-800 min-w-0 flex-1 truncate">{point.label}</span>
                      <span className="tabular text-ink-900 font-semibold">{money(String(point.value))}</span>
                    </div>
                    <div className="bg-ink-100 ms-9 mt-1.5 h-1.5 overflow-hidden rounded-full">
                      <div className="bg-brand-500 h-full rounded-full" style={{ width: `${topProductMax > 0 ? Math.max(4, (point.value / topProductMax) * 100) : 0}%` }} />
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </ChartCard>
          <ChartCard title={t("dashboard.stockByCategory")} subtitle={t("dashboard.stockByCategorySubtitle")}>
            <DonutChart slices={categoryPoints} emptyMessage={t("reports.table.empty")} formatValue={(n) => money(String(n))} />
          </ChartCard>
          <ChartCard title={t("dashboard.receivablesAging")} subtitle={t("dashboard.receivablesAgingSubtitle")}>
            <BarChart
              series={[{ label: t("reports.columns.totalDue"), colour: SERIES_COLOURS[3]!, points: agingPoints.map((p) => p.value) }]}
              labels={agingPoints.map((p) => p.label)}
              emptyMessage={t("reports.table.empty")}
              formatValue={(n) => money(String(n))}
              height={200}
            />
          </ChartCard>
        </div>
      ) : null}

      {/* Points d'attention, raccourcis, système. */}
      <div className="grid gap-4 xl:grid-cols-3">
        <ChartCard title={t("dashboard.attention")} subtitle={data ? `${t("dashboard.operations")} · ${t("dashboard.pendingSalesOrders", { count: data.operations.pendingSalesOrders })}` : undefined}>
          {data ? (
            alerts.length === 0 ? (
              <div className="flex min-h-32 flex-col items-center justify-center gap-2 text-center">
                <span className="bg-good-50 text-good-500 grid size-10 place-items-center rounded-full">
                  <CheckCircle2 className="size-5" aria-hidden />
                </span>
                <p className="text-ink-600 text-sm">{t("dashboard.allClear")}</p>
              </div>
            ) : (
              <ul className="flex flex-col">
                {alerts.map((alert) => (
                  <AlertRow key={alert.key} icon={alert.icon} tone={alert.tone} to={alert.to}>
                    {alert.text}
                  </AlertRow>
                ))}
              </ul>
            )
          ) : null}
        </ChartCard>

        <ChartCard title={t("dashboard.shortcuts")} subtitle={t("dashboard.shortcutsSubtitle")}>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-2">
            {shortcuts.map((shortcut) => (
              <Shortcut key={shortcut.key} icon={shortcut.icon} label={shortcut.label} to={shortcut.to} />
            ))}
          </div>
        </ChartCard>

        <ChartCard title={t("dashboard.system")} subtitle={data ? t("dashboard.generatedAt", { time: formatDateTime(data.generatedAt) }) : undefined}>
          {data ? (
            <ul className="flex flex-col gap-3 text-sm">
              <li className="flex items-center gap-3">
                <Users className="text-brand-500 size-4" aria-hidden />
                <span className="text-ink-700">{t("dashboard.activeUsers")}</span>
                <span className="tabular text-ink-900 ms-auto font-semibold">
                  {data.system.activeUsers} / {data.system.users}
                </span>
              </li>
              <li className="flex items-center gap-3">
                <KeyRound className="text-brand-500 size-4" aria-hidden />
                <span className="text-ink-700">{t("dashboard.mfaUsers")}</span>
                <span className="tabular text-ink-900 ms-auto font-semibold">{data.system.mfaUsers}</span>
              </li>
              <li className="flex items-center gap-3">
                <LogIn className="text-brand-500 size-4" aria-hidden />
                <span className="text-ink-700">{t("dashboard.logins24h")}</span>
                <span className="tabular text-ink-900 ms-auto font-semibold">{data.system.logins24h}</span>
              </li>
              <li className="flex items-center gap-3">
                <AlertTriangle className={`size-4 ${data.system.failedLogins24h > 0 ? "text-warn-500" : "text-ink-400"}`} aria-hidden />
                <span className="text-ink-700">{t("dashboard.failedLogins24h")}</span>
                <span className="tabular text-ink-900 ms-auto font-semibold">{data.system.failedLogins24h}</span>
              </li>
              <li className="flex items-center gap-3">
                <DatabaseBackup className={`size-4 ${data.system.lastVerifiedBackupAt ? "text-good-500" : "text-bad-500"}`} aria-hidden />
                <span className="text-ink-700">{t("dashboard.lastBackup")}</span>
                <span className="text-ink-900 ms-auto font-semibold">{data.system.lastVerifiedBackupAt ? formatRelative(data.system.lastVerifiedBackupAt) : t("dashboard.never")}</span>
              </li>
              <li className="flex items-center gap-3">
                <Bell className="text-brand-500 size-4" aria-hidden />
                <span className="text-ink-700">{t("dashboard.unreadNotifications")}</span>
                <span className="tabular text-ink-900 ms-auto font-semibold">{data.system.unreadNotifications}</span>
              </li>
              <li className="flex items-center gap-3">
                <PackageX className="text-brand-500 size-4" aria-hidden />
                <span className="text-ink-700">{t("dashboard.pendingPurchaseOrders")}</span>
                <span className="tabular text-ink-900 ms-auto font-semibold">{data.operations.pendingPurchaseOrders}</span>
              </li>
            </ul>
          ) : null}
        </ChartCard>
      </div>
    </>
  );
}
