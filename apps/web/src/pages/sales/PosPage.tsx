import { money, quantity } from "@technova/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Banknote, ClipboardPlus, Lock, Minus, Plus, Printer, ScanLine, ShoppingBag, Trash2, Unlock, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { CustomerPicker, type CustomerOption } from "@/components/pickers/CustomerPicker";
import { Badge } from "@/components/ui/Badge";
import { Button, IconButton } from "@/components/ui/Button";
import { Detail, SectionCard } from "@/components/ui/Cards";
import { Input, Select, Textarea } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { ErrorNotice, PageLoader, Spinner } from "@/components/ui/Spinner";
import { EmptyState } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { api, apiList } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { currencyLabel, formatDate, formatDateTime, formatMoney, formatQuantity } from "@/utils/format";
import type { CashRegisterRow, PaymentMethodLite, PosProduct, PosSessionRow, PrescriptionRow, Sale } from "./types";

const REGISTER_KEY = "technova.pos.register";

function readRegister(): string {
  try {
    return localStorage.getItem(REGISTER_KEY) ?? "";
  } catch {
    return "";
  }
}

function saveRegister(id: string) {
  try {
    localStorage.setItem(REGISTER_KEY, id);
  } catch {
    // Stockage indisponible (navigation privée) : on redemandera la caisse.
  }
}

interface CartLine {
  /** Produit, ou produit + ligne d'ordonnance : une même molécule peut venir des deux. */
  key: string;
  product: PosProduct;
  quantity: string;
  discountPercent: string;
  prescriptionItemId?: string;
  /** Quantité restant à délivrer sur la ligne d'ordonnance. */
  prescriptionRemaining?: string;
}

interface PaymentLine {
  key: number;
  methodId: string;
  amount: string;
  reference: string;
}

/**
 * Estimation affichée au comptoir, calculée comme le serveur : brut, remise,
 * taxe extraite (prix TTC) ou ajoutée (prix HT). Le serveur refait le calcul et
 * c'est son total qui fait foi.
 */
function estimateLine(line: CartLine) {
  const qty = Number(line.quantity) > 0 ? quantity.normalize(line.quantity) : quantity.zero;
  const gross = money.multiply(line.product.salePrice, qty);
  const discount = money.percentage(gross, Number(line.discountPercent || 0).toFixed(2));
  const net = money.subtract(gross, discount);
  const rate = line.product.taxRatePercent;
  if (Number(rate) <= 0) return { gross, discount, tax: money.zero, total: net };
  if (line.product.pricesIncludeTax) {
    const exclusive = money.divide(money.multiply(net, "100"), money.add("100", rate));
    return { gross, discount, tax: money.subtract(net, exclusive), total: net };
  }
  const tax = money.percentage(net, rate);
  return { gross, discount, tax, total: money.add(net, tax) };
}

let paymentKey = 1;

/** La caisse (§13) : session, recherche au scanner ou au clavier, panier, encaissement mixte, ticket. */
export function PosPage() {
  const { t } = useTranslation();
  const { can, hasFeature, user } = useAuth();
  const navigate = useNavigate();
  const currency = user?.tenantCurrency ?? "XAF";
  const [registerId, setRegisterId] = useState(readRegister);

  const registers = useQuery({ queryKey: ["pos", "registers"], queryFn: () => api<CashRegisterRow[]>("/caisse/postes") });
  const register = registers.data?.find((r) => r.id === registerId) ?? null;

  // Caisse mémorisée disparue (ou jamais choisie) : on prend la première, dès le rendu.
  if (registers.data?.length && !register) setRegisterId(registers.data[0]!.id);
  useEffect(() => {
    if (registerId) saveRegister(registerId);
  }, [registerId]);

  const session = useQuery({
    queryKey: ["pos", "session", registerId],
    queryFn: () => api<PosSessionRow | null>(`/caisse/postes/${registerId}/session`),
    enabled: Boolean(registerId),
  });

  if (registers.isLoading) return <PageLoader />;
  if (registers.error) return <ErrorNotice message={apiErrorMessage(registers.error, t)} />;

  const header = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0">
        <h1 className="text-ink-900 text-xl font-extrabold">{t("sales.pos.title")}</h1>
        <p className="text-ink-500 truncate text-xs">{register ? `${register.name} · ${register.warehouse.name}` : t("sales.pos.subtitle")}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {registers.data && registers.data.length > 1 ? (
          <select
            value={registerId}
            onChange={(e) => { setRegisterId(e.target.value); saveRegister(e.target.value); }}
            aria-label={t("sales.pos.register")}
            className="border-ink-200 bg-surface text-ink-700 h-9 max-w-56 rounded-full border px-3 text-sm font-medium"
          >
            {registers.data.map((r) => (
              <option key={r.id} value={r.id}>{`${r.code} — ${r.name}`}</option>
            ))}
          </select>
        ) : null}
        {can("pos.manage") ? <Button size="sm" variant="secondary" onClick={() => navigate("/caisse/postes")}>{t("sales.registers.title")}</Button> : null}
      </div>
    </div>
  );

  if (!registers.data?.length) {
    return (
      <div className="flex flex-col gap-3">
        {header}
        <div className="card"><EmptyState icon={<ShoppingBag className="size-8" aria-hidden />} title={t("sales.pos.noRegister")} description={t("sales.pos.noRegisterHint")} /></div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {header}
      {session.isLoading ? (
        <PageLoader />
      ) : session.data ? (
        <Counter registerId={registerId} session={session.data} currency={currency} customersEnabled={hasFeature("CUSTOMERS")} prescriptionsEnabled={hasFeature("PRESCRIPTIONS")} />
      ) : (
        <OpenSessionCard registerId={registerId} currency={currency} />
      )}
    </div>
  );
}

function OpenSessionCard({ registerId, currency }: { registerId: string; currency: string }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [openingFloat, setOpeningFloat] = useState("0");
  const [error, setError] = useState<string | null>(null);
  const open = useMutation({
    mutationFn: () => api<PosSessionRow>("/caisse/sessions", { method: "POST", body: { registerId, openingFloat: Number(openingFloat || 0).toFixed(2) } }),
    onSuccess: (s) => {
      toast.success(t("sales.sessions.opened", { number: s.number }));
      void queryClient.invalidateQueries({ queryKey: ["pos"] });
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  return (
    <SectionCard title={t("sales.sessions.closedTitle")} subtitle={t("sales.sessions.closedHint")}>
      {can("pos.open") ? (
        <div className="flex max-w-md flex-col gap-3">
          <Input type="number" inputMode="decimal" min="0" step="0.01" label={t("sales.sessions.openingFloat", { currency: currencyLabel(currency) })} value={openingFloat} onChange={(e) => setOpeningFloat(e.target.value)} />
          {error ? <p className="text-bad-700 text-sm" role="alert">{error}</p> : null}
          <Button icon={<Unlock className="size-4" aria-hidden />} loading={open.isPending} onClick={() => { setError(null); open.mutate(); }}>{t("sales.sessions.open")}</Button>
        </div>
      ) : (
        <p className="text-ink-600 text-sm">{t("sales.sessions.cannotOpen")}</p>
      )}
    </SectionCard>
  );
}

function Counter({ registerId, session, currency, customersEnabled, prescriptionsEnabled }: { registerId: string; session: PosSessionRow; currency: string; customersEnabled: boolean; prescriptionsEnabled: boolean }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const searchRef = useRef<HTMLInputElement>(null);
  const [term, setTerm] = useState("");
  const [debounced, setDebounced] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customer, setCustomer] = useState<CustomerOption | null>(null);
  const [walkInName, setWalkInName] = useState("");
  const [notes, setNotes] = useState("");
  const [payments, setPayments] = useState<PaymentLine[]>([]);
  const [tendered, setTendered] = useState("");
  const [withInvoice, setWithInvoice] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Sale | null>(null);
  const [closing, setClosing] = useState(false);
  const [prescription, setPrescription] = useState<PrescriptionRow | null>(null);
  const [pickingRx, setPickingRx] = useState(false);

  useEffect(() => {
    const handle = setTimeout(() => setDebounced(term.trim()), 200);
    return () => clearTimeout(handle);
  }, [term]);

  const results = useQuery({
    queryKey: ["pos", "products", registerId, debounced],
    queryFn: () => api<PosProduct[]>("/caisse/produits", { query: { registerId, q: debounced } }),
    enabled: debounced.length >= 1,
  });
  const methods = useQuery({
    queryKey: ["pos", "methods"],
    queryFn: () => apiList<PaymentMethodLite>("/finance/modes-paiement", { query: { pageSize: 100, status: "ACTIVE" } }),
    select: (page) => page.data.filter((m) => m.availableAtPos),
  });
  const cashMethod = methods.data?.find((m) => m.kind === "CASH") ?? null;

  const lines = cart.map((line) => ({ line, estimate: estimateLine(line) }));
  const total = money.sum(lines.map((l) => l.estimate.total));
  const discountTotal = money.sum(lines.map((l) => l.estimate.discount));
  const taxTotal = money.sum(lines.map((l) => l.estimate.tax));
  const paid = money.sum(payments.map((p) => (Number(p.amount) > 0 ? Number(p.amount).toFixed(2) : "0")));
  const cashPaid = money.sum(payments.filter((p) => methods.data?.find((m) => m.id === p.methodId)?.kind === "CASH").map((p) => (Number(p.amount) > 0 ? Number(p.amount).toFixed(2) : "0")));
  const remaining = money.subtract(total, paid);
  const change = tendered && Number(tendered) > Number(cashPaid) ? money.subtract(Number(tendered).toFixed(2), cashPaid) : money.zero;

  // Un seul encaissement en espèces qui suit le total tant que le caissier n'a rien réparti.
  const autoCash = payments.length === 1 && payments[0]!.key === 0;
  const autoCashKey = cashMethod ? `${cashMethod.id}|${total}` : "";
  const [syncedCashKey, setSyncedCashKey] = useState("");
  if (autoCashKey !== syncedCashKey) {
    setSyncedCashKey(autoCashKey);
    if (cashMethod) {
      setPayments((current) => {
        if (current.length === 0 || (current.length === 1 && current[0]!.key === 0)) {
          return money.isPositive(total) ? [{ key: 0, methodId: cashMethod.id, amount: total, reference: "" }] : [];
        }
        return current;
      });
    }
  }

  const addProduct = (product: PosProduct) => {
    if (Number(product.available) <= 0) {
      toast.error(t("sales.pos.outOfStock", { product: product.name }));
      return;
    }
    setCart((current) => {
      const existing = current.find((l) => l.key === product.id);
      if (existing) return current.map((l) => (l.key === product.id ? { ...l, quantity: String(Number(l.quantity) + 1) } : l));
      return [...current, { key: product.id, product, quantity: "1", discountPercent: customer ? String(Number(customer.discountPercent)) : "0" }];
    });
    setTerm("");
    setDebounced("");
    searchRef.current?.focus();
  };

  const onSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    const list = results.data ?? [];
    const exact = list.find((p) => p.barcode === term.trim() || p.code.toLowerCase() === term.trim().toLowerCase());
    if (exact) addProduct(exact);
    else if (list.length === 1) addProduct(list[0]!);
  };

  const updateLine = (key: string, patch: Partial<CartLine>) => setCart((c) => c.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const reset = () => {
    setCart([]);
    setCustomer(null);
    setWalkInName("");
    setNotes("");
    setPayments([]);
    setTendered("");
    setWithInvoice(false);
    setPrescription(null);
    setError(null);
    searchRef.current?.focus();
  };

  /** Ajoute au panier, au prix du comptoir, ce qui reste à délivrer sur chaque ligne liée au catalogue. */
  const loadPrescription = async (rx: PrescriptionRow) => {
    setPickingRx(false);
    setPrescription(rx);
    const lines: CartLine[] = [];
    for (const item of rx.items) {
      if (!item.productId || !item.productCode || !(Number(item.quantityRemaining) > 0)) continue;
      const found = await api<PosProduct[]>("/caisse/produits", { query: { registerId, q: item.productCode } }).catch(() => []);
      const product = found.find((p) => p.id === item.productId);
      if (!product) continue;
      const qty = Math.min(Number(item.quantityRemaining), Math.max(Number(product.available), 0));
      lines.push({ key: `${product.id}:${item.id}`, product, quantity: String(qty > 0 ? qty : item.quantityRemaining), discountPercent: "0", prescriptionItemId: item.id, prescriptionRemaining: item.quantityRemaining });
    }
    setCart((current) => [...current.filter((l) => !l.prescriptionItemId), ...lines]);
    if (lines.length < rx.items.filter((i) => Number(i.quantityRemaining) > 0).length) toast.info(t("sales.pos.rxUnmatched"));
  };

  const submit = useMutation({
    mutationFn: () =>
      api<Sale>("/ventes", {
        method: "POST",
        body: {
          registerId,
          customerId: customer?.id ?? null,
          walkInName: customer ? null : walkInName.trim() || null,
          prescriptionId: prescription?.id ?? null,
          items: cart.map((l) => ({
            productId: l.product.id,
            quantity: quantity.normalize(l.quantity),
            discountPercent: Number(l.discountPercent) > 0 ? Number(l.discountPercent).toFixed(2) : "0.00",
            ...(l.prescriptionItemId ? { prescriptionItemId: l.prescriptionItemId } : {}),
          })),
          payments: payments.filter((p) => Number(p.amount) > 0).map((p) => ({ paymentMethodId: p.methodId, amount: Number(p.amount).toFixed(2), reference: p.reference.trim() || null })),
          ...(tendered && money.isPositive(cashPaid) ? { amountTendered: Number(tendered).toFixed(2) } : {}),
          withInvoice,
          notes: notes.trim() || null,
        },
      }),
    onSuccess: (sale) => {
      setDone(sale);
      void queryClient.invalidateQueries({ queryKey: ["pos"] });
      void queryClient.invalidateQueries({ queryKey: ["sales"] });
      reset();
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });

  const invalidQty = cart.some((l) => !(Number(l.quantity) > 0));
  const canSubmit = cart.length > 0 && !invalidQty && !money.isNegative(remaining) && !submit.isPending;

  return (
    <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[minmax(0,1fr)_21rem] xl:grid-cols-[minmax(0,1fr)_25rem]">
      <div className="flex min-h-0 min-w-0 flex-col gap-3">
        <div className="from-navy-950 via-navy-900 to-brand-700 relative flex flex-wrap items-center justify-between gap-4 overflow-hidden rounded-2xl bg-gradient-to-r px-4 py-3 text-white shadow-[var(--shadow-lift)]">
          <span className="bg-accent-500/25 pointer-events-none absolute -end-16 -top-20 size-56 rounded-full blur-3xl" aria-hidden />
          <div className="relative flex items-center gap-3">
            <span className="hidden size-10 place-items-center rounded-xl bg-white/10 ring-1 ring-white/15 sm:grid">
              <ShoppingBag className="size-5" aria-hidden />
            </span>
            <div className="leading-tight">
              <p className="flex items-center gap-2 text-sm font-bold">
                <span className="size-2 rounded-full bg-emerald-400 shadow-[0_0_0_4px_rgb(52_211_153_/_0.25)]" aria-hidden />
                {t("sales.sessions.openBadge")} · {session.number}
              </p>
              <p className="mt-0.5 text-xs text-white/65">{t("sales.sessions.openedBy", { name: session.openedBy.fullName, date: formatDateTime(session.openedAt) })}</p>
            </div>
          </div>
          <div className="relative flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-white/10 px-3 py-1.5 text-xs font-semibold ring-1 ring-white/15">{t("sales.sessions.salesCount", { count: session.totals.salesCount })}</span>
            <span className="tabular rounded-full bg-white/10 px-3 py-1.5 text-xs font-semibold ring-1 ring-white/15">{formatMoney(session.totals.salesTotal, currency)}</span>
            {can("pos.close") ? (
              <button type="button" onClick={() => setClosing(true)} className="text-navy-900 inline-flex h-9 items-center gap-1.5 rounded-full bg-white px-4 text-xs font-bold transition-colors hover:bg-white/90">
                <Lock className="size-3.5" aria-hidden />
                {t("sales.sessions.close")}
              </button>
            ) : null}
          </div>
        </div>

        <div className="card relative z-20 p-3">
          <div className="relative">
            <ScanLine className="text-brand-600 pointer-events-none absolute start-4 top-1/2 size-5 -translate-y-1/2" aria-hidden />
            <input
              ref={searchRef}
              autoFocus
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setTerm("");
                  setDebounced("");
                  return;
                }
                onSearchKey(e);
              }}
              placeholder={t("sales.pos.searchPlaceholder")}
              aria-label={t("sales.pos.searchPlaceholder")}
              className="border-ink-200 bg-ink-50 focus:border-brand-500 focus:ring-brand-500/15 focus:bg-surface h-12 w-full rounded-xl border ps-12 pe-4 text-base font-medium outline-none transition-all focus:ring-4 lg:h-13"
            />
          </div>
          {debounced ? (
            <div className="card absolute inset-x-3 top-full mt-1.5 max-h-[min(26rem,60dvh)] overflow-y-auto p-2 shadow-[var(--shadow-pop)]">
              {results.isLoading ? (
                <div className="flex justify-center p-4"><Spinner /></div>
              ) : (results.data ?? []).length === 0 ? (
                <p className="text-ink-500 p-3 text-sm">{t("sales.pos.noResult")}</p>
              ) : (
                <ul className="grid gap-2 sm:grid-cols-2">
                  {(results.data ?? []).map((p) => (
                    <li key={p.id}>
                      <button type="button" onClick={() => addProduct(p)} className="border-ink-200/70 hover:border-brand-300 hover:bg-brand-50/60 flex h-full w-full items-center gap-3 rounded-xl border p-3 text-start transition-colors">
                        <span className={`grid size-10 shrink-0 place-items-center rounded-xl text-sm font-extrabold ${p.requiresPrescription ? "bg-orange-100 text-orange-700" : "bg-brand-50 text-brand-700"}`}>{p.name.slice(0, 2).toUpperCase()}</span>
                        <span className="min-w-0 flex-1">
                          <span className="text-ink-900 block truncate font-medium">{p.name}</span>
                          <span className="text-ink-500 block truncate text-xs">
                            {[p.code, p.genericName, p.dosage, p.form].filter(Boolean).join(" · ")}
                            {p.nearestExpiry ? ` · ${t("sales.pos.expires", { date: formatDate(p.nearestExpiry) })}` : ""}
                          </span>
                        </span>
                        <span className="flex shrink-0 flex-col items-end gap-1">
                          <span className="tabular text-brand-700 text-sm font-extrabold">{formatMoney(p.salePrice, currency)}</span>
                          <span className="flex items-center gap-1">
                            {p.requiresPrescription ? <Badge tone="warning">{t("sales.pos.rx")}</Badge> : null}
                            <Badge tone={Number(p.available) > 0 ? "success" : "danger"}>{t("sales.pos.available", { qty: formatQuantity(p.available) })}</Badge>
                          </span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}
        </div>

        <div className="card @container flex min-h-[14rem] flex-col overflow-hidden lg:min-h-0 lg:flex-1">
          <div className="border-ink-100 flex shrink-0 items-center justify-between border-b px-4 py-2.5">
            <p className="text-ink-900 flex items-center gap-2 text-sm font-bold">
              <ShoppingBag className="text-brand-600 size-4" aria-hidden />
              {t("sales.pos.cart")}
            </p>
            {cart.length ? <span className="bg-brand-600 rounded-full px-2.5 py-0.5 text-xs font-bold text-white">{t("sales.pos.cartCount", { count: cart.length })}</span> : null}
          </div>
          {cart.length === 0 ? (
            <div className="flex flex-1 items-center justify-center">
              <EmptyState icon={<ShoppingBag className="size-8" aria-hidden />} title={t("sales.pos.emptyCart")} description={t("sales.pos.emptyCartHint")} />
            </div>
          ) : (
            <ul className="divide-ink-100 min-h-0 flex-1 divide-y overflow-y-auto overscroll-contain">
              {lines.map(({ line, estimate }) => (
                <li key={line.key} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5 @2xl:flex-nowrap">
                  <div className="min-w-0 basis-full @2xl:basis-auto @2xl:flex-1">
                    <p className="text-ink-900 truncate font-medium">{line.product.name}</p>
                    <p className="text-ink-500 text-xs">
                      {formatMoney(line.product.salePrice, currency)} · {t("sales.pos.available", { qty: formatQuantity(line.product.available) })}
                      {line.prescriptionItemId ? ` · ${t("sales.pos.rxRemaining", { qty: formatQuantity(line.prescriptionRemaining) })}` : line.product.requiresPrescription ? ` · ${t("sales.pos.rxHint")}` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    <IconButton label={t("sales.pos.less")} icon={<Minus className="size-4" aria-hidden />} onClick={() => updateLine(line.key, { quantity: String(Math.max(1, Number(line.quantity) - 1)) })} />
                    <input
                      type="number"
                      inputMode="decimal"
                      min="0"
                      step="1"
                      aria-label={t("sales.common.quantity")}
                      value={line.quantity}
                      onChange={(e) => updateLine(line.key, { quantity: e.target.value })}
                      className={`tabular border-ink-200 w-16 rounded-lg border bg-transparent px-2 py-1.5 text-center ${Number(line.quantity) > Number(line.product.available) ? "border-bad-500 text-bad-700" : ""}`}
                    />
                    <IconButton label={t("sales.pos.more")} icon={<Plus className="size-4" aria-hidden />} onClick={() => updateLine(line.key, { quantity: String(Number(line.quantity) + 1) })} />
                  </div>
                  <label className="flex items-center gap-1 text-xs">
                    <input
                      type="number"
                      inputMode="decimal"
                      min="0"
                      max="100"
                      step="0.5"
                      aria-label={t("sales.common.discountPercent")}
                      value={line.discountPercent}
                      onChange={(e) => updateLine(line.key, { discountPercent: e.target.value })}
                      className="tabular border-ink-200 w-14 rounded-lg border bg-transparent px-2 py-1.5 text-end"
                    />
                    %
                  </label>
                  <p className="tabular text-ink-900 ms-auto min-w-[6.5rem] text-end font-bold">{formatMoney(estimate.total, currency)}</p>
                  <IconButton label={t("common.delete")} icon={<Trash2 className="size-4" aria-hidden />} onClick={() => setCart((c) => c.filter((l) => l.key !== line.key))} />
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <aside className="flex min-h-0 flex-col gap-3">
        <div className="flex min-h-0 flex-col gap-3 lg:flex-1 lg:overflow-y-auto lg:overscroll-contain lg:pe-1">
        {prescriptionsEnabled ? (
          <div className="card flex flex-col gap-2 p-4">
            {prescription ? (
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 text-sm">
                  <p className="text-ink-900 font-semibold">{t("sales.pos.rxLinked", { number: prescription.number })}</p>
                  <p className="text-ink-600 truncate">{prescription.patientName} · {prescription.doctorName}</p>
                  {prescription.customer?.allergies ? <p className="text-bad-700 text-xs">{t("sales.pos.allergies", { allergies: prescription.customer.allergies })}</p> : null}
                </div>
                <IconButton label={t("sales.pos.rxUnlink")} icon={<X className="size-4" aria-hidden />} onClick={() => { setPrescription(null); setCart((c) => c.filter((l) => !l.prescriptionItemId)); }} />
              </div>
            ) : (
              <Button variant="secondary" icon={<ClipboardPlus className="size-4" aria-hidden />} onClick={() => setPickingRx(true)}>{t("sales.pos.rxPick")}</Button>
            )}
          </div>
        ) : null}

        <div className="card flex flex-col gap-3 p-4">
          {customersEnabled ? (
            <CustomerPicker label={t("sales.common.customer")} value={customer} onChange={setCustomer} />
          ) : null}
          {!customer ? <Input label={t("sales.pos.walkInName")} value={walkInName} onChange={(e) => setWalkInName(e.target.value)} placeholder={t("sales.pos.walkInHint")} /> : null}
          {customer?.allowCredit ? (
            <p className="text-ink-600 text-xs">{t("sales.pos.creditAllowed", { limit: formatMoney(customer.creditLimit, currency), days: customer.paymentTermDays })}</p>
          ) : null}
        </div>

        <div className="card flex flex-col gap-3 p-4">
          <div className="flex items-center justify-between">
            <p className="text-ink-900 font-semibold">{t("sales.pos.payments")}</p>
            <Button size="sm" variant="ghost" icon={<Plus className="size-4" aria-hidden />} disabled={!methods.data?.length} onClick={() => setPayments((c) => [...c.map((p) => (p.key === 0 ? { ...p, key: paymentKey++ } : p)), { key: paymentKey++, methodId: methods.data?.[0]?.id ?? "", amount: money.isPositive(remaining) ? remaining : "", reference: "" }])}>
              {t("sales.pos.addPayment")}
            </Button>
          </div>
          {payments.length <= 1 && (methods.data ?? []).length ? (
            <div className="grid grid-cols-2 gap-2">
              {(methods.data ?? []).slice(0, 6).map((m) => {
                const active = payments[0]?.methodId === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    disabled={!money.isPositive(total)}
                    onClick={() => setPayments([{ key: paymentKey++, methodId: m.id, amount: total, reference: "" }])}
                    className={`h-11 rounded-xl border px-3 text-sm font-semibold transition-all disabled:opacity-50 ${active ? "border-brand-600 bg-brand-600 text-white shadow-[0_6px_16px_rgb(29_87_209_/_0.35)]" : "border-ink-200 text-ink-700 hover:border-brand-300 hover:bg-brand-50"}`}
                  >
                    {m.name}
                  </button>
                );
              })}
            </div>
          ) : null}
          {payments.map((p) => {
            const method = methods.data?.find((m) => m.id === p.methodId);
            return (
              <div key={p.key} className="border-ink-200/70 flex flex-col gap-2 rounded-xl border p-2">
                <div className="flex items-end gap-2">
                  <Select label={t("sales.common.method")} value={p.methodId} onChange={(e) => setPayments((c) => c.map((x) => (x.key === p.key ? { ...x, key: x.key === 0 ? paymentKey++ : x.key, methodId: e.target.value } : x)))} wrapperClassName="flex-1">
                    {(methods.data ?? []).map((m) => (
                      <option key={m.id} value={m.id}>{m.name}</option>
                    ))}
                  </Select>
                  <Input type="number" inputMode="decimal" min="0" step="0.01" label={t("sales.common.amount")} value={p.amount} onChange={(e) => setPayments((c) => c.map((x) => (x.key === p.key ? { ...x, key: x.key === 0 ? paymentKey++ : x.key, amount: e.target.value } : x)))} wrapperClassName="w-32" />
                  <IconButton label={t("common.delete")} icon={<X className="size-4" aria-hidden />} onClick={() => setPayments((c) => c.filter((x) => x.key !== p.key).map((x) => (x.key === 0 ? { ...x, key: paymentKey++ } : x)))} />
                </div>
                {method?.requiresReference ? <Input label={t("sales.common.reference")} value={p.reference} onChange={(e) => setPayments((c) => c.map((x) => (x.key === p.key ? { ...x, reference: e.target.value } : x)))} required /> : null}
              </div>
            );
          })}
          {money.isPositive(cashPaid) ? (
            <Input type="number" inputMode="decimal" min="0" step="0.01" label={t("sales.pos.tendered")} value={tendered} onChange={(e) => setTendered(e.target.value)} hint={money.isPositive(change) ? t("sales.pos.changeDue", { amount: formatMoney(change, currency) }) : undefined} />
          ) : null}
          {money.isPositive(remaining) ? (
            <p className="bg-warn-50 text-warn-700 rounded-lg px-3 py-2 text-sm">{t("sales.pos.remainingCredit", { amount: formatMoney(remaining, currency) })}</p>
          ) : money.isNegative(remaining) ? (
            <p className="bg-bad-50 text-bad-700 rounded-lg px-3 py-2 text-sm">{t("sales.pos.overpaid")}</p>
          ) : null}
          {autoCash ? <p className="text-ink-500 text-xs">{t("sales.pos.autoCash")}</p> : null}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={withInvoice} onChange={(e) => setWithInvoice(e.target.checked)} />
            {t("sales.pos.withInvoice")}
          </label>
          <Textarea label={t("sales.common.notes")} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
          {error ? <p className="text-bad-700 text-sm" role="alert">{error}</p> : null}
        </div>
        </div>

        <div className="bg-ink-50/95 sticky bottom-0 z-10 -mx-3 flex flex-col gap-2.5 border-t border-ink-200/70 p-3 backdrop-blur sm:-mx-4 sm:p-4 lg:static lg:mx-0 lg:border-0 lg:bg-transparent lg:p-0 lg:backdrop-blur-none">
        <div className="from-navy-950 to-navy-800 relative overflow-hidden rounded-2xl bg-gradient-to-br p-4 text-white shadow-[var(--shadow-lift)]">
          <span className="bg-brand-500/30 pointer-events-none absolute -end-10 -bottom-16 size-44 rounded-full blur-2xl" aria-hidden />
          <div className="relative flex flex-col gap-1.5 text-sm text-white/70">
            <div className="flex justify-between"><span>{t("sales.common.discount")}</span><span className="tabular">{formatMoney(discountTotal, currency)}</span></div>
            <div className="flex justify-between"><span>{t("sales.common.tax")}</span><span className="tabular">{formatMoney(taxTotal, currency)}</span></div>
          </div>
          <p className="relative mt-2.5 text-xs font-bold tracking-[0.14em] text-white/60 uppercase">{t("sales.pos.toPay")}</p>
          <p className="tabular relative text-3xl leading-tight font-black xl:text-4xl">{formatMoney(total, currency)}</p>
          {money.isPositive(change) ? <p className="tabular relative mt-1 text-sm font-semibold text-emerald-300">{t("sales.pos.changeDue", { amount: formatMoney(change, currency) })}</p> : null}
        </div>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={reset} disabled={submit.isPending || cart.length === 0}>{t("sales.pos.clear")}</Button>
            <Button className="bg-accent-500 hover:bg-accent-700 disabled:bg-accent-300 h-12 flex-1 rounded-xl text-base shadow-[0_8px_20px_rgb(243_112_33_/_0.35)]" icon={<Banknote className="size-5" aria-hidden />} loading={submit.isPending} disabled={!canSubmit} onClick={() => { setError(null); submit.mutate(); }}>
              {t("sales.pos.checkout")}
            </Button>
          </div>
        </div>
      </aside>

      {done ? (
        <Modal
          open
          title={t("sales.pos.doneTitle", { number: done.number })}
          onClose={() => setDone(null)}
          footer={
            <>
              <Button variant="secondary" icon={<Printer className="size-4" aria-hidden />} onClick={() => navigate(`/ventes/${done.id}/imprimer${done.invoiceNumber ? "?format=facture" : ""}`)}>
                {done.invoiceNumber ? t("sales.document.printInvoice") : t("sales.document.printTicket")}
              </Button>
              <Button onClick={() => setDone(null)} autoFocus>{t("sales.pos.nextSale")}</Button>
            </>
          }
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Detail label={t("sales.common.total")}><span className="tabular text-lg font-bold">{formatMoney(done.total, currency)}</span></Detail>
            <Detail label={t("sales.common.paid")}><span className="tabular">{formatMoney(done.amountPaid, currency)}</span></Detail>
            {money.isPositive(done.changeGiven) ? <Detail label={t("sales.common.change")}><span className="tabular text-good-700 text-2xl font-black">{formatMoney(done.changeGiven, currency)}</span></Detail> : null}
            {money.isPositive(done.balance) ? <Detail label={t("sales.common.balance")}><span className="tabular text-warn-700 font-semibold">{formatMoney(done.balance, currency)}</span></Detail> : null}
          </div>
        </Modal>
      ) : null}

      {pickingRx ? <PrescriptionPickerModal onPick={(rx) => void loadPrescription(rx)} onClose={() => setPickingRx(false)} /> : null}
      {closing ? <CloseSessionModal session={session} currency={currency} onClose={() => setClosing(false)} /> : null}
    </div>
  );
}


export function CloseSessionModal({ session, currency, onClose }: { session: PosSessionRow; currency: string; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [counted, setCounted] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const fresh = useQuery({ queryKey: ["pos", "session-detail", session.id], queryFn: () => api<PosSessionRow>(`/caisse/sessions/${session.id}`) });
  const current = fresh.data ?? session;
  const difference = useMemo(() => (counted === "" ? null : money.subtract(Number(counted).toFixed(2), current.totals.expectedCash)), [counted, current.totals.expectedCash]);
  const close = useMutation({
    mutationFn: () => api<PosSessionRow>(`/caisse/sessions/${session.id}/cloturer`, { method: "POST", body: { countedCash: Number(counted).toFixed(2), closingNotes: notes.trim() || null } }),
    onSuccess: (s) => {
      toast.success(t("sales.sessions.closed", { number: s.number }));
      void queryClient.invalidateQueries({ queryKey: ["pos"] });
      onClose();
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  return (
    <Modal
      open
      size="lg"
      title={t("sales.sessions.closeTitle", { number: session.number })}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button variant="danger" loading={close.isPending} disabled={counted === "" || Number(counted) < 0} onClick={() => { setError(null); close.mutate(); }}>{t("sales.sessions.close")}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <Detail label={t("sales.sessions.openingFloatShort")}><span className="tabular">{formatMoney(current.openingFloat, currency)}</span></Detail>
          <Detail label={t("sales.sessions.cashIn")}><span className="tabular">{formatMoney(current.totals.cashIn, currency)}</span></Detail>
          <Detail label={t("sales.sessions.expectedCash")}><span className="tabular text-lg font-bold">{formatMoney(current.totals.expectedCash, currency)}</span></Detail>
        </div>
        {current.totals.payments.length ? (
          <ul className="border-ink-200/70 divide-ink-100 divide-y rounded-xl border text-sm">
            {current.totals.payments.map((p) => (
              <li key={p.paymentMethodId} className="flex justify-between px-3 py-2">
                <span>{p.name} <span className="text-ink-500">({p.count})</span></span>
                <span className="tabular">{formatMoney(p.amount, currency)}</span>
              </li>
            ))}
          </ul>
        ) : null}
        <Input type="number" inputMode="decimal" min="0" step="0.01" label={t("sales.sessions.countedCash")} value={counted} onChange={(e) => setCounted(e.target.value)} required autoFocus />
        {difference !== null ? (
          <p className={`rounded-lg px-3 py-2 text-sm font-medium ${money.isZero(difference) ? "bg-good-50 text-good-700" : "bg-warn-50 text-warn-700"}`}>
            {money.isZero(difference) ? t("sales.sessions.noDifference") : t("sales.sessions.difference", { amount: formatMoney(difference, currency) })}
          </p>
        ) : null}
        <Textarea label={t("sales.sessions.closingNotes")} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
        {error ? <p className="text-bad-700 text-sm" role="alert">{error}</p> : null}
      </div>
    </Modal>
  );
}

/** Les ordonnances encore délivrables (ouvertes ou partielles, non expirées), recherchées par patient, médecin ou numéro. */
function PrescriptionPickerModal({ onPick, onClose }: { onPick: (rx: PrescriptionRow) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [term, setTerm] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const handle = setTimeout(() => setDebounced(term.trim()), 250);
    return () => clearTimeout(handle);
  }, [term]);
  const list = useQuery({
    queryKey: ["pos", "prescriptions", debounced],
    queryFn: () => apiList<PrescriptionRow>("/ordonnances", { query: { dispensable: true, q: debounced || undefined, pageSize: 20 } }),
  });
  return (
    <Modal open size="lg" title={t("sales.pos.rxPick")} onClose={onClose}>
      <div className="flex flex-col gap-3">
        <Input label={t("sales.pos.rxSearch")} value={term} onChange={(e) => setTerm(e.target.value)} autoFocus />
        {list.isLoading ? (
          <div className="flex justify-center p-4"><Spinner /></div>
        ) : (list.data?.data ?? []).length === 0 ? (
          <p className="text-ink-500 p-3 text-sm">{t("sales.pos.rxNone")}</p>
        ) : (
          <ul className="divide-ink-100 divide-y">
            {(list.data?.data ?? []).map((rx) => (
              <li key={rx.id}>
                <button type="button" onClick={() => onPick(rx)} className="hover:bg-ink-50 dark:hover:bg-ink-800/50 flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-start">
                  <span className="min-w-0">
                    <span className="text-ink-900 block font-medium">{rx.patientName}</span>
                    <span className="text-ink-500 block truncate text-xs">{rx.number} · {rx.doctorName} · {formatDate(rx.prescribedAt)}</span>
                  </span>
                  <span className="text-ink-600 shrink-0 text-xs">{t("sales.pos.rxLines", { count: rx.items.filter((i) => Number(i.quantityRemaining) > 0).length })}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}
