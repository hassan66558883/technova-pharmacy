import { SETTING_CATEGORIES, type SettingDefinition } from "@technova/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { TableSkeleton } from "@/components/ui/Cards";
import { Input, Select, Textarea, Toggle } from "@/components/ui/Field";
import { PageHeader, PageTabs, TabPanel } from "@/components/ui/PageHeader";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";

interface SettingsPayload {
  definitions: SettingDefinition[];
  values: Record<string, unknown>;
}

type Category = (typeof SETTING_CATEGORIES)[number];

export function SettingsPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [category, setCategory] = useState<Category>("general");
  const [draft, setDraft] = useState<Record<string, unknown>>({});

  const settings = useQuery({ queryKey: ["settings"], queryFn: () => api<SettingsPayload>("/settings") });
  // Recopie les valeurs du serveur à chaque nouvelle réponse, pendant le rendu plutôt que dans un effet.
  const [loaded, setLoaded] = useState(settings.data);
  if (settings.data !== loaded) {
    setLoaded(settings.data);
    if (settings.data) setDraft(settings.data.values);
  }

  const save = useMutation({
    mutationFn: (values: Record<string, unknown>) => api<SettingsPayload>("/settings", { method: "PATCH", body: { values } }),
    onSuccess: () => {
      toast.success(t("settings.saved"));
      void queryClient.invalidateQueries({ queryKey: ["settings"] });
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });

  const definitions = (settings.data?.definitions ?? []).filter((d) => d.category === category);
  const changed = Object.fromEntries(Object.entries(draft).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(settings.data?.values[k])));
  const readOnly = !can("settings.update");

  const set = (key: string, value: unknown) => setDraft((d) => ({ ...d, [key]: value }));

  return (
    <>
      <PageHeader
        title={t("settings.title")}
        subtitle={t("settings.subtitle")}
        actions={
          !readOnly ? (
            <Button disabled={Object.keys(changed).length === 0} loading={save.isPending} onClick={() => save.mutate(changed)}>
              {t("settings.saveChanges", { count: Object.keys(changed).length })}
            </Button>
          ) : null
        }
      />
      <PageTabs value={category} onChange={setCategory} label={t("settings.title")} options={SETTING_CATEGORIES.map((c) => ({ value: c, label: t(`settings.categories.${c}`) }))} />
      <TabPanel className="p-5">
        {settings.isLoading ? (
          <TableSkeleton rows={5} columns={2} />
        ) : (
          <div className="grid gap-5 md:grid-cols-2">
            {definitions.map((def) => {
              const value = draft[def.key];
              const label = t(`settings.keys.${def.key}`, { defaultValue: def.description });
              const description = t(`settings.descriptions.${def.key}`, { defaultValue: def.description });
              const badge = def.sensitive ? <Badge tone="warning">{t("settings.sensitive")}</Badge> : null;
              if (def.type === "boolean") {
                return (
                  <div key={def.key} className="border-ink-200/70 rounded-xl border p-4">
                    <Toggle checked={Boolean(value)} onChange={(v) => set(def.key, v)} label={label} description={description} disabled={readOnly} />
                    {badge ? <div className="mt-2">{badge}</div> : null}
                  </div>
                );
              }
              if (def.type === "enum") {
                return (
                  <div key={def.key} className="border-ink-200/70 rounded-xl border p-4">
                    <Select label={label} hint={description} value={String(value ?? "")} disabled={readOnly} onChange={(e) => set(def.key, e.target.value)}>
                      {def.options?.map((o) => (
                        <option key={o} value={o}>
                          {t(`settings.options.${o}`, { defaultValue: o })}
                        </option>
                      ))}
                    </Select>
                    {badge ? <div className="mt-2">{badge}</div> : null}
                  </div>
                );
              }
              if (def.type === "text") {
                return (
                  <div key={def.key} className="border-ink-200/70 rounded-xl border p-4 md:col-span-2">
                    <Textarea label={label} hint={description} value={String(value ?? "")} disabled={readOnly} onChange={(e) => set(def.key, e.target.value)} />
                    {badge ? <div className="mt-2">{badge}</div> : null}
                  </div>
                );
              }
              return (
                <div key={def.key} className="border-ink-200/70 rounded-xl border p-4">
                  <Input
                    label={label}
                    hint={description}
                    type={def.type === "number" ? "number" : "text"}
                    inputMode={def.type === "money" ? "decimal" : undefined}
                    min={def.min}
                    max={def.max}
                    value={String(value ?? "")}
                    disabled={readOnly}
                    onChange={(e) => set(def.key, def.type === "number" ? Number(e.target.value) : e.target.value)}
                  />
                  {badge ? <div className="mt-2">{badge}</div> : null}
                </div>
              );
            })}
          </div>
        )}
      </TabPanel>
    </>
  );
}
