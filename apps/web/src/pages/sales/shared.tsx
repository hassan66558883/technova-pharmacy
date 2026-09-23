import { money } from "@medpharma/shared";
import { useQuery } from "@tanstack/react-query";
import { Plus, Search, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { ProductPicker, type ProductOption } from "@/components/pickers/ProductPicker";
import { Button, IconButton } from "@/components/ui/Button";
import { Input, Textarea } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { ErrorNotice } from "@/components/ui/Spinner";
import { useAuth } from "@/contexts/AuthContext";
import { api } from "@/services/api";
import { formatDate, formatMoney, formatPercent, formatQuantity } from "@/utils/format";
import type { CompanyHeader, DocumentSettings, DocumentTotals, PriceQuote } from "./types";

/** Utilitaires partagés par les pages du module ventes. */

export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (value: string) => void; placeholder: string }) {
  const { t } = useTranslation();
  return (
    <div className="relative min-w-64 flex-1">
      <Search className="text-ink-400 pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2" aria-hidden />
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="border-ink-200 bg-surface text-ink-900 h-10 w-full rounded-lg border ps-9 pe-3 text-sm" aria-label={t("common.search")} />
    </div>
  );
}

/** L'identifiant de la fiche ouverte, porté par `?id=` pour qu'un lien de notification l'ouvre directement. */
export function useDetailParam(): [string | null, (id: string | null) => void] {
  const [params, setParams] = useSearchParams();
  const set = useCallback(
    (id: string | null) =>
      setParams((current) => {
        const next = new URLSearchParams(current);
        if (id) next.set("id", id);
        else next.delete("id");
        return next;
      }),
    [setParams],
  );
  return [params.get("id"), set];
}

export function useCurrency(): string {
  const { user } = useAuth();
  return user?.companyCurrency ?? "XAF";
}

// --- Éditeur de lignes (devis, commandes) ------------------------------------

export interface EditableLine {
  key: number;
  product: ProductOption | null;
  quantity: string;
  unitPrice: string;
  discountPercent: string;
  quote: PriceQuote | null;
  notes: string;
}

let lineKey = 1;
export const newLine = (): EditableLine => ({ key: lineKey++, product: null, quantity: "1", unitPrice: "", discountPercent: "", quote: null, notes: "" });

/** L'arithmétique d'une ligne, la même que le serveur (remise sur le brut, taxe sur le net). */
export function lineAmounts(line: { quantity: string; unitPrice: string; discountPercent: string; taxRatePercent: string }) {
  const safe = (v: string, fallback = "0") => (/^-?\d+(\.\d+)?$/.test(v.trim()) ? v.trim() : fallback);
  const gross = money.multiply(safe(line.unitPrice), safe(line.quantity));
  const discount = money.percentage(gross, safe(line.discountPercent));
  const net = money.subtract(gross, discount);
  const tax = money.percentage(net, safe(line.taxRatePercent));
  return { gross, discount, net, tax, total: money.add(net, tax) };
}

export function totalsOf(lines: EditableLine[]): DocumentTotals {
  const amounts = lines.filter((l) => l.product).map((l) => lineAmounts({ quantity: l.quantity, unitPrice: l.unitPrice || l.quote?.unitPrice || "0", discountPercent: l.discountPercent || l.quote?.discountPercent || "0", taxRatePercent: l.quote?.taxRatePercent ?? "0" }));
  const subtotal = money.sum(amounts.map((a) => a.gross));
  const discountTotal = money.sum(amounts.map((a) => a.discount));
  const taxTotal = money.sum(amounts.map((a) => a.tax));
  return { subtotal, discountTotal, taxTotal, total: money.add(money.subtract(subtotal, discountTotal), taxTotal) };
}

/** Propose le prix d'une ligne dès que client, produit et quantité sont connus (`POST /ventes/tarification/simuler`). */
function LineQuote({ customerId, line, onQuote }: { customerId: string | null; line: EditableLine; onQuote: (quote: PriceQuote) => void }) {
  const { t } = useTranslation();
  const currency = useCurrency();
  const quantity = Number(line.quantity) > 0 ? line.quantity : "1";
  const quote = useQuery({
    queryKey: ["sales", "quote", customerId, line.product?.id, quantity],
    queryFn: () => api<PriceQuote>("/ventes/tarification/simuler", { method: "POST", body: { customerId, productId: line.product?.id, quantity } }),
    enabled: Boolean(customerId && line.product),
  });
  useEffect(() => {
    if (quote.data) onQuote(quote.data);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quote.data]);
  if (!line.product || !customerId) return <p className="text-ink-400 text-xs">{t("sales.lines.chooseCustomerFirst")}</p>;
  if (!quote.data) return <p className="text-ink-400 text-xs">{t("common.loading")}</p>;
  const d = quote.data;
  return (
    <p className="text-ink-500 text-xs">
      {t("sales.lines.proposed", { price: formatMoney(d.unitPrice, currency) })} · {t(`sales.lines.priceSource.${d.priceSource}`)}
      {d.priceList ? ` (${d.priceList.code})` : ""} · {t("sales.lines.discount")} {formatPercent(d.discountPercent)} · {t(`sales.lines.discountSource.${d.discountSource}`)}
      {d.promotion ? ` (${d.promotion.code})` : ""} · {t("sales.lines.tax")} {formatPercent(d.taxRatePercent)}
    </p>
  );
}

export function LinesEditor({ customerId, lines, onChange }: { customerId: string | null; lines: EditableLine[]; onChange: (lines: EditableLine[]) => void }) {
  const { t } = useTranslation();
  const currency = useCurrency();
  const update = (key: number, patch: Partial<EditableLine>) => onChange(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  return (
    <div className="flex flex-col gap-3">
      {lines.map((line, index) => {
        const amounts = lineAmounts({ quantity: line.quantity, unitPrice: line.unitPrice || line.quote?.unitPrice || "0", discountPercent: line.discountPercent || line.quote?.discountPercent || "0", taxRatePercent: line.quote?.taxRatePercent ?? "0" });
        return (
          <div key={line.key} className="border-ink-200/70 flex flex-col gap-2 rounded-xl border p-3">
            <div className="grid gap-3 sm:grid-cols-[1fr_7rem_9rem_7rem_auto]">
              <ProductPicker label={`${t("sales.lines.product")} ${index + 1}`} value={line.product} onChange={(product) => update(line.key, { product, quote: null, unitPrice: "", discountPercent: "" })} required />
              <Input type="number" inputMode="decimal" min="0" step="0.001" label={t("sales.lines.quantity")} value={line.quantity} onChange={(e) => update(line.key, { quantity: e.target.value })} required />
              <Input type="number" inputMode="decimal" min="0" step="0.01" label={t("sales.lines.unitPrice")} placeholder={line.quote?.unitPrice ?? ""} value={line.unitPrice} onChange={(e) => update(line.key, { unitPrice: e.target.value })} />
              <Input type="number" inputMode="decimal" min="0" max="100" step="0.01" label={t("sales.lines.discountPct")} placeholder={line.quote?.discountPercent ?? ""} value={line.discountPercent} onChange={(e) => update(line.key, { discountPercent: e.target.value })} />
              <div className="flex items-end pb-0.5">
                <IconButton label={t("common.delete")} icon={<Trash2 className="size-4" aria-hidden />} disabled={lines.length === 1} onClick={() => onChange(lines.filter((l) => l.key !== line.key))} />
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <LineQuote customerId={customerId} line={line} onQuote={(quote) => update(line.key, { quote })} />
              {line.product ? (
                <span className="tabular text-ink-700 text-xs font-semibold">
                  {t("sales.lines.lineTotal")} {formatMoney(amounts.net, currency)} · {t("sales.lines.withTax")} {formatMoney(amounts.total, currency)}
                </span>
              ) : null}
            </div>
          </div>
        );
      })}
      <div>
        <Button variant="secondary" size="sm" icon={<Plus className="size-4" aria-hidden />} onClick={() => onChange([...lines, newLine()])}>
          {t("sales.lines.add")}
        </Button>
      </div>
    </div>
  );
}

export function linesPayload(lines: EditableLine[]) {
  return lines
    .filter((l) => l.product)
    .map((l) => ({
      productId: l.product!.id,
      quantity: l.quantity,
      ...(l.unitPrice.trim() ? { unitPrice: Number(l.unitPrice).toFixed(2) } : {}),
      ...(l.discountPercent.trim() ? { discountPercent: Number(l.discountPercent).toFixed(2) } : {}),
      notes: l.notes.trim() || null,
    }));
}

export function linesValid(lines: EditableLine[]): boolean {
  return lines.length > 0 && lines.every((l) => l.product && Number(l.quantity) > 0);
}

// --- Totaux -----------------------------------------------------------------

export function TotalsBlock({ totals, currency, extra }: { totals: DocumentTotals; currency: string; extra?: Array<{ label: string; value: string; strong?: boolean }> }) {
  const { t } = useTranslation();
  const row = (label: string, value: string, strong = false) => (
    <div key={label} className={`flex justify-between gap-6 ${strong ? "text-ink-900 border-ink-200 border-t pt-1.5 text-base font-bold" : "text-ink-600"}`}>
      <span>{label}</span>
      <span className="tabular">{formatMoney(value, currency)}</span>
    </div>
  );
  return (
    <div className="ms-auto flex w-full max-w-xs flex-col gap-1 text-sm">
      {row(t("sales.totals.subtotal"), totals.subtotal)}
      {row(t("sales.totals.discount"), totals.discountTotal)}
      {row(t("sales.totals.tax"), totals.taxTotal)}
      {row(t("sales.totals.total"), totals.total, true)}
      {(extra ?? []).map((e) => row(e.label, e.value, e.strong))}
    </div>
  );
}

// --- Dialogue à motif ---------------------------------------------------------

export function ReasonDialog({ open, title, confirmLabel, destructive, loading, error, onConfirm, onClose }: { open: boolean; title: string; confirmLabel: string; destructive?: boolean; loading?: boolean; error?: string | null; onConfirm: (reason: string) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState("");
  if (!open) return null;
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
      <Textarea label={t("sales.common.reason")} value={reason} onChange={(e) => setReason(e.target.value)} rows={3} required hint={t("sales.common.reasonHint")} />
      {error ? <div className="mt-3"><ErrorNotice message={error} /></div> : null}
    </Modal>
  );
}

// --- Document imprimable (.paper) -------------------------------------------

export interface PaperLine {
  code: string | null;
  label: string;
  batch?: string | null;
  quantity: string;
  unit?: string | null;
  unitPrice: string;
  discountPercent?: string;
  taxRatePercent?: string;
  lineTotal: string;
}

/**
 * La feuille commune à tous les documents de vente : en-tête société (logo,
 * coordonnées), cartouche du document, client, lignes, totaux, mentions et
 * pied de page paramétré. Rendue dans la langue active, RTL en arabe.
 */
export function SalesPaper({ company, settings, title, number, meta, customer, lines, totals, currency, notes, footerLines }: {
  company: CompanyHeader;
  settings: DocumentSettings;
  title: string;
  number: string;
  meta: Array<{ label: string; value: string }>;
  customer: { name: string; legalName?: string | null; code: string; address?: string | null; city?: string | null; country?: string | null; phone?: string | null; email?: string | null; taxNumber?: string | null };
  lines: PaperLine[];
  totals: DocumentTotals | null;
  currency: string;
  notes?: string | null;
  footerLines?: string[];
}) {
  const { t, i18n } = useTranslation();
  const showDiscount = lines.some((l) => l.discountPercent && Number(l.discountPercent) > 0);
  return (
    <article className="paper mx-auto max-w-4xl rounded-lg border border-black/10 bg-white p-8 text-[13px] text-black shadow-sm print:max-w-none print:rounded-none print:border-0 print:p-0 print:shadow-none" dir={i18n.dir()}>
      <header className="flex items-start justify-between gap-6 border-b-2 border-black/80 pb-4">
        <div className="flex items-start gap-4">
          {company.logoUrl ? <img src={company.logoUrl} alt={company.name} className="h-16 w-auto object-contain" /> : null}
          <div>
            <p className="text-lg font-bold">{company.name}</p>
            {company.legalName && company.legalName !== company.name ? <p>{company.legalName}</p> : null}
            <p className="text-black/70">{[company.address, company.city, company.country].filter(Boolean).join(", ")}</p>
            <p className="text-black/70">{[company.phone, company.email, company.website].filter(Boolean).join(" · ")}</p>
            <p className="text-black/70">
              {company.taxNumber ? `${t("sales.paper.taxNumber")} ${company.taxNumber}` : ""}
              {company.registrationNumber ? ` · ${t("sales.paper.registration")} ${company.registrationNumber}` : ""}
              {company.licenseNumber ? ` · ${t("sales.paper.license")} ${company.licenseNumber}` : ""}
            </p>
          </div>
        </div>
        <div className="text-end">
          <p className="text-2xl font-black tracking-tight uppercase">{title}</p>
          <p className="text-base font-semibold">{number}</p>
          {meta.map((m) => (
            <p key={m.label} className="text-black/70">
              {m.label} : <span className="text-black">{m.value}</span>
            </p>
          ))}
        </div>
      </header>

      <section className="mt-5 grid gap-4 sm:grid-cols-2">
        <div className="rounded border border-black/15 p-3">
          <p className="text-[11px] font-bold tracking-wider text-black/60 uppercase">{t("sales.paper.customer")}</p>
          <p className="font-bold">{customer.name}</p>
          {customer.legalName && customer.legalName !== customer.name ? <p>{customer.legalName}</p> : null}
          <p className="text-black/70">{customer.code}</p>
          <p>{[customer.address, customer.city, customer.country].filter(Boolean).join(", ")}</p>
          <p className="text-black/70">{[customer.phone, customer.email].filter(Boolean).join(" · ")}</p>
          {customer.taxNumber ? <p className="text-black/70">{t("sales.paper.taxNumber")} {customer.taxNumber}</p> : null}
        </div>
      </section>

      <table className="mt-5 w-full border-collapse">
        <thead>
          <tr className="border-b border-black/60 text-[11px] tracking-wider uppercase">
            <th className="py-1.5 text-start">{t("sales.paper.designation")}</th>
            {lines.some((l) => l.batch) ? <th className="py-1.5 text-start">{t("sales.paper.batch")}</th> : null}
            <th className="py-1.5 text-end">{t("sales.paper.quantity")}</th>
            <th className="py-1.5 text-end">{t("sales.paper.unitPrice")}</th>
            {showDiscount ? <th className="py-1.5 text-end">{t("sales.paper.discount")}</th> : null}
            {lines.some((l) => l.taxRatePercent) ? <th className="py-1.5 text-end">{settings.taxLabel ?? t("sales.paper.tax")}</th> : null}
            <th className="py-1.5 text-end">{t("sales.paper.lineTotal")}</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line, index) => (
            <tr key={index} className="border-b border-black/10 align-top">
              <td className="py-1.5">
                <span className="font-medium">{line.label}</span>
                {line.code ? <span className="block text-[11px] text-black/60">{line.code}</span> : null}
              </td>
              {lines.some((l) => l.batch) ? <td className="py-1.5 text-[12px]">{line.batch ?? "—"}</td> : null}
              <td className="tabular py-1.5 text-end">
                {formatQuantity(line.quantity)}
                {line.unit ? <span className="text-black/60"> {line.unit}</span> : null}
              </td>
              <td className="tabular py-1.5 text-end">{formatMoney(line.unitPrice, currency)}</td>
              {showDiscount ? <td className="tabular py-1.5 text-end">{line.discountPercent && Number(line.discountPercent) > 0 ? formatPercent(line.discountPercent) : "—"}</td> : null}
              {lines.some((l) => l.taxRatePercent) ? <td className="tabular py-1.5 text-end">{line.taxRatePercent ? formatPercent(line.taxRatePercent) : "—"}</td> : null}
              <td className="tabular py-1.5 text-end font-semibold">{formatMoney(line.lineTotal, currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {totals ? (
        <section className="mt-4 flex justify-end">
          <table className="w-72 text-sm">
            <tbody>
              <tr><td className="py-0.5 text-black/70">{t("sales.totals.subtotal")}</td><td className="tabular py-0.5 text-end">{formatMoney(totals.subtotal, currency)}</td></tr>
              {Number(totals.discountTotal) > 0 ? <tr><td className="py-0.5 text-black/70">{t("sales.totals.discount")}</td><td className="tabular py-0.5 text-end">− {formatMoney(totals.discountTotal, currency)}</td></tr> : null}
              <tr><td className="py-0.5 text-black/70">{settings.taxLabel ?? t("sales.totals.tax")}</td><td className="tabular py-0.5 text-end">{formatMoney(totals.taxTotal, currency)}</td></tr>
              <tr className="border-t-2 border-black/80 text-base font-bold"><td className="py-1">{t("sales.totals.total")}</td><td className="tabular py-1 text-end">{formatMoney(totals.total, currency)}</td></tr>
            </tbody>
          </table>
        </section>
      ) : null}

      {footerLines?.length ? (
        <section className="mt-4 text-sm">
          {footerLines.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </section>
      ) : null}
      {notes ? <p className="mt-4 text-sm whitespace-pre-line text-black/80">{notes}</p> : null}
      <footer className="mt-8 border-t border-black/20 pt-3 text-center text-[11px] text-black/60">
        {settings.documentFooter ? <p className="whitespace-pre-line">{settings.documentFooter}</p> : null}
        <p>{t("sales.paper.generated", { date: formatDate(new Date()) })}</p>
      </footer>
    </article>
  );
}
