import type { LicenseSummary } from "@technova/shared";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Lock, Megaphone } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { Detail, SectionCard, StatCardSkeleton } from "@/components/ui/Cards";
import { PageHeader } from "@/components/ui/PageHeader";
import { ErrorNotice } from "@/components/ui/Spinner";
import { EmptyState, TableShell, Td, Th, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatMoney } from "@/utils/format";

interface AccountSubscription {
  license: (LicenseSummary & { number?: string }) | null;
  features: string[];
  catalogue: Array<{ code: string; name: string; category: string; enabled: boolean }>;
  limits: { maxUsers: number | null; maxBranches: number | null; maxWarehouses: number | null; maxProducts: number | null };
  usage: { users: number; branches: number; warehouses: number; products: number };
  subscription: { number: string; status: string; billingCycle: string; price: string; currency: string; startedAt: string; trialEndsAt: string | null; currentPeriodEnd: string; autoRenew: boolean } | null;
  payments: Array<{ number: string; amount: string; currency: string; method: string; paidAt: string; periodEnd: string }>;
}

interface Announcement {
  id: string;
  title: string;
  body: string;
  severity: string;
  startsAt: string;
}

/** Ce que la pharmacie a souscrit : lecture seule — seul TECHNOTCHAD modifie un abonnement. */
export function SubscriptionPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const account = useQuery({ queryKey: ["account", "subscription"], queryFn: () => api<AccountSubscription>("/account/subscription") });
  const announcements = useQuery({ queryKey: ["account", "announcements"], queryFn: () => api<Announcement[]>("/account/announcements") });

  if (account.isError) return <ErrorNotice message={apiErrorMessage(account.error, t)} />;
  const data = account.data;
  const currency = user?.tenantCurrency ?? "XAF";

  const usageRow = (key: "users" | "branches" | "warehouses" | "products", limitKey: keyof AccountSubscription["limits"]) => {
    if (!data) return null;
    const used = data.usage[key];
    const limit = data.limits[limitKey];
    const ratio = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
    return (
      <div key={key}>
        <div className="flex items-baseline justify-between text-sm">
          <span className="text-ink-700 font-medium">{t(`subscription.usage.${key}`)}</span>
          <span className="tabular text-ink-900 font-semibold">{limit ? t("subscription.usedOf", { used, limit }) : t("subscription.usedUnlimited", { used })}</span>
        </div>
        {limit ? (
          <div className="bg-ink-100 mt-1.5 h-2 overflow-hidden rounded-full">
            <div className={`h-full rounded-full ${ratio >= 90 ? "bg-bad-500" : ratio >= 75 ? "bg-warn-500" : "bg-brand-500"}`} style={{ width: `${ratio}%` }} />
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title={t("subscription.title")} subtitle={t("subscription.subtitle")} actions={<Link to="/support" className="text-brand-700 text-sm font-semibold hover:underline">{t("subscription.contactUs")}</Link>} />

      {(announcements.data ?? []).map((a) => (
        <div key={a.id} className={`flex gap-3 rounded-lg p-4 ring-1 ${a.severity === "critical" ? "bg-bad-50 ring-bad-100" : a.severity === "warning" ? "bg-warn-50 ring-warn-100" : "bg-brand-50 ring-brand-100"}`}>
          <Megaphone className="text-brand-600 mt-0.5 size-5 shrink-0" aria-hidden />
          <div>
            <p className="text-ink-900 text-sm font-bold">{a.title}</p>
            <p className="text-ink-700 mt-0.5 text-sm whitespace-pre-line">{a.body}</p>
          </div>
        </div>
      ))}

      {!data ? (
        <div className="grid gap-4 md:grid-cols-3"><StatCardSkeleton /><StatCardSkeleton /><StatCardSkeleton /></div>
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-3">
            <SectionCard title={t("subscription.plan")} className="lg:col-span-2" bodyClassName="grid gap-4 p-5 sm:grid-cols-2">
              <Detail label={t("subscription.planName")}>
                <span className="text-lg font-bold">{data.license?.planName ?? "—"}</span>
              </Detail>
              <Detail label={t("subscription.licenseStatus")}>
                {data.license ? <StatusBadge status={data.license.status} label={t(`subscription.status.${data.license.status}`, { defaultValue: data.license.status })} /> : "—"}
                {data.license?.access === "READ_ONLY" ? <Badge tone="warning" className="ms-2">{t("subscription.readOnly")}</Badge> : null}
              </Detail>
              <Detail label={t("subscription.expiresAt")}>
                {data.license ? `${formatDate(data.license.expiresAt)} · ${t("subscription.daysLeft", { count: Math.max(0, data.license.daysLeft) })}` : "—"}
              </Detail>
              <Detail label={t("subscription.billing")}>
                {data.subscription ? `${formatMoney(data.subscription.price, data.subscription.currency)} / ${t(`subscription.cycle.${data.subscription.billingCycle}`)}` : "—"}
              </Detail>
              {data.subscription?.trialEndsAt ? <Detail label={t("subscription.trialEndsAt")}>{formatDate(data.subscription.trialEndsAt)}</Detail> : null}
              {data.subscription ? <Detail label={t("subscription.number")}>{data.subscription.number}</Detail> : null}
            </SectionCard>
            <SectionCard title={t("subscription.usageTitle")} bodyClassName="flex flex-col gap-4 p-5">
              {usageRow("users", "maxUsers")}
              {usageRow("branches", "maxBranches")}
              {usageRow("warehouses", "maxWarehouses")}
              {usageRow("products", "maxProducts")}
            </SectionCard>
          </div>

          <SectionCard title={t("subscription.features")} subtitle={t("subscription.featuresHelp")} bodyClassName="grid gap-2 p-5 sm:grid-cols-2 lg:grid-cols-3">
            {data.catalogue.map((f) => (
              <div key={f.code} className={`flex items-center gap-2 rounded-md px-3 py-2 text-sm ${f.enabled ? "bg-good-50 text-good-800" : "bg-ink-50 text-ink-400"}`}>
                {f.enabled ? <CheckCircle2 className="size-4 shrink-0" aria-hidden /> : <Lock className="size-4 shrink-0" aria-hidden />}
                <span className="truncate">{f.name}</span>
              </div>
            ))}
          </SectionCard>

          <SectionCard title={t("subscription.payments")}>
            {data.payments.length === 0 ? (
              <EmptyState title={t("subscription.noPayments")} />
            ) : (
              <TableShell>
                <thead>
                  <tr>
                    <Th>{t("subscription.paymentNumber")}</Th>
                    <Th>{t("common.date")}</Th>
                    <Th>{t("subscription.method")}</Th>
                    <Th>{t("subscription.coveredUntil")}</Th>
                    <Th align="end">{t("common.amount")}</Th>
                  </tr>
                </thead>
                <tbody>
                  {data.payments.map((p) => (
                    <Tr key={p.number}>
                      <Td>{p.number}</Td>
                      <Td>{formatDate(p.paidAt)}</Td>
                      <Td>{t(`subscription.paymentMethod.${p.method}`, { defaultValue: p.method })}</Td>
                      <Td>{formatDate(p.periodEnd)}</Td>
                      <Td align="end">{formatMoney(p.amount, p.currency || currency)}</Td>
                    </Tr>
                  ))}
                </tbody>
              </TableShell>
            )}
          </SectionCard>
        </>
      )}
    </div>
  );
}
