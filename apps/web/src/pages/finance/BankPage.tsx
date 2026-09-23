import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeftRight, CheckCheck, Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { StatCard, TableSkeleton } from "@/components/ui/Cards";
import { Checkbox, Input, Select } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { PageHeader, TabPanel } from "@/components/ui/PageHeader";
import { ErrorNotice } from "@/components/ui/Spinner";
import { EmptyState, Pagination, TableShell, Td, Th, Toolbar, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { useListQuery } from "@/hooks/useListQuery";
import { api, apiList } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatDateTime, formatMoney } from "@/utils/format";
import { TransferModal, TreasuryEntryModal } from "./CashPage";
import type { BankAccountRow, TreasuryJournal } from "./types";

/** Banques (§23) : solde, relevé, dépôt, retrait, rapprochement. */
export function BankPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const list = useListQuery();
  const [creating, setCreating] = useState(false);
  const [transfer, setTransfer] = useState(false);
  const [entry, setEntry] = useState<{ account: BankAccountRow; kind: "DEPOSIT" | "WITHDRAWAL" } | null>(null);
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [reconciling, setReconciling] = useState(false);

  const accounts = useQuery({ queryKey: ["finance", "bank", "list"], queryFn: () => apiList<BankAccountRow>("/finance/banques", { query: { pageSize: 50 } }) });
  const rows = accounts.data?.data ?? [];
  const selectedId = list.filters.account ?? rows[0]?.id ?? "";
  const selected = rows.find((row) => row.id === selectedId) ?? null;

  const journal = useQuery({
    queryKey: ["finance", "bank", "journal", selectedId, list.page, list.pageSize, list.filters],
    queryFn: () => api<TreasuryJournal>(`/finance/banques/${selectedId}/mouvements`, { query: { page: list.page, pageSize: list.pageSize, from: list.filters.from, to: list.filters.to, reconciled: list.filters.reconciled } }),
    enabled: Boolean(selectedId),
  });

  const checkedIds = Object.entries(checked).filter(([, value]) => value).map(([id]) => id);

  return (
    <>
      <PageHeader
        title={t("finance.bank.title")}
        subtitle={t("finance.bank.subtitle")}
        actions={
          <>
            {can("bank.approve") ? <Button variant="secondary" icon={<ArrowLeftRight className="size-4" aria-hidden />} onClick={() => setTransfer(true)}>{t("finance.treasury.transfer")}</Button> : null}
            {can("bank.create") ? <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setCreating(true)}>{t("finance.bank.new")}</Button> : null}
          </>
        }
      />

      {accounts.isLoading ? (
        <TableSkeleton columns={4} />
      ) : rows.length === 0 ? (
        <EmptyState title={t("finance.bank.empty")} description={t("finance.bank.emptyHint")} />
      ) : (
        <>
          <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {rows.map((row) => (
              <button key={row.id} type="button" onClick={() => { list.update({ account: row.id }); setChecked({}); }} className={`text-start ${row.id === selectedId ? "ring-brand-400 rounded-xl ring-2" : ""}`}>
                <StatCard
                  label={`${row.code} · ${row.bankName}`}
                  value={formatMoney(row.balance, row.currency)}
                  caption={t("finance.bank.unreconciled", { count: row.unreconciled })}
                  tone={row.unreconciled > 0 ? "warning" : "default"}
                />
              </button>
            ))}
          </div>

          <TabPanel>
            <Toolbar>
              <Select label={t("finance.bank.account")} value={selectedId} onChange={(e) => { list.update({ account: e.target.value }); setChecked({}); }} wrapperClassName="w-72">
                {rows.map((row) => (
                  <option key={row.id} value={row.id}>{row.code} — {row.bankName} ({row.accountNumber})</option>
                ))}
              </Select>
              <Input type="date" label={t("common.from")} value={list.filters.from ?? ""} onChange={(e) => list.setFilter("from", e.target.value)} wrapperClassName="w-40" />
              <Input type="date" label={t("common.to")} value={list.filters.to ?? ""} onChange={(e) => list.setFilter("to", e.target.value)} wrapperClassName="w-40" />
              <Select label={t("finance.bank.reconciledFilter")} value={list.filters.reconciled ?? ""} onChange={(e) => list.setFilter("reconciled", e.target.value)} wrapperClassName="w-48">
                <option value="">{t("common.all")}</option>
                <option value="false">{t("finance.bank.notReconciled")}</option>
                <option value="true">{t("finance.bank.reconciled")}</option>
              </Select>
              {selected && can("bank.create") ? (
                <div className="flex items-end gap-2 pb-0.5">
                  <Button variant="secondary" size="sm" onClick={() => setEntry({ account: selected, kind: "DEPOSIT" })}>{t("finance.treasury.deposit")}</Button>
                  <Button variant="secondary" size="sm" onClick={() => setEntry({ account: selected, kind: "WITHDRAWAL" })}>{t("finance.treasury.withdrawal")}</Button>
                </div>
              ) : null}
              {can("bank.approve") ? (
                <div className="flex items-end pb-0.5">
                  <Button size="sm" icon={<CheckCheck className="size-4" aria-hidden />} disabled={checkedIds.length === 0} onClick={() => setReconciling(true)}>
                    {t("finance.bank.reconcileSelected", { count: checkedIds.length })}
                  </Button>
                </div>
              ) : null}
            </Toolbar>

            {journal.data ? (
              <p className="text-ink-600 mb-3 text-sm">
                {t("finance.treasury.periodSummary", {
                  in: formatMoney(journal.data.periodIn, journal.data.account.currency),
                  out: formatMoney(journal.data.periodOut, journal.data.account.currency),
                  balance: formatMoney(journal.data.balance.balance, journal.data.account.currency),
                })}
              </p>
            ) : null}

            {journal.isLoading ? (
              <TableSkeleton columns={6} />
            ) : (journal.data?.data.length ?? 0) === 0 ? (
              <EmptyState title={t("finance.treasury.noMovements")} description={t("finance.treasury.noMovementsHint")} />
            ) : (
              <TableShell minWidth="60rem">
                <thead>
                  <tr>
                    <Th>{t("finance.bank.pick")}</Th>
                    <Th>{t("finance.common.date")}</Th>
                    <Th>{t("finance.treasury.movementType")}</Th>
                    <Th>{t("common.description")}</Th>
                    <Th>{t("finance.bank.statementRef")}</Th>
                    <Th align="end">{t("finance.common.amount")}</Th>
                  </tr>
                </thead>
                <tbody>
                  {(journal.data?.data ?? []).map((row) => (
                    <Tr key={row.id}>
                      <Td>
                        <Checkbox
                          label=""
                          aria-label={t("finance.bank.pickOne", { number: row.referenceNumber ?? row.id })}
                          checked={Boolean(checked[row.id])}
                          disabled={Boolean(row.reconciledAt)}
                          onChange={(e) => setChecked((current) => ({ ...current, [row.id]: e.target.checked }))}
                        />
                      </Td>
                      <Td className="tabular text-xs">{formatDateTime(row.movementDate)}</Td>
                      <Td><Badge tone={row.direction === "IN" ? "success" : "warning"}>{t(`finance.movementTypes.${row.movementType}`)}</Badge></Td>
                      <Td>{row.description ?? "—"}</Td>
                      <Td className="text-xs">
                        {row.reconciledAt ? (
                          <Badge tone="success">{row.statementRef} · {formatDate(row.reconciledAt)}</Badge>
                        ) : (
                          <span className="text-ink-400">{t("finance.bank.notReconciled")}</span>
                        )}
                      </Td>
                      <Td align="end" className={`tabular font-semibold ${row.direction === "IN" ? "text-good-700" : "text-bad-700"}`}>
                        {row.direction === "IN" ? "+" : "−"} {formatMoney(row.amount, journal.data?.account.currency)}
                      </Td>
                    </Tr>
                  ))}
                </tbody>
              </TableShell>
            )}
            {journal.data ? (
              <Pagination page={list.page} pageSize={list.pageSize} total={journal.data.total} totalPages={Math.max(1, Math.ceil(journal.data.total / list.pageSize))} onPageChange={list.setPage} />
            ) : null}
          </TabPanel>
        </>
      )}

      {creating ? <BankForm onClose={() => setCreating(false)} /> : null}
      {transfer ? <TransferModal onClose={() => setTransfer(false)} /> : null}
      {entry ? <TreasuryEntryModal kind="BANK" accountId={entry.account.id} accountName={`${entry.account.bankName} — ${entry.account.accountNumber}`} currency={entry.account.currency} movement={entry.kind} onClose={() => setEntry(null)} /> : null}
      {reconciling && selected ? (
        <ReconcileModal account={selected} movementIds={checkedIds} bookBalance={journal.data?.balance.balance ?? "0"} onClose={() => setReconciling(false)} onDone={() => { setReconciling(false); setChecked({}); }} />
      ) : null}
    </>
  );
}

function BankForm({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [code, setCode] = useState("");
  const [bankName, setBankName] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [iban, setIban] = useState("");
  const [swift, setSwift] = useState("");
  const [currency, setCurrency] = useState("XAF");
  const [openingBalance, setOpeningBalance] = useState("0");
  const [error, setError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: () =>
      api<BankAccountRow>("/finance/banques", {
        method: "POST",
        body: { code: code.trim(), bankName: bankName.trim(), accountNumber: accountNumber.trim(), iban: iban.trim() || null, swift: swift.trim() || null, currency, openingBalance: Number(openingBalance || 0).toFixed(2) },
      }),
    onSuccess: () => {
      toast.success(t("finance.bank.created"));
      void queryClient.invalidateQueries({ queryKey: ["finance"] });
      onClose();
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });

  return (
    <Modal
      open
      title={t("finance.bank.new")}
      description={t("finance.bank.newHint")}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button loading={create.isPending} disabled={!code.trim() || bankName.trim().length < 2 || accountNumber.trim().length < 2} onClick={() => { setError(null); create.mutate(); }}>{t("common.create")}</Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Input label={t("common.code")} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} required />
        <Input label={t("finance.bank.bankName")} value={bankName} onChange={(e) => setBankName(e.target.value)} required />
        <Input label={t("finance.bank.accountNumber")} value={accountNumber} onChange={(e) => setAccountNumber(e.target.value)} required />
        <Select label={t("finance.common.currency")} value={currency} onChange={(e) => setCurrency(e.target.value)}>
          {["XAF", "USD", "EUR", "CNY"].map((code2) => (
            <option key={code2} value={code2}>{code2}</option>
          ))}
        </Select>
        <Input label={t("finance.bank.iban")} value={iban} onChange={(e) => setIban(e.target.value)} />
        <Input label={t("finance.bank.swift")} value={swift} onChange={(e) => setSwift(e.target.value)} />
        <Input type="number" inputMode="decimal" min="0" step="0.01" label={t("finance.treasury.openingBalance")} value={openingBalance} onChange={(e) => setOpeningBalance(e.target.value)} hint={t("finance.treasury.openingHint")} />
        {error ? <div className="sm:col-span-2"><ErrorNotice message={error} /></div> : null}
      </div>
    </Modal>
  );
}

function ReconcileModal({ account, movementIds, bookBalance, onClose, onDone }: { account: BankAccountRow; movementIds: string[]; bookBalance: string; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [statementRef, setStatementRef] = useState("");
  const [statementDate, setStatementDate] = useState(new Date().toISOString().slice(0, 10));
  const [statementBalance, setStatementBalance] = useState("");
  const [result, setResult] = useState<{ reconciled: number; difference: string | null; matches: boolean | null } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = useMutation({
    mutationFn: () =>
      api<{ reconciled: number; difference: string | null; matches: boolean | null }>(`/finance/banques/${account.id}/rapprochement`, {
        method: "POST",
        body: { statementRef: statementRef.trim(), statementDate, ...(statementBalance.trim() ? { statementBalance: Number(statementBalance).toFixed(2) } : {}), movementIds },
      }),
    onSuccess: (data) => {
      setResult(data);
      toast.success(t("finance.bank.reconcileDone", { count: data.reconciled }));
      void queryClient.invalidateQueries({ queryKey: ["finance"] });
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });

  return (
    <Modal
      open
      title={t("finance.bank.reconcile")}
      description={`${account.bankName} — ${account.accountNumber}`}
      onClose={() => { onClose(); if (result) onDone(); }}
      footer={
        result ? (
          <Button onClick={() => { onClose(); onDone(); }}>{t("common.close")}</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
            <Button loading={run.isPending} disabled={!statementRef.trim() || movementIds.length === 0} onClick={() => { setError(null); run.mutate(); }}>{t("common.confirm")}</Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-ink-600 text-sm">{t("finance.bank.reconcileHint", { count: movementIds.length, balance: formatMoney(bookBalance, account.currency) })}</p>
        <Input label={t("finance.bank.statementRef")} value={statementRef} onChange={(e) => setStatementRef(e.target.value)} required disabled={Boolean(result)} />
        <Input type="date" label={t("finance.bank.statementDate")} value={statementDate} onChange={(e) => setStatementDate(e.target.value)} disabled={Boolean(result)} />
        <Input type="number" inputMode="decimal" step="0.01" label={t("finance.bank.statementBalance")} value={statementBalance} onChange={(e) => setStatementBalance(e.target.value)} hint={t("finance.bank.statementBalanceHint")} disabled={Boolean(result)} />
        {result ? (
          result.difference === null ? (
            <p className="text-ink-700 text-sm">{t("finance.bank.reconcileDone", { count: result.reconciled })}</p>
          ) : result.matches ? (
            <p className="text-good-700 text-sm font-semibold">{t("finance.bank.noDifference")}</p>
          ) : (
            <ErrorNotice message={t("finance.bank.difference", { amount: formatMoney(result.difference, account.currency) })} />
          )
        ) : null}
        {error ? <ErrorNotice message={error} /> : null}
      </div>
    </Modal>
  );
}
