import { zodResolver } from "@hookform/resolvers/zod";
import { CURRENCIES, onboardingSchema, type OnboardingInput } from "@technova/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Building2, Check, Hourglass, LogOut, Settings2, Store } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm, type FieldPath } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/Button";
import { FormSection } from "@/components/ui/Cards";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/Field";
import { PageLoader } from "@/components/ui/Spinner";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { currencyLabel } from "@/utils/format";

interface OnboardingState {
  status: string;
  canComplete: boolean;
  company: OnboardingInput["company"];
  configuration: OnboardingInput["configuration"];
  availablePaymentMethods: Array<{ code: string; name: string; kind: string }>;
  branch: { code: string; name: string; address: string | null; city: string | null; phone: string | null; businessHours: Record<string, [string, string]> | null } | null;
}

const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
type Day = (typeof DAYS)[number];

const STEPS = [
  { key: "company", icon: Building2, fields: ["company"] },
  { key: "configuration", icon: Settings2, fields: ["configuration"] },
  { key: "branch", icon: Store, fields: ["branch"] },
] as const;

/**
 * L'assistant d'ouverture : trois étapes, validées d'un seul envoi. Les autres
 * utilisateurs de la pharmacie voient un écran d'attente tant que
 * l'administrateur ne l'a pas terminé.
 */
export function OnboardingPage() {
  const { t } = useTranslation();
  const { user, refreshUser, signOut } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [step, setStep] = useState(0);
  const [hours, setHours] = useState<Record<Day, { open: boolean; from: string; to: string }>>(() =>
    Object.fromEntries(DAYS.map((d) => [d, { open: d !== "sun", from: "08:00", to: d === "sat" ? "13:00" : "19:00" }])) as Record<Day, { open: boolean; from: string; to: string }>,
  );

  const state = useQuery({ queryKey: ["onboarding"], queryFn: () => api<OnboardingState>("/onboarding") });
  const form = useForm<OnboardingInput>({ resolver: zodResolver(onboardingSchema) as never, mode: "onTouched" });
  const { register, formState, reset, trigger, handleSubmit, watch, setValue } = form;

  useEffect(() => {
    if (user?.tenantStatus === "ACTIVE") navigate("/", { replace: true });
  }, [user?.tenantStatus, navigate]);

  useEffect(() => {
    const data = state.data;
    if (!data) return;
    reset({
      company: { ...data.company },
      configuration: { ...data.configuration },
      branch: { code: data.branch?.code ?? "AG01", name: data.branch?.name ?? "", address: data.branch?.address ?? undefined, city: data.branch?.city ?? data.company.city ?? undefined, phone: data.branch?.phone ?? undefined },
    });
    const stored = data.branch?.businessHours;
    if (stored) setHours(Object.fromEntries(DAYS.map((d) => [d, stored[d] ? { open: true, from: stored[d][0], to: stored[d][1] } : { open: false, from: "08:00", to: "19:00" }])) as Record<Day, { open: boolean; from: string; to: string }>);
  }, [state.data, reset]);

  const complete = useMutation({
    mutationFn: (values: OnboardingInput) => {
      const businessHours = Object.fromEntries(DAYS.filter((d) => hours[d].open).map((d) => [d, [hours[d].from, hours[d].to]]));
      return api("/onboarding/complete", { method: "POST", body: { ...values, branch: { ...values.branch, businessHours } } });
    },
    onSuccess: async () => {
      toast.success(t("onboarding.done"));
      await refreshUser();
      navigate("/", { replace: true });
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });

  if (state.isLoading || !state.data) return <PageLoader />;

  if (!state.data.canComplete) {
    return (
      <div className="card mx-auto max-w-lg p-8 text-center">
        <Hourglass className="text-brand-500 mx-auto size-10" aria-hidden />
        <h1 className="text-ink-900 mt-4 text-xl font-bold">{t("onboarding.waitingTitle")}</h1>
        <p className="text-ink-600 mt-2 text-sm">{t("onboarding.waiting", { pharmacy: user?.tenantName ?? "" })}</p>
        <div className="mt-6 flex justify-center gap-2">
          <Button variant="secondary" onClick={() => void refreshUser()}>{t("onboarding.checkAgain")}</Button>
          <Button variant="ghost" icon={<LogOut className="size-4" aria-hidden />} onClick={() => void signOut()}>{t("auth.signOut")}</Button>
        </div>
      </div>
    );
  }

  const next = async () => {
    const ok = await trigger(STEPS[step]!.fields as unknown as FieldPath<OnboardingInput>[]);
    if (ok) setStep((s) => Math.min(s + 1, STEPS.length - 1));
  };
  const err = (path: string) => {
    const parts = path.split(".");
    let node: unknown = formState.errors;
    for (const part of parts) node = (node as Record<string, unknown> | undefined)?.[part];
    return (node as { message?: string } | undefined)?.message;
  };
  const selectedMethods = watch("configuration.paymentMethods") ?? [];
  const toggleMethod = (code: string, on: boolean) =>
    setValue("configuration.paymentMethods", on ? [...new Set([...selectedMethods, code])] : selectedMethods.filter((c) => c !== code), { shouldValidate: true });

  return (
    <div className="mx-auto w-full max-w-3xl">
      <div className="mb-6 text-center">
        <p className="text-brand-600 text-xs font-bold tracking-widest uppercase">TECHNOVA PHARMACY</p>
        <h1 className="text-ink-900 mt-1 text-2xl font-bold">{t("onboarding.title")}</h1>
        <p className="text-ink-500 mt-1 text-sm">{t("onboarding.subtitle")}</p>
      </div>

      <ol className="mb-6 grid grid-cols-3 gap-2" aria-label={t("onboarding.steps")}>
        {STEPS.map((s, index) => (
          <li key={s.key} className={`flex items-center gap-2 rounded-lg px-3 py-2.5 text-[13px] font-semibold ${index === step ? "bg-brand-600 text-white" : index < step ? "bg-brand-50 text-brand-700" : "bg-ink-100 text-ink-500"}`} aria-current={index === step ? "step" : undefined}>
            {index < step ? <Check className="size-4" aria-hidden /> : <s.icon className="size-4" aria-hidden />}
            <span className="truncate">{t(`onboarding.step.${s.key}`)}</span>
          </li>
        ))}
      </ol>

      <form className="card p-6" onSubmit={handleSubmit((values) => complete.mutate(values))} noValidate>
        {step === 0 ? (
          <FormSection title={t("onboarding.step.company")} description={t("onboarding.companyHelp")}>
            <Input label={t("company.name")} required {...register("company.name")} error={err("company.name")} />
            <Input label={t("company.legalName")} {...register("company.legalName")} error={err("company.legalName")} />
            <Input label={t("company.address")} {...register("company.address")} />
            <Input label={t("company.city")} {...register("company.city")} />
            <Input label={t("company.country")} {...register("company.country")} />
            <Input label={t("company.phone")} {...register("company.phone")} error={err("company.phone")} />
            <Input label={t("company.email")} type="email" {...register("company.email")} error={err("company.email")} />
            <Input label={t("company.taxNumber")} {...register("company.taxNumber")} />
            <Input label={t("company.registrationNumber")} {...register("company.registrationNumber")} />
            <Input label={t("company.licenseNumber")} hint={t("onboarding.licenseNumberHint")} {...register("company.licenseNumber")} />
            <Select label={t("company.currency")} required {...register("company.currency")}>
              {CURRENCIES.map((c) => <option key={c} value={c}>{currencyLabel(c)}</option>)}
            </Select>
            <Select label={t("company.timezone")} required {...register("company.timezone")}>
              {["Africa/Ndjamena", "Africa/Douala", "Africa/Lagos", "Africa/Abidjan", "Africa/Dakar", "Africa/Kinshasa", "Africa/Niamey", "Europe/Paris", "UTC"].map((z) => <option key={z} value={z}>{z}</option>)}
            </Select>
            <Select label={t("common.language")} {...register("company.locale")}>
              <option value="fr">Français</option>
              <option value="ar">العربية</option>
            </Select>
          </FormSection>
        ) : null}

        {step === 1 ? (
          <div className="flex flex-col gap-6">
            <FormSection title={t("onboarding.taxes")} description={t("onboarding.taxesHelp")}>
              <Input label={t("onboarding.defaultTaxRate")} inputMode="decimal" required {...register("configuration.defaultTaxRate")} error={err("configuration.defaultTaxRate")} />
              <Input label={t("onboarding.taxLabel")} {...register("configuration.taxLabel")} error={err("configuration.taxLabel")} />
              <Checkbox label={t("onboarding.pricesIncludeTax")} {...register("configuration.pricesIncludeTax")} />
            </FormSection>
            <FormSection title={t("onboarding.numbering")} description={t("onboarding.numberingHelp")}>
              <Input label={t("onboarding.receiptPrefix")} {...register("configuration.receiptPrefix")} error={err("configuration.receiptPrefix")} />
              <Input label={t("onboarding.invoicePrefix")} {...register("configuration.invoicePrefix")} error={err("configuration.invoicePrefix")} />
            </FormSection>
            <FormSection title={t("onboarding.alerts")}>
              <Input label={t("onboarding.expiryWarningDays")} type="number" {...register("configuration.expiryWarningDays")} error={err("configuration.expiryWarningDays")} />
              <Input label={t("onboarding.lowStockThreshold")} type="number" {...register("configuration.lowStockThreshold")} error={err("configuration.lowStockThreshold")} />
            </FormSection>
            <FormSection title={t("onboarding.paymentMethods")} description={t("onboarding.paymentMethodsHelp")} columns={3}>
              {state.data.availablePaymentMethods.map((m) => (
                <Checkbox key={m.code} label={m.name} checked={selectedMethods.includes(m.code)} onChange={(e) => toggleMethod(m.code, e.target.checked)} />
              ))}
            </FormSection>
            {err("configuration.paymentMethods") ? <p className="text-bad-600 text-sm">{err("configuration.paymentMethods")}</p> : null}
            <FormSection title={t("onboarding.documents")} description={t("onboarding.documentsHelp")}>
              <Textarea label={t("onboarding.receiptHeader")} rows={2} {...register("configuration.receiptHeader")} />
              <Textarea label={t("onboarding.receiptFooter")} rows={2} {...register("configuration.receiptFooter")} />
              <Textarea label={t("onboarding.invoiceHeader")} rows={2} {...register("configuration.invoiceHeader")} />
              <Textarea label={t("onboarding.invoiceFooter")} rows={2} {...register("configuration.invoiceFooter")} />
            </FormSection>
          </div>
        ) : null}

        {step === 2 ? (
          <div className="flex flex-col gap-6">
            <FormSection title={t("onboarding.step.branch")} description={t("onboarding.branchHelp")}>
              <Input label={t("branches.code")} required {...register("branch.code")} error={err("branch.code")} />
              <Input label={t("branches.name")} required {...register("branch.name")} error={err("branch.name")} />
              <Input label={t("company.address")} {...register("branch.address")} />
              <Input label={t("company.city")} {...register("branch.city")} />
              <Input label={t("company.phone")} {...register("branch.phone")} error={err("branch.phone")} />
            </FormSection>
            <BusinessHoursEditor value={hours} onChange={setHours} />
          </div>
        ) : null}

        <div className="border-ink-100 mt-6 flex items-center justify-between border-t pt-5">
          <Button variant="ghost" disabled={step === 0} onClick={() => setStep((s) => Math.max(0, s - 1))}>{t("common.previous")}</Button>
          {step < STEPS.length - 1 ? (
            <Button onClick={() => void next()}>{t("common.next")}</Button>
          ) : (
            <Button type="submit" loading={complete.isPending}>{t("onboarding.finish")}</Button>
          )}
        </div>
      </form>
    </div>
  );
}

/** Les horaires d'ouverture, jour par jour : ouvert ou fermé, de telle heure à telle heure. */
export function BusinessHoursEditor({ value, onChange }: { value: Record<Day, { open: boolean; from: string; to: string }>; onChange: (value: Record<Day, { open: boolean; from: string; to: string }>) => void }) {
  const { t } = useTranslation();
  const set = (day: Day, patch: Partial<{ open: boolean; from: string; to: string }>) => onChange({ ...value, [day]: { ...value[day], ...patch } });
  return (
    <FormSection title={t("branches.businessHours")} columns={1}>
      <div className="flex flex-col gap-2">
        {DAYS.map((day) => (
          <div key={day} className="flex flex-wrap items-center gap-3">
            <label className="text-ink-700 flex w-36 items-center gap-2 text-sm font-medium">
              <input type="checkbox" checked={value[day].open} onChange={(e) => set(day, { open: e.target.checked })} className="accent-brand-600 size-4" />
              {t(`branches.days.${day}`)}
            </label>
            {value[day].open ? (
              <span className="flex items-center gap-2 text-sm">
                <input type="time" value={value[day].from} onChange={(e) => set(day, { from: e.target.value })} className="border-ink-200 rounded-md border px-2 py-1" aria-label={t("branches.opensAt")} />
                <span className="text-ink-400">—</span>
                <input type="time" value={value[day].to} onChange={(e) => set(day, { to: e.target.value })} className="border-ink-200 rounded-md border px-2 py-1" aria-label={t("branches.closesAt")} />
              </span>
            ) : (
              <span className="text-ink-400 text-sm">{t("branches.closed")}</span>
            )}
          </div>
        ))}
      </div>
    </FormSection>
  );
}

export type { Day };
export { DAYS };
