import { createSupplierSchema, CURRENCIES, SUPPLIER_STATUSES, updateSupplierSchema } from "@technova/shared";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useForm, type FieldPath } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { Button } from "@/components/ui/Button";
import { FormSection, TableSkeleton } from "@/components/ui/Cards";
import { Input, Select, Textarea } from "@/components/ui/Field";
import { PageHeader } from "@/components/ui/PageHeader";
import { useToast } from "@/contexts/ToastContext";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import type { SupplierDetail, SupplierRow } from "./types";
import { currencyLabel } from "@/utils/format";

/**
 * Le formulaire parle en chaînes (un champ vide vaut ""), l'API en valeurs
 * typées (un champ vide vaut null). La conversion se fait une fois, à l'envoi,
 * puis le schéma partagé valide exactement ce que l'API validera.
 */
interface FormValues {
  name: string;
  legalName: string;
  country: string;
  city: string;
  address: string;
  contactName: string;
  phone: string;
  email: string;
  website: string;
  taxNumber: string;
  registrationNumber: string;
  paymentTermDays: string;
  currency: string;
  bankName: string;
  bankAccount: string;
  bankIban: string;
  bankSwift: string;
  contractReference: string;
  contractStart: string;
  contractEnd: string;
  rating: string;
  notes: string;
  status: string;
}

const EMPTY: FormValues = {
  name: "", legalName: "", country: "", city: "", address: "", contactName: "", phone: "", email: "", website: "", taxNumber: "", registrationNumber: "",
  paymentTermDays: "30", currency: "XAF", bankName: "", bankAccount: "", bankIban: "", bankSwift: "", contractReference: "", contractStart: "", contractEnd: "",
  rating: "", notes: "", status: "ACTIVE",
};

function fromSupplier(s: SupplierRow): FormValues {
  const out = { ...EMPTY };
  for (const key of Object.keys(EMPTY) as Array<keyof FormValues>) {
    const value = s[key as keyof SupplierRow];
    out[key] = value === null || value === undefined ? "" : String(value);
  }
  return out;
}

function toPayload(values: FormValues, mode: "create" | "edit"): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    if (mode === "edit" && key === "status") continue;
    out[key] = value.trim() === "" ? null : value.trim();
  }
  // Les champs à défaut (délai, devise, statut) ne prennent pas null.
  if (out.paymentTermDays === null) delete out.paymentTermDays;
  if (out.currency === null) delete out.currency;
  if (out.status === null) delete out.status;
  return out;
}

/** Clé de traduction de l'erreur d'un champ : le message zod est en français, le lecteur peut être arabophone. */
const FIELD_ERROR_KEYS: Partial<Record<keyof FormValues, string>> = {
  name: "common.required",
  email: "common.invalidEmail",
  phone: "common.invalidPhone",
  contractEnd: "suppliers.errors.contractDates",
  rating: "suppliers.errors.rating",
  paymentTermDays: "suppliers.errors.paymentTerm",
};

export function SupplierFormPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const mode = id ? "edit" : "create";
  const [formError, setFormError] = useState<string | null>(null);

  const existing = useQuery({ queryKey: ["supplier", id], queryFn: () => api<SupplierDetail>(`/fournisseurs/${id}`), enabled: Boolean(id) });
  const form = useForm<FormValues>({ defaultValues: EMPTY });
  useEffect(() => {
    if (existing.data) form.reset(fromSupplier(existing.data));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [existing.data]);

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    form.clearErrors();
    const payload = toPayload(values, mode);
    const parsed = (mode === "create" ? createSupplierSchema : updateSupplierSchema).safeParse(payload);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = String(issue.path[0] ?? "") as FieldPath<FormValues>;
        if (field in EMPTY) form.setError(field, { message: t(FIELD_ERROR_KEYS[field as keyof FormValues] ?? "errors.validation") });
      }
      setFormError(t("errors.validation"));
      return;
    }
    try {
      const saved = mode === "create" ? await api<SupplierRow>("/fournisseurs", { method: "POST", body: parsed.data }) : await api<SupplierRow>(`/fournisseurs/${id}`, { method: "PATCH", body: parsed.data });
      toast.success(mode === "create" ? t("suppliers.created") : t("suppliers.updated"));
      navigate(`/fournisseurs/${saved.id}`);
    } catch (error) {
      setFormError(apiErrorMessage(error, t));
    }
  });

  const errors = form.formState.errors;
  const err = (key: keyof FormValues) => errors[key]?.message;

  if (mode === "edit" && (existing.isLoading || !existing.data)) {
    return (
      <>
        <PageHeader title={t("suppliers.edit")} trail={t("common.edit")} />
        <TableSkeleton rows={6} columns={2} />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={mode === "create" ? t("suppliers.new") : t("suppliers.editNamed", { name: existing.data?.name })}
        subtitle={mode === "edit" ? existing.data?.code : t("suppliers.newHint")}
        trail={mode === "create" ? t("common.new") : t("common.edit")}
      />
      <form onSubmit={onSubmit} className="flex flex-col gap-5" noValidate>
        {formError ? (
          <p className="rounded-md border border-bad-100 bg-bad-50 px-3 py-2 text-sm text-bad-700" role="alert">
            {formError}
          </p>
        ) : null}

        <FormSection title={t("suppliers.sections.identity")}>
          <Input label={t("common.name")} required error={err("name")} {...form.register("name")} />
          <Input label={t("suppliers.legalName")} {...form.register("legalName")} />
          <Input label={t("suppliers.taxNumber")} {...form.register("taxNumber")} />
          <Input label={t("suppliers.registrationNumber")} {...form.register("registrationNumber")} />
          {mode === "create" ? (
            <Select label={t("common.status")} {...form.register("status")}>
              {SUPPLIER_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`status.${s}`)}
                </option>
              ))}
            </Select>
          ) : null}
          <Select label={t("suppliers.rating")} hint={t("suppliers.ratingHint")} error={err("rating")} {...form.register("rating")}>
            <option value="">—</option>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {t("suppliers.ratingOf", { value: n })}
              </option>
            ))}
          </Select>
        </FormSection>

        <FormSection title={t("suppliers.sections.contact")}>
          <Input label={t("suppliers.contactName")} {...form.register("contactName")} />
          <Input label={t("common.phone")} error={err("phone")} {...form.register("phone")} />
          <Input label={t("auth.email")} type="email" error={err("email")} {...form.register("email")} />
          <Input label={t("suppliers.website")} {...form.register("website")} />
          <Input label={t("common.country")} {...form.register("country")} />
          <Input label={t("common.city")} {...form.register("city")} />
          <Textarea label={t("common.address")} wrapperClassName="sm:col-span-2" rows={2} {...form.register("address")} />
        </FormSection>

        <FormSection title={t("suppliers.sections.terms")}>
          <Input label={t("suppliers.paymentTermDaysLabel")} type="number" min={0} max={365} error={err("paymentTermDays")} {...form.register("paymentTermDays")} />
          <Select label={t("suppliers.currency")} {...form.register("currency")}>
            {CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {currencyLabel(c)}
              </option>
            ))}
          </Select>
        </FormSection>

        <FormSection title={t("suppliers.sections.bank")}>
          <Input label={t("suppliers.bankName")} {...form.register("bankName")} />
          <Input label={t("suppliers.bankAccount")} {...form.register("bankAccount")} />
          <Input label={t("suppliers.bankIban")} {...form.register("bankIban")} />
          <Input label={t("suppliers.bankSwift")} {...form.register("bankSwift")} />
        </FormSection>

        <FormSection title={t("suppliers.sections.contract")} columns={3}>
          <Input label={t("suppliers.contractReference")} {...form.register("contractReference")} />
          <Input label={t("suppliers.contractStart")} type="date" {...form.register("contractStart")} />
          <Input label={t("suppliers.contractEnd")} type="date" error={err("contractEnd")} {...form.register("contractEnd")} />
          <Textarea label={t("suppliers.notes")} wrapperClassName="sm:col-span-3" {...form.register("notes")} />
        </FormSection>

        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => navigate(mode === "edit" ? `/fournisseurs/${id}` : "/fournisseurs")}>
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
