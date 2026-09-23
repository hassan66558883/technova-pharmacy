import { JOURNAL_ENTRY_STATUSES } from "@medpharma/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FileDown, Plus, Sparkles, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { Button, IconButton } from "@/components/ui/Button";
import { Detail, StatCard, TableSkeleton } from "@/components/ui/Cards";
import { Input, Select } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { PageHeader, PageTabs, TabPanel } from "@/components/ui/PageHeader";
import { ErrorNotice, Spinner } from "@/components/ui/Spinner";
import { EmptyState, Pagination, TableShell, Td, Th, Toolbar, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { useListQuery } from "@/hooks/useListQuery";
import { ReasonDialog, SearchBox, useCurrency, useDetailParam } from "@/pages/sales/shared";
import { api, apiDownload, apiList } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatMoney } from "@/utils/format";
import type { AccountRow, IncomeStatementReport, JournalEntryRow, JournalRow, LedgerReport, TrialBalanceReport } from "@/pages/finance/types";

type Tab = "entries" | "accounts" | "ledger" | "balance" | "income";

/** Comptabilité (§25) : écritures, plan comptable, grand livre, balance, résultat. */
export function AccountingPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const list = useListQuery();
  const toast = useToast();
  const queryClient = useQueryClient();
  const currency = useCurrency();
  const [selected, setSelected] = useDetailParam();
  const [creating, setCreating] = useState(false);
  const tab = (list.filters.tab as Tab | undefined) ?? "entries";

  const accounts = useQuery({ queryKey: ["accounting", "tree"], queryFn: () => api<AccountRow[]>("/comptabilite/comptes/arborescence") });
  const journals = useQuery({ queryKey: ["accounting", "journals"], queryFn: () => api<JournalRow[]>("/comptabilite/journaux") });

  const entries = useQuery({
    queryKey: ["accounting", "entries", list.page, list.pageSize, list.q, list.filters],
    queryFn: () => apiList<JournalEntryRow>("/comptabilite/ecritures", { query: { page: list.page, pageSize: list.pageSize, q: list.q, journalId: list.filters.journalId, status: list.filters.status, accountId: list.filters.accountId, from: list.filters.from, to: list.filters.to } }),
    enabled: tab === "entries",
  });
  const ledger = useQuery({
    queryKey: ["accounting", "ledger", list.filters.accountId, list.page, list.pageSize, list.filters.from, list.filters.to],
    queryFn: () => api<LedgerReport>("/comptabilite/grand-livre", { query: { accountId: list.filters.accountId, page: list.page, pageSize: list.pageSize, from: list.filters.from, to: list.filters.to } }),
    enabled: tab === "ledger" && Boolean(list.filters.accountId),
  });
  const balance = useQuery({
    queryKey: ["accounting", "balance", list.filters.from, list.filters.to],
    queryFn: () => api<TrialBalanceReport>("/comptabilite/balance", { query: { from: list.filters.from, to: list.filters.to } }),
    enabled: tab === "balance",
  });
  const income = useQuery({
    queryKey: ["accounting", "income", list.filters.from, list.filters.to],
    queryFn: () => api<IncomeStatementReport>("/comptabilite/resultat", { query: { from: list.filters.from, to: list.filters.to } }),
    enabled: tab === "income",
  });
  const initialise = useMutation({
    mutationFn: () => api<{ accounts: number; journals: number }>("/comptabilite/comptes/initialiser", { method: "POST" }),
    onSuccess: (result) => {
      toast.success(t("accounting.chart.initialised", { accounts: result.accounts, journals: result.journals }));
      void queryClient.invalidateQueries({ queryKey: ["accounting"] });
    },
    onError: (err) => toast.error(apiErrorMessage(err, t)),
  });

  const postable = (accounts.data ?? []).filter((account) => !account.isHeader);

  return (
    <>
      <PageHeader
        title={t("accounting.title")}
        subtitle={t("accounting.subtitle")}
        actions={
          <>
            {can("accounting.export") ? (
              <Button variant="secondary" icon={<Download className="size-4" aria-hidden />} onClick={() => void apiDownload("/comptabilite/export", "ecritures.xlsx", { format: "xlsx", from: list.filters.from, to: list.filters.to }).catch((err) => toast.error(apiErrorMessage(err, t)))}>
                {t("finance.common.export")}
              </Button>
            ) : null}
            {can("accounting.export") ? (
              <Button variant="secondary" icon={<FileDown className="size-4" aria-hidden />} onClick={() => void apiDownload("/comptabilite/export", "ecritures.pdf", { format: "pdf", from: list.filters.from, to: list.filters.to }).catch((err) => toast.error(apiErrorMessage(err, t)))}>
                {t("common.exportPdf")}
              </Button>
            ) : null}
            {can("accounting.create") && (accounts.data?.length ?? 0) === 0 ? (
              <Button variant="secondary" icon={<Sparkles className="size-4" aria-hidden />} loading={initialise.isPending} onClick={() => initialise.mutate()}>
                {t("accounting.chart.initialise")}
              </Button>
            ) : null}
            {can("accounting.create") ? <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setCreating(true)}>{t("accounting.entries.new")}</Button> : null}
          </>
        }
      />

      <PageTabs
        value={tab}
        onChange={(next) => list.update({ tab: next === "entries" ? null : next })}
        label={t("accounting.title")}
        options={[
          { value: "entries", label: t("accounting.tabs.entries") },
          { value: "accounts", label: t("accounting.tabs.accounts") },
          { value: "ledger", label: t("accounting.tabs.ledger") },
          { value: "balance", label: t("accounting.tabs.balance") },
          { value: "income", label: t("accounting.tabs.income") },
        ]}
      />
      <TabPanel>
        {tab === "entries" ? (
          <>
            <Toolbar>
              <SearchBox value={list.search} onChange={list.setSearch} placeholder={t("accounting.entries.searchPlaceholder")} />
              <Select label={t("accounting.entries.journal")} value={list.filters.journalId ?? ""} onChange={(e) => list.setFilter("journalId", e.target.value)} wrapperClassName="w-52">
                <option value="">{t("common.all")}</option>
                {(journals.data ?? []).map((journal) => (
                  <option key={journal.id} value={journal.id}>{journal.code} — {journal.name}</option>
                ))}
              </Select>
              <Select label={t("common.status")} value={list.filters.status ?? ""} onChange={(e) => list.setFilter("status", e.target.value)} wrapperClassName="w-40">
                <option value="">{t("common.all")}</option>
                {JOURNAL_ENTRY_STATUSES.map((status) => (
                  <option key={status} value={status}>{t(`status.${status}`)}</option>
                ))}
              </Select>
              <Input type="date" label={t("common.from")} value={list.filters.from ?? ""} onChange={(e) => list.setFilter("from", e.target.value)} wrapperClassName="w-40" />
              <Input type="date" label={t("common.to")} value={list.filters.to ?? ""} onChange={(e) => list.setFilter("to", e.target.value)} wrapperClassName="w-40" />
            </Toolbar>
            {entries.isLoading ? (
              <TableSkeleton columns={6} />
            ) : (entries.data?.data.length ?? 0) === 0 ? (
              <EmptyState title={t("accounting.entries.empty")} description={t("accounting.entries.emptyHint")} />
            ) : (
              <TableShell minWidth="62rem">
                <thead>
                  <tr>
                    <Th>{t("finance.common.number")}</Th>
                    <Th>{t("finance.common.date")}</Th>
                    <Th>{t("accounting.entries.journal")}</Th>
                    <Th>{t("common.description")}</Th>
                    <Th>{t("accounting.entries.source")}</Th>
                    <Th align="end">{t("finance.statement.debit")}</Th>
                    <Th>{t("common.status")}</Th>
                  </tr>
                </thead>
                <tbody>
                  {(entries.data?.data ?? []).map((row) => (
                    <Tr key={row.id} onClick={() => setSelected(row.id)}>
                      <Td className="text-ink-900 font-semibold">{row.number}</Td>
                      <Td className="tabular text-xs">{formatDate(row.entryDate)}</Td>
                      <Td><Badge tone="info">{row.journal.code}</Badge></Td>
                      <Td>{row.description}</Td>
                      <Td className="text-xs">{row.referenceNumber ?? t(`accounting.referenceTypes.${row.referenceType ?? "MANUAL"}`, { defaultValue: "—" })}</Td>
                      <Td align="end" className="tabular font-semibold">{formatMoney(row.totalDebit, currency)}</Td>
                      <Td><StatusBadge status={row.status} /></Td>
                    </Tr>
                  ))}
                </tbody>
              </TableShell>
            )}
            {entries.data ? <Pagination {...entries.data.meta} onPageChange={list.setPage} /> : null}
          </>
        ) : null}

        {tab === "accounts" ? (
          accounts.isLoading ? (
            <TableSkeleton columns={4} />
          ) : (accounts.data?.length ?? 0) === 0 ? (
            <EmptyState title={t("accounting.chart.empty")} description={t("accounting.chart.emptyHint")} />
          ) : (
            <TableShell minWidth="44rem">
              <thead>
                <tr>
                  <Th>{t("accounting.chart.code")}</Th>
                  <Th>{t("common.name")}</Th>
                  <Th>{t("accounting.chart.type")}</Th>
                  <Th>{t("accounting.chart.nature")}</Th>
                  <Th>{t("common.status")}</Th>
                </tr>
              </thead>
              <tbody>
                {(accounts.data ?? []).map((account) => (
                  <Tr key={account.id}>
                    <Td className="tabular text-ink-900 font-semibold">
                      {/* Le retrait suit la longueur du code : 4 sous 40 sous 4. */}
                      <span style={{ paddingInlineStart: `${Math.max(0, account.code.length - 1) * 0.6}rem` }}>{account.code}</span>
                    </Td>
                    <Td className={account.isHeader ? "font-semibold" : ""}>{account.name}</Td>
                    <Td><Badge tone="neutral">{t(`accounting.accountTypes.${account.type}`)}</Badge></Td>
                    <Td className="text-xs">{account.isHeader ? t("accounting.chart.header") : t("accounting.chart.postable")}{account.isSystem ? ` · ${t("accounting.chart.system")}` : ""}</Td>
                    <Td><StatusBadge status={account.status} /></Td>
                  </Tr>
                ))}
              </tbody>
            </TableShell>
          )
        ) : null}

        {tab === "ledger" ? (
          <>
            <Toolbar>
              <Select label={t("accounting.ledger.account")} value={list.filters.accountId ?? ""} onChange={(e) => list.setFilter("accountId", e.target.value)} wrapperClassName="w-72">
                <option value="">{t("accounting.ledger.chooseAccount")}</option>
                {postable.map((account) => (
                  <option key={account.id} value={account.id}>{account.code} — {account.name}</option>
                ))}
              </Select>
              <Input type="date" label={t("common.from")} value={list.filters.from ?? ""} onChange={(e) => list.setFilter("from", e.target.value)} wrapperClassName="w-40" />
              <Input type="date" label={t("common.to")} value={list.filters.to ?? ""} onChange={(e) => list.setFilter("to", e.target.value)} wrapperClassName="w-40" />
            </Toolbar>
            {!list.filters.accountId ? (
              <EmptyState title={t("accounting.ledger.chooseAccount")} description={t("accounting.ledger.chooseHint")} />
            ) : ledger.isLoading ? (
              <TableSkeleton columns={6} />
            ) : (
              <>
                <div className="mb-4 grid gap-3 sm:grid-cols-4">
                  <StatCard label={t("accounting.ledger.opening")} value={formatMoney(ledger.data?.openingBalance ?? "0", currency)} />
                  <StatCard label={t("finance.statement.debit")} value={formatMoney(ledger.data?.totalDebit ?? "0", currency)} />
                  <StatCard label={t("finance.statement.credit")} value={formatMoney(ledger.data?.totalCredit ?? "0", currency)} />
                  <StatCard label={t("accounting.ledger.closing")} value={formatMoney(ledger.data?.closingBalance ?? "0", currency)} tone="success" />
                </div>
                <TableShell minWidth="58rem">
                  <thead>
                    <tr>
                      <Th>{t("finance.common.date")}</Th>
                      <Th>{t("finance.common.number")}</Th>
                      <Th>{t("accounting.entries.journal")}</Th>
                      <Th>{t("common.description")}</Th>
                      <Th align="end">{t("finance.statement.debit")}</Th>
                      <Th align="end">{t("finance.statement.credit")}</Th>
                      <Th align="end">{t("finance.common.balance")}</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {(ledger.data?.data ?? []).map((line) => (
                      <Tr key={line.id}>
                        <Td className="tabular text-xs">{formatDate(line.entryDate)}</Td>
                        <Td className="text-ink-900 font-semibold">{line.entryNumber}</Td>
                        <Td className="text-xs">{line.journalCode}</Td>
                        <Td>{line.description}{line.referenceNumber ? <span className="text-ink-500 ms-2 text-xs">{line.referenceNumber}</span> : null}</Td>
                        <Td align="end" className="tabular">{Number(line.debit) > 0 ? formatMoney(line.debit, currency) : "—"}</Td>
                        <Td align="end" className="tabular">{Number(line.credit) > 0 ? formatMoney(line.credit, currency) : "—"}</Td>
                        <Td align="end" className="tabular font-semibold">{formatMoney(line.balance, currency)}</Td>
                      </Tr>
                    ))}
                  </tbody>
                </TableShell>
                {ledger.data ? (
                  <Pagination page={list.page} pageSize={list.pageSize} total={ledger.data.total} totalPages={Math.max(1, Math.ceil(ledger.data.total / list.pageSize))} onPageChange={list.setPage} />
                ) : null}
              </>
            )}
          </>
        ) : null}

        {tab === "balance" ? (
          <>
            <Toolbar>
              <Input type="date" label={t("common.from")} value={list.filters.from ?? ""} onChange={(e) => list.setFilter("from", e.target.value)} wrapperClassName="w-40" />
              <Input type="date" label={t("common.to")} value={list.filters.to ?? ""} onChange={(e) => list.setFilter("to", e.target.value)} wrapperClassName="w-40" />
            </Toolbar>
            {balance.isLoading ? (
              <TableSkeleton columns={5} />
            ) : (
              <TableShell minWidth="52rem">
                <thead>
                  <tr>
                    <Th>{t("accounting.chart.code")}</Th>
                    <Th>{t("common.name")}</Th>
                    <Th align="end">{t("finance.statement.debit")}</Th>
                    <Th align="end">{t("finance.statement.credit")}</Th>
                    <Th align="end">{t("finance.common.balance")}</Th>
                  </tr>
                </thead>
                <tbody>
                  {(balance.data?.accounts ?? []).map((row) => (
                    <Tr key={row.id}>
                      <Td className="tabular text-ink-900 font-semibold">{row.code}</Td>
                      <Td>{row.name}</Td>
                      <Td align="end" className="tabular">{formatMoney(row.debit, currency)}</Td>
                      <Td align="end" className="tabular">{formatMoney(row.credit, currency)}</Td>
                      <Td align="end" className="tabular font-semibold">{formatMoney(row.balance, currency)}</Td>
                    </Tr>
                  ))}
                  <Tr className="bg-ink-50/60">
                    <Td className="font-bold" />
                    <Td className="font-bold">{t("finance.common.total")}</Td>
                    <Td align="end" className="tabular font-bold">{formatMoney(balance.data?.totalDebit ?? "0", currency)}</Td>
                    <Td align="end" className="tabular font-bold">{formatMoney(balance.data?.totalCredit ?? "0", currency)}</Td>
                    <Td align="end">{balance.data ? <Badge tone={balance.data.balanced ? "success" : "danger"}>{balance.data.balanced ? t("accounting.balance.balanced") : t("accounting.balance.unbalanced")}</Badge> : null}</Td>
                  </Tr>
                </tbody>
              </TableShell>
            )}
          </>
        ) : null}

        {tab === "income" ? (
          <>
            <Toolbar>
              <Input type="date" label={t("common.from")} value={list.filters.from ?? ""} onChange={(e) => list.setFilter("from", e.target.value)} wrapperClassName="w-40" />
              <Input type="date" label={t("common.to")} value={list.filters.to ?? ""} onChange={(e) => list.setFilter("to", e.target.value)} wrapperClassName="w-40" />
            </Toolbar>
            {income.isLoading ? (
              <TableSkeleton columns={3} />
            ) : (
              <>
                <div className="mb-4 grid gap-3 sm:grid-cols-3">
                  <StatCard label={t("accounting.income.revenue")} value={formatMoney(income.data?.totalRevenue ?? "0", currency)} tone="success" />
                  <StatCard label={t("accounting.income.expenses")} value={formatMoney(income.data?.totalExpenses ?? "0", currency)} tone="warning" />
                  <StatCard label={t("accounting.income.result")} value={formatMoney(income.data?.result ?? "0", currency)} tone={Number(income.data?.result ?? 0) >= 0 ? "success" : "critical"} />
                </div>
                <div className="grid gap-4 lg:grid-cols-2">
                  <IncomeBlock title={t("accounting.income.revenue")} rows={income.data?.revenue ?? []} total={income.data?.totalRevenue ?? "0"} currency={currency} />
                  <IncomeBlock title={t("accounting.income.expenses")} rows={income.data?.expenses ?? []} total={income.data?.totalExpenses ?? "0"} currency={currency} />
                </div>
              </>
            )}
          </>
        ) : null}
      </TabPanel>

      {creating ? <EntryForm journals={journals.data ?? []} accounts={postable} onClose={() => setCreating(false)} onSaved={(id) => { setCreating(false); setSelected(id); }} /> : null}
      {selected ? <EntryDetail id={selected} onClose={() => setSelected(null)} /> : null}
    </>
  );
}

function IncomeBlock({ title, rows, total, currency }: { title: string; rows: Array<{ id: string; code: string; name: string; amount: string }>; total: string; currency: string }) {
  const { t } = useTranslation();
  return (
    <TableShell minWidth="20rem">
      <thead>
        <tr>
          <Th>{title}</Th>
          <Th align="end">{t("finance.common.amount")}</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <Tr key={row.id}>
            <Td><span className="tabular text-ink-500 me-2 text-xs">{row.code}</span>{row.name}</Td>
            <Td align="end" className="tabular">{formatMoney(row.amount, currency)}</Td>
          </Tr>
        ))}
        <Tr className="bg-ink-50/60">
          <Td className="font-bold">{t("finance.common.total")}</Td>
          <Td align="end" className="tabular font-bold">{formatMoney(total, currency)}</Td>
        </Tr>
      </tbody>
    </TableShell>
  );
}

interface DraftLine {
  key: number;
  accountId: string;
  description: string;
  debit: string;
  credit: string;
}
let lineKey = 1;
const emptyLine = (): DraftLine => ({ key: lineKey++, accountId: "", description: "", debit: "", credit: "" });

function EntryForm({ journals, accounts, onClose, onSaved }: { journals: JournalRow[]; accounts: AccountRow[]; onClose: () => void; onSaved: (id: string) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const currency = useCurrency();
  const [journalId, setJournalId] = useState(journals.find((j) => j.code === "OD")?.id ?? journals[0]?.id ?? "");
  const [entryDate, setEntryDate] = useState(new Date().toISOString().slice(0, 10));
  const [description, setDescription] = useState("");
  const [referenceNumber, setReferenceNumber] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([emptyLine(), emptyLine()]);
  const [error, setError] = useState<string | null>(null);

  const totalDebit = lines.reduce((sum, line) => sum + Number(line.debit || 0), 0);
  const totalCredit = lines.reduce((sum, line) => sum + Number(line.credit || 0), 0);
  const balanced = Math.abs(totalDebit - totalCredit) < 0.005 && totalDebit > 0;
  const update = (key: number, patch: Partial<DraftLine>) => setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));

  const create = useMutation({
    mutationFn: () =>
      api<JournalEntryRow>("/comptabilite/ecritures", {
        method: "POST",
        body: {
          journalId,
          entryDate,
          description: description.trim(),
          referenceNumber: referenceNumber.trim() || null,
          lines: lines
            .filter((line) => line.accountId && (Number(line.debit) > 0 || Number(line.credit) > 0))
            .map((line) => ({ accountId: line.accountId, description: line.description.trim() || null, debit: Number(line.debit || 0).toFixed(2), credit: Number(line.credit || 0).toFixed(2) })),
        },
      }),
    onSuccess: (created) => {
      toast.success(t("accounting.entries.created"));
      void queryClient.invalidateQueries({ queryKey: ["accounting"] });
      onSaved(created.id);
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });

  const usable = lines.filter((line) => line.accountId && (Number(line.debit) > 0 || Number(line.credit) > 0));
  const valid = journalId && description.trim().length >= 2 && usable.length >= 2;

  return (
    <Modal
      open
      title={t("accounting.entries.new")}
      description={t("accounting.entries.newHint")}
      onClose={onClose}
      size="xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button loading={create.isPending} disabled={!valid} onClick={() => { setError(null); create.mutate(); }}>{t("common.create")}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Select label={t("accounting.entries.journal")} value={journalId} onChange={(e) => setJournalId(e.target.value)} required>
            {journals.map((journal) => (
              <option key={journal.id} value={journal.id}>{journal.code} — {journal.name}</option>
            ))}
          </Select>
          <Input type="date" label={t("finance.common.date")} value={entryDate} onChange={(e) => setEntryDate(e.target.value)} />
          <Input label={t("common.description")} value={description} onChange={(e) => setDescription(e.target.value)} required wrapperClassName="lg:col-span-2" />
          <Input label={t("accounting.entries.reference")} value={referenceNumber} onChange={(e) => setReferenceNumber(e.target.value)} />
        </div>

        {lines.map((line, index) => (
          <div key={line.key} className="border-ink-200/70 grid gap-3 rounded-xl border p-3 sm:grid-cols-[1fr_1fr_8rem_8rem_auto]">
            <Select label={`${t("accounting.chart.account")} ${index + 1}`} value={line.accountId} onChange={(e) => update(line.key, { accountId: e.target.value })} required>
              <option value="">{t("accounting.ledger.chooseAccount")}</option>
              {accounts.map((account) => (
                <option key={account.id} value={account.id}>{account.code} — {account.name}</option>
              ))}
            </Select>
            <Input label={t("common.description")} value={line.description} onChange={(e) => update(line.key, { description: e.target.value })} />
            <Input type="number" inputMode="decimal" min="0" step="0.01" label={t("finance.statement.debit")} value={line.debit} onChange={(e) => update(line.key, { debit: e.target.value, credit: e.target.value ? "" : line.credit })} />
            <Input type="number" inputMode="decimal" min="0" step="0.01" label={t("finance.statement.credit")} value={line.credit} onChange={(e) => update(line.key, { credit: e.target.value, debit: e.target.value ? "" : line.debit })} />
            <div className="flex items-end pb-0.5">
              <IconButton label={t("common.delete")} icon={<Trash2 className="size-4" aria-hidden />} disabled={lines.length <= 2} onClick={() => setLines((current) => current.filter((l) => l.key !== line.key))} />
            </div>
          </div>
        ))}
        <div>
          <Button variant="secondary" size="sm" icon={<Plus className="size-4" aria-hidden />} onClick={() => setLines((current) => [...current, emptyLine()])}>{t("accounting.entries.addLine")}</Button>
        </div>

        <div className="text-ink-700 flex flex-wrap justify-end gap-6 text-sm">
          <span>{t("finance.statement.debit")} : <span className="tabular font-semibold">{formatMoney(totalDebit.toFixed(2), currency)}</span></span>
          <span>{t("finance.statement.credit")} : <span className="tabular font-semibold">{formatMoney(totalCredit.toFixed(2), currency)}</span></span>
          <Badge tone={balanced ? "success" : "warning"}>{balanced ? t("accounting.balance.balanced") : t("accounting.balance.unbalanced")}</Badge>
        </div>
        {!balanced && usable.length >= 2 ? <p className="text-ink-500 text-xs">{t("accounting.entries.draftHint")}</p> : null}
        {error ? <ErrorNotice message={error} /> : null}
      </div>
    </Modal>
  );
}

function EntryDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const currency = useCurrency();
  const [reversing, setReversing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const entry = useQuery({ queryKey: ["accounting", "entry", id], queryFn: () => api<JournalEntryRow>(`/comptabilite/ecritures/${id}`) });
  const act = useMutation({
    mutationFn: ({ action, body }: { action: string; body?: unknown }) => api<JournalEntryRow>(`/comptabilite/ecritures/${id}/${action}`, { method: "POST", body }),
    onSuccess: (result, { action }) => {
      toast.success(t(`accounting.entries.done.${action}`, { number: result.number }));
      setReversing(false);
      void queryClient.invalidateQueries({ queryKey: ["accounting"] });
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const data = entry.data;

  return (
    <Modal open title={data ? `${t("accounting.entries.one")} ${data.number}` : t("common.loading")} description={data?.description} onClose={onClose} size="xl">
      {!data ? (
        <div className="flex justify-center py-10"><Spinner /></div>
      ) : (
        <div className="flex flex-col gap-5">
          <dl className="grid gap-4 sm:grid-cols-4">
            <Detail label={t("common.status")}><StatusBadge status={data.status} /></Detail>
            <Detail label={t("finance.common.date")}>{formatDate(data.entryDate)}</Detail>
            <Detail label={t("accounting.entries.journal")}>{data.journal.code} — {data.journal.name}</Detail>
            <Detail label={t("accounting.entries.source")}>
              {data.referenceNumber ?? "—"}
              {data.referenceType ? <span className="text-ink-500 ms-2 text-xs">{t(`accounting.referenceTypes.${data.referenceType}`, { defaultValue: data.referenceType })}</span> : null}
            </Detail>
            <Detail label={t("finance.statement.debit")}>{formatMoney(data.totalDebit, currency)}</Detail>
            <Detail label={t("finance.statement.credit")}>{formatMoney(data.totalCredit, currency)}</Detail>
            <Detail label={t("accounting.entries.postedAt")}>{data.postedAt ? formatDate(data.postedAt) : "—"}</Detail>
            <Detail label={t("accounting.entries.reversedAt")}>{data.reversedAt ? formatDate(data.reversedAt) : "—"}</Detail>
          </dl>

          <TableShell minWidth="46rem">
            <thead>
              <tr>
                <Th>{t("accounting.chart.account")}</Th>
                <Th>{t("common.description")}</Th>
                <Th align="end">{t("finance.statement.debit")}</Th>
                <Th align="end">{t("finance.statement.credit")}</Th>
              </tr>
            </thead>
            <tbody>
              {data.lines.map((line) => (
                <Tr key={line.id}>
                  <Td><span className="tabular text-ink-500 me-2 text-xs">{line.accountCode}</span>{line.accountName}</Td>
                  <Td>{line.description ?? "—"}</Td>
                  <Td align="end" className="tabular">{Number(line.debit) > 0 ? formatMoney(line.debit, currency) : "—"}</Td>
                  <Td align="end" className="tabular">{Number(line.credit) > 0 ? formatMoney(line.credit, currency) : "—"}</Td>
                </Tr>
              ))}
            </tbody>
          </TableShell>

          {error ? <ErrorNotice message={error} /> : null}
          <div className="flex flex-wrap justify-end gap-2">
            {data.status === "DRAFT" && can("accounting.post") ? (
              <Button loading={act.isPending} disabled={!data.balanced} onClick={() => { setError(null); act.mutate({ action: "comptabiliser" }); }}>{t("accounting.entries.post")}</Button>
            ) : null}
            {data.status === "POSTED" && can("accounting.post") ? <Button variant="danger" onClick={() => setReversing(true)}>{t("accounting.entries.reverse")}</Button> : null}
          </div>
          <ReasonDialog
            open={reversing}
            title={t("accounting.entries.reverse")}
            confirmLabel={t("accounting.entries.reverse")}
            destructive
            loading={act.isPending}
            error={error}
            onConfirm={(reason) => { setError(null); act.mutate({ action: "extourner", body: { reason } }); }}
            onClose={() => setReversing(false)}
          />
        </div>
      )}
    </Modal>
  );
}
