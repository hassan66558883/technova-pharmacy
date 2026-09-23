import { useQuery } from "@tanstack/react-query";
import { Search, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FieldWrapper, CONTROL } from "@/components/ui/Field";
import { apiList } from "@/services/api";

/** Ce que renvoie `GET /clients` et dont un sélecteur a besoin. */
export interface CustomerOption {
  id: string;
  code: string;
  name: string;
  customerType: string;
  city?: string | null;
  status: string;
  allowCredit: boolean;
  creditLimit: string;
  paymentTermDays: number;
  discountPercent: string;
  currency: string;
}

interface CustomerPickerProps {
  label: string;
  value: CustomerOption | null;
  onChange: (customer: CustomerOption | null) => void;
  error?: string | undefined;
  required?: boolean;
  disabled?: boolean;
  wrapperClassName?: string;
}

/** Recherche d'un client par nom, code, contact ou téléphone (`GET /clients?q=`), dans le périmètre de l'acteur. */
export function CustomerPicker({ label, value, onChange, error, required, disabled, wrapperClassName = "" }: CustomerPickerProps) {
  const { t } = useTranslation();
  const id = useId();
  const [term, setTerm] = useState("");
  const [debounced, setDebounced] = useState("");
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handle = setTimeout(() => setDebounced(term.trim()), 250);
    return () => clearTimeout(handle);
  }, [term]);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const customers = useQuery({
    queryKey: ["customers", "picker", debounced],
    queryFn: () => apiList<CustomerOption>("/clients", { query: { q: debounced, pageSize: 10, status: "ACTIVE" } }),
    enabled: open,
  });

  if (value) {
    return (
      <FieldWrapper label={label} error={error} required={required} htmlFor={id} className={wrapperClassName}>
        <div className={`${CONTROL} border-ink-200 flex items-center gap-2`}>
          <span className="min-w-0 flex-1 truncate">
            <span className="text-ink-500 me-2 text-xs">{value.code}</span>
            <span className="font-medium">{value.name}</span>
          </span>
          {!disabled ? (
            <button type="button" id={id} onClick={() => onChange(null)} className="text-ink-400 hover:text-ink-700 rounded p-0.5" aria-label={t("common.clear")}>
              <X className="size-4" aria-hidden />
            </button>
          ) : null}
        </div>
      </FieldWrapper>
    );
  }

  const rows = customers.data?.data ?? [];
  return (
    <FieldWrapper label={label} error={error} required={required} htmlFor={id} className={wrapperClassName}>
      <div ref={rootRef} className="relative">
        <Search className="text-ink-400 pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2" aria-hidden />
        <input
          id={id}
          value={term}
          disabled={disabled}
          onChange={(event) => {
            setTerm(event.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          placeholder={t("sales.pickers.customerPlaceholder")}
          autoComplete="off"
          role="combobox"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          className={`${CONTROL} ${error ? "border-bad-500" : "border-ink-200"} ps-9`}
        />
        {open ? (
          <ul id={`${id}-list`} role="listbox" className="card absolute z-30 mt-1 max-h-64 w-full overflow-y-auto p-1 shadow-[var(--shadow-pop)]">
            {customers.isLoading ? <li className="text-ink-500 px-3 py-2 text-sm">{t("common.loading")}</li> : null}
            {!customers.isLoading && rows.length === 0 ? <li className="text-ink-500 px-3 py-2 text-sm">{t("sales.pickers.noCustomer")}</li> : null}
            {rows.map((customer) => (
              <li key={customer.id} role="option" aria-selected={false}>
                <button
                  type="button"
                  onClick={() => {
                    onChange(customer);
                    setTerm("");
                    setOpen(false);
                  }}
                  className="hover:bg-brand-50 flex w-full flex-col items-start rounded-md px-3 py-2 text-start"
                >
                  <span className="text-ink-900 text-sm font-medium">{customer.name}</span>
                  <span className="text-ink-500 text-xs">
                    {customer.code} · {t(`customers.types.${customer.customerType}`, { defaultValue: customer.customerType })}
                    {customer.city ? ` · ${customer.city}` : ""}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </FieldWrapper>
  );
}
