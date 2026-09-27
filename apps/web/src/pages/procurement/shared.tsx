import { CURRENCIES } from "@technova/shared";
import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { Input, Select, Textarea } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { ErrorNotice } from "@/components/ui/Spinner";
import { apiList } from "@/services/api";
import { currencyLabel } from "@/utils/format";

/** Ce que tous les écrans de l'approvisionnement partagent : sélecteurs, boîte de motif, petites mises en forme. */

export interface SupplierOption {
  id: string;
  code: string;
  name: string;
  currency: string;
  paymentTermDays: number;
  status: string;
}

export function useSuppliers() {
  return useQuery({
    queryKey: ["suppliers", "picker"],
    queryFn: () => apiList<SupplierOption>("/fournisseurs", { query: { pageSize: 200, status: "ACTIVE" } }),
    staleTime: 60_000,
  });
}

export function SupplierPicker({ label, value, onChange, allowAll = false, required, disabled, error, wrapperClassName = "" }: { label: string; value: string; onChange: (id: string, supplier: SupplierOption | null) => void; allowAll?: boolean; required?: boolean; disabled?: boolean; error?: string | undefined; wrapperClassName?: string }) {
  const { t } = useTranslation();
  const suppliers = useSuppliers();
  const rows = suppliers.data?.data ?? [];
  return (
    <Select label={label} value={value} required={required} disabled={disabled} error={error} wrapperClassName={wrapperClassName} onChange={(e) => onChange(e.target.value, rows.find((s) => s.id === e.target.value) ?? null)}>
      <option value="">{allowAll ? t("common.all") : t("procurement.common.chooseSupplier")}</option>
      {rows.map((s) => (
        <option key={s.id} value={s.id}>
          {s.code} — {s.name} ({currencyLabel(s.currency)})
        </option>
      ))}
    </Select>
  );
}

export function CurrencySelect({ label, value, onChange, disabled, wrapperClassName = "" }: { label: string; value: string; onChange: (currency: string) => void; disabled?: boolean; wrapperClassName?: string }) {
  return (
    <Select label={label} value={value} disabled={disabled} wrapperClassName={wrapperClassName} onChange={(e) => onChange(e.target.value)}>
      {CURRENCIES.map((c) => (
        <option key={c} value={c}>
          {currencyLabel(c)}
        </option>
      ))}
    </Select>
  );
}

/** Une action qui exige un motif (rejet, annulation) : une boîte, un champ, un bouton. */
export function ReasonDialog({ title, confirmLabel, destructive = true, loading, error, onConfirm, onClose, extra }: { title: string; confirmLabel: string; destructive?: boolean; loading: boolean; error: string | null; onConfirm: (reason: string) => void; onClose: () => void; extra?: ReactNode }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState("");
  return (
    <Modal
      open
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button variant={destructive ? "danger" : "primary"} loading={loading} disabled={reason.trim().length < 3} onClick={() => onConfirm(reason.trim())}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {extra}
        <Textarea label={t("procurement.common.reason")} value={reason} onChange={(e) => setReason(e.target.value)} rows={3} required />
        {error ? <ErrorNotice message={error} /> : null}
      </div>
    </Modal>
  );
}

/** Une action qui exige une valeur simple (référence d'avoir, date). */
export function ValueDialog({ title, label, confirmLabel, loading, error, onConfirm, onClose, type = "text", defaultValue = "" }: { title: string; label: string; confirmLabel: string; loading: boolean; error: string | null; onConfirm: (value: string) => void; onClose: () => void; type?: "text" | "date"; defaultValue?: string }) {
  const { t } = useTranslation();
  const [value, setValue] = useState(defaultValue);
  return (
    <Modal
      open
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button loading={loading} disabled={value.trim().length === 0} onClick={() => onConfirm(value.trim())}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Input type={type} label={label} value={value} onChange={(e) => setValue(e.target.value)} required />
        {error ? <ErrorNotice message={error} /> : null}
      </div>
    </Modal>
  );
}

export function ProductCell({ product }: { product: { code: string; name: string } }) {
  return (
    <>
      <p className="text-ink-900 font-semibold">{product.name}</p>
      <p className="text-ink-500 text-xs">{product.code}</p>
    </>
  );
}

export function RefLink({ label, number }: { label: string; number: string | null | undefined }) {
  if (!number) return null;
  return (
    <span className="text-ink-600 text-xs">
      {label} <span className="text-ink-900 font-semibold">{number}</span>
    </span>
  );
}

/** Un taux à 6 décimales tel que l'API le renvoie, affiché sans le bruit des zéros. */
export function formatRate(rate: string): string {
  const n = Number(rate);
  if (!Number.isFinite(n)) return rate;
  return n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 6 });
}
