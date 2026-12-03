import { zodResolver } from "@hookform/resolvers/zod";
import { CURRENCIES, updateCompanySchema } from "@technova/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Upload } from "lucide-react";
import { useEffect, useRef } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import type { z } from "zod";
import { Button } from "@/components/ui/Button";
import { FormSection, TableSkeleton } from "@/components/ui/Cards";
import { Input, Select, Textarea } from "@/components/ui/Field";
import { PageHeader } from "@/components/ui/PageHeader";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { api, apiUpload } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { currencyLabel } from "@/utils/format";

interface Company {
  id: string;
  slug: string;
  name: string;
  legalName: string | null;
  currency: string;
  timezone: string;
  locale: "fr" | "ar";
  logoUrl: string | null;
  address: string | null;
  city: string | null;
  country: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  taxNumber: string | null;
  registrationNumber: string | null;
  licenseNumber: string | null;
  receiptHeader: string | null;
  receiptFooter: string | null;
  invoiceHeader: string | null;
  invoiceFooter: string | null;
}

type CompanyValues = z.infer<typeof updateCompanySchema>;

/**
 * La fiche de la pharmacie : son identité sur les tickets et les factures. Les
 * agences ont leur propre page ; le statut et l'abonnement relèvent de TECHNOTCHAD.
 */
export function CompanyPage() {
  const { t } = useTranslation();
  const { can, refreshUser } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);

  const company = useQuery({ queryKey: ["company"], queryFn: () => api<Company>("/company") });
  const form = useForm<CompanyValues>({ resolver: zodResolver(updateCompanySchema) });
  useEffect(() => {
    if (company.data) {
      const { id: _id, slug: _slug, logoUrl: _logo, ...rest } = company.data;
      form.reset(rest as CompanyValues);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [company.data]);

  const save = useMutation({
    mutationFn: (values: CompanyValues) => api<Company>("/company", { method: "PATCH", body: values }),
    onSuccess: () => {
      toast.success(t("company.saved"));
      void queryClient.invalidateQueries({ queryKey: ["company"] });
      void refreshUser();
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });

  const uploadLogo = useMutation({
    mutationFn: (file: File) => {
      const fd = new FormData();
      fd.append("file", file);
      return apiUpload<Company>("/company/logo", fd);
    },
    onSuccess: () => {
      toast.success(t("company.logoSaved"));
      void queryClient.invalidateQueries({ queryKey: ["company"] });
      void refreshUser();
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });

  const errors = form.formState.errors as Record<string, { message?: string } | undefined>;
  const readOnly = !can("company.update");

  return (
    <>
      <PageHeader title={t("company.title")} subtitle={t("company.subtitle")} actions={can("branches.view") ? <Link to="/agences" className="text-brand-700 text-sm font-semibold hover:underline">{t("company.manageBranches")}</Link> : null} />
      <div className="card p-5">
        {company.isLoading || !company.data ? (
          <TableSkeleton rows={4} columns={2} />
        ) : (
          <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="flex flex-col gap-6" noValidate>
            <div className="flex flex-wrap items-center gap-4">
              {company.data.logoUrl ? <img src={company.data.logoUrl} alt="" className="border-ink-200 h-16 w-auto rounded-md border bg-white p-1" /> : <img src="/brand/logo-full.svg" alt="" className="h-16 w-auto rounded-md bg-white p-1" />}
              {!readOnly ? (
                <>
                  <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" className="hidden" onChange={(e) => e.target.files?.[0] && uploadLogo.mutate(e.target.files[0])} />
                  <Button variant="secondary" size="sm" icon={<Upload className="size-4" aria-hidden />} loading={uploadLogo.isPending} onClick={() => fileRef.current?.click()}>
                    {t("company.uploadLogo")}
                  </Button>
                </>
              ) : null}
              <span className="text-ink-400 ms-auto text-xs">{t("company.identifier", { slug: company.data.slug })}</span>
            </div>
            <FormSection title={t("company.identity")}>
              <Input label={t("company.name")} required disabled={readOnly} error={errors.name?.message} {...form.register("name")} />
              <Input label={t("company.legalName")} disabled={readOnly} {...form.register("legalName")} />
              <Select label={t("company.currency")} disabled={readOnly} {...form.register("currency")}>
                {CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {currencyLabel(c)}
                  </option>
                ))}
              </Select>
              <Input label={t("company.timezone")} disabled={readOnly} {...form.register("timezone")} />
              <Select label={t("common.language")} disabled={readOnly} {...form.register("locale")}>
                <option value="fr">Français</option>
                <option value="ar">العربية</option>
              </Select>
            </FormSection>
            <FormSection title={t("company.contact")}>
              <Input label={t("common.address")} disabled={readOnly} {...form.register("address")} />
              <Input label={t("common.city")} disabled={readOnly} {...form.register("city")} />
              <Input label={t("common.country")} disabled={readOnly} {...form.register("country")} />
              <Input label={t("common.phone")} disabled={readOnly} error={errors.phone ? t("common.invalidPhone") : undefined} {...form.register("phone")} />
              <Input label={t("auth.email")} type="email" disabled={readOnly} error={errors.email ? t("common.invalidEmail") : undefined} {...form.register("email")} />
              <Input label={t("company.website")} disabled={readOnly} {...form.register("website")} />
            </FormSection>
            <FormSection title={t("company.legal")} columns={3}>
              <Input label={t("company.taxNumber")} disabled={readOnly} {...form.register("taxNumber")} />
              <Input label={t("company.registrationNumber")} disabled={readOnly} {...form.register("registrationNumber")} />
              <Input label={t("company.licenseNumber")} disabled={readOnly} {...form.register("licenseNumber")} />
            </FormSection>
            <FormSection title={t("company.documents")} description={t("company.documentsHelp")}>
              <Textarea label={t("onboarding.receiptHeader")} rows={2} disabled={readOnly} {...form.register("receiptHeader")} />
              <Textarea label={t("onboarding.receiptFooter")} rows={2} disabled={readOnly} {...form.register("receiptFooter")} />
              <Textarea label={t("onboarding.invoiceHeader")} rows={3} disabled={readOnly} {...form.register("invoiceHeader")} />
              <Textarea label={t("onboarding.invoiceFooter")} rows={3} disabled={readOnly} {...form.register("invoiceFooter")} />
            </FormSection>
            {!readOnly ? (
              <div className="flex justify-end">
                <Button type="submit" loading={save.isPending}>
                  {t("common.save")}
                </Button>
              </div>
            ) : null}
          </form>
        )}
      </div>
    </>
  );
}
