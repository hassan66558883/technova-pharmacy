import { zodResolver } from "@hookform/resolvers/zod";
import { moneySchema, percentSchema, PRODUCT_TYPES, quantitySchema, STORAGE_CONDITIONS, temperatureSchema } from "@technova/shared";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { z } from "zod";
import { Button } from "@/components/ui/Button";
import { FormSection, TableSkeleton } from "@/components/ui/Cards";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/Field";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { api, apiUpload } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { FormAlert, localName, nullable, useCatalogueReferences, type ProductRow } from "./shared";
import { currencyLabel } from "@/utils/format";

/**
 * Le formulaire produit d'une officine : DCI et principe actif, ordonnance
 * obligatoire, catégorie et sous-catégorie, remise maximale au comptoir,
 * conservation. Les nombres restent des chaînes de bout en bout ; les champs
 * vides deviennent `null` (facultatif) ou la valeur par défaut à l'envoi.
 */

const optional = z.string().trim().max(4000);
const money = moneySchema.or(z.literal(""));
const quantity = quantitySchema.or(z.literal(""));
const temperature = temperatureSchema.or(z.literal(""));

const formSchema = z
  .object({
    name: z.string().trim().min(2).max(200),
    genericName: optional,
    activeIngredient: optional,
    internalCode: optional,
    barcode: optional,
    alternateBarcodes: optional,
    brandId: optional,
    categoryId: optional,
    subcategoryId: optional,
    manufacturerId: optional,
    unitId: optional,
    taxRateId: optional,
    productType: z.enum(PRODUCT_TYPES),
    requiresPrescription: z.boolean(),
    form: optional,
    dosage: optional,
    packaging: optional,
    packSize: quantity,
    purchasePrice: money,
    salePrice: money,
    maxDiscountPercent: percentSchema.or(z.literal("")),
    minStock: quantity,
    maxStock: quantity,
    reorderPoint: quantity,
    registrationNumber: optional,
    storageCondition: z.enum(STORAGE_CONDITIONS),
    storageTempMin: temperature,
    storageTempMax: temperature,
    storageNotes: optional,
    requiresBatch: z.boolean(),
    isControlled: z.boolean(),
    description: optional,
  })
  .refine((v) => v.productType !== "RX_MEDICINE" || v.requiresPrescription, { message: "rx", path: ["requiresPrescription"] });
type FormValues = z.infer<typeof formSchema>;

const EMPTY: FormValues = {
  name: "", genericName: "", activeIngredient: "", internalCode: "", barcode: "", alternateBarcodes: "",
  brandId: "", categoryId: "", subcategoryId: "", manufacturerId: "", unitId: "", taxRateId: "",
  productType: "OTC_MEDICINE", requiresPrescription: false, form: "", dosage: "", packaging: "", packSize: "1",
  purchasePrice: "0", salePrice: "0", maxDiscountPercent: "0", minStock: "0", maxStock: "0", reorderPoint: "0",
  registrationNumber: "", storageCondition: "AMBIENT", storageTempMin: "", storageTempMax: "", storageNotes: "",
  requiresBatch: true, isControlled: false, description: "",
};

function fromProduct(p: ProductRow): FormValues {
  return {
    name: p.name, genericName: p.genericName ?? "", activeIngredient: p.activeIngredient ?? "", internalCode: p.internalCode ?? "", barcode: p.barcode ?? "",
    alternateBarcodes: p.alternateBarcodes.join(", "), brandId: p.brandId ?? "", categoryId: p.categoryId ?? "", subcategoryId: p.subcategoryId ?? "",
    manufacturerId: p.manufacturerId ?? "", unitId: p.unitId ?? "", taxRateId: p.taxRateId ?? "", productType: p.productType as FormValues["productType"],
    requiresPrescription: p.requiresPrescription, form: p.form ?? "", dosage: p.dosage ?? "", packaging: p.packaging ?? "", packSize: p.packSize,
    purchasePrice: p.purchasePrice, salePrice: p.salePrice, maxDiscountPercent: p.maxDiscountPercent, minStock: p.minStock, maxStock: p.maxStock,
    reorderPoint: p.reorderPoint, registrationNumber: p.registrationNumber ?? "", storageCondition: p.storageCondition as FormValues["storageCondition"],
    storageTempMin: p.storageTempMin ?? "", storageTempMax: p.storageTempMax ?? "", storageNotes: p.storageNotes ?? "", requiresBatch: p.requiresBatch,
    isControlled: p.isControlled, description: p.description ?? "",
  };
}

function toBody(v: FormValues) {
  const orZero = (s: string) => (s.trim() === "" ? "0" : s.trim());
  return {
    name: v.name.trim(), genericName: nullable(v.genericName), activeIngredient: nullable(v.activeIngredient), internalCode: nullable(v.internalCode),
    barcode: nullable(v.barcode), alternateBarcodes: v.alternateBarcodes.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean),
    brandId: nullable(v.brandId), categoryId: nullable(v.categoryId), subcategoryId: nullable(v.subcategoryId), manufacturerId: nullable(v.manufacturerId),
    unitId: nullable(v.unitId), taxRateId: nullable(v.taxRateId), productType: v.productType, requiresPrescription: v.requiresPrescription,
    form: nullable(v.form), dosage: nullable(v.dosage), packaging: nullable(v.packaging), packSize: v.packSize.trim() === "" ? "1" : v.packSize.trim(),
    purchasePrice: orZero(v.purchasePrice), salePrice: orZero(v.salePrice), maxDiscountPercent: orZero(v.maxDiscountPercent),
    minStock: orZero(v.minStock), maxStock: orZero(v.maxStock), reorderPoint: orZero(v.reorderPoint), registrationNumber: nullable(v.registrationNumber),
    storageCondition: v.storageCondition, storageTempMin: nullable(v.storageTempMin), storageTempMax: nullable(v.storageTempMax), storageNotes: nullable(v.storageNotes),
    requiresBatch: v.requiresBatch, isControlled: v.isControlled, description: nullable(v.description),
  };
}

export function ProductFormPage() {
  const { t, i18n } = useTranslation();
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const toast = useToast();
  const { can, user } = useAuth();
  const refs = useCatalogueReferences();
  const [formError, setFormError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const isEdit = Boolean(id);
  const currency = user?.tenantCurrency ?? "XAF";

  const product = useQuery({ queryKey: ["products", id], queryFn: () => api<ProductRow>(`/produits/${id}`), enabled: isEdit });

  const form = useForm<FormValues>({ resolver: zodResolver(formSchema), defaultValues: EMPTY });
  useEffect(() => {
    if (product.data) form.reset(fromProduct(product.data));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product.data]);

  // Un médicament sur ordonnance exige l'ordonnance : la case suit le type.
  const productType = form.watch("productType");
  const categoryId = form.watch("categoryId");
  useEffect(() => {
    if (productType === "RX_MEDICINE") form.setValue("requiresPrescription", true);
  }, [productType, form]);
  const topCategories = refs.categories.filter((c) => !c.parentId);
  const subcategories = refs.categories.filter((c) => c.parentId && c.parentId === categoryId);

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      const body = toBody(values);
      const saved = isEdit ? await api<ProductRow>(`/produits/${id}`, { method: "PATCH", body }) : await api<ProductRow>("/produits", { method: "POST", body });
      toast.success(isEdit ? t("catalogue.products.updated") : t("catalogue.products.created", { code: saved.code }));
      navigate(`/produits/${saved.id}`, { replace: true });
    } catch (error) {
      setFormError(apiErrorMessage(error, t));
    }
  });

  const uploadImage = async (file: File) => {
    if (!id) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      await apiUpload<ProductRow>(`/produits/${id}/image`, fd);
      toast.success(t("catalogue.products.imageSaved"));
      void product.refetch();
    } catch (error) {
      toast.error(apiErrorMessage(error, t));
    } finally {
      setUploading(false);
    }
  };

  const errors = form.formState.errors as Record<string, { message?: string } | undefined>;
  const numberError = (key: string) => (errors[key] ? t("catalogue.products.invalidNumber") : undefined);
  const title = isEdit ? t("catalogue.products.edit") : t("catalogue.products.new");

  if (isEdit && product.isLoading) {
    return (
      <>
        <PageHeader title={title} />
        <TableSkeleton rows={6} columns={2} />
      </>
    );
  }
  if (isEdit && product.isError) {
    return (
      <>
        <PageHeader title={title} />
        <div className="card">
          <EmptyState title={apiErrorMessage(product.error, t)} action={<Button variant="secondary" onClick={() => navigate("/produits")}>{t("catalogue.products.backToList")}</Button>} />
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={title}
        subtitle={product.data ? `${product.data.code} — ${product.data.name}` : t("catalogue.products.newHint")}
        trail={product.data?.code}
        actions={
          <Button variant="secondary" icon={<ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />} onClick={() => navigate(isEdit ? `/produits/${id}` : "/produits")}>
            {t("common.back")}
          </Button>
        }
      />

      <form onSubmit={onSubmit} className="flex flex-col gap-5" noValidate>
        <FormAlert message={formError} />

        <FormSection title={t("catalogue.products.sections.identification")} columns={3}>
          <Input label={t("catalogue.products.name")} required error={errors.name ? t("common.required") : undefined} wrapperClassName="sm:col-span-2" {...form.register("name")} />
          <Input label={t("catalogue.products.internalCode")} {...form.register("internalCode")} />
          <Input label={t("catalogue.products.genericName")} hint={t("catalogue.products.genericNameHint")} {...form.register("genericName")} />
          <Input label={t("catalogue.products.activeIngredient")} {...form.register("activeIngredient")} />
          <Input label={t("catalogue.products.barcode")} inputMode="numeric" error={errors.barcode?.message} {...form.register("barcode")} />
          <Input label={t("catalogue.products.alternateBarcodes")} hint={t("catalogue.products.alternateBarcodesHint")} wrapperClassName="sm:col-span-3" {...form.register("alternateBarcodes")} />
        </FormSection>

        <FormSection title={t("catalogue.products.sections.classification")} columns={3}>
          <Select label={t("catalogue.products.type")} required {...form.register("productType")}>
            {PRODUCT_TYPES.map((type) => (
              <option key={type} value={type}>
                {t(`catalogue.types.${type}`)}
              </option>
            ))}
          </Select>
          <Select label={t("catalogue.products.category")} {...form.register("categoryId", { onChange: () => form.setValue("subcategoryId", "") })}>
            <option value="">—</option>
            {topCategories.map((c) => (
              <option key={c.id} value={c.id}>
                {localName(c, i18n.language)}
              </option>
            ))}
          </Select>
          <Select label={t("catalogue.products.subcategory")} disabled={subcategories.length === 0} {...form.register("subcategoryId")}>
            <option value="">—</option>
            {subcategories.map((c) => (
              <option key={c.id} value={c.id}>
                {localName(c, i18n.language)}
              </option>
            ))}
          </Select>
          <Select label={t("catalogue.products.brand")} {...form.register("brandId")}>
            <option value="">—</option>
            {refs.brands.map((b) => (
              <option key={b.id} value={b.id}>
                {localName(b, i18n.language)}
              </option>
            ))}
          </Select>
          <Select label={t("catalogue.products.manufacturer")} {...form.register("manufacturerId")}>
            <option value="">—</option>
            {refs.manufacturers.map((m) => (
              <option key={m.id} value={m.id}>
                {localName(m, i18n.language)}
              </option>
            ))}
          </Select>
          <Input label={t("catalogue.products.form")} placeholder={t("catalogue.products.formPlaceholder")} {...form.register("form")} />
          <Input label={t("catalogue.products.dosage")} placeholder={t("catalogue.products.dosagePlaceholder")} {...form.register("dosage")} />
          <Select label={t("catalogue.products.unit")} {...form.register("unitId")}>
            <option value="">—</option>
            {refs.units.map((u) => (
              <option key={u.id} value={u.id}>
                {localName(u, i18n.language)}
                {u.symbol ? ` (${u.symbol})` : ""}
              </option>
            ))}
          </Select>
          <Input label={t("catalogue.products.packaging")} placeholder={t("catalogue.products.packagingPlaceholder")} {...form.register("packaging")} />
          <Input label={t("catalogue.products.packSize")} inputMode="decimal" hint={t("catalogue.products.packSizeHint")} error={numberError("packSize")} {...form.register("packSize")} />
          <Checkbox
            label={t("catalogue.products.requiresPrescription")}
            description={productType === "RX_MEDICINE" ? t("catalogue.products.rxAlwaysPrescription") : t("catalogue.products.requiresPrescriptionHint")}
            disabled={productType === "RX_MEDICINE"}
            {...form.register("requiresPrescription")}
          />
          <Checkbox label={t("catalogue.products.isControlled")} description={t("catalogue.products.isControlledHint")} {...form.register("isControlled")} />
        </FormSection>

        <FormSection title={t("catalogue.products.sections.pricing")} columns={3} description={t("catalogue.products.priceHint", { currency: currencyLabel(currency) })}>
          <Input label={t("catalogue.products.purchasePrice")} inputMode="decimal" error={numberError("purchasePrice")} {...form.register("purchasePrice")} />
          <Input label={t("catalogue.products.salePrice")} inputMode="decimal" error={numberError("salePrice")} {...form.register("salePrice")} />
          <Input label={t("catalogue.products.maxDiscount")} hint={t("catalogue.products.maxDiscountHint")} inputMode="decimal" error={numberError("maxDiscountPercent")} {...form.register("maxDiscountPercent")} />
          <Select label={t("catalogue.products.taxRate")} {...form.register("taxRateId")}>
            <option value="">{t("catalogue.products.defaultTaxRate")}</option>
            {refs.taxRates.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name} ({r.ratePercent} %)
              </option>
            ))}
          </Select>
        </FormSection>

        <FormSection title={t("catalogue.products.sections.stock")} columns={3}>
          <Input label={t("catalogue.products.minStock")} inputMode="decimal" error={numberError("minStock")} {...form.register("minStock")} />
          <Input label={t("catalogue.products.maxStock")} inputMode="decimal" error={numberError("maxStock")} {...form.register("maxStock")} />
          <Input label={t("catalogue.products.reorderPoint")} inputMode="decimal" hint={t("catalogue.products.reorderPointHint")} error={numberError("reorderPoint")} {...form.register("reorderPoint")} />
          <Checkbox label={t("catalogue.products.requiresBatch")} description={t("catalogue.products.requiresBatchHint")} {...form.register("requiresBatch")} />
        </FormSection>

        <FormSection title={t("catalogue.products.sections.storage")} columns={3}>
          <Input label={t("catalogue.products.registrationNumber")} {...form.register("registrationNumber")} />
          <Select label={t("catalogue.products.storageCondition")} {...form.register("storageCondition")}>
            {STORAGE_CONDITIONS.map((s) => (
              <option key={s} value={s}>
                {t(`catalogue.storageConditions.${s}`)}
              </option>
            ))}
          </Select>
          <Input label={t("catalogue.products.storageTempMin")} inputMode="decimal" error={numberError("storageTempMin")} {...form.register("storageTempMin")} />
          <Input label={t("catalogue.products.storageTempMax")} inputMode="decimal" error={numberError("storageTempMax")} {...form.register("storageTempMax")} />
          <Input label={t("catalogue.products.storageNotes")} placeholder={t("catalogue.products.storageNotesPlaceholder")} wrapperClassName="sm:col-span-3" {...form.register("storageNotes")} />
        </FormSection>

        <FormSection title={t("catalogue.products.sections.description")} columns={1}>
          <Textarea label={t("catalogue.products.description")} rows={4} {...form.register("description")} />
          {isEdit && can("products.update") ? (
            <div className="flex flex-wrap items-center gap-4">
              {product.data?.imageUrl ? <img src={product.data.imageUrl} alt="" className="border-ink-200 h-24 w-24 rounded-lg border bg-white object-contain p-1" /> : null}
              <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => e.target.files?.[0] && void uploadImage(e.target.files[0])} />
              <Button variant="secondary" size="sm" icon={<Upload className="size-4" aria-hidden />} loading={uploading} onClick={() => fileRef.current?.click()}>
                {t("catalogue.products.uploadImage")}
              </Button>
              <span className="text-ink-500 text-xs">{t("catalogue.products.imageHint")}</span>
            </div>
          ) : !isEdit ? (
            <p className="text-ink-500 text-xs">{t("catalogue.products.imageAfterCreate")}</p>
          ) : null}
        </FormSection>

        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => navigate(isEdit ? `/produits/${id}` : "/produits")}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" loading={form.formState.isSubmitting}>
            {t("common.save")}
          </Button>
        </div>
      </form>
    </>
  );
}
