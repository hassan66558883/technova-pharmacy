import { zodResolver } from "@hookform/resolvers/zod";
import { createUserSchema, updateUserSchema, USER_STATUSES } from "@technova/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Plus, Search, ShieldOff, UserRoundX } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { StatusBadge } from "@/components/ui/Badge";
import { Button, IconButton } from "@/components/ui/Button";
import { Checkbox, Input, Select } from "@/components/ui/Field";
import { ConfirmDialog, Modal } from "@/components/ui/Modal";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, Pagination, TableShell, Td, Th, Toolbar, Tr } from "@/components/ui/Table";
import { TableSkeleton } from "@/components/ui/Cards";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { useListQuery } from "@/hooks/useListQuery";
import { api, apiList } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDateTime } from "@/utils/format";

interface UserRow {
  id: string;
  fullName: string;
  email: string;
  phone: string | null;
  status: string;
  language: string;
  branchId: string | null;
  branch: { id: string; name: string } | null;
  allBranches: boolean;
  /** Agences supplémentaires ouvertes à l'utilisateur. */
  branches: Array<{ id: string; code: string; name: string }>;
  roles: Array<{ id: string; code: string; name: string }>;
  mfaEnabled: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
}

interface RoleRow {
  id: string;
  code: string;
  name: string;
}

interface BranchRow {
  id: string;
  name: string;
}

const createForm = createUserSchema.omit({ roleIds: true, status: true }).extend({ roleIds: z.array(z.string()).min(1) });
type CreateValues = z.infer<typeof createForm>;
const editForm = updateUserSchema.omit({ roleIds: true, warehouseId: true }).extend({ roleIds: z.array(z.string()).min(1) });
type EditValues = z.infer<typeof editForm>;

export function UsersPage() {
  const { t } = useTranslation();
  const { can, user: me } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const list = useListQuery();
  const [editing, setEditing] = useState<UserRow | null>(null);
  const [creating, setCreating] = useState(false);
  const [statusTarget, setStatusTarget] = useState<UserRow | null>(null);
  const [resetTarget, setResetTarget] = useState<UserRow | null>(null);
  const [mfaTarget, setMfaTarget] = useState<UserRow | null>(null);

  const users = useQuery({
    queryKey: ["users", list.page, list.pageSize, list.q, list.filters],
    queryFn: () => apiList<UserRow>("/users", { query: { page: list.page, pageSize: list.pageSize, q: list.q, ...list.filters } }),
  });
  const roles = useQuery({ queryKey: ["roles"], queryFn: () => api<RoleRow[]>("/roles"), enabled: can("roles.view") || can("users.create") || can("users.update") });
  const branches = useQuery({ queryKey: ["branches"], queryFn: () => api<BranchRow[]>("/branches"), enabled: can("company.view") });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["users"] });

  const setStatus = useMutation({
    mutationFn: (input: { id: string; status: string }) => api(`/users/${input.id}/status`, { method: "POST", body: { status: input.status } }),
    onSuccess: () => {
      toast.success(t("users.statusUpdated"));
      setStatusTarget(null);
      void invalidate();
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });

  const resetMfa = useMutation({
    mutationFn: (id: string) => api(`/users/${id}/reset-mfa`, { method: "POST" }),
    onSuccess: () => {
      toast.success(t("users.mfaReset"));
      setMfaTarget(null);
      void invalidate();
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });

  const rows = users.data?.data ?? [];

  return (
    <>
      <PageHeader
        title={t("users.title")}
        subtitle={t("users.subtitle")}
        actions={can("users.create") ? <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setCreating(true)}>{t("users.new")}</Button> : null}
      />

      <Toolbar>
        <div className="relative min-w-64 flex-1">
          <Search className="text-ink-400 pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2" aria-hidden />
          <input
            value={list.search}
            onChange={(e) => list.setSearch(e.target.value)}
            placeholder={t("users.searchPlaceholder")}
            className="border-ink-200 bg-surface text-ink-900 h-10 w-full rounded-lg border ps-9 pe-3 text-sm"
            aria-label={t("common.search")}
          />
        </div>
        <Select label={t("common.status")} value={list.filters.status ?? ""} onChange={(e) => list.setFilter("status", e.target.value)} wrapperClassName="w-44">
          <option value="">{t("common.all")}</option>
          {USER_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`status.${s}`)}
            </option>
          ))}
        </Select>
        {roles.data ? (
          <Select label={t("users.role")} value={list.filters.roleId ?? ""} onChange={(e) => list.setFilter("roleId", e.target.value)} wrapperClassName="w-56">
            <option value="">{t("common.all")}</option>
            {roles.data.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </Select>
        ) : null}
      </Toolbar>

      {users.isLoading ? (
        <TableSkeleton columns={6} />
      ) : rows.length === 0 ? (
        <div className="card">
          <EmptyState title={t("users.empty")} description={t("users.emptyHint")} />
        </div>
      ) : (
        <TableShell minWidth="56rem">
          <thead>
            <tr>
              <Th>{t("users.name")}</Th>
              <Th>{t("users.role")}</Th>
              <Th>{t("common.branch")}</Th>
              <Th>{t("common.status")}</Th>
              <Th>{t("users.security")}</Th>
              <Th>{t("users.lastLogin")}</Th>
              <Th align="end">{t("common.actions")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Tr key={row.id} onClick={can("users.update") ? () => setEditing(row) : undefined}>
                <Td>
                  <p className="text-ink-900 font-semibold">{row.fullName}</p>
                  <p className="text-ink-500 text-xs">{row.email}</p>
                </Td>
                <Td>{row.roles.map((r) => r.name).join(", ")}</Td>
                <Td>{row.branch?.name ?? "—"}</Td>
                <Td>
                  <StatusBadge status={row.status} />
                </Td>
                <Td>
                  <span className="flex flex-wrap gap-1">
                    {row.mfaEnabled ? <StatusBadge status="VERIFIED" label={t("users.mfaOn")} /> : <StatusBadge status="INACTIVE" label={t("users.mfaOff")} />}
                    {row.mustChangePassword ? <StatusBadge status="PENDING" label={t("users.mustChange")} /> : null}
                  </span>
                </Td>
                <Td className="tabular text-xs">{row.lastLoginAt ? formatDateTime(row.lastLoginAt) : "—"}</Td>
                <Td align="end">
                  <span className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                    {can("users.manage") && row.id !== me?.id ? (
                      <>
                        <IconButton label={t("users.resetPassword")} icon={<KeyRound className="size-4" aria-hidden />} onClick={() => setResetTarget(row)} />
                        {row.mfaEnabled ? <IconButton label={t("users.resetMfaAction")} icon={<ShieldOff className="size-4" aria-hidden />} onClick={() => setMfaTarget(row)} /> : null}
                        <IconButton label={row.status === "ACTIVE" ? t("users.deactivate") : t("users.activate")} icon={<UserRoundX className="size-4" aria-hidden />} onClick={() => setStatusTarget(row)} />
                      </>
                    ) : null}
                  </span>
                </Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {users.data ? <Pagination {...users.data.meta} onPageChange={list.setPage} /> : null}

      {creating ? (
        <UserFormModal
          mode="create"
          roles={roles.data ?? []}
          branches={branches.data ?? []}
          onClose={() => setCreating(false)}
          onSaved={() => {
            setCreating(false);
            void invalidate();
          }}
        />
      ) : null}
      {editing ? (
        <UserFormModal
          mode="edit"
          user={editing}
          roles={roles.data ?? []}
          branches={branches.data ?? []}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void invalidate();
          }}
        />
      ) : null}
      {resetTarget ? <ResetPasswordModal user={resetTarget} onClose={() => setResetTarget(null)} /> : null}

      <ConfirmDialog
        open={statusTarget !== null}
        title={statusTarget?.status === "ACTIVE" ? t("users.deactivate") : t("users.activate")}
        message={statusTarget?.status === "ACTIVE" ? t("users.deactivateConfirm", { name: statusTarget?.fullName }) : t("users.activateConfirm", { name: statusTarget?.fullName })}
        destructive={statusTarget?.status === "ACTIVE"}
        loading={setStatus.isPending}
        onCancel={() => setStatusTarget(null)}
        onConfirm={() => statusTarget && setStatus.mutate({ id: statusTarget.id, status: statusTarget.status === "ACTIVE" ? "INACTIVE" : "ACTIVE" })}
      />
      <ConfirmDialog
        open={mfaTarget !== null}
        title={t("users.resetMfaAction")}
        message={t("users.resetMfaConfirm", { name: mfaTarget?.fullName })}
        destructive
        loading={resetMfa.isPending}
        onCancel={() => setMfaTarget(null)}
        onConfirm={() => mfaTarget && resetMfa.mutate(mfaTarget.id)}
      />
    </>
  );
}

function UserFormModal({ mode, user, roles, branches, onClose, onSaved }: { mode: "create" | "edit"; user?: UserRow; roles: RoleRow[]; branches: BranchRow[]; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<CreateValues | EditValues>({
    resolver: zodResolver(mode === "create" ? createForm : editForm),
    defaultValues:
      mode === "edit" && user
        ? { fullName: user.fullName, email: user.email, phone: user.phone ?? undefined, language: user.language as "fr" | "en", branchId: user.branchId, allBranches: user.allBranches, branchIds: user.branches.map((b) => b.id), roleIds: user.roles.map((r) => r.id) }
        : { language: "fr", mustChangePassword: true, allBranches: false, branchIds: [], roleIds: [] },
  });

  const selectedRoles = form.watch("roleIds") ?? [];
  const allBranches = form.watch("allBranches") ?? false;
  const defaultBranch = form.watch("branchId");
  const extraBranches = form.watch("branchIds") ?? [];
  const toggleBranch = (id: string) => {
    const next = extraBranches.includes(id) ? extraBranches.filter((b) => b !== id) : [...extraBranches, id];
    form.setValue("branchIds", next);
  };
  const toggleRole = (id: string) => {
    const next = selectedRoles.includes(id) ? selectedRoles.filter((r) => r !== id) : [...selectedRoles, id];
    form.setValue("roleIds", next, { shouldValidate: true });
  };

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      const body = { ...values, branchId: values.branchId || null, branchIds: values.allBranches ? [] : (values.branchIds ?? []).filter((b) => b !== values.branchId), phone: values.phone || undefined };
      if (mode === "create") await api("/users", { method: "POST", body });
      else await api(`/users/${user!.id}`, { method: "PATCH", body });
      toast.success(mode === "create" ? t("users.created") : t("users.updated"));
      onSaved();
    } catch (error) {
      setFormError(apiErrorMessage(error, t));
    }
  });

  const errors = form.formState.errors as Record<string, { message?: string } | undefined>;

  return (
    <Modal
      open
      title={mode === "create" ? t("users.new") : t("users.edit")}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="user-form" loading={form.formState.isSubmitting}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <form id="user-form" onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2" noValidate>
        {formError ? (
          <div className="sm:col-span-2">
            <p className="rounded-md border border-bad-100 bg-bad-50 px-3 py-2 text-sm text-bad-700" role="alert">
              {formError}
            </p>
          </div>
        ) : null}
        <Input label={t("users.name")} required error={errors.fullName ? t("common.required") : undefined} {...form.register("fullName")} />
        <Input label={t("auth.email")} type="email" required error={errors.email ? t("common.invalidEmail") : undefined} {...form.register("email")} />
        <Input label={t("common.phone")} error={errors.phone ? t("common.invalidPhone") : undefined} {...form.register("phone")} />
        <Select label={t("common.language")} {...form.register("language")}>
          <option value="fr">Français</option>
          <option value="en">English</option>
        </Select>
        <Select label={t("users.defaultBranch")} hint={t("users.defaultBranchHint")} {...form.register("branchId")}>
          <option value="">—</option>
          {branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </Select>
        {branches.length > 1 ? (
          <fieldset className="sm:col-span-2">
            <legend className="field-label">{t("users.branchAccess")}</legend>
            <Checkbox label={t("users.allBranches")} description={t("users.allBranchesHint")} {...form.register("allBranches")} />
            {!allBranches ? (
              <div className="mt-2 grid gap-2 sm:grid-cols-3">
                {branches.filter((b) => b.id !== defaultBranch).map((b) => (
                  <label key={b.id} className="text-ink-700 flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={extraBranches.includes(b.id)} onChange={() => toggleBranch(b.id)} className="accent-brand-600 size-4" />
                    {b.name}
                  </label>
                ))}
              </div>
            ) : null}
          </fieldset>
        ) : null}
        {mode === "create" ? (
          <Input label={t("auth.password")} type="password" autoComplete="new-password" required hint={t("auth.passwordPolicy")} error={errors.password ? t("auth.passwordPolicy") : undefined} {...form.register("password")} />
        ) : null}
        {mode === "create" ? (
          <div className="sm:col-span-2">
            <Checkbox label={t("users.mustChangeOnFirstLogin")} {...form.register("mustChangePassword")} />
          </div>
        ) : null}
        <fieldset className="sm:col-span-2">
          <legend className="field-label">
            {t("users.roles")} <span className="text-bad-500">*</span>
          </legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {roles.map((role) => (
              <label key={role.id} className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-sm ${selectedRoles.includes(role.id) ? "border-brand-300 bg-brand-50 text-brand-800" : "border-ink-200 text-ink-700"}`}>
                <input type="checkbox" checked={selectedRoles.includes(role.id)} onChange={() => toggleRole(role.id)} className="size-4 rounded border-ink-300 text-brand-600" />
                {role.name}
              </label>
            ))}
          </div>
          {errors.roleIds ? <p className="field-error">{t("users.roleRequired")}</p> : null}
        </fieldset>
      </form>
    </Modal>
  );
}

function ResetPasswordModal({ user, onClose }: { user: UserRow; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [formError, setFormError] = useState<string | null>(null);
  const schema = z.object({ newPassword: z.string().min(10), mustChangePassword: z.boolean() });
  const form = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema), defaultValues: { mustChangePassword: true } });
  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      await api(`/users/${user.id}/reset-password`, { method: "POST", body: values });
      toast.success(t("users.passwordReset"));
      onClose();
    } catch (error) {
      setFormError(apiErrorMessage(error, t));
    }
  });
  return (
    <Modal
      open
      title={t("users.resetPassword")}
      description={user.fullName}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="reset-form" loading={form.formState.isSubmitting}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <form id="reset-form" onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
        {formError ? (
          <p className="rounded-md border border-bad-100 bg-bad-50 px-3 py-2 text-sm text-bad-700" role="alert">
            {formError}
          </p>
        ) : null}
        <Input label={t("auth.newPassword")} type="password" autoComplete="new-password" required hint={t("auth.passwordPolicy")} error={form.formState.errors.newPassword ? t("auth.passwordPolicy") : undefined} {...form.register("newPassword")} />
        <Checkbox label={t("users.mustChangeOnFirstLogin")} {...form.register("mustChangePassword")} />
      </form>
    </Modal>
  );
}
