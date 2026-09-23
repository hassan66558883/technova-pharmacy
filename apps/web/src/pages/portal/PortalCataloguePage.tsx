import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Minus, Plus, Search, ShoppingBasket, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Badge } from "@/components/ui/Badge";
import { Button, IconButton } from "@/components/ui/Button";
import { SectionCard, TableSkeleton } from "@/components/ui/Cards";
import { Input, Textarea } from "@/components/ui/Field";
import { PageHeader } from "@/components/ui/PageHeader";
import { ErrorNotice } from "@/components/ui/Spinner";
import { EmptyState, Pagination } from "@/components/ui/Table";
import { useToast } from "@/contexts/ToastContext";
import { api, apiList } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatMoney, formatPercent } from "@/utils/format";
import { productLabel, type PortalOrder, type PortalProduct } from "./types";

/**
 * Le catalogue du portail et son panier.
 *
 * Le panier vit dans `localStorage` : un client qui ferme l'onglet au milieu de
 * sa commande retrouve son panier, et cela ne coûte rien au serveur. Les prix
 * affichés sont indicatifs — c'est le serveur qui recalcule tout à l'envoi,
 * parce qu'un prix venu du navigateur n'est pas un prix.
 */

const CART_KEY = "medpharma.portal.cart";

interface CartLine {
  productId: string;
  code: string;
  name: string;
  nameAr: string | null;
  unitPrice: string;
  discountPercent: string;
  currency: string;
  quantity: number;
}

function readCart(): CartLine[] {
  try {
    const raw = localStorage.getItem(CART_KEY);
    const parsed = raw ? (JSON.parse(raw) as CartLine[]) : [];
    return Array.isArray(parsed) ? parsed.filter((line) => line?.productId && line.quantity > 0) : [];
  } catch {
    return [];
  }
}

function writeCart(lines: CartLine[]): void {
  try {
    localStorage.setItem(CART_KEY, JSON.stringify(lines));
  } catch {
    /* un panier non mémorisé reste un panier utilisable */
  }
}

export function PortalCataloguePage() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [term, setTerm] = useState("");
  const [debounced, setDebounced] = useState("");
  const [page, setPage] = useState(1);
  const [cart, setCart] = useState<CartLine[]>(readCart);
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const handle = setTimeout(() => {
      setDebounced(term.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(handle);
  }, [term]);

  useEffect(() => writeCart(cart), [cart]);

  const products = useQuery({
    queryKey: ["portal", "catalogue", debounced, page],
    queryFn: () => apiList<PortalProduct>("/portail/catalogue", { query: { q: debounced || undefined, page, pageSize: 20 } }),
  });

  const submit = useMutation({
    mutationFn: () =>
      api<PortalOrder>("/portail/commandes", {
        method: "POST",
        body: {
          customerReference: reference.trim() || null,
          notes: notes.trim() || null,
          items: cart.map((line) => ({ productId: line.productId, quantity: String(line.quantity) })),
        },
      }),
    onSuccess: (order) => {
      setCart([]);
      setReference("");
      setNotes("");
      toast.success(t("portal.cart.sent", { number: order.number }));
      void queryClient.invalidateQueries({ queryKey: ["portal"] });
      navigate(`/portail/commandes/${order.id}`);
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });

  const add = (product: PortalProduct) => {
    setCart((current) => {
      const existing = current.find((line) => line.productId === product.id);
      if (existing) return current.map((line) => (line.productId === product.id ? { ...line, quantity: line.quantity + 1 } : line));
      return [
        ...current,
        { productId: product.id, code: product.code, name: product.name, nameAr: product.nameAr, unitPrice: product.unitPrice, discountPercent: product.discountPercent, currency: product.currency, quantity: 1 },
      ];
    });
  };

  const setQuantity = (productId: string, quantity: number) =>
    setCart((current) => (quantity <= 0 ? current.filter((line) => line.productId !== productId) : current.map((line) => (line.productId === productId ? { ...line, quantity } : line))));

  const rows = products.data?.data ?? [];
  const currency = cart[0]?.currency ?? rows[0]?.currency ?? "XAF";
  const estimate = cart.reduce((sum, line) => sum + line.quantity * Number(line.unitPrice) * (1 - Number(line.discountPercent) / 100), 0);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title={t("portal.catalogue.title")} subtitle={t("portal.catalogue.subtitle")} breadcrumbs={false} />

      <div className="relative">
        <Search className="text-ink-400 pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2" aria-hidden />
        <input
          value={term}
          onChange={(event) => setTerm(event.target.value)}
          placeholder={t("portal.catalogue.searchPlaceholder")}
          aria-label={t("common.search")}
          className="border-ink-200 bg-surface text-ink-900 placeholder:text-ink-400 hover:border-ink-300 focus:border-brand-400 w-full rounded-lg border py-2.5 ps-9 pe-3 text-sm transition-colors"
        />
      </div>

      {products.isLoading ? (
        <TableSkeleton rows={5} columns={3} />
      ) : products.isError ? (
        <ErrorNotice message={apiErrorMessage(products.error, t)} />
      ) : rows.length === 0 ? (
        <div className="card">
          <EmptyState icon={<Search className="size-6" aria-hidden />} title={t("portal.catalogue.empty")} description={t("portal.catalogue.emptyHint")} />
        </div>
      ) : (
        <div className="card overflow-hidden">
          <ul className="divide-ink-100 divide-y">
            {rows.map((product) => {
              const inCart = cart.find((line) => line.productId === product.id);
              return (
                <li key={product.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  {product.imageUrl ? <img src={product.imageUrl} alt="" className="border-ink-200 size-12 shrink-0 rounded border bg-white object-contain p-0.5" /> : null}
                  <div className="min-w-0 flex-1">
                    <p className="text-ink-900 truncate text-sm font-semibold">{productLabel(product, i18n.language)}</p>
                    <p className="text-ink-500 truncate text-xs">{[product.code, product.dosage, product.form, product.packaging].filter(Boolean).join(" · ")}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <span className="tabular text-ink-900 text-sm font-bold">{formatMoney(product.unitPrice, product.currency)}</span>
                      {Number(product.discountPercent) > 0 ? <Badge tone="success">{t("portal.catalogue.discount", { value: formatPercent(product.discountPercent) })}</Badge> : null}
                      <Badge tone={product.available ? "success" : "neutral"} dot>
                        {product.available ? t("portal.catalogue.available") : t("portal.catalogue.unavailable")}
                      </Badge>
                    </div>
                  </div>
                  {inCart ? (
                    <div className="flex items-center gap-1.5">
                      <IconButton variant="secondary" label={t("portal.cart.decrease")} icon={<Minus className="size-4" aria-hidden />} onClick={() => setQuantity(product.id, inCart.quantity - 1)} />
                      <input
                        type="number"
                        min={1}
                        value={inCart.quantity}
                        onChange={(event) => setQuantity(product.id, Math.max(0, Number(event.target.value) || 0))}
                        aria-label={t("portal.cart.quantity")}
                        className="border-ink-200 bg-surface tabular h-9 w-16 rounded-lg border px-2 text-center text-sm"
                      />
                      <IconButton variant="secondary" label={t("portal.cart.increase")} icon={<Plus className="size-4" aria-hidden />} onClick={() => setQuantity(product.id, inCart.quantity + 1)} />
                    </div>
                  ) : (
                    <Button size="sm" icon={<Plus className="size-4" aria-hidden />} onClick={() => add(product)}>
                      {t("portal.catalogue.add")}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
          {products.data ? (
            <Pagination page={products.data.meta.page} pageSize={products.data.meta.pageSize} total={products.data.meta.total} totalPages={products.data.meta.totalPages} onPageChange={setPage} />
          ) : null}
        </div>
      )}

      {cart.length > 0 ? (
        <SectionCard
          title={t("portal.cart.title", { count: cart.length })}
          actions={
            <Button variant="ghost" size="sm" icon={<Trash2 className="size-4" aria-hidden />} onClick={() => setCart([])}>
              {t("portal.cart.clear")}
            </Button>
          }
          bodyClassName="p-5"
          className="sticky bottom-20 sm:bottom-4"
        >
          <ul className="divide-ink-100 mb-4 divide-y">
            {cart.map((line) => (
              <li key={line.productId} className="flex items-center gap-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="text-ink-900 truncate text-sm font-medium">{productLabel(line, i18n.language)}</p>
                  <p className="text-ink-500 text-xs">
                    {line.quantity} × {formatMoney(line.unitPrice, line.currency)}
                  </p>
                </div>
                <span className="tabular text-ink-900 text-sm font-semibold">
                  {formatMoney(String(line.quantity * Number(line.unitPrice) * (1 - Number(line.discountPercent) / 100)), line.currency)}
                </span>
                <IconButton label={t("portal.cart.remove")} icon={<Trash2 className="size-4" aria-hidden />} onClick={() => setQuantity(line.productId, 0)} />
              </li>
            ))}
          </ul>

          <div className="grid gap-4 sm:grid-cols-2">
            <Input label={t("portal.cart.reference")} value={reference} onChange={(event) => setReference(event.target.value)} maxLength={80} hint={t("portal.cart.referenceHint")} />
            <Textarea label={t("portal.cart.notes")} value={notes} onChange={(event) => setNotes(event.target.value)} rows={2} maxLength={2000} />
          </div>

          {error ? <div className="mt-3"><ErrorNotice message={error} /></div> : null}

          <div className="border-ink-100 mt-4 flex flex-wrap items-center justify-between gap-3 border-t pt-4">
            <p className="text-ink-500 text-xs">
              {t("portal.cart.estimate")} <span className="tabular text-ink-900 text-base font-bold">{formatMoney(String(estimate), currency)}</span>
              <span className="block">{t("portal.cart.estimateHint")}</span>
            </p>
            <Button icon={<ShoppingBasket className="size-4" aria-hidden />} loading={submit.isPending} onClick={() => { setError(null); submit.mutate(); }}>
              {t("portal.cart.send")}
            </Button>
          </div>
        </SectionCard>
      ) : null}
    </div>
  );
}
