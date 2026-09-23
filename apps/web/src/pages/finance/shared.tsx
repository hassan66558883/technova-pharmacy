import { PAYMENT_METHOD_KINDS } from "@medpharma/shared";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Select } from "@/components/ui/Field";
import { api, apiList } from "@/services/api";
import { formatMoney } from "@/utils/format";
import type { BankAccountRow, CashAccountRow, ExpenseCategoryRow, PaymentMethodRow } from "./types";

/**
 * Ce que partagent les écrans de la finance : les listes de référence
 * (caisses, banques, modes de paiement, catégories) et les sélecteurs qui les
 * rendent. Les composants viennent tous de `components/ui`.
 */

export const PAYMENT_KINDS = PAYMENT_METHOD_KINDS;

export function useCashAccounts() {
  return useQuery({ queryKey: ["finance", "cash", "all"], queryFn: () => apiList<CashAccountRow>("/finance/caisses", { query: { pageSize: 100, status: "ACTIVE" } }) });
}

export function useBankAccounts() {
  return useQuery({ queryKey: ["finance", "bank", "all"], queryFn: () => apiList<BankAccountRow>("/finance/banques", { query: { pageSize: 100, status: "ACTIVE" } }) });
}

export function usePaymentMethods() {
  return useQuery({ queryKey: ["finance", "methods", "all"], queryFn: () => apiList<PaymentMethodRow>("/finance/modes-paiement", { query: { pageSize: 100, status: "ACTIVE" } }) });
}

export function useExpenseCategories() {
  return useQuery({ queryKey: ["finance", "expense-categories"], queryFn: () => api<ExpenseCategoryRow[]>("/finance/depenses/categories") });
}

/** Le mode de paiement, avec le compte qu'il porte : l'écran n'a plus à le demander. */
export function PaymentMethodPicker({ label, value, onChange, required, wrapperClassName = "" }: { label: string; value: string; onChange: (id: string, method: PaymentMethodRow | null) => void; required?: boolean; wrapperClassName?: string }) {
  const { t } = useTranslation();
  const methods = usePaymentMethods();
  const rows = methods.data?.data ?? [];
  return (
    <Select label={label} value={value} required={required} wrapperClassName={wrapperClassName} onChange={(e) => onChange(e.target.value, rows.find((m) => m.id === e.target.value) ?? null)}>
      <option value="">{t("finance.common.chooseMethod")}</option>
      {rows.map((method) => (
        <option key={method.id} value={method.id}>
          {method.name} · {t(`finance.methodKinds.${method.kind}`)}
        </option>
      ))}
    </Select>
  );
}

/** Le compte de trésorerie, caisses puis banques, dans un seul menu. */
export function TreasuryAccountPicker({ label, value, onChange, allowAll = false, wrapperClassName = "" }: { label: string; value: string; onChange: (value: string) => void; allowAll?: boolean; wrapperClassName?: string }) {
  const { t } = useTranslation();
  const cash = useCashAccounts();
  const banks = useBankAccounts();
  return (
    <Select label={label} value={value} wrapperClassName={wrapperClassName} onChange={(e) => onChange(e.target.value)}>
      <option value="">{allowAll ? t("common.all") : t("finance.common.chooseAccount")}</option>
      <optgroup label={t("nav.cash")}>
        {(cash.data?.data ?? []).map((account) => (
          <option key={account.id} value={`CASH:${account.id}`}>
            {account.name} — {formatMoney(account.balance, account.currency)}
          </option>
        ))}
      </optgroup>
      <optgroup label={t("nav.bank")}>
        {(banks.data?.data ?? []).map((account) => (
          <option key={account.id} value={`BANK:${account.id}`}>
            {account.bankName} — {account.accountNumber} · {formatMoney(account.balance, account.currency)}
          </option>
        ))}
      </optgroup>
    </Select>
  );
}

/** « CASH:uuid » → le champ que l'API attend. */
export function treasuryPayload(value: string): { cashAccountId?: string; bankAccountId?: string } {
  const [kind, id] = value.split(":");
  if (!id) return {};
  return kind === "CASH" ? { cashAccountId: id } : { bankAccountId: id };
}

/** Répartit un montant sur des factures ouvertes, de la plus ancienne à la plus récente. */
export function spreadAmount(amount: string, documents: Array<{ id: string; balance: string }>): Record<string, string> {
  let left = Math.round(Number(amount || "0") * 100);
  const out: Record<string, string> = {};
  for (const document of documents) {
    if (left <= 0) break;
    const balance = Math.round(Number(document.balance) * 100);
    const take = Math.min(left, balance);
    if (take <= 0) continue;
    out[document.id] = (take / 100).toFixed(2);
    left -= take;
  }
  return out;
}

/** Les tranches d'une balance âgée, dans l'ordre. */
export const AGING_ORDER = ["current", "d0_30", "d31_60", "d61_90", "d90_plus"] as const;
