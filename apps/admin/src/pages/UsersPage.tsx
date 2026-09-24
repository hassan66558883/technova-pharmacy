import { PLATFORM_ROLES } from "@technova/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorLine } from "@/components/common";
import { PageHeader } from "@/components/Layout";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { TableSkeleton } from "@/components/ui/Cards";
import { Input, Select } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { ErrorNotice } from "@/components/ui/Spinner";
import { TableShell, Td, Th, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDateTime } from "@/utils/format";
import type { PlatformUserRow } from "@/types";

/** Les comptes TECHNOTCHAD : rôle, statut, second facteur, réinitialisation du mot de passe. */
export function UsersPage() {
  const { t } = useTranslation();
  const { user: me } = useAuth();
  const toast = useToast();
  const [editing, setEditing] = useState<PlatformUserRow | "new" | null>(null);
  const [temporary, setTemporary] = useState<{ email: string; password: string } | null>(null);
  const users = useQuery({ queryKey: ["platform-users"], queryFn: () => api<PlatformUserRow[]>("/platform/users") });
  const reset = useMutation({
    mutationFn: (u: PlatformUserRow) => api<{ temporaryPassword?: string; password?: string }>(`/platform/users/${u.id}/reset-password`, { method: "POST" }).then((r) => ({ email: u.email, password: r.temporaryPassword ?? r.password ?? "" })),
    onSuccess: (r) => setTemporary(r),
    onError: (err) => toast.error(apiErrorMessage(err, t)),
  });
  return (
    <>
      <PageHeader title={t("users.title")} subtitle={t("users.subtitle")} actions={<Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setEditing("new")}>{t("users.new")}</Button>} />
      {users.error ? (
        <ErrorNotice message={apiErrorMessage(users.error, t)} />
      ) : users.isLoading ? (
        <TableSkeleton columns={6} />
      ) : (
        <TableShell minWidth="56rem">
          <thead><tr><Th>{t("users.name")}</Th><Th>{t("users.role")}</Th><Th>{t("users.mfa")}</Th><Th>{t("users.lastLogin")}</Th><Th>{t("common.status")}</Th><Th /></tr></thead>
          <tbody>
            {(users.data ?? []).map((u) => (
              <Tr key={u.id} onClick={() => setEditing(u)}>
                <Td><span className="text-ink-900 font-semibold">{u.fullName}</span><span className="text-ink-500 block text-xs">{u.email}</span></Td>
                <Td>{t(`roles.${u.role}`)}</Td>
                <Td>{u.mfaEnabled ? <Badge tone="success">{t("users.mfaOn")}</Badge> : <Badge tone="warning">{t("users.mfaOff")}</Badge>}</Td>
                <Td className="tabular text-xs">{u.lastLoginAt ? formatDateTime(u.lastLoginAt) : "—"}{u.mustChangePassword ? <span className="text-warn-700 block">{t("users.mustChange")}</span> : null}</Td>
                <Td><StatusBadge status={u.status} label={t(`common.${u.status === "ACTIVE" ? "active" : "inactive"}`)} /></Td>
                <Td align="end">
                  {u.id !== me?.id ? (
                    <Button size="sm" variant="ghost" icon={<KeyRound className="size-4" aria-hidden />} loading={reset.isPending && reset.variables?.id === u.id} onClick={(e) => { e.stopPropagation(); reset.mutate(u); }}>{t("users.reset")}</Button>
                  ) : null}
                </Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {editing ? <UserModal user={editing === "new" ? null : editing} isSelf={editing !== "new" && editing.id === me?.id} onClose={() => setEditing(null)} /> : null}
      {temporary ? (
        <Modal open title={t("users.tempTitle")} onClose={() => setTemporary(null)} footer={<Button onClick={() => setTemporary(null)}>{t("common.close")}</Button>}>
          <div className="flex flex-col gap-3 text-sm">
            <p>{t("users.tempHint", { email: temporary.email })}</p>
            <p className="bg-ink-50 rounded-lg p-3 text-center font-mono text-lg font-bold select-all">{temporary.password}</p>
          </div>
        </Modal>
      ) : null}
    </>
  );
}

function UserModal({ user, isSelf, onClose }: { user: PlatformUserRow | null; isSelf: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [f, setF] = useState({ fullName: user?.fullName ?? "", email: user?.email ?? "", phone: user?.phone ?? "", role: user?.role ?? "SUPPORT", status: user?.status ?? "ACTIVE", language: user?.language ?? "fr", password: "" });
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const save = useMutation({
    mutationFn: () =>
      user
        ? api(`/platform/users/${user.id}`, { method: "PATCH", body: { fullName: f.fullName.trim(), phone: f.phone.trim() || null, role: f.role, status: f.status, language: f.language } })
        : api("/platform/users", { method: "POST", body: { fullName: f.fullName.trim(), email: f.email.trim(), phone: f.phone.trim() || null, role: f.role, password: f.password, language: f.language } }),
    onSuccess: () => {
      toast.success(t("users.saved", { name: f.fullName }));
      void queryClient.invalidateQueries({ queryKey: ["platform-users"] });
      onClose();
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const valid = f.fullName.trim().length >= 2 && (user || (f.email.includes("@") && f.password.length >= 10));
  return (
    <Modal open title={user ? user.fullName : t("users.new")} onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button><Button loading={save.isPending} disabled={!valid} onClick={() => { setError(null); save.mutate(); }}>{t("common.save")}</Button></>}>
      <div className="flex flex-col gap-3">
        <Input label={t("users.name")} value={f.fullName} onChange={(e) => set({ fullName: e.target.value })} required />
        <Input type="email" label={t("users.email")} value={f.email} onChange={(e) => set({ email: e.target.value })} disabled={Boolean(user)} required />
        <Input label={t("users.phone")} value={f.phone} onChange={(e) => set({ phone: e.target.value })} />
        <div className="grid grid-cols-2 gap-3">
          <Select label={t("users.role")} value={f.role} onChange={(e) => set({ role: e.target.value })} disabled={isSelf}>
            {PLATFORM_ROLES.map((r) => <option key={r} value={r}>{t(`roles.${r}`)}</option>)}
          </Select>
          <Select label={t("users.language")} value={f.language} onChange={(e) => set({ language: e.target.value })}>
            <option value="fr">Français</option>
            <option value="en">English</option>
          </Select>
        </div>
        {user ? (
          <Select label={t("common.status")} value={f.status} onChange={(e) => set({ status: e.target.value })} disabled={isSelf}>
            <option value="ACTIVE">{t("common.active")}</option>
            <option value="INACTIVE">{t("common.inactive")}</option>
          </Select>
        ) : (
          <Input type="password" label={t("users.password")} value={f.password} onChange={(e) => set({ password: e.target.value })} autoComplete="new-password" hint={t("users.passwordHint")} required />
        )}
        <p className="text-ink-500 text-xs">{t(`roleHints.${f.role}`)}</p>
        <ErrorLine message={error} />
      </div>
    </Modal>
  );
}
