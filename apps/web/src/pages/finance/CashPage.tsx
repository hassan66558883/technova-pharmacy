import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeftRight, Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { StatCard, TableSkeleton } from "@/components/ui/Cards";
import { Input, Select, Textarea } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { PageHeader, TabPanel } from "@/components/ui/PageHeader";
import { ErrorNotice } from "@/components/ui/Spinner";
import { EmptyState, Pagination, TableShell, Td, Th, Toolbar, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { useListQuery } from "@/hooks/useListQuery";
import { api, apiList } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { currencyLabel, formatDateTime, formatMoney } from "@/utils/format";
import { TreasuryAccountPicker, useBankAccounts, useCashAccounts } from "./shared";
import type { CashAccountRow, TreasuryJournal } from "./types";

/** Caisses (§23) : solde, journal des mouvements, dépôt, retrait, transfert. */
export function CashPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const list = useListQuery();
  const [creating, setCreating] = useState(false);
  const [transfer, setTransfer] = useState(false);
  const [entry, setEntry] = useState<{ account: CashAccountRow; kind: "DEPOSIT" | "WITHDRAWAL" } | null>(null);

  const accounts = useQuery({ queryKey: ["finance", "cash", "list"], queryFn: () => apiList<CashAccountRow>("/finance/caisses", { query: { pageSize: 50 } }) });
  const rows = accounts.data?.data ?? [];
  const selectedId = list.filters.account ?? rows[0]?.id ?? "";
  const selected = rows.find((row) => row.id === selectedId) ?? null;

  const journal = useQuery({
    queryKey: ["finance", "cash", "journal", selectedId, list.page, list.pageSize, list.filters],
    queryFn: () => api<TreasuryJournal>(`/finance/caisses/${selectedId}/mouvements`, { query: { page: list.page, pageSize: list.pageSize, from: list.filters.from, to: list.filters.to, movementType: list.filters.movementType } }),
    enabled: Boolean(selectedId),
  });

  return (
    <>
      <PageHeader
        title={t("finance.cash.title")}
        subtitle={t("finance.cash.subtitle")}
        actions={
          <>
            {can("cash.approve") ? <Button variant="secondary" icon={<ArrowLeftRight className="size-4" aria-hidden />} onClick={() => setTransfer(true)}>{t("finance.treasury.transfer")}</Button> : null}
            {can("cash.create") ? <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setCreating(true)}>{t("finance.cash.new")}</Button> : null}
          </>
        }
      />

      {accounts.isLoading ? (
        <TableSkeleton columns={4} />
      ) : rows.length === 0 ? (
        <EmptyState title={t("finance.cash.empty")} description={t("finance.cash.emptyHint")} />
      ) : (
        <>
          <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {rows.map((row) => (
              <button key={row.id} type="button" onClick={() => list.update({ account: row.id })} className={`text-start ${row.id === selectedId ? "ring-brand-400 rounded-xl ring-2" : ""}`}>
                <StatCard
                  label={`${row.code} · ${row.name}`}
                  value={formatMoney(row.balance, row.currency)}
                  caption={t("finance.treasury.movementCount", { count: row.movements })}
                  tone={row.status === "ACTIVE" ? "default" : "warning"}
                />
              </button>
            ))}
          </div>

          <TabPanel>
            <Toolbar>
              <Select label={t("finance.cash.account")} value={selectedId} onChange={(e) => list.update({ account: e.target.value })} wrapperClassName="w-60">
                {rows.map((row) => (
                  <option key={row.id} value={row.id}>{row.code} — {row.name}</option>
                ))}
              </Select>
              <Input type="date" label={t("common.from")} value={list.filters.from ?? ""} onChange={(e) => list.setFilter("from", e.target.value)} wrapperClassName="w-40" />
              <Input type="date" label={t("common.to")} value={list.filters.to ?? ""} onChange={(e) => list.setFilter("to", e.target.value)} wrapperClassName="w-40" />
              <Select label={t("finance.treasury.movementType")} value={list.filters.movementType ?? ""} onChange={(e) => list.setFilter("movementType", e.target.value)} wrapperClassName="w-48">
                <option value="">{t("common.all")}</option>
                {["PAYMENT", "EXPENSE", "TRANSFER", "DEPOSIT", "WITHDRAWAL", "OPENING", "ADJUSTMENT"].map((type) => (
                  <option key={type} value={type}>{t(`finance.movementTypes.${type}`)}</option>
                ))}
              </Select>
              {selected && can("cash.create") ? (
                <div className="flex items-end gap-2 pb-0.5">
                  <Button variant="secondary" size="sm" onClick={() => setEntry({ account: selected, kind: "DEPOSIT" })}>{t("finance.treasury.deposit")}</Button>
                  <Button variant="secondary" size="sm" onClick={() => setEntry({ account: selected, kind: "WITHDRAWAL" })}>{t("finance.treasury.withdrawal")}</Button>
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
              <TableSkeleton columns={5} />
            ) : (journal.data?.data.length ?? 0) === 0 ? (
              <EmptyState title={t("finance.treasury.noMovements")} description={t("finance.treasury.noMovementsHint")} />
            ) : (
              <TableShell minWidth="54rem">
                <thead>
                  <tr>
                    <Th>{t("finance.common.date")}</Th>
                    <Th>{t("finance.treasury.movementType")}</Th>
                    <Th>{t("common.description")}</Th>
                    <Th>{t("finance.common.reference")}</Th>
                    <Th align="end">{t("finance.common.amount")}</Th>
                  </tr>
                </thead>
                <tbody>
                  {(journal.data?.data ?? []).map((row) => (
                    <Tr key={row.id}>
                      <Td className="tabular text-xs">{formatDateTime(row.movementDate)}</Td>
                      <Td><Badge tone={row.direction === "IN" ? "success" : "warning"}>{t(`finance.movementTypes.${row.movementType}`)}</Badge></Td>
                      <Td>{row.description ?? "—"}</Td>
                      <Td className="text-xs">{row.referenceNumber ?? "—"}</Td>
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

      {creating ? <CashForm onClose={() => setCreating(false)} /> : null}
      {transfer ? <TransferModal onClose={() => setTransfer(false)} /> : null}
      {entry ? <TreasuryEntryModal kind="CASH" accountId={entry.account.id} accountName={entry.account.name} currency={entry.account.currency} movement={entry.kind} onClose={() => setEntry(null)} /> : null}
    </>
  );
}

function CashForm({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [currency, setCurrency] = useState("XAF");
  const [openingBalance, setOpeningBalance] = useState("0");
  const [error, setError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: () => api<CashAccountRow>("/finance/caisses", { method: "POST", body: { code: code.trim(), name: name.trim(), currency, openingBalance: Number(openingBalance || 0).toFixed(2) } }),
    onSuccess: () => {
      toast.success(t("finance.cash.created"));
      void queryClient.invalidateQueries({ queryKey: ["finance"] });
      onClose();
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });

  return (
    <Modal
      open
      title={t("finance.cash.new")}
      description={t("finance.cash.newHint")}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button loading={create.isPending} disabled={!code.trim() || name.trim().length < 2} onClick={() => { setError(null); create.mutate(); }}>{t("common.create")}</Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Input label={t("common.code")} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} required />
        <Input label={t("common.name")} value={name} onChange={(e) => setName(e.target.value)} required />
        <Select label={t("finance.common.currency")} value={currency} onChange={(e) => setCurrency(e.target.value)}>
          {["XAF", "USD", "EUR", "CNY"].map((code2) => (
            <option key={code2} value={code2}>{code2}</option>
          ))}
        </Select>
        <Input type="number" inputMode="decimal" min="0" step="0.01" label={t("finance.treasury.openingBalance")} value={openingBalance} onChange={(e) => setOpeningBalance(e.target.value)} hint={t("finance.treasury.openingHint")} />
        {error ? <div className="sm:col-span-2"><ErrorNotice message={error} /></div> : null}
      </div>
    </Modal>
  );
}

/** Dépôt ou retrait sur un compte de trésorerie. */
export function TreasuryEntryModal({ kind, accountId, accountName, currency, movement, onClose }: { kind: "CASH" | "BANK"; accountId: string; accountName: string; currency: string; movement: "DEPOSIT" | "WITHDRAWAL"; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [reference, setReference] = useState("");
  const [error, setError] = useState<string | null>(null);
  const path = `${kind === "CASH" ? "/finance/caisses" : "/finance/banques"}/${accountId}/${movement === "DEPOSIT" ? "depot" : "retrait"}`;

  const run = useMutation({
    mutationFn: () => api(path, { method: "POST", body: { amount: Number(amount).toFixed(2), description: description.trim() || null, reference: reference.trim() || null } }),
    onSuccess: () => {
      toast.success(movement === "DEPOSIT" ? t("finance.treasury.depositDone") : t("finance.treasury.withdrawalDone"));
      void queryClient.invalidateQueries({ queryKey: ["finance"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      onClose();
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });

  return (
    <Modal
      open
      title={movement === "DEPOSIT" ? t("finance.treasury.deposit") : t("finance.treasury.withdrawal")}
      description={accountName}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button loading={run.isPending} disabled={Number(amount) <= 0} onClick={() => { setError(null); run.mutate(); }}>{t("common.confirm")}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Input type="number" inputMode="decimal" min="0" step="0.01" label={`${t("finance.common.amount")} (${currencyLabel(currency)})`} value={amount} onChange={(e) => setAmount(e.target.value)} required />
        <Input label={t("finance.common.reference")} value={reference} onChange={(e) => setReference(e.target.value)} />
        <Textarea label={t("common.description")} value={description} onChange={(e) => setDescription(e.target.value)} rows={2} />
        {error ? <ErrorNotice message={error} /> : null}
      </div>
    </Modal>
  );
}

/** Transfert entre deux comptes de trésorerie : une sortie ici, une entrée là. */
export function TransferModal({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const cash = useCashAccounts();
  const banks = useBankAccounts();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);

  const run = useMutation({
    mutationFn: () => {
      const [fromKind, fromId] = from.split(":");
      const [toKind, toId] = to.split(":");
      return api("/finance/tresorerie/transfert", { method: "POST", body: { fromKind, fromId, toKind, toId, amount: Number(amount).toFixed(2), description: description.trim() || null } });
    },
    onSuccess: () => {
      toast.success(t("finance.treasury.transferDone"));
      void queryClient.invalidateQueries({ queryKey: ["finance"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      onClose();
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const loading = cash.isLoading || banks.isLoading;
  const valid = from && to && from !== to && Number(amount) > 0;

  return (
    <Modal
      open
      title={t("finance.treasury.transfer")}
      description={t("finance.treasury.transferHint")}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button loading={run.isPending} disabled={!valid || loading} onClick={() => { setError(null); run.mutate(); }}>{t("common.confirm")}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <TreasuryAccountPicker label={t("finance.treasury.from")} value={from} onChange={setFrom} />
        <TreasuryAccountPicker label={t("finance.treasury.to")} value={to} onChange={setTo} />
        <Input type="number" inputMode="decimal" min="0" step="0.01" label={t("finance.common.amount")} value={amount} onChange={(e) => setAmount(e.target.value)} required />
        <Textarea label={t("common.description")} value={description} onChange={(e) => setDescription(e.target.value)} rows={2} />
        {from && from === to ? <ErrorNotice message={t("finance.treasury.sameAccount")} /> : null}
        {error ? <ErrorNotice message={error} /> : null}
      </div>
    </Modal>
  );
}
