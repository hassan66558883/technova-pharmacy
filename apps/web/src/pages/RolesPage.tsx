import { zodResolver } from "@hookform/resolvers/zod";
import { PERMISSION_MODULES, type PermissionDefinition } from "@medpharma/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Lock, Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { Badge } from "@/components/ui/Badge";
import { Button, IconButton } from "@/components/ui/Button";
import { SectionCard, TableSkeleton } from "@/components/ui/Cards";
import { Input, Textarea } from "@/components/ui/Field";
import { ConfirmDialog, Modal } from "@/components/ui/Modal";
import { PageHeader } from "@/components/ui/PageHeader";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";

interface RoleRow {
  id: string;
  code: string;
  name: string;
  nameAr: string | null;
  description: string | null;
  isSystem: boolean;
  permissionKeys: string[];
  userCount: number;
}

const schema = z.object({
  code: z.string().trim().min(2).max(40),
  name: z.string().trim().min(2).max(80),
  nameAr: z.string().trim().max(80).optional(),
  description: z.string().trim().max(500).optional(),
});
type FormValues = z.infer<typeof schema>;

export function RolesPage() {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<RoleRow | null>(null);
  const [draft, setDraft] = useState<Set<string> | null>(null);

  const roles = useQuery({ queryKey: ["roles"], queryFn: () => api<RoleRow[]>("/roles") });
  const catalogue = useQuery({ queryKey: ["permissions"], queryFn: () => api<PermissionDefinition[]>("/permissions") });

  const selected = roles.data?.find((r) => r.id === selectedId) ?? roles.data?.[0] ?? null;
  const current = draft ?? new Set(selected?.permissionKeys ?? []);
  const editable = Boolean(selected && !selected.isSystem ? can("roles.update") : selected && selected.code !== "SUPER_ADMIN" && can("roles.update"));

  const byModule = useMemo(() => {
    const groups = new Map<string, PermissionDefinition[]>();
    for (const p of catalogue.data ?? []) groups.set(p.module, [...(groups.get(p.module) ?? []), p]);
    return PERMISSION_MODULES.filter((m) => groups.has(m)).map((m) => ({ module: m, permissions: groups.get(m)! }));
  }, [catalogue.data]);

  const save = useMutation({
    mutationFn: (input: { id: string; permissionKeys: string[] }) => api(`/roles/${input.id}`, { method: "PATCH", body: { permissionKeys: input.permissionKeys } }),
    onSuccess: () => {
      toast.success(t("roles.saved"));
      setDraft(null);
      void queryClient.invalidateQueries({ queryKey: ["roles"] });
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });

  const remove = useMutation({
    mutationFn: (id: string) => api(`/roles/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success(t("roles.deleted"));
      setDeleteTarget(null);
      setSelectedId(null);
      void queryClient.invalidateQueries({ queryKey: ["roles"] });
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });

  const toggle = (key: string) => {
    const next = new Set(current);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setDraft(next);
  };
  const toggleModule = (keys: string[], on: boolean) => {
    const next = new Set(current);
    for (const k of keys) on ? next.add(k) : next.delete(k);
    setDraft(next);
  };

  const dirty = draft !== null && selected && (draft.size !== selected.permissionKeys.length || selected.permissionKeys.some((k) => !draft.has(k)));

  return (
    <>
      <PageHeader title={t("roles.title")} subtitle={t("roles.subtitle")} actions={can("roles.create") ? <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setCreating(true)}>{t("roles.new")}</Button> : null} />

      <div className="grid gap-4 lg:grid-cols-[18rem_1fr]">
        <SectionCard title={t("roles.list")} bodyClassName="p-2">
          {roles.isLoading ? (
            <TableSkeleton rows={6} columns={1} />
          ) : (
            <ul className="flex flex-col gap-0.5">
              {(roles.data ?? []).map((role) => {
                const active = role.id === selected?.id;
                return (
                  <li key={role.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedId(role.id);
                        setDraft(null);
                      }}
                      className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-start text-sm transition-colors ${active ? "bg-brand-50 text-brand-800" : "text-ink-700 hover:bg-ink-100"}`}
                    >
                      {role.isSystem ? <Lock className="text-ink-400 size-3.5 shrink-0" aria-hidden /> : <span className="size-3.5 shrink-0" />}
                      <span className="min-w-0 flex-1 truncate font-medium">{i18n.language === "ar" && role.nameAr ? role.nameAr : role.name}</span>
                      <span className="tabular text-ink-400 text-xs">{role.userCount}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </SectionCard>

        {selected ? (
          <SectionCard
            title={i18n.language === "ar" && selected.nameAr ? selected.nameAr : selected.name}
            subtitle={selected.description ?? selected.code}
            actions={
              <>
                {selected.isSystem ? <Badge tone="info">{t("roles.system")}</Badge> : null}
                <Badge tone="neutral">{t("roles.userCount", { count: selected.userCount })}</Badge>
                {!selected.isSystem && can("roles.delete") ? <IconButton label={t("common.delete")} icon={<Trash2 className="size-4" aria-hidden />} onClick={() => setDeleteTarget(selected)} /> : null}
                {editable ? (
                  <Button size="sm" disabled={!dirty} loading={save.isPending} onClick={() => save.mutate({ id: selected.id, permissionKeys: [...current] })}>
                    {t("common.save")}
                  </Button>
                ) : null}
              </>
            }
            bodyClassName="p-5"
          >
            {selected.code === "SUPER_ADMIN" ? (
              <p className="text-ink-600 text-sm">{t("roles.superAdminHint")}</p>
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                {byModule.map(({ module, permissions }) => {
                  const keys = permissions.map((p) => p.key);
                  const granted = keys.filter((k) => current.has(k)).length;
                  return (
                    <fieldset key={module} className="border-ink-200/70 rounded-xl border p-3">
                      <legend className="flex items-center gap-2 px-1 text-[11px] font-bold tracking-wider uppercase text-ink-600">
                        {t(`modules.${module}`)}
                        <span className="tabular text-ink-400 normal-case tracking-normal">
                          {granted}/{keys.length}
                        </span>
                        {editable ? (
                          <button type="button" onClick={() => toggleModule(keys, granted < keys.length)} className="text-brand-700 text-[11px] font-semibold normal-case tracking-normal hover:underline">
                            {granted < keys.length ? t("common.selectAll") : t("common.clear")}
                          </button>
                        ) : null}
                      </legend>
                      <div className="flex flex-wrap gap-1.5">
                        {permissions.map((p) => {
                          const on = current.has(p.key);
                          return (
                            <label key={p.key} className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset ${on ? "bg-brand-50 text-brand-800 ring-brand-200" : "bg-surface text-ink-600 ring-ink-200"} ${editable ? "" : "cursor-default"}`}>
                              <input type="checkbox" className="sr-only" checked={on} disabled={!editable} onChange={() => toggle(p.key)} />
                              {t(`actions.${p.action}`)}
                            </label>
                          );
                        })}
                      </div>
                    </fieldset>
                  );
                })}
              </div>
            )}
          </SectionCard>
        ) : null}
      </div>

      {creating ? (
        <CreateRoleModal
          onClose={() => setCreating(false)}
          onSaved={(id) => {
            setCreating(false);
            setSelectedId(id);
            void queryClient.invalidateQueries({ queryKey: ["roles"] });
          }}
        />
      ) : null}
      <ConfirmDialog open={deleteTarget !== null} title={t("roles.deleteTitle")} message={t("roles.deleteConfirm", { name: deleteTarget?.name })} destructive loading={remove.isPending} onCancel={() => setDeleteTarget(null)} onConfirm={() => deleteTarget && remove.mutate(deleteTarget.id)} />
    </>
  );
}

function CreateRoleModal({ onClose, onSaved }: { onClose: () => void; onSaved: (id: string) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [formError, setFormError] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<FormValues>({ resolver: zodResolver(schema) });
  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      const role = await api<RoleRow>("/roles", { method: "POST", body: { ...values, permissionKeys: [] } });
      toast.success(t("roles.created"));
      onSaved(role.id);
    } catch (error) {
      setFormError(apiErrorMessage(error, t));
    }
  });
  return (
    <Modal
      open
      title={t("roles.new")}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="role-form" loading={formState.isSubmitting}>
            {t("common.create")}
          </Button>
        </>
      }
    >
      <form id="role-form" onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
        {formError ? (
          <p className="rounded-md border border-bad-100 bg-bad-50 px-3 py-2 text-sm text-bad-700" role="alert">
            {formError}
          </p>
        ) : null}
        <Input label={t("roles.code")} required hint={t("roles.codeHint")} error={formState.errors.code ? t("common.required") : undefined} {...register("code")} />
        <Input label={t("roles.name")} required error={formState.errors.name ? t("common.required") : undefined} {...register("name")} />
        <Input label={t("roles.nameAr")} dir="rtl" {...register("nameAr")} />
        <Textarea label={t("common.description")} {...register("description")} />
      </form>
    </Modal>
  );
}
