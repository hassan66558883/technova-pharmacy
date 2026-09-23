import { useQuery } from "@tanstack/react-query";
import { ScanLine, Search, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { BarcodeScanner, interpretScan } from "@/components/scan/BarcodeScanner";
import { Modal } from "@/components/ui/Modal";
import { FieldWrapper, CONTROL } from "@/components/ui/Field";
import { api, apiList } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";

/** Ce que renvoie `GET /produits` et dont un sélecteur a besoin. */
export interface ProductOption {
  id: string;
  code: string;
  name: string;
  genericName?: string | null;
  unit?: { symbol?: string | null } | null;
  salePrice?: string;
  purchasePrice?: string;
  requiresBatch?: boolean;
}

interface ProductPickerProps {
  label: string;
  value: ProductOption | null;
  onChange: (product: ProductOption | null) => void;
  error?: string | undefined;
  required?: boolean;
  disabled?: boolean;
  wrapperClassName?: string;
}

/** Recherche d'un produit par code, nom ou DCI (`GET /produits?q=`), avec liste déroulante. */
export function ProductPicker({ label, value, onChange, error, required, disabled, wrapperClassName = "" }: ProductPickerProps) {
  const { t } = useTranslation();
  const id = useId();
  const [term, setTerm] = useState("");
  const [debounced, setDebounced] = useState("");
  const [open, setOpen] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  /** Un code lu (§43) : le produit correspondant est sélectionné, ou l'échec est dit. */
  const onScanned = async (raw: string) => {
    const target = interpretScan(raw);
    const code = target.kind === "product" ? target.code : raw;
    setScanError(null);
    try {
      const product = await api<ProductOption>(`/produits/code-barres/${encodeURIComponent(code)}`);
      onChange(product);
      setScanning(false);
      setTerm("");
      setOpen(false);
    } catch (error) {
      setScanError(apiErrorMessage(error, t));
    }
  };

  const scanner = scanning ? (
    <Modal open title={t("scan.pickerTitle")} description={t("scan.pickerHint")} onClose={() => setScanning(false)}>
      <BarcodeScanner onDetected={(value) => void onScanned(value)} autoStart />
      {scanError ? <p className="text-bad-700 mt-3 text-sm" role="alert">{scanError}</p> : null}
    </Modal>
  ) : null;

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

  const products = useQuery({
    queryKey: ["products", "picker", debounced],
    queryFn: () => apiList<ProductOption>("/produits", { query: { q: debounced, pageSize: 10 } }),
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
        {scanner}
      </FieldWrapper>
    );
  }

  const rows = products.data?.data ?? [];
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
          placeholder={t("stock.pickers.productPlaceholder")}
          autoComplete="off"
          role="combobox"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          className={`${CONTROL} ${error ? "border-bad-500" : "border-ink-200"} ps-9 pe-10`}
        />
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            setScanError(null);
            setScanning(true);
          }}
          aria-label={t("scan.scanButton")}
          title={t("scan.scanButton")}
          className="text-ink-400 hover:bg-ink-100 hover:text-brand-700 absolute end-1.5 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-md transition-colors disabled:opacity-40"
        >
          <ScanLine className="size-4" aria-hidden />
        </button>
        {open ? (
          <ul id={`${id}-list`} role="listbox" className="card absolute z-30 mt-1 max-h-64 w-full overflow-y-auto p-1 shadow-[var(--shadow-pop)]">
            {products.isLoading ? <li className="text-ink-500 px-3 py-2 text-sm">{t("common.loading")}</li> : null}
            {!products.isLoading && rows.length === 0 ? <li className="text-ink-500 px-3 py-2 text-sm">{t("stock.pickers.noProduct")}</li> : null}
            {rows.map((product) => (
              <li key={product.id} role="option" aria-selected={false}>
                <button
                  type="button"
                  onClick={() => {
                    onChange(product);
                    setTerm("");
                    setOpen(false);
                  }}
                  className="hover:bg-brand-50 flex w-full flex-col items-start rounded-md px-3 py-2 text-start"
                >
                  <span className="text-ink-900 text-sm font-medium">{product.name}</span>
                  <span className="text-ink-500 text-xs">
                    {product.code}
                    {product.genericName ? ` · ${product.genericName}` : ""}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {scanner}
    </FieldWrapper>
  );
}
