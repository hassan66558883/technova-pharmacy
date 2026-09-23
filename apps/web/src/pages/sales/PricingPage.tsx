import { CUSTOMER_TYPES, PROMOTION_DISCOUNT_TYPES } from "@medpharma/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ProductPicker, type ProductOption } from "@/components/pickers/ProductPicker";
import { StatusBadge } from "@/components/ui/Badge";
import { Button, IconButton } from "@/components/ui/Button";
import { TableSkeleton } from "@/components/ui/Cards";
import { Input, Select } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { PageHeader, PageTabs, TabPanel } from "@/components/ui/PageHeader";
import { ErrorNotice } from "@/components/ui/Spinner";
import { EmptyState, Pagination, TableShell, Td, Th, Toolbar, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { useListQuery } from "@/hooks/useListQuery";
import { api, apiList } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatMoney, formatQuantity } from "@/utils/format";
import { SearchBox, useCurrency } from "./shared";
import type { PriceListRow, PromotionRow } from "./types";

type Tab = "priceLists" | "promotions";

/** Tarification : listes de prix à paliers et promotions. */
export function PricingPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const list = useListQuery();
  const tab = (list.filters.tab as Tab | undefined) ?? "priceLists";
  const [editing, setEditing] = useState<PriceListRow | "new" | null>(null);
  const [promo, setPromo] = useState<PromotionRow | "new" | null>(null);
  const currency = useCurrency();

  const priceLists = useQuery({
    queryKey: ["sales", "price-lists", list.page, list.q],
    queryFn: () => apiList<PriceListRow>("/ventes/tarifs", { query: { page: list.page, pageSize: list.pageSize, q: list.q } }),
    enabled: tab === "priceLists",
  });
  const promotions = useQuery({
    queryKey: ["sales", "promotions", list.page, list.q],
    queryFn: () => apiList<PromotionRow>("/ventes/promotions", { query: { page: list.page, pageSize: list.pageSize, q: list.q } }),
    enabled: tab === "promotions",
  });
  const canEdit = can("sales_orders.update");

  return (
    <>
      <PageHeader
        title={t("sales.pricing.title")}
        subtitle={t("sales.pricing.subtitle")}
        actions={canEdit ? <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => (tab === "priceLists" ? setEditing("new") : setPromo("new"))}>{tab === "priceLists" ? t("sales.pricing.newPriceList") : t("sales.pricing.newPromotion")}</Button> : null}
      />
      <PageTabs value={tab} onChange={(next) => list.update({ tab: next === "priceLists" ? null : next })} label={t("sales.pricing.title")} options={[{ value: "priceLists", label: t("sales.pricing.priceLists") }, { value: "promotions", label: t("sales.pricing.promotions") }]} />
      <TabPanel>
        <Toolbar>
          <SearchBox value={list.search} onChange={list.setSearch} placeholder={t("sales.pricing.searchPlaceholder")} />
        </Toolbar>
        {tab === "priceLists" ? (
          priceLists.isLoading ? (
            <TableSkeleton columns={5} />
          ) : (priceLists.data?.data ?? []).length === 0 ? (
            <EmptyState title={t("sales.pricing.noPriceLists")} description={t("sales.pricing.noPriceListsHint")} />
          ) : (
            <TableShell>
              <thead>
                <tr>
                  <Th>{t("common.code")}</Th>
                  <Th>{t("common.name")}</Th>
                  <Th align="end">{t("sales.pricing.tiers")}</Th>
                  <Th align="end">{t("sales.pricing.customers")}</Th>
                  <Th>{t("common.status")}</Th>
                  <Th>{t("common.actions")}</Th>
                </tr>
              </thead>
              <tbody>
                {(priceLists.data?.data ?? []).map((row) => (
                  <Tr key={row.id}>
                    <Td className="text-ink-900 font-semibold">{row.code}</Td>
                    <Td>{row.name}</Td>
                    <Td align="end" className="tabular">{row.items.length}</Td>
                    <Td align="end" className="tabular">{row.customerCount}</Td>
                    <Td><StatusBadge status={row.status} /></Td>
                    <Td>{canEdit ? <IconButton label={t("common.edit")} icon={<Pencil className="size-4" aria-hidden />} onClick={() => setEditing(row)} /> : null}</Td>
                  </Tr>
                ))}
              </tbody>
            </TableShell>
          )
        ) : promotions.isLoading ? (
          <TableSkeleton columns={6} />
        ) : (promotions.data?.data ?? []).length === 0 ? (
          <EmptyState title={t("sales.pricing.noPromotions")} description={t("sales.pricing.noPromotionsHint")} />
        ) : (
          <TableShell minWidth="52rem">
            <thead>
              <tr>
                <Th>{t("common.code")}</Th>
                <Th>{t("common.name")}</Th>
                <Th>{t("sales.pricing.scope")}</Th>
                <Th align="end">{t("sales.pricing.discountValue")}</Th>
                <Th>{t("sales.pricing.period")}</Th>
                <Th>{t("common.status")}</Th>
                <Th>{t("common.actions")}</Th>
              </tr>
            </thead>
            <tbody>
              {(promotions.data?.data ?? []).map((row) => (
                <Tr key={row.id}>
                  <Td className="text-ink-900 font-semibold">{row.code}</Td>
                  <Td>{row.name}</Td>
                  <Td className="text-xs">{[row.product?.name, row.category?.name, row.customerType ? t(`customers.types.${row.customerType}`) : null].filter(Boolean).join(" · ") || t("sales.pricing.allProducts")}</Td>
                  <Td align="end" className="tabular">{row.discountType === "PERCENT" ? `${row.value} %` : formatMoney(row.value, currency)}{Number(row.minQuantity) > 0 ? ` (≥ ${formatQuantity(row.minQuantity)})` : ""}</Td>
                  <Td className="tabular text-xs">{formatDate(row.startsAt)} → {formatDate(row.endsAt)}</Td>
                  <Td><StatusBadge status={row.status} /></Td>
                  <Td>{canEdit ? <IconButton label={t("common.edit")} icon={<Pencil className="size-4" aria-hidden />} onClick={() => setPromo(row)} /> : null}</Td>
                </Tr>
              ))}
            </tbody>
          </TableShell>
        )}
        {tab === "priceLists" && priceLists.data ? <Pagination {...priceLists.data.meta} onPageChange={list.setPage} /> : null}
        {tab === "promotions" && promotions.data ? <Pagination {...promotions.data.meta} onPageChange={list.setPage} /> : null}
      </TabPanel>
      {editing ? <PriceListModal row={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}
      {promo ? <PromotionModal row={promo === "new" ? null : promo} onClose={() => setPromo(null)} /> : null}
    </>
  );
}

interface TierLine { key: number; product: ProductOption | null; productId: string; productLabel: string; unitPrice: string; minQuantity: string }
let tierKey = 1;

function PriceListModal({ row, onClose }: { row: PriceListRow | null; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [code, setCode] = useState(row?.code ?? "");
  const [name, setName] = useState(row?.name ?? "");
  const [status, setStatus] = useState(row?.status ?? "ACTIVE");
  const [tiers, setTiers] = useState<TierLine[]>(row ? row.items.map((i) => ({ key: tierKey++, product: null, productId: i.productId, productLabel: `${i.productCode} — ${i.productName}`, unitPrice: i.unitPrice, minQuantity: i.minQuantity })) : []);
  const [error, setError] = useState<string | null>(null);
  const update = (key: number, patch: Partial<TierLine>) => setTiers((c) => c.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const save = useMutation({
    mutationFn: (body: unknown) => (row ? api<PriceListRow>(`/ventes/tarifs/${row.id}`, { method: "PATCH", body }) : api<PriceListRow>("/ventes/tarifs", { method: "POST", body })),
    onSuccess: () => {
      toast.success(t("sales.pricing.priceListSaved"));
      void queryClient.invalidateQueries({ queryKey: ["sales", "price-lists"] });
      onClose();
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const valid = code.trim() && name.trim().length >= 2 && tiers.every((l) => (l.product || l.productId) && l.unitPrice.trim() !== "");
  return (
    <Modal
      open
      title={row ? t("sales.pricing.editPriceList") : t("sales.pricing.newPriceList")}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button loading={save.isPending} disabled={!valid} onClick={() => { setError(null); save.mutate({ code: code.trim(), name: name.trim(), status, items: tiers.map((l) => ({ productId: l.product?.id ?? l.productId, unitPrice: Number(l.unitPrice).toFixed(2), minQuantity: l.minQuantity || "0" })) }); }}>{t("common.save")}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <Input label={t("common.code")} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} required />
          <Input label={t("common.name")} value={name} onChange={(e) => setName(e.target.value)} required />
          <Select label={t("common.status")} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="ACTIVE">{t("status.ACTIVE")}</option>
            <option value="INACTIVE">{t("status.INACTIVE")}</option>
          </Select>
        </div>
        <p className="text-ink-500 text-xs">{t("sales.pricing.tiersHint")}</p>
        {tiers.map((line, index) => (
          <div key={line.key} className="border-ink-200/70 grid gap-3 rounded-xl border p-3 sm:grid-cols-[1fr_8rem_8rem_auto]">
            {line.productId && !line.product ? <Input label={`${t("sales.lines.product")} ${index + 1}`} value={line.productLabel} readOnly /> : <ProductPicker label={`${t("sales.lines.product")} ${index + 1}`} value={line.product} onChange={(product) => update(line.key, { product, unitPrice: line.unitPrice || product?.salePrice || "" })} required />}
            <Input type="number" inputMode="decimal" min="0" step="0.01" label={t("sales.lines.unitPrice")} value={line.unitPrice} onChange={(e) => update(line.key, { unitPrice: e.target.value })} required />
            <Input type="number" inputMode="decimal" min="0" step="0.001" label={t("sales.pricing.minQuantity")} value={line.minQuantity} onChange={(e) => update(line.key, { minQuantity: e.target.value })} />
            <div className="flex items-end pb-0.5"><IconButton label={t("common.delete")} icon={<Trash2 className="size-4" aria-hidden />} onClick={() => setTiers((c) => c.filter((l) => l.key !== line.key))} /></div>
          </div>
        ))}
        <div><Button variant="secondary" size="sm" icon={<Plus className="size-4" aria-hidden />} onClick={() => setTiers((c) => [...c, { key: tierKey++, product: null, productId: "", productLabel: "", unitPrice: "", minQuantity: "0" }])}>{t("sales.pricing.addTier")}</Button></div>
        {error ? <ErrorNotice message={error} /> : null}
      </div>
    </Modal>
  );
}

function PromotionModal({ row, onClose }: { row: PromotionRow | null; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ code: row?.code ?? "", name: row?.name ?? "", discountType: row?.discountType ?? "PERCENT", value: row?.value ?? "", customerType: row?.customerType ?? "", minQuantity: row?.minQuantity ?? "0", startsAt: row?.startsAt ?? "", endsAt: row?.endsAt ?? "", status: row?.status ?? "ACTIVE" });
  const [product, setProduct] = useState<ProductOption | null>(row?.product ? { id: row.product.id, code: row.product.code, name: row.product.name } : null);
  const [error, setError] = useState<string | null>(null);
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm((c) => ({ ...c, [key]: e.target.value }));

  const save = useMutation({
    mutationFn: (body: unknown) => (row ? api<PromotionRow>(`/ventes/promotions/${row.id}`, { method: "PATCH", body }) : api<PromotionRow>("/ventes/promotions", { method: "POST", body })),
    onSuccess: () => {
      toast.success(t("sales.pricing.promotionSaved"));
      void queryClient.invalidateQueries({ queryKey: ["sales", "promotions"] });
      onClose();
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const valid = form.code.trim() && form.name.trim().length >= 2 && form.value.trim() && form.startsAt && form.endsAt;
  return (
    <Modal
      open
      title={row ? t("sales.pricing.editPromotion") : t("sales.pricing.newPromotion")}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button loading={save.isPending} disabled={!valid} onClick={() => { setError(null); const body = { ...form, code: form.code.trim(), value: Number(form.value).toFixed(2), customerType: form.customerType || null, productId: product?.id ?? null, categoryId: row?.category?.id ?? null, minQuantity: form.minQuantity || "0" }; save.mutate(row ? { ...body, code: undefined } : body); }}>{t("common.save")}</Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Input label={t("common.code")} value={form.code} onChange={set("code")} required disabled={Boolean(row)} />
        <Input label={t("common.name")} value={form.name} onChange={set("name")} required />
        <Select label={t("sales.pricing.discountType")} value={form.discountType} onChange={set("discountType")}>
          {PROMOTION_DISCOUNT_TYPES.map((d) => (
            <option key={d} value={d}>{t(`sales.pricing.discountTypes.${d}`)}</option>
          ))}
        </Select>
        <Input type="number" inputMode="decimal" min="0" step="0.01" label={t("sales.pricing.discountValue")} value={form.value} onChange={set("value")} required />
        <ProductPicker label={t("sales.pricing.product")} value={product} onChange={setProduct} wrapperClassName="sm:col-span-2" />
        <Select label={t("sales.pricing.customerType")} value={form.customerType} onChange={set("customerType")}>
          <option value="">{t("sales.pricing.allCustomerTypes")}</option>
          {CUSTOMER_TYPES.map((c) => (
            <option key={c} value={c}>{t(`customers.types.${c}`)}</option>
          ))}
        </Select>
        <Input type="number" inputMode="decimal" min="0" step="0.001" label={t("sales.pricing.minQuantity")} value={form.minQuantity} onChange={set("minQuantity")} />
        <Input type="date" label={t("sales.pricing.startsAt")} value={form.startsAt} onChange={set("startsAt")} required />
        <Input type="date" label={t("sales.pricing.endsAt")} value={form.endsAt} onChange={set("endsAt")} required />
        <Select label={t("common.status")} value={form.status} onChange={set("status")}>
          <option value="ACTIVE">{t("status.ACTIVE")}</option>
          <option value="INACTIVE">{t("status.INACTIVE")}</option>
        </Select>
        {error ? <div className="sm:col-span-2"><ErrorNotice message={error} /></div> : null}
      </div>
    </Modal>
  );
}
