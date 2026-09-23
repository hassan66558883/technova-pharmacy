import { zodResolver } from "@hookform/resolvers/zod";
import { CURRENCIES, CUSTOMER_TYPES, nonNegativeMoneySchema, percentSchema } from "@medpharma/shared";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { z } from "zod";
import { Button } from "@/components/ui/Button";
import { FormSection, TableSkeleton } from "@/components/ui/Cards";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/Field";
import { PageHeader } from "@/components/ui/PageHeader";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { api, ApiError } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { useSalesReps, type CustomerRow } from "./types";

/**
 * Le formulaire accepte des chaînes vides (un champ effacé) et les convertit
 * en `null` à l'envoi ; les formats stricts (téléphone, courriel) sont vérifiés
 * par l'API, dont les erreurs de champ reviennent sur le champ concerné.
 */
const formSchema = z.object({
  name: z.string().trim().min(2).max(160),
  legalName: z.string().trim().max(200),
  customerType: z.enum(CUSTOMER_TYPES),
  contactName: z.string().trim().max(120),
  phone: z.string().trim().max(24),
  email: z.string().trim().max(160),
  address: z.string().trim().max(400),
  city: z.string().trim().max(80),
  country: z.string().trim().max(80),
  taxNumber: z.string().trim().max(60),
  registrationNumber: z.string().trim().max(60),
  licenseNumber: z.string().trim().max(60),
  licenseExpiresAt: z.string(),
  creditLimit: nonNegativeMoneySchema,
  paymentTermDays: z.number().int().min(0).max(365),
  discountPercent: percentSchema,
  currency: z.enum(CURRENCIES),
  allowCredit: z.boolean(),
  salesRepId: z.string(),
  notes: z.string().trim().max(2000),
});
type FormValues = z.infer<typeof formSchema>;

const TEXT_FIELDS = ["legalName", "contactName", "phone", "email", "address", "city", "country", "taxNumber", "registrationNumber", "licenseNumber", "licenseExpiresAt", "notes", "salesRepId"] as const;

function toBody(values: FormValues) {
  const body: Record<string, unknown> = { ...values };
  for (const key of TEXT_FIELDS) body[key] = values[key] === "" ? null : values[key];
  return body;
}

function toValues(customer: CustomerRow): FormValues {
  return {
    name: customer.name,
    legalName: customer.legalName ?? "",
    customerType: customer.customerType as FormValues["customerType"],
    contactName: customer.contactName ?? "",
    phone: customer.phone ?? "",
    email: customer.email ?? "",
    address: customer.address ?? "",
    city: customer.city ?? "",
    country: customer.country ?? "",
    taxNumber: customer.taxNumber ?? "",
    registrationNumber: customer.registrationNumber ?? "",
    licenseNumber: customer.licenseNumber ?? "",
    licenseExpiresAt: customer.licenseExpiresAt ?? "",
    creditLimit: customer.creditLimit,
    paymentTermDays: customer.paymentTermDays,
    discountPercent: customer.discountPercent,
    currency: customer.currency as FormValues["currency"],
    allowCredit: customer.allowCredit,
    salesRepId: customer.salesRepId ?? "",
    notes: customer.notes ?? "",
  };
}

export function CustomerFormPage() {
  const { t } = useTranslation();
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const toast = useToast();
  const { user: me, can } = useAuth();
  const [formError, setFormError] = useState<string | null>(null);
  const isEdit = Boolean(id);

  const customer = useQuery({ queryKey: ["customers", id], queryFn: () => api<CustomerRow>(`/clients/${id}`), enabled: isEdit });
  const salesReps = useSalesReps();
  const isRestrictedRep = !can("users.view");

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      name: "", legalName: "", customerType: "PHARMACY", contactName: "", phone: "", email: "", address: "", city: "", country: "",
      taxNumber: "", registrationNumber: "", licenseNumber: "", licenseExpiresAt: "", creditLimit: "0", paymentTermDays: 0,
      discountPercent: "0", currency: (me?.companyCurrency as FormValues["currency"]) ?? "XAF", allowCredit: false, salesRepId: "", notes: "",
    },
  });
  useEffect(() => {
    if (customer.data) form.reset(toValues(customer.data));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customer.data]);

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      const body = toBody(values);
      if (isRestrictedRep) delete body.salesRepId; // l'API affecte le commercial à lui-même
      const saved = isEdit ? await api<CustomerRow>(`/clients/${id}`, { method: "PATCH", body }) : await api<CustomerRow>("/clients", { method: "POST", body });
      toast.success(isEdit ? t("customers.updated") : t("customers.created"));
      navigate(`/clients/${saved.id}`);
    } catch (error) {
      if (error instanceof ApiError && error.details?.length) {
        for (const [field, message] of Object.entries(error.fieldErrors())) form.setError(field as keyof FormValues, { message });
      }
      setFormError(apiErrorMessage(error, t));
    }
  });

  const errors = form.formState.errors as Record<string, { message?: string } | undefined>;
  const allowCredit = form.watch("allowCredit");

  if (isEdit && (customer.isLoading || !customer.data)) {
    return (
      <>
        <PageHeader title={t("customers.edit")} />
        <TableSkeleton rows={6} columns={2} />
      </>
    );
  }

  return (
    <>
      <PageHeader title={isEdit ? t("customers.edit") : t("customers.new")} subtitle={isEdit ? `${customer.data?.code} · ${customer.data?.name}` : t("customers.newHint")} trail={isEdit ? customer.data?.name : undefined} />
      <form onSubmit={onSubmit} className="flex flex-col gap-5" noValidate>
        {formError ? (
          <p className="rounded-md border border-bad-100 bg-bad-50 px-3 py-2 text-sm text-bad-700" role="alert">
            {formError}
          </p>
        ) : null}

        <FormSection title={t("customers.sections.identity")}>
          <Input label={t("common.name")} required error={errors.name ? t("common.required") : undefined} {...form.register("name")} />
          <Input label={t("customers.legalName")} {...form.register("legalName")} />
          <Select label={t("customers.type")} required {...form.register("customerType")}>
            {CUSTOMER_TYPES.map((type) => (
              <option key={type} value={type}>
                {t(`customers.types.${type}`)}
              </option>
            ))}
          </Select>
          <Input label={t("customers.contact")} {...form.register("contactName")} />
        </FormSection>

        <FormSection title={t("customers.sections.contactDetails")}>
          <Input label={t("common.phone")} error={errors.phone ? t("common.invalidPhone") : undefined} {...form.register("phone")} />
          <Input label={t("auth.email")} type="email" error={errors.email ? t("common.invalidEmail") : undefined} {...form.register("email")} />
          <Input label={t("common.address")} wrapperClassName="sm:col-span-2" {...form.register("address")} />
          <Input label={t("common.city")} {...form.register("city")} />
          <Input label={t("common.country")} {...form.register("country")} />
        </FormSection>

        <FormSection title={t("customers.sections.legal")} description={t("customers.sections.legalHint")} columns={2}>
          <Input label={t("customers.taxNumber")} {...form.register("taxNumber")} />
          <Input label={t("customers.registrationNumber")} {...form.register("registrationNumber")} />
          <Input label={t("customers.licenseNumber")} {...form.register("licenseNumber")} />
          <Input label={t("customers.licenseExpiresAt")} type="date" {...form.register("licenseExpiresAt")} />
        </FormSection>

        <FormSection title={t("customers.sections.terms")} columns={3}>
          <Input label={t("customers.creditLimit")} inputMode="decimal" error={errors.creditLimit ? t("customers.invalidAmount") : undefined} {...form.register("creditLimit")} />
          <Input label={t("customers.paymentTermDays")} type="number" min={0} max={365} error={errors.paymentTermDays ? t("customers.invalidDays") : undefined} {...form.register("paymentTermDays", { valueAsNumber: true })} />
          <Input label={t("customers.discountPercent")} inputMode="decimal" error={errors.discountPercent ? t("customers.invalidPercent") : undefined} {...form.register("discountPercent")} />
          <Select label={t("customers.currency")} {...form.register("currency")}>
            {CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
          <div className="sm:col-span-2 self-end">
            <Checkbox label={t("customers.allowCredit")} description={allowCredit ? t("customers.allowCreditOn") : t("customers.allowCreditOff")} {...form.register("allowCredit")} />
          </div>
        </FormSection>

        <FormSection title={t("customers.sections.salesRep")} description={isRestrictedRep ? t("customers.salesRepSelf") : undefined} columns={1}>
          {isRestrictedRep ? (
            <Input label={t("customers.salesRep")} value={me?.fullName ?? ""} disabled readOnly />
          ) : (
            <Select label={t("customers.salesRep")} {...form.register("salesRepId")}>
              <option value="">{t("customers.noSalesRep")}</option>
              {(salesReps.data ?? []).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.fullName}
                </option>
              ))}
            </Select>
          )}
        </FormSection>

        <FormSection title={t("customers.sections.notes")} columns={1}>
          <Textarea label={t("customers.notes")} rows={4} {...form.register("notes")} />
        </FormSection>

        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => navigate(isEdit ? `/clients/${id}` : "/clients")}>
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
