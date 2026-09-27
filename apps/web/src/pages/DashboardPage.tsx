import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  Banknote,
  Boxes,
  CalendarClock,
  ChevronRight,
  ClipboardPlus,
  HandCoins,
  PackageCheck,
  ShoppingBag,
  ShoppingCart,
  TrendingUp,
  Undo2,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { BarChart } from "@/components/charts/Charts";
import { StatusBadge } from "@/components/ui/Badge";
import { ChartCard, StatCard, StatCardSkeleton } from "@/components/ui/Cards";
import { ErrorNotice } from "@/components/ui/Spinner";
import { useAuth } from "@/contexts/AuthContext";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatDateTime, formatMoney, formatNumber, formatQuantity } from "@/utils/format";

interface PeriodSales {
  count: number;
  revenue: string;
  margin: string;
}

interface Overview {
  generatedAt: string;
  branchId: string | null;
  sales: {
    today: PeriodSales;
    week: PeriodSales;
    month: PeriodSales;
    year: PeriodSales;
    customerCredit: string;
    daily: Array<{ date: string; revenue: string; count: number }>;
    topProducts: Array<{ productId: string; name: string; quantity: string; revenue: string }>;
    customers: { active: number; servedLast90Days: number };
  };
  stock: { totalValue: string; productCount: number; lowStock: number; outOfStock: number; expired: number; expiring30: number; expiring60: number; expiring90: number; slowMoving: number };
  finance: { revenue: string; expenses: string; grossMargin: string; netResult: string; customerCredit: string; payables: string; cashBalance: string; bankBalance: string };
  operations: {
    pendingPurchaseOrders: number;
    pendingReceipts: number;
    pendingReturns: number;
    openPrescriptions: number;
    activeTransfers: number;
    pendingApprovals: number;
    recentSales: Array<{ id: string; number: string; soldAt: string; total: string; status: string; paymentStatus: string; customerName: string | null; branchName: string }>;
    recentMovements: Array<{ id: string; type: string; quantity: string; createdAt: string; reference: string | null; productName: string; warehouseName: string }>;
  };
  unreadNotifications: number;
}

/**
 * Le tableau de bord d'une officine : les ventes du jour et du mois, la marge,
 * ce qui expire et ce qui manque, le crédit client et les dettes, les dernières
 * ventes et ce qui attend une action. Un utilisateur multi-agences choisit
 * l'agence ; les autres voient la leur.
 */
export function DashboardPage() {
  const { t } = useTranslation();
  const { user, can, hasFeature } = useAuth();
  const [branchId, setBranchId] = useState("");
  const overview = useQuery({
    queryKey: ["dashboard", branchId],
    queryFn: () => api<Overview>("/dashboard", { query: branchId ? { branchId } : {} }),
    refetchInterval: 120_000,
  });
  const currency = user?.tenantCurrency ?? "XAF";
  const money = (value: string | number) => formatMoney(value, currency);
  const data = overview.data;

  if (overview.isError) return <ErrorNotice message={apiErrorMessage(overview.error, t)} />;

  const attention: Array<{ key: string; icon: LucideIcon; count: number; label: string; to: string; show: boolean }> = data
    ? [
        { key: "expired", icon: CalendarClock, count: data.stock.expired, label: t("dashboard.attentionExpired"), to: "/stocks/expiration", show: hasFeature("EXPIRY_MANAGEMENT") || can("stock.view") },
        { key: "out", icon: AlertTriangle, count: data.stock.outOfStock, label: t("dashboard.attentionOutOfStock"), to: "/stocks?level=OUT", show: can("stock.view") },
        { key: "prescriptions", icon: ClipboardPlus, count: data.operations.openPrescriptions, label: t("dashboard.attentionPrescriptions"), to: "/ordonnances", show: hasFeature("PRESCRIPTIONS") && can("prescriptions.view") },
        { key: "returns", icon: Undo2, count: data.operations.pendingReturns, label: t("dashboard.attentionReturns"), to: "/retours", show: can("customer_returns.view") },
        { key: "orders", icon: ShoppingCart, count: data.operations.pendingPurchaseOrders, label: t("dashboard.attentionPurchaseOrders"), to: "/achats/commandes", show: can("purchase_orders.view") },
        { key: "receipts", icon: PackageCheck, count: data.operations.pendingReceipts, label: t("dashboard.attentionReceipts"), to: "/achats/receptions", show: can("goods_receipts.view") },
        { key: "approvals", icon: HandCoins, count: data.operations.pendingApprovals, label: t("dashboard.attentionApprovals"), to: "/finance/paiements", show: can("payments.approve") || can("expenses.approve") },
      ].filter((a) => a.show)
    : [];

  return (
    <div className="flex flex-col gap-6">
      <div className="hero flex flex-wrap items-center justify-between gap-4">
        <div className="relative">
          <p className="text-sm text-white/70">{t("dashboard.hello", { name: user?.fullName.split(" ")[0] ?? "" })}</p>
          <h1 className="text-2xl font-extrabold text-white sm:text-3xl">{t("dashboard.title")}</h1>
          <p className="mt-1 text-sm text-white/70">
            {user?.tenantName}
            {user?.branchName ? ` · ${user.branchName}` : ""} · {formatDate(new Date(), { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
          </p>
        </div>
        <div className="relative flex flex-wrap items-end gap-3">
          {user && user.branches.length > 1 ? (
            <select value={branchId} onChange={(e) => setBranchId(e.target.value)} aria-label={t("dashboard.branch")} className="[&>option]:text-ink-900 h-10 rounded-full border border-white/25 bg-white/10 px-4 text-sm font-medium text-white">
              <option value="">{user.allBranches ? t("dashboard.allBranches") : t("dashboard.myBranches")}</option>
              {user.branches.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
          ) : null}
          {can("pos.sell") && hasFeature("POS") ? (
            <Link to="/caisse" className="bg-accent-500 hover:bg-accent-700 inline-flex h-10 items-center gap-2 rounded-full px-5 text-sm font-bold text-white shadow-lg transition-colors">
              <ShoppingBag className="size-4" aria-hidden />
              {t("dashboard.openPos")}
            </Link>
          ) : null}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {!data ? (
          <><StatCardSkeleton /><StatCardSkeleton /><StatCardSkeleton /><StatCardSkeleton /></>
        ) : (
          <>
            <KpiTile tone="emerald" icon={ShoppingBag} label={t("dashboard.salesToday")} value={money(data.sales.today.revenue)} caption={t("dashboard.tickets", { count: data.sales.today.count })} to={can("sales.view") ? "/ventes" : undefined} />
            <KpiTile tone="blue" icon={Boxes} label={t("dashboard.productsInStock")} value={formatNumber(data.stock.productCount)} caption={t("dashboard.stockValueCaption", { value: money(data.stock.totalValue) })} to={can("stock.view") ? "/stocks" : undefined} />
            <KpiTile tone="rose" icon={CalendarClock} label={t("dashboard.expiringProducts")} value={formatNumber(data.stock.expiring30 + data.stock.expired)} caption={t("dashboard.expiringCaption", { expired: data.stock.expired, d90: data.stock.expiring90 })} to={hasFeature("EXPIRY_MANAGEMENT") ? "/stocks/expiration" : undefined} />
            <KpiTile tone="violet" icon={Users} label={t("dashboard.activeCustomers")} value={formatNumber(data.sales.customers.active)} caption={t("dashboard.servedCaption", { count: data.sales.customers.servedLast90Days })} to={hasFeature("CUSTOMERS") && can("customers.view") ? "/clients" : undefined} />
          </>
        )}
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <ChartCard title={t("dashboard.last30Days")} subtitle={data ? t("dashboard.monthTotal", { value: money(data.sales.month.revenue), count: data.sales.month.count }) : undefined} className="xl:col-span-2">
          <BarChart
            labels={(data?.sales.daily ?? []).map((d) => formatDate(d.date, { day: "2-digit" }))}
            series={[{ label: t("dashboard.revenue"), colour: "var(--color-brand-500)", points: (data?.sales.daily ?? []).map((d) => Number(d.revenue)) }]}
            emptyMessage={t("dashboard.noSales")}
            formatValue={(n) => money(n)}
          />
        </ChartCard>
        <ChartCard title={t("dashboard.popularProducts")} subtitle={t("dashboard.popularHint")}>
          {(data?.sales.topProducts ?? []).length === 0 ? (
            <p className="text-ink-500 py-6 text-center text-sm">{t("dashboard.noSales")}</p>
          ) : (
            <ol className="flex flex-col gap-3.5">
              {data!.sales.topProducts.map((p, index) => {
                const max = Number(data!.sales.topProducts[0]!.quantity) || 1;
                return (
                  <li key={p.productId} className="flex items-center gap-3">
                    <span className={`grid size-7 shrink-0 place-items-center rounded-full text-xs font-bold ${index === 0 ? "bg-accent-500 text-white" : "bg-brand-50 text-brand-700"}`}>{index + 1}</span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-ink-900 truncate text-sm font-medium">{p.name}</span>
                        <span className="tabular text-ink-900 text-sm font-bold">{formatQuantity(p.quantity)}</span>
                      </div>
                      <div className="bg-ink-100 mt-1.5 h-1.5 overflow-hidden rounded-full">
                        <div className="bg-brand-500 h-full rounded-full" style={{ width: `${Math.max(6, (Number(p.quantity) / max) * 100)}%` }} />
                      </div>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </ChartCard>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {!data ? (
          <><StatCardSkeleton /><StatCardSkeleton /><StatCardSkeleton /><StatCardSkeleton /></>
        ) : (
          <>
            <StatCard label={t("dashboard.salesMonth")} value={money(data.sales.month.revenue)} caption={t("dashboard.salesWeek", { value: money(data.sales.week.revenue) })} icon={<Banknote className="size-4" aria-hidden />} />
            <StatCard label={t("dashboard.marginMonth")} value={money(data.finance.grossMargin)} caption={t("dashboard.netResult", { value: money(data.finance.netResult) })} tone={Number(data.finance.netResult) < 0 ? "critical" : "success"} icon={<TrendingUp className="size-4" aria-hidden />} />
            {hasFeature("CUSTOMER_CREDIT") ? (
              <StatCard label={t("dashboard.customerCredit")} value={money(data.finance.customerCredit)} icon={<HandCoins className="size-4" aria-hidden />} to={can("customers.view") ? "/clients?withBalance=true" : undefined} />
            ) : (
              <StatCard label={t("dashboard.lowStock")} value={formatNumber(data.stock.lowStock)} caption={t("dashboard.outOfStock", { count: data.stock.outOfStock })} tone={data.stock.outOfStock > 0 ? "critical" : data.stock.lowStock > 0 ? "warning" : "default"} icon={<AlertTriangle className="size-4" aria-hidden />} to={can("stock.view") ? "/stocks?level=LOW" : undefined} />
            )}
            <StatCard label={t("dashboard.cash")} value={money(data.finance.cashBalance)} caption={t("dashboard.bankPayables", { bank: money(data.finance.bankBalance), payables: money(data.finance.payables) })} icon={<Wallet className="size-4" aria-hidden />} />
          </>
        )}
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <ChartCard title={t("dashboard.attention")}>
          {attention.length === 0 ? (
            <p className="text-ink-500 py-6 text-center text-sm">{t("dashboard.nothingPending")}</p>
          ) : (
            <ul className="flex flex-col">
              {attention.map((a) => (
                <li key={a.key}>
                  <Link to={a.to} className="hover:bg-ink-50 flex items-center gap-3 rounded-md px-2 py-2.5">
                    <a.icon className={`size-4 ${a.count > 0 ? "text-warn-500" : "text-ink-400"}`} aria-hidden />
                    <span className="text-ink-700 text-sm">{a.label}</span>
                    <span className={`tabular ms-auto font-semibold ${a.count > 0 ? "text-ink-900" : "text-ink-400"}`}>{a.count}</span>
                    <ChevronRight className="text-ink-300 size-4 rtl:rotate-180" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </ChartCard>
        <ChartCard title={t("dashboard.recentSales")}>
          {(data?.operations.recentSales ?? []).length === 0 ? (
            <p className="text-ink-500 py-6 text-center text-sm">{t("dashboard.noSales")}</p>
          ) : (
            <ul className="divide-ink-100 divide-y">
              {data!.operations.recentSales.map((s) => (
                <li key={s.id} className="flex items-center gap-3 py-2.5 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="text-ink-900 truncate font-semibold">{s.number}</p>
                    <p className="text-ink-500 truncate text-xs">{s.customerName ?? t("dashboard.walkIn")} · {s.branchName} · {formatDateTime(s.soldAt)}</p>
                  </div>
                  <StatusBadge status={s.status === "CANCELLED" ? s.status : s.paymentStatus} />
                  <span className="tabular text-ink-900 font-semibold">{money(s.total)}</span>
                </li>
              ))}
            </ul>
          )}
        </ChartCard>
        <ChartCard title={t("dashboard.recentMovements")}>
          {(data?.operations.recentMovements ?? []).length === 0 ? (
            <p className="text-ink-500 py-6 text-center text-sm">{t("dashboard.noMovements")}</p>
          ) : (
            <ul className="divide-ink-100 divide-y">
              {data!.operations.recentMovements.map((m) => (
                <li key={m.id} className="flex items-center gap-3 py-2.5 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="text-ink-900 truncate font-medium">{m.productName}</p>
                    <p className="text-ink-500 truncate text-xs">{t(`stock.types.${m.type}`, { defaultValue: m.type })} · {m.warehouseName} · {formatDateTime(m.createdAt)}</p>
                  </div>
                  <span className={`tabular font-semibold ${Number(m.quantity) < 0 ? "text-bad-600" : "text-good-600"}`}>{Number(m.quantity) > 0 ? "+" : ""}{formatQuantity(m.quantity)}</span>
                </li>
              ))}
            </ul>
          )}
        </ChartCard>
      </div>
    </div>
  );
}

const TONES = {
  emerald: { card: "bg-emerald-50 ring-emerald-100 dark:bg-emerald-500/10 dark:ring-emerald-500/20", icon: "bg-emerald-500", text: "text-emerald-700 dark:text-emerald-300" },
  blue: { card: "bg-blue-50 ring-blue-100 dark:bg-blue-500/10 dark:ring-blue-500/20", icon: "bg-blue-600", text: "text-blue-700 dark:text-blue-300" },
  rose: { card: "bg-rose-50 ring-rose-100 dark:bg-rose-500/10 dark:ring-rose-500/20", icon: "bg-rose-500", text: "text-rose-700 dark:text-rose-300" },
  violet: { card: "bg-violet-50 ring-violet-100 dark:bg-violet-500/10 dark:ring-violet-500/20", icon: "bg-violet-600", text: "text-violet-700 dark:text-violet-300" },
} as const;

/** Une tuile d'indicateur teintée, à la manière de l'affiche TECHNOTCHAD. */
function KpiTile({ tone, icon: Icon, label, value, caption, to }: { tone: keyof typeof TONES; icon: LucideIcon; label: string; value: string; caption?: string; to?: string | undefined }) {
  const style = TONES[tone];
  const body = (
    <div className={`${style.card} relative h-full overflow-hidden rounded-2xl p-5 ring-1 transition-all duration-200 ${to ? "hover:-translate-y-0.5 hover:shadow-[var(--shadow-lift)]" : ""}`}>
      <span className={`${style.icon} grid size-11 place-items-center rounded-xl text-white shadow-md`}>
        <Icon className="size-5" aria-hidden />
      </span>
      <p className={`${style.text} mt-4 text-sm font-semibold`}>{label}</p>
      <p className="tabular text-ink-900 mt-1 text-[1.65rem] leading-tight font-extrabold">{value}</p>
      {caption ? <p className="text-ink-500 mt-1 text-xs">{caption}</p> : null}
    </div>
  );
  return to ? <Link to={to} className="block h-full">{body}</Link> : body;
}
