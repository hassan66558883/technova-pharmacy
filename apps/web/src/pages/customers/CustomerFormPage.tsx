import { zodResolver } from "@hookform/resolvers/zod";
import { CUSTOMER_TYPES } from "@technova/shared";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ShieldAlert } from "lucide-react";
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
import { FormAlert, nullable } from "@/pages/catalogue/shared";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import type { CustomerRow } from "./types";

/**
 * La fiche client : un patient, une entreprise ou une institution. Les données
 * médicales (date de naissance, allergies, assurance) ne s'affichent et ne se
 * modifient que pour qui en a le droit ; la vente à crédit exige la
 * fonctionnalité du plan.
 */

const text = (max: number) => z.string().trim().max(max);
const decimal = z.string().trim().regex(/^\d{0,14}(\.\d{1,2})?$/, "Nombre invalide");

const formSchema = z.object({
  name: z.string().trim().min(2).max(160),
  customerType: z.enum(CUSTOMER_TYPES),
  contactName: text(120),
  phone: text(40),
  email: z.union([z.literal(""), z.email()]),
  address: text(400),
  city: text(80),
  birthDate: z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]),
  gender: z.enum(["", "M", "F"]),
  taxNumber: text(60),
  insuranceNumber: text(60),
  allergies: text(1000),
  allowCredit: z.boolean(),
  creditLimit: decimal,
  paymentTermDays: z.coerce.number().int().min(0).max(365),
  discountPercent: z.string().trim().regex(/^\d{0,3}(\.\d{1,2})?$/, "Pourcentage invalide"),
  notes: text(2000),
});
type FormValues = z.infer<typeof formSchema>;

const EMPTY: FormValues = {
  name: "", customerType: "INDIVIDUAL", contactName: "", phone: "", email: "", address: "", city: "", birthDate: "", gender: "",
  taxNumber: "", insuranceNumber: "", allergies: "", allowCredit: false, creditLimit: "0", paymentTermDays: 0, discountPercent: "0", notes: "",
};

function toValues(c: CustomerRow): FormValues {
  return {
    name: c.name, customerType: c.customerType, contactName: c.contactName ?? "", phone: c.phone ?? "", email: c.email ?? "", address: c.address ?? "", city: c.city ?? "",
    birthDate: c.birthDate ?? "", gender: c.gender ?? "", taxNumber: c.taxNumber ?? "", insuranceNumber: c.insuranceNumber ?? "", allergies: c.allergies ?? "",
    allowCredit: c.allowCredit, creditLimit: c.creditLimit, paymentTermDays: c.paymentTermDays, discountPercent: c.discountPercent, notes: c.notes ?? "",
  };
}

export function CustomerFormPage() {
  const { t } = useTranslation();
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const toast = useToast();
  const { can, hasFeature } = useAuth();
  const [formError, setFormError] = useState<string | null>(null);
  const isEdit = Boolean(id);
  const seesSensitive = can("prescriptions.dispense") || can("customers.update");
  const creditAvailable = hasFeature("CUSTOMER_CREDIT");

  const customer = useQuery({ queryKey: ["customers", id], queryFn: () => api<CustomerRow>(`/clients/${id}`), enabled: isEdit });
  const form = useForm<FormValues>({ resolver: zodResolver(formSchema) as never, defaultValues: EMPTY });
  useEffect(() => {
    if (customer.data) form.reset(toValues(customer.data));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customer.data]);

  const type = form.watch("customerType");
  const allowCredit = form.watch("allowCredit");
  const errors = form.formState.errors;

  const onSubmit = form.handleSubmit(async (v) => {
    setFormError(null);
    const body: Record<string, unknown> = {
      name: v.name.trim(), customerType: v.customerType, contactName: nullable(v.contactName), phone: nullable(v.phone), email: nullable(v.email),
      address: nullable(v.address), city: nullable(v.city), taxNumber: nullable(v.taxNumber), notes: nullable(v.notes),
      allowCredit: creditAvailable ? v.allowCredit : false, creditLimit: v.creditLimit || "0", paymentTermDays: v.paymentTermDays, discountPercent: v.discountPercent || "0",
    };
    // Les données médicales ne partent que si l'utilisateur peut les voir : sinon, elles resteraient effacées par erreur.
    if (seesSensitive) Object.assign(body, { birthDate: nullable(v.birthDate), gender: v.gender || null, insuranceNumber: nullable(v.insuranceNumber), allergies: nullable(v.allergies) });
    try {
      const saved = isEdit ? await api<CustomerRow>(`/clients/${id}`, { method: "PATCH", body }) : await api<CustomerRow>("/clients", { method: "POST", body });
      toast.success(isEdit ? t("customers.updated") : t("customers.created"));
      navigate(`/clients/${saved.id}`, { replace: true });
    } catch (error) {
      setFormError(apiErrorMessage(error, t));
    }
  });

  const title = isEdit ? t("customers.edit") : t("customers.new");
  if (isEdit && customer.isLoading) return (<><PageHeader title={title} /><TableSkeleton rows={6} columns={2} /></>);

  return (
    <>
      <PageHeader
        title={title}
        subtitle={customer.data ? `${customer.data.code} — ${customer.data.name}` : t("customers.newHint")}
        actions={<Button variant="secondary" icon={<ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />} onClick={() => navigate(isEdit ? `/clients/${id}` : "/clients")}>{t("common.back")}</Button>}
      />
      <form onSubmit={onSubmit} className="flex flex-col gap-5" noValidate>
        <FormAlert message={formError} />
        <FormSection title={t("customers.sections.identity")} columns={3}>
          <Select label={t("customers.type")} required {...form.register("customerType")}>
            {CUSTOMER_TYPES.map((c) => <option key={c} value={c}>{t(`customers.types.${c}`)}</option>)}
          </Select>
          <Input label={type === "INDIVIDUAL" ? t("customers.fullName") : t("customers.companyName")} required error={errors.name?.message} wrapperClassName="sm:col-span-2" {...form.register("name")} />
          {type !== "INDIVIDUAL" ? <Input label={t("customers.contactName")} {...form.register("contactName")} /> : null}
          <Input label={t("common.phone")} {...form.register("phone")} />
          <Input label={t("auth.email")} type="email" error={errors.email ? t("common.invalidEmail") : undefined} {...form.register("email")} />
          <Input label={t("common.address")} {...form.register("address")} />
          <Input label={t("common.city")} {...form.register("city")} />
          {type !== "INDIVIDUAL" ? <Input label={t("customers.taxNumber")} {...form.register("taxNumber")} /> : null}
        </FormSection>

        {seesSensitive ? (
          <FormSection title={t("customers.sections.medical")} description={t("customers.medicalHelp")} columns={3}>
            {type === "INDIVIDUAL" ? (
              <>
                <Input label={t("customers.birthDate")} type="date" {...form.register("birthDate")} />
                <Select label={t("customers.gender")} {...form.register("gender")}>
                  <option value="">—</option>
                  <option value="F">{t("customers.genders.F")}</option>
                  <option value="M">{t("customers.genders.M")}</option>
                </Select>
              </>
            ) : null}
            <Input label={t("customers.insuranceNumber")} {...form.register("insuranceNumber")} />
            {type === "INDIVIDUAL" ? <Textarea label={t("customers.allergies")} hint={t("customers.allergiesHint")} rows={2} wrapperClassName="sm:col-span-3" {...form.register("allergies")} /> : null}
          </FormSection>
        ) : (
          <p className="text-ink-500 flex items-center gap-2 text-sm"><ShieldAlert className="size-4" aria-hidden />{t("customers.sensitiveHidden")}</p>
        )}

        <FormSection title={t("customers.sections.terms")} description={creditAvailable ? t("customers.termsHelp") : t("customers.creditNotInPlan")} columns={3}>
          <Checkbox label={t("customers.allowCredit")} disabled={!creditAvailable} {...form.register("allowCredit")} />
          {allowCredit && creditAvailable ? (
            <>
              <Input label={t("customers.creditLimit")} inputMode="decimal" error={errors.creditLimit ? t("common.invalidNumber") : undefined} {...form.register("creditLimit")} />
              <Input label={t("customers.paymentTermDays")} type="number" {...form.register("paymentTermDays")} />
            </>
          ) : null}
          <Input label={t("customers.discountPercent")} inputMode="decimal" error={errors.discountPercent ? t("common.invalidNumber") : undefined} {...form.register("discountPercent")} />
        </FormSection>

        <FormSection title={t("common.notes")} columns={1}>
          <Textarea label={t("common.notes")} rows={3} {...form.register("notes")} />
        </FormSection>

        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => navigate(isEdit ? `/clients/${id}` : "/clients")}>{t("common.cancel")}</Button>
          <Button type="submit" loading={form.formState.isSubmitting}>{t("common.save")}</Button>
        </div>
      </form>
    </>
  );
}
