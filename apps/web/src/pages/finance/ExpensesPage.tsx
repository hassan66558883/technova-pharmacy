import { EXPENSE_STATUSES } from "@technova/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Paperclip, Plus, Tags } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Detail, TableSkeleton } from "@/components/ui/Cards";
import { Input, Select, Textarea } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { PageHeader, TabPanel } from "@/components/ui/PageHeader";
import { ErrorNotice, Spinner } from "@/components/ui/Spinner";
import { EmptyState, Pagination, TableShell, Td, Th, Toolbar, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { ProtectedFileLink } from "@/components/common/ProtectedFileLink";
import { useToast } from "@/contexts/ToastContext";
import { useListQuery } from "@/hooks/useListQuery";
import { SupplierPicker } from "@/pages/procurement/shared";
import { ReasonDialog, SearchBox, useDetailParam } from "@/components/common/ListHelpers";
import { api, apiList, apiUpload } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { currencyLabel, formatDate, formatMoney } from "@/utils/format";
import { PaymentMethodPicker, treasuryPayload, useExpenseCategories } from "./shared";
import type { ExpenseCategoryRow, ExpenseRow, PaymentMethodRow } from "./types";

/** Dépenses (§23) : saisie avec justificatif, soumission, approbation, paiement. */
export function ExpensesPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const list = useListQuery();
  const [selected, setSelected] = useDetailParam();
  const [creating, setCreating] = useState(false);
  const [categories, setCategories] = useState(false);

  const expenses = useQuery({
    queryKey: ["finance", "expenses", list.page, list.pageSize, list.q, list.filters],
    queryFn: () => apiList<ExpenseRow>("/finance/depenses", { query: { page: list.page, pageSize: list.pageSize, q: list.q, status: list.filters.status, categoryId: list.filters.categoryId, from: list.filters.from, to: list.filters.to } }),
  });
  const categoryList = useExpenseCategories();

  return (
    <>
      <PageHeader
        title={t("finance.expenses.title")}
        subtitle={t("finance.expenses.subtitle")}
        actions={
          <>
            {can("expenses.create") ? <Button variant="secondary" icon={<Tags className="size-4" aria-hidden />} onClick={() => setCategories(true)}>{t("finance.expenses.categories")}</Button> : null}
            {can("expenses.create") ? <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setCreating(true)}>{t("finance.expenses.new")}</Button> : null}
          </>
        }
      />
      <TabPanel>
        <Toolbar>
          <SearchBox value={list.search} onChange={list.setSearch} placeholder={t("finance.expenses.searchPlaceholder")} />
          <Select label={t("common.status")} value={list.filters.status ?? ""} onChange={(e) => list.setFilter("status", e.target.value)} wrapperClassName="w-44">
            <option value="">{t("common.all")}</option>
            {EXPENSE_STATUSES.map((status) => (
              <option key={status} value={status}>{t(`status.${status}`)}</option>
            ))}
          </Select>
          <Select label={t("finance.expenses.category")} value={list.filters.categoryId ?? ""} onChange={(e) => list.setFilter("categoryId", e.target.value)} wrapperClassName="w-52">
            <option value="">{t("common.all")}</option>
            {(categoryList.data ?? []).map((category) => (
              <option key={category.id} value={category.id}>{category.name}</option>
            ))}
          </Select>
          <Input type="date" label={t("common.from")} value={list.filters.from ?? ""} onChange={(e) => list.setFilter("from", e.target.value)} wrapperClassName="w-40" />
          <Input type="date" label={t("common.to")} value={list.filters.to ?? ""} onChange={(e) => list.setFilter("to", e.target.value)} wrapperClassName="w-40" />
        </Toolbar>

        {expenses.isLoading ? (
          <TableSkeleton columns={6} />
        ) : (expenses.data?.data.length ?? 0) === 0 ? (
          <EmptyState title={t("finance.expenses.empty")} description={t("finance.expenses.emptyHint")} />
        ) : (
          <TableShell minWidth="58rem">
            <thead>
              <tr>
                <Th>{t("finance.common.number")}</Th>
                <Th>{t("finance.common.date")}</Th>
                <Th>{t("common.description")}</Th>
                <Th>{t("finance.expenses.category")}</Th>
                <Th align="end">{t("finance.common.amount")}</Th>
                <Th>{t("common.status")}</Th>
              </tr>
            </thead>
            <tbody>
              {(expenses.data?.data ?? []).map((row) => (
                <Tr key={row.id} onClick={() => setSelected(row.id)}>
                  <Td className="text-ink-900 font-semibold">
                    {row.number}
                    {row.receiptUrl ? <Paperclip className="text-ink-400 ms-1 inline size-3.5" aria-hidden /> : null}
                  </Td>
                  <Td className="tabular text-xs">{formatDate(row.expenseDate)}</Td>
                  <Td>{row.description}</Td>
                  <Td className="text-xs">{row.category?.name ?? "—"}</Td>
                  <Td align="end" className="tabular font-semibold">{formatMoney(row.amount, row.currency)}</Td>
                  <Td><StatusBadge status={row.status} /></Td>
                </Tr>
              ))}
            </tbody>
          </TableShell>
        )}
        {expenses.data ? <Pagination {...expenses.data.meta} onPageChange={list.setPage} /> : null}
      </TabPanel>

      {creating ? <ExpenseForm onClose={() => setCreating(false)} onSaved={(id) => { setCreating(false); setSelected(id); }} /> : null}
      {categories ? <CategoriesModal onClose={() => setCategories(false)} /> : null}
      {selected ? <ExpenseDetail id={selected} onClose={() => setSelected(null)} /> : null}
    </>
  );
}

function ExpenseForm({ onClose, onSaved }: { onClose: () => void; onSaved: (id: string) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const categories = useExpenseCategories();
  const [categoryId, setCategoryId] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [description, setDescription] = useState("");
  const [expenseDate, setExpenseDate] = useState(new Date().toISOString().slice(0, 10));
  const [currency, setCurrency] = useState("XAF");
  const [amount, setAmount] = useState("");
  const [notes, setNotes] = useState("");
  const [receipt, setReceipt] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: () => {
      const form = new FormData();
      form.append("description", description.trim());
      form.append("amount", Number(amount).toFixed(2));
      form.append("currency", currency);
      form.append("expenseDate", expenseDate);
      form.append("categoryId", categoryId);
      form.append("supplierId", supplierId);
      form.append("notes", notes.trim());
      if (receipt) form.append("receipt", receipt);
      return apiUpload<ExpenseRow>("/finance/depenses", form);
    },
    onSuccess: (created) => {
      toast.success(t("finance.expenses.created"));
      void queryClient.invalidateQueries({ queryKey: ["finance"] });
      onSaved(created.id);
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const valid = description.trim().length >= 2 && Number(amount) > 0;

  return (
    <Modal
      open
      title={t("finance.expenses.new")}
      description={t("finance.expenses.newHint")}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button loading={create.isPending} disabled={!valid} onClick={() => { setError(null); create.mutate(); }}>{t("common.create")}</Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Input label={t("common.description")} value={description} onChange={(e) => setDescription(e.target.value)} required wrapperClassName="sm:col-span-2" />
        <Select label={t("finance.expenses.category")} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
          <option value="">{t("finance.expenses.noCategory")}</option>
          {(categories.data ?? []).filter((c) => c.status === "ACTIVE").map((category) => (
            <option key={category.id} value={category.id}>{category.name}</option>
          ))}
        </Select>
        <SupplierPicker label={t("finance.expenses.supplierOptional")} value={supplierId} onChange={(id) => setSupplierId(id)} allowAll />
        <Input type="number" inputMode="decimal" min="0" step="0.01" label={t("finance.common.amount")} value={amount} onChange={(e) => setAmount(e.target.value)} required />
        <Select label={t("finance.common.currency")} value={currency} onChange={(e) => setCurrency(e.target.value)}>
          {["XAF", "USD", "EUR", "CNY"].map((code) => (
            <option key={code} value={code}>{currencyLabel(code)}</option>
          ))}
        </Select>
        <Input type="date" label={t("finance.common.date")} value={expenseDate} onChange={(e) => setExpenseDate(e.target.value)} />
        <Input type="file" accept="application/pdf,image/png,image/jpeg,image/webp" label={t("finance.expenses.receipt")} hint={t("finance.expenses.receiptHint")} onChange={(e) => setReceipt(e.target.files?.[0] ?? null)} />
        <Textarea label={t("finance.common.notes")} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} wrapperClassName="sm:col-span-2" />
        {error ? <div className="sm:col-span-2"><ErrorNotice message={error} /></div> : null}
      </div>
    </Modal>
  );
}

function CategoriesModal({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const categories = useExpenseCategories();
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: () => api<ExpenseCategoryRow>("/finance/depenses/categories", { method: "POST", body: { code: code.trim(), name: name.trim() } }),
    onSuccess: () => {
      toast.success(t("finance.expenses.categoryCreated"));
      setCode("");
      setName("");
      void queryClient.invalidateQueries({ queryKey: ["finance", "expense-categories"] });
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });

  return (
    <Modal open title={t("finance.expenses.categories")} description={t("finance.expenses.categoriesHint")} onClose={onClose} size="lg" footer={<Button variant="secondary" onClick={onClose}>{t("common.close")}</Button>}>
      <div className="flex flex-col gap-4">
        <div className="grid items-end gap-3 sm:grid-cols-[8rem_1fr_auto]">
          <Input label={t("common.code")} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} />
          <Input label={t("common.name")} value={name} onChange={(e) => setName(e.target.value)} />
          <Button loading={create.isPending} disabled={!code.trim() || name.trim().length < 2} onClick={() => { setError(null); create.mutate(); }}>{t("common.create")}</Button>
        </div>
        {error ? <ErrorNotice message={error} /> : null}
        {(categories.data ?? []).length === 0 ? (
          <EmptyState title={t("finance.expenses.noCategories")} />
        ) : (
          <TableShell minWidth="28rem">
            <thead>
              <tr>
                <Th>{t("common.code")}</Th>
                <Th>{t("common.name")}</Th>
                <Th>{t("common.status")}</Th>
              </tr>
            </thead>
            <tbody>
              {(categories.data ?? []).map((category) => (
                <Tr key={category.id}>
                  <Td className="text-ink-900 font-semibold">{category.code}</Td>
                  <Td>{category.name}</Td>
                  <Td><StatusBadge status={category.status} /></Td>
                </Tr>
              ))}
            </tbody>
          </TableShell>
        )}
      </div>
    </Modal>
  );
}

function ExpenseDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<"reject" | "cancel" | null>(null);
  const [paying, setPaying] = useState(false);
  const [methodId, setMethodId] = useState("");
  const [method, setMethod] = useState<PaymentMethodRow | null>(null);
  const [account, setAccount] = useState("");
  const [reference, setReference] = useState("");
  const [error, setError] = useState<string | null>(null);

  const expense = useQuery({ queryKey: ["finance", "expense", id], queryFn: () => api<ExpenseRow>(`/finance/depenses/${id}`) });
  const act = useMutation({
    mutationFn: ({ action, body }: { action: string; body?: unknown }) => api<ExpenseRow>(`/finance/depenses/${id}/${action}`, { method: "POST", body }),
    onSuccess: (result, { action }) => {
      toast.success(t(`finance.expenses.done.${action}`, { number: result.number }));
      setDialog(null);
      setPaying(false);
      void queryClient.invalidateQueries({ queryKey: ["finance"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const data = expense.data;

  return (
    <Modal open title={data ? `${t("finance.expenses.one")} ${data.number}` : t("common.loading")} description={data?.description} onClose={onClose} size="lg">
      {!data ? (
        <div className="flex justify-center py-10"><Spinner /></div>
      ) : (
        <div className="flex flex-col gap-5">
          <dl className="grid gap-4 sm:grid-cols-3">
            <Detail label={t("common.status")}><StatusBadge status={data.status} /></Detail>
            <Detail label={t("finance.common.date")}>{formatDate(data.expenseDate)}</Detail>
            <Detail label={t("finance.common.amount")}><span className="tabular font-bold">{formatMoney(data.amount, data.currency)}</span></Detail>
            <Detail label={t("finance.expenses.category")}>{data.category?.name ?? "—"}</Detail>
            <Detail label={t("finance.common.supplier")}>{data.supplier?.name ?? "—"}</Detail>
            <Detail label={t("finance.common.baseAmount")}>{formatMoney(data.amountBase, "XAF")}</Detail>
            <Detail label={t("finance.expenses.requestedBy")}>{data.requestedByName ?? "—"}</Detail>
            <Detail label={t("finance.expenses.approvedBy")}>{data.approvedByName ?? "—"}</Detail>
            <Detail label={t("finance.common.account")}>{data.cashAccount?.name ?? data.bankAccount?.name ?? "—"}</Detail>
            {data.receiptUrl ? (
              <Detail label={t("finance.expenses.receipt")}>
                <ProtectedFileLink path={`/finance/depenses/${data.id}/justificatif`} fileName={`justificatif-${data.number}`} storedUrl={data.receiptUrl}>{t("finance.expenses.openReceipt")}</ProtectedFileLink>
              </Detail>
            ) : null}
            {data.rejectedReason ? <Detail label={t("finance.expenses.rejectReason")} className="sm:col-span-3">{data.rejectedReason}</Detail> : null}
            {data.notes ? <Detail label={t("finance.common.notes")} className="sm:col-span-3"><span className="whitespace-pre-line">{data.notes}</span></Detail> : null}
          </dl>

          {paying ? (
            <div className="border-ink-200 grid gap-3 rounded-xl border p-3 sm:grid-cols-3">
              <PaymentMethodPicker label={t("finance.common.method")} value={methodId} onChange={(nextId, next) => { setMethodId(nextId); setMethod(next); setAccount(next?.cashAccountId ? `CASH:${next.cashAccountId}` : next?.bankAccountId ? `BANK:${next.bankAccountId}` : ""); }} required />
              <Select label={t("finance.common.account")} value={account} onChange={(e) => setAccount(e.target.value)}>
                <option value="">{t("finance.common.chooseAccount")}</option>
                {method?.cashAccount ? <option value={`CASH:${method.cashAccount.id}`}>{method.cashAccount.name}</option> : null}
                {method?.bankAccount ? <option value={`BANK:${method.bankAccount.id}`}>{method.bankAccount.name}</option> : null}
              </Select>
              <Input label={t("finance.common.reference")} value={reference} onChange={(e) => setReference(e.target.value)} required={method?.requiresReference} />
            </div>
          ) : null}

          {error ? <ErrorNotice message={error} /> : null}
          <div className="flex flex-wrap justify-end gap-2">
            {["DRAFT", "REJECTED"].includes(data.status) && can("expenses.create") ? <Button loading={act.isPending} onClick={() => { setError(null); act.mutate({ action: "soumettre" }); }}>{t("finance.expenses.submit")}</Button> : null}
            {data.status === "SUBMITTED" && can("expenses.approve") ? (
              <>
                <Button variant="danger" onClick={() => setDialog("reject")}>{t("finance.expenses.reject")}</Button>
                <Button loading={act.isPending} onClick={() => { setError(null); act.mutate({ action: "approuver" }); }}>{t("finance.expenses.approve")}</Button>
              </>
            ) : null}
            {data.status === "APPROVED" && can("expenses.approve", "payments.create") ? (
              paying ? (
                <Button loading={act.isPending} disabled={!methodId} onClick={() => { setError(null); act.mutate({ action: "payer", body: { paymentMethodId: methodId, ...treasuryPayload(account), reference: reference.trim() || null } }); }}>
                  {t("finance.expenses.confirmPay")}
                </Button>
              ) : (
                <Button onClick={() => setPaying(true)}>{t("finance.expenses.pay")}</Button>
              )
            ) : null}
            {!["PAID", "CANCELLED"].includes(data.status) && can("expenses.cancel") ? <Button variant="danger" onClick={() => setDialog("cancel")}>{t("finance.common.cancelDoc")}</Button> : null}
          </div>
          <ReasonDialog
            open={dialog !== null}
            title={dialog === "reject" ? t("finance.expenses.reject") : t("finance.common.cancelDoc")}
            confirmLabel={dialog === "reject" ? t("finance.expenses.reject") : t("finance.common.cancelDoc")}
            destructive
            loading={act.isPending}
            error={error}
            onConfirm={(reason) => { setError(null); act.mutate({ action: dialog === "reject" ? "rejeter" : "annuler", body: { reason } }); }}
            onClose={() => setDialog(null)}
          />
        </div>
      )}
    </Modal>
  );
}
