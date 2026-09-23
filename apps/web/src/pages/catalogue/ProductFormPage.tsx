import { zodResolver } from "@hookform/resolvers/zod";
import { moneySchema, percentSchema, PRODUCT_REGULATORY_STATUSES, PRODUCT_TYPES, quantitySchema, STORAGE_CONDITIONS, temperatureSchema } from "@medpharma/shared";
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

/**
 * Le formulaire produit. Les nombres restent des chaînes de bout en bout ;
 * les champs vides deviennent `null` (facultatif) ou la valeur par défaut
 * (montants, seuils) au moment de l'envoi.
 */

const optional = z.string().trim().max(4000);
const money = moneySchema.or(z.literal(""));
const quantity = quantitySchema.or(z.literal(""));
const temperature = temperatureSchema.or(z.literal(""));

const formSchema = z.object({
  name: z.string().trim().min(2).max(200),
  nameAr: optional,
  genericName: optional,
  sku: optional,
  internalCode: optional,
  barcode: optional,
  alternateBarcodes: optional,
  brandId: optional,
  categoryId: optional,
  manufacturerId: optional,
  unitId: optional,
  taxRateId: optional,
  countryOfOrigin: optional,
  productType: z.enum(PRODUCT_TYPES),
  form: optional,
  dosage: optional,
  packaging: optional,
  packSize: quantity,
  purchasePrice: money,
  salePrice: money,
  discountPercent: percentSchema.or(z.literal("")),
  minStock: quantity,
  maxStock: quantity,
  reorderPoint: quantity,
  registrationNumber: optional,
  regulatoryStatus: z.enum(PRODUCT_REGULATORY_STATUSES),
  storageCondition: z.enum(STORAGE_CONDITIONS),
  storageTempMin: temperature,
  storageTempMax: temperature,
  requiresBatch: z.boolean(),
  requiresSerial: z.boolean(),
  isControlled: z.boolean(),
  description: optional,
});
type FormValues = z.infer<typeof formSchema>;

const EMPTY: FormValues = {
  name: "",
  nameAr: "",
  genericName: "",
  sku: "",
  internalCode: "",
  barcode: "",
  alternateBarcodes: "",
  brandId: "",
  categoryId: "",
  manufacturerId: "",
  unitId: "",
  taxRateId: "",
  countryOfOrigin: "",
  productType: "MEDICINE",
  form: "",
  dosage: "",
  packaging: "",
  packSize: "1",
  purchasePrice: "0",
  salePrice: "0",
  discountPercent: "0",
  minStock: "0",
  maxStock: "0",
  reorderPoint: "0",
  registrationNumber: "",
  regulatoryStatus: "NOT_REQUIRED",
  storageCondition: "AMBIENT",
  storageTempMin: "",
  storageTempMax: "",
  requiresBatch: true,
  requiresSerial: false,
  isControlled: false,
  description: "",
};

function fromProduct(p: ProductRow): FormValues {
  return {
    name: p.name,
    nameAr: p.nameAr ?? "",
    genericName: p.genericName ?? "",
    sku: p.sku ?? "",
    internalCode: p.internalCode ?? "",
    barcode: p.barcode ?? "",
    alternateBarcodes: p.alternateBarcodes.join(", "),
    brandId: p.brandId ?? "",
    categoryId: p.categoryId ?? "",
    manufacturerId: p.manufacturerId ?? "",
    unitId: p.unitId ?? "",
    taxRateId: p.taxRateId ?? "",
    countryOfOrigin: p.countryOfOrigin ?? "",
    productType: p.productType as FormValues["productType"],
    form: p.form ?? "",
    dosage: p.dosage ?? "",
    packaging: p.packaging ?? "",
    packSize: p.packSize,
    purchasePrice: p.purchasePrice,
    salePrice: p.salePrice,
    discountPercent: p.discountPercent,
    minStock: p.minStock,
    maxStock: p.maxStock,
    reorderPoint: p.reorderPoint,
    registrationNumber: p.registrationNumber ?? "",
    regulatoryStatus: p.regulatoryStatus as FormValues["regulatoryStatus"],
    storageCondition: p.storageCondition as FormValues["storageCondition"],
    storageTempMin: p.storageTempMin ?? "",
    storageTempMax: p.storageTempMax ?? "",
    requiresBatch: p.requiresBatch,
    requiresSerial: p.requiresSerial,
    isControlled: p.isControlled,
    description: p.description ?? "",
  };
}

function toBody(v: FormValues) {
  const orZero = (s: string) => (s.trim() === "" ? "0" : s.trim());
  return {
    name: v.name.trim(),
    nameAr: nullable(v.nameAr),
    genericName: nullable(v.genericName),
    sku: nullable(v.sku),
    internalCode: nullable(v.internalCode),
    barcode: nullable(v.barcode),
    alternateBarcodes: v.alternateBarcodes
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter(Boolean),
    brandId: nullable(v.brandId),
    categoryId: nullable(v.categoryId),
    manufacturerId: nullable(v.manufacturerId),
    unitId: nullable(v.unitId),
    taxRateId: nullable(v.taxRateId),
    countryOfOrigin: nullable(v.countryOfOrigin),
    productType: v.productType,
    form: nullable(v.form),
    dosage: nullable(v.dosage),
    packaging: nullable(v.packaging),
    packSize: v.packSize.trim() === "" ? "1" : v.packSize.trim(),
    purchasePrice: orZero(v.purchasePrice),
    salePrice: orZero(v.salePrice),
    discountPercent: orZero(v.discountPercent),
    minStock: orZero(v.minStock),
    maxStock: orZero(v.maxStock),
    reorderPoint: orZero(v.reorderPoint),
    registrationNumber: nullable(v.registrationNumber),
    regulatoryStatus: v.regulatoryStatus,
    storageCondition: v.storageCondition,
    storageTempMin: nullable(v.storageTempMin),
    storageTempMax: nullable(v.storageTempMax),
    requiresBatch: v.requiresBatch,
    requiresSerial: v.requiresSerial,
    isControlled: v.isControlled,
    description: nullable(v.description),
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
  const currency = user?.companyCurrency ?? "XAF";

  const product = useQuery({ queryKey: ["products", id], queryFn: () => api<ProductRow>(`/produits/${id}`), enabled: isEdit });

  const form = useForm<FormValues>({ resolver: zodResolver(formSchema), defaultValues: EMPTY });
  useEffect(() => {
    if (product.data) form.reset(fromProduct(product.data));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product.data]);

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
          <Input label={t("catalogue.products.nameAr")} dir="rtl" {...form.register("nameAr")} />
          <Input label={t("catalogue.products.genericName")} hint={t("catalogue.products.genericNameHint")} {...form.register("genericName")} />
          <Input label={t("catalogue.products.barcode")} inputMode="numeric" error={errors.barcode?.message} {...form.register("barcode")} />
          <Input label={t("catalogue.products.alternateBarcodes")} hint={t("catalogue.products.alternateBarcodesHint")} {...form.register("alternateBarcodes")} />
          <Input label={t("catalogue.products.sku")} {...form.register("sku")} />
          <Input label={t("catalogue.products.internalCode")} {...form.register("internalCode")} />
          <Input label={t("catalogue.products.countryOfOrigin")} {...form.register("countryOfOrigin")} />
        </FormSection>

        <FormSection title={t("catalogue.products.sections.classification")} columns={3}>
          <Select label={t("catalogue.products.type")} required {...form.register("productType")}>
            {PRODUCT_TYPES.map((type) => (
              <option key={type} value={type}>
                {t(`catalogue.types.${type}`)}
              </option>
            ))}
          </Select>
          <Select label={t("catalogue.products.category")} {...form.register("categoryId")}>
            <option value="">—</option>
            {refs.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.parent ? `${c.parent.name} › ` : ""}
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
        </FormSection>

        <FormSection title={t("catalogue.products.sections.pricing")} columns={3} description={t("catalogue.products.priceHint", { currency })}>
          <Input label={t("catalogue.products.purchasePrice")} inputMode="decimal" error={numberError("purchasePrice")} {...form.register("purchasePrice")} />
          <Input label={t("catalogue.products.salePrice")} inputMode="decimal" error={numberError("salePrice")} {...form.register("salePrice")} />
          <Input label={t("catalogue.products.discount")} inputMode="decimal" error={numberError("discountPercent")} {...form.register("discountPercent")} />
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
          <Checkbox label={t("catalogue.products.requiresSerial")} description={t("catalogue.products.requiresSerialHint")} {...form.register("requiresSerial")} />
          <Checkbox label={t("catalogue.products.isControlled")} description={t("catalogue.products.isControlledHint")} {...form.register("isControlled")} />
        </FormSection>

        <FormSection title={t("catalogue.products.sections.regulatory")} columns={3}>
          <Input label={t("catalogue.products.registrationNumber")} {...form.register("registrationNumber")} />
          <Select label={t("catalogue.products.regulatoryStatus")} {...form.register("regulatoryStatus")}>
            {PRODUCT_REGULATORY_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`status.${s}`)}
              </option>
            ))}
          </Select>
          <Select label={t("catalogue.products.storageCondition")} {...form.register("storageCondition")}>
            {STORAGE_CONDITIONS.map((s) => (
              <option key={s} value={s}>
                {t(`catalogue.storageConditions.${s}`)}
              </option>
            ))}
          </Select>
          <Input label={t("catalogue.products.storageTempMin")} inputMode="decimal" error={numberError("storageTempMin")} {...form.register("storageTempMin")} />
          <Input label={t("catalogue.products.storageTempMax")} inputMode="decimal" error={numberError("storageTempMax")} {...form.register("storageTempMax")} />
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
