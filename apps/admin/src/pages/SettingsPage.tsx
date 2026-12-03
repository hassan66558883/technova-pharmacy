import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorLine } from "@/components/common";
import { PageHeader } from "@/components/Layout";
import { Button } from "@/components/ui/Button";
import { SectionCard } from "@/components/ui/Cards";
import { Checkbox, Input, Select } from "@/components/ui/Field";
import { ErrorNotice, PageLoader } from "@/components/ui/Spinner";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import type { Plan } from "@/types";

type Values = Record<string, string | number | boolean>;

/** Les réglages de la plateforme : coordonnées du support, essai, inscription libre, licences. */
export function SettingsPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const settings = useQuery({ queryKey: ["platform-settings"], queryFn: () => api<Values>("/platform/settings") });
  const plans = useQuery({ queryKey: ["plans"], queryFn: () => api<Plan[]>("/platform/plans") });
  const [values, setValues] = useState<Values>({});
  const [error, setError] = useState<string | null>(null);
  // Recopie les valeurs du serveur à chaque nouvelle réponse, pendant le rendu plutôt que dans un effet.
  const [loaded, setLoaded] = useState(settings.data);
  if (settings.data !== loaded) {
    setLoaded(settings.data);
    if (settings.data) setValues(settings.data);
  }
  const save = useMutation({
    mutationFn: () => api("/platform/settings", { method: "PATCH", body: { values } }),
    onSuccess: () => {
      toast.success(t("settings.saved"));
      void queryClient.invalidateQueries({ queryKey: ["platform-settings"] });
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  if (settings.isLoading) return <PageLoader />;
  if (settings.error) return <ErrorNotice message={apiErrorMessage(settings.error, t)} />;
  const editable = can("settings.manage");
  const str = (key: string) => String(values[key] ?? "");
  const set = (key: string, value: string | number | boolean) => setValues((v) => ({ ...v, [key]: value }));
  return (
    <>
      <PageHeader title={t("settings.title")} subtitle={t("settings.subtitle")} actions={editable ? <Button loading={save.isPending} onClick={() => { setError(null); save.mutate(); }}>{t("common.save")}</Button> : null} />
      <ErrorLine message={error} />
      <div className="grid gap-5 lg:grid-cols-2">
        <SectionCard title={t("settings.support")} subtitle={t("settings.supportHint")}>
          <div className="flex flex-col gap-3">
            <Input type="email" label={t("settings.supportEmail")} value={str("support.email")} onChange={(e) => set("support.email", e.target.value)} disabled={!editable} />
            <Input label={t("settings.supportPhone")} value={str("support.phone")} onChange={(e) => set("support.phone", e.target.value)} disabled={!editable} />
            <Input label={t("settings.supportWhatsapp")} value={str("support.whatsapp")} onChange={(e) => set("support.whatsapp", e.target.value)} disabled={!editable} />
            <Input label={t("settings.supportHours")} value={str("support.hours")} onChange={(e) => set("support.hours", e.target.value)} disabled={!editable} />
          </div>
        </SectionCard>
        <SectionCard title={t("settings.onboarding")}>
          <div className="flex flex-col gap-3">
            <Select label={t("settings.trialPlan")} value={str("trial.defaultPlan")} onChange={(e) => set("trial.defaultPlan", e.target.value)} disabled={!editable}>
              {(plans.data ?? []).map((p) => <option key={p.id} value={p.code}>{p.name}</option>)}
            </Select>
            <Checkbox label={t("settings.signup")} description={t("settings.signupHint")} checked={Boolean(values["signup.enabled"])} onChange={(e) => set("signup.enabled", e.target.checked)} disabled={!editable} />
            <Input type="number" min="0" max="90" label={t("settings.graceDays")} value={str("license.defaultGraceDays")} onChange={(e) => set("license.defaultGraceDays", Number(e.target.value))} disabled={!editable} />
            <Input type="number" min="1" max="90" label={t("settings.warningDays")} value={str("license.expiryWarningDays")} onChange={(e) => set("license.expiryWarningDays", Number(e.target.value))} disabled={!editable} hint={t("settings.warningDaysHint")} />
          </div>
        </SectionCard>
      </div>
    </>
  );
}
