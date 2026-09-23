import { useQuery } from "@tanstack/react-query";
import { FileText, HandCoins, TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { StatCard, TableSkeleton } from "@/components/ui/Cards";
import { PageHeader, PageTabs, TabPanel } from "@/components/ui/PageHeader";
import { EmptyState, Pagination, TableShell, Td, Th, Toolbar, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useListQuery } from "@/hooks/useListQuery";
import { api, apiList } from "@/services/api";
import { formatDate, formatMoney } from "@/utils/format";
import { SearchBox, useCurrency } from "@/pages/sales/shared";
import { AGING_ORDER } from "./shared";
import type { AgingReport, OverdueInvoiceRow, ReceivableRow } from "./types";

type Tab = "outstanding" | "aging" | "late";

/** Créances clients (§23, §34) : encours par client, balance âgée, retards, relevé. */
export function ReceivablesPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const list = useListQuery();
  const navigate = useNavigate();
  const currency = useCurrency();
  const tab = (list.filters.tab as Tab | undefined) ?? "outstanding";

  const totals = useQuery({
    queryKey: ["finance", "receivables", "totals", list.q],
    queryFn: () => api<{ customers: number; totalDue: string; totalOverdue: string; totalNotDue: string }>("/finance/creances/totaux", { query: { q: list.q } }),
  });
  const outstanding = useQuery({
    queryKey: ["finance", "receivables", list.page, list.pageSize, list.q],
    queryFn: () => apiList<ReceivableRow>("/finance/creances", { query: { page: list.page, pageSize: list.pageSize, q: list.q } }),
    enabled: tab === "outstanding",
  });
  const aging = useQuery({
    queryKey: ["finance", "receivables", "aging"],
    queryFn: () => api<AgingReport>("/finance/creances/balance-agee"),
    enabled: tab === "aging",
  });
  const late = useQuery({
    queryKey: ["finance", "receivables", "late", list.page, list.pageSize, list.q],
    queryFn: () => apiList<OverdueInvoiceRow>("/finance/creances/retards", { query: { page: list.page, pageSize: list.pageSize, q: list.q } }),
    enabled: tab === "late",
  });

  return (
    <>
      <PageHeader title={t("finance.receivables.title")} subtitle={t("finance.receivables.subtitle")} />
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <StatCard label={t("finance.receivables.totalDue")} value={formatMoney(totals.data?.totalDue ?? "0", currency)} icon={<HandCoins className="size-4" aria-hidden />} caption={t("finance.receivables.customerCount", { count: totals.data?.customers ?? 0 })} />
        <StatCard label={t("finance.receivables.totalOverdue")} value={formatMoney(totals.data?.totalOverdue ?? "0", currency)} tone="critical" icon={<TriangleAlert className="size-4" aria-hidden />} />
        <StatCard label={t("finance.receivables.totalNotDue")} value={formatMoney(totals.data?.totalNotDue ?? "0", currency)} tone="success" />
      </div>

      <PageTabs
        value={tab}
        onChange={(next) => list.update({ tab: next === "outstanding" ? null : next })}
        label={t("finance.receivables.title")}
        options={[
          { value: "outstanding", label: t("finance.receivables.tabs.outstanding") },
          { value: "aging", label: t("finance.receivables.tabs.aging") },
          { value: "late", label: t("finance.receivables.tabs.late") },
        ]}
      />
      <TabPanel>
        {tab !== "aging" ? (
          <Toolbar>
            <SearchBox value={list.search} onChange={list.setSearch} placeholder={t("finance.common.searchCustomer")} />
          </Toolbar>
        ) : null}

        {tab === "outstanding" ? (
          outstanding.isLoading ? (
            <TableSkeleton columns={6} />
          ) : (outstanding.data?.data.length ?? 0) === 0 ? (
            <EmptyState title={t("finance.receivables.empty")} description={t("finance.receivables.emptyHint")} />
          ) : (
            <TableShell minWidth="62rem">
              <thead>
                <tr>
                  <Th>{t("finance.common.customer")}</Th>
                  <Th align="end">{t("finance.receivables.totalDue")}</Th>
                  <Th align="end">{t("finance.receivables.overdue")}</Th>
                  <Th align="end">{t("finance.receivables.notDue")}</Th>
                  <Th>{t("finance.receivables.oldestDue")}</Th>
                  <Th>{t("finance.receivables.lastPayment")}</Th>
                  <Th align="end">{t("common.actions")}</Th>
                </tr>
              </thead>
              <tbody>
                {(outstanding.data?.data ?? []).map((row) => (
                  <Tr key={row.customerId}>
                    <Td>
                      <p className="text-ink-900 font-semibold">{row.customer.name}</p>
                      <p className="text-ink-500 text-xs">{row.customer.code} · {t("finance.receivables.invoiceCount", { count: row.invoices })}</p>
                    </Td>
                    <Td align="end" className="tabular font-semibold">{formatMoney(row.total, currency)}</Td>
                    <Td align="end" className="tabular">
                      {formatMoney(row.overdue, currency)}
                      {row.maxDaysLate > 0 ? <Badge tone="danger" className="ms-2">{t("finance.common.daysLate", { count: row.maxDaysLate })}</Badge> : null}
                    </Td>
                    <Td align="end" className="tabular">{formatMoney(row.notDue, currency)}</Td>
                    <Td className="tabular text-xs">{formatDate(row.oldestDueDate)}</Td>
                    <Td className="tabular text-xs">{formatDate(row.lastPaymentAt)}</Td>
                    <Td align="end">
                      {can("receivables.print") ? (
                        <Button variant="secondary" size="sm" icon={<FileText className="size-4" aria-hidden />} onClick={() => navigate(`/finance/creances/${row.customerId}/releve`)}>
                          {t("finance.receivables.statement")}
                        </Button>
                      ) : null}
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </TableShell>
          )
        ) : null}

        {tab === "aging" ? (
          aging.isLoading ? (
            <TableSkeleton columns={7} />
          ) : (aging.data?.data.length ?? 0) === 0 ? (
            <EmptyState title={t("finance.receivables.empty")} />
          ) : (
            <TableShell minWidth="60rem">
              <thead>
                <tr>
                  <Th>{t("finance.common.customer")}</Th>
                  {AGING_ORDER.map((bucket) => (
                    <Th key={bucket} align="end">{t(`finance.aging.${bucket}`)}</Th>
                  ))}
                  <Th align="end">{t("finance.common.total")}</Th>
                </tr>
              </thead>
              <tbody>
                {(aging.data?.data ?? []).map((row) => (
                  <Tr key={row.customer?.id ?? row.total}>
                    <Td className="text-ink-900 font-semibold">{row.customer?.name}</Td>
                    {AGING_ORDER.map((bucket) => (
                      <Td key={bucket} align="end" className="tabular">{formatMoney(row.buckets[bucket], currency)}</Td>
                    ))}
                    <Td align="end" className="tabular font-semibold">{formatMoney(row.total, currency)}</Td>
                  </Tr>
                ))}
                <Tr className="bg-ink-50/60">
                  <Td className="font-bold">{t("finance.common.total")}</Td>
                  {AGING_ORDER.map((bucket) => (
                    <Td key={bucket} align="end" className="tabular font-bold">{formatMoney(aging.data?.totals[bucket] ?? "0", currency)}</Td>
                  ))}
                  <Td align="end" className="tabular font-bold">{formatMoney(aging.data?.total ?? "0", currency)}</Td>
                </Tr>
              </tbody>
            </TableShell>
          )
        ) : null}

        {tab === "late" ? (
          late.isLoading ? (
            <TableSkeleton columns={6} />
          ) : (late.data?.data.length ?? 0) === 0 ? (
            <EmptyState title={t("finance.receivables.noLate")} description={t("finance.receivables.noLateHint")} />
          ) : (
            <TableShell minWidth="58rem">
              <thead>
                <tr>
                  <Th>{t("finance.common.number")}</Th>
                  <Th>{t("finance.common.customer")}</Th>
                  <Th>{t("finance.common.dueDate")}</Th>
                  <Th align="end">{t("finance.common.total")}</Th>
                  <Th align="end">{t("finance.common.balance")}</Th>
                  <Th>{t("finance.common.daysLateLabel")}</Th>
                </tr>
              </thead>
              <tbody>
                {(late.data?.data ?? []).map((row) => (
                  <Tr key={row.id} onClick={() => navigate(`/ventes/factures?id=${row.id}`)}>
                    <Td className="text-ink-900 font-semibold">{row.number}</Td>
                    <Td>{row.customer.name}</Td>
                    <Td className="tabular text-xs">{formatDate(row.dueDate)}</Td>
                    <Td align="end" className="tabular">{formatMoney(row.total, row.currency)}</Td>
                    <Td align="end" className="tabular font-semibold">{formatMoney(row.balance, row.currency)}</Td>
                    <Td><Badge tone={row.daysLate > 60 ? "danger" : "warning"}>{t("finance.common.daysLate", { count: row.daysLate })}</Badge></Td>
                  </Tr>
                ))}
              </tbody>
            </TableShell>
          )
        ) : null}

        {tab === "outstanding" && outstanding.data ? <Pagination {...outstanding.data.meta} onPageChange={list.setPage} /> : null}
        {tab === "late" && late.data ? <Pagination {...late.data.meta} onPageChange={list.setPage} /> : null}
      </TabPanel>
    </>
  );
}
