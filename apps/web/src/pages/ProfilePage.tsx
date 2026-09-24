import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, LogOut, ShieldCheck, ShieldOff } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Badge } from "@/components/ui/Badge";
import { Button, IconButton } from "@/components/ui/Button";
import { Detail, SectionCard } from "@/components/ui/Cards";
import { Input, Select } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { PageHeader } from "@/components/ui/PageHeader";
import { TableShell, Td, Th, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDateTime } from "@/utils/format";

interface Session {
  sessionId: string;
  ipAddress: string | null;
  userAgent: string | null;
  startedAt: string;
  expiresAt: string;
}

export function ProfilePage() {
  const { t } = useTranslation();
  const { user, refreshUser, setLanguage } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [enrol, setEnrol] = useState<{ secret: string; qrDataUrl: string } | null>(null);
  const [code, setCode] = useState("");
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [disabling, setDisabling] = useState(false);
  const [disablePassword, setDisablePassword] = useState("");
  const [disableCode, setDisableCode] = useState("");

  const sessions = useQuery({ queryKey: ["sessions"], queryFn: () => api<Session[]>("/auth/sessions") });

  const beginEnrol = useMutation({
    mutationFn: () => api<{ secret: string; qrDataUrl: string }>("/auth/mfa/enrol", { method: "POST" }),
    onSuccess: (data) => setEnrol(data),
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });
  const enable = useMutation({
    mutationFn: () => api<{ backupCodes: string[] }>("/auth/mfa/enable", { method: "POST", body: { code } }),
    onSuccess: (data) => {
      setEnrol(null);
      setCode("");
      setBackupCodes(data.backupCodes);
      toast.success(t("profile.mfaEnabled"));
      void refreshUser();
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });
  const disable = useMutation({
    mutationFn: () => api("/auth/mfa/disable", { method: "POST", body: { password: disablePassword, code: disableCode } }),
    onSuccess: () => {
      setDisabling(false);
      setDisablePassword("");
      setDisableCode("");
      toast.success(t("profile.mfaDisabled"));
      void refreshUser();
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api(`/auth/sessions/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success(t("profile.sessionRevoked"));
      void queryClient.invalidateQueries({ queryKey: ["sessions"] });
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });

  if (!user) return null;

  return (
    <>
      <PageHeader title={t("profile.title")} subtitle={user.email} />
      {user.mfaSetupRequired ? <p className="bg-warn-50 text-warn-700 mb-4 rounded-lg px-3 py-2 text-sm font-medium" role="alert">{t("profile.mfaRequiredNotice")}</p> : null}
      <div className="grid gap-4 lg:grid-cols-2">
        <SectionCard title={t("profile.account")} bodyClassName="p-5">
          <dl className="grid gap-4 sm:grid-cols-2">
            <Detail label={t("users.name")}>{user.fullName}</Detail>
            <Detail label={t("auth.email")}>{user.email}</Detail>
            <Detail label={t("users.roles")}>{user.roles.map((r) => r.name).join(", ")}</Detail>
            <Detail label={t("common.branch")}>{user.branchName ?? "—"}</Detail>
            <Detail label={t("users.lastLogin")}>{user.lastLoginAt ? formatDateTime(user.lastLoginAt) : "—"}</Detail>
            <Detail label={t("common.language")}>
              <Select label="" aria-label={t("common.language")} value={user.language} onChange={(e) => void setLanguage(e.target.value as "fr" | "en")} wrapperClassName="-mt-5 max-w-48">
                <option value="fr">Français</option>
                <option value="en">English</option>
              </Select>
            </Detail>
          </dl>
          <div className="mt-5">
            <Link to="/changer-mot-de-passe">
              <Button variant="secondary" icon={<KeyRound className="size-4" aria-hidden />}>
                {t("auth.changePassword")}
              </Button>
            </Link>
          </div>
        </SectionCard>

        <SectionCard title={t("profile.mfa")} subtitle={t("profile.mfaHint")} actions={user.mfaEnabled ? <Badge tone="success" dot>{t("users.mfaOn")}</Badge> : <Badge tone="neutral" dot>{t("users.mfaOff")}</Badge>} bodyClassName="p-5">
          {user.mfaEnabled ? (
            <Button variant="danger" icon={<ShieldOff className="size-4" aria-hidden />} onClick={() => setDisabling(true)}>
              {t("profile.disableMfa")}
            </Button>
          ) : (
            <Button icon={<ShieldCheck className="size-4" aria-hidden />} loading={beginEnrol.isPending} onClick={() => beginEnrol.mutate()}>
              {t("profile.enableMfa")}
            </Button>
          )}
        </SectionCard>
      </div>

      <SectionCard title={t("profile.sessions")} subtitle={t("profile.sessionsHint")} className="mt-4">
        <TableShell>
          <thead>
            <tr>
              <Th>{t("profile.startedAt")}</Th>
              <Th>{t("audit.ip")}</Th>
              <Th>{t("profile.device")}</Th>
              <Th>{t("profile.expiresAt")}</Th>
              <Th align="end">{t("common.actions")}</Th>
            </tr>
          </thead>
          <tbody>
            {(sessions.data ?? []).map((s) => (
              <Tr key={s.sessionId}>
                <Td className="tabular text-xs">{formatDateTime(s.startedAt)}</Td>
                <Td className="font-mono text-xs">{s.ipAddress ?? "—"}</Td>
                <Td className="max-w-md truncate text-xs">{s.userAgent ?? "—"}</Td>
                <Td className="tabular text-xs">{formatDateTime(s.expiresAt)}</Td>
                <Td align="end">
                  <IconButton label={t("profile.revoke")} icon={<LogOut className="size-4" aria-hidden />} onClick={() => revoke.mutate(s.sessionId)} />
                </Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      </SectionCard>

      {enrol ? (
        <Modal
          open
          title={t("profile.enableMfa")}
          description={t("profile.scanHint")}
          onClose={() => setEnrol(null)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setEnrol(null)}>
                {t("common.cancel")}
              </Button>
              <Button loading={enable.isPending} disabled={code.length !== 6} onClick={() => enable.mutate()}>
                {t("auth.verify")}
              </Button>
            </>
          }
        >
          <div className="flex flex-col items-center gap-4">
            <img src={enrol.qrDataUrl} alt="" className="size-52 rounded-lg border border-ink-200 bg-white p-2" />
            <p className="text-ink-500 text-center text-xs">
              {t("profile.manualSecret")} <code className="text-ink-800 select-all font-mono" dir="ltr">{enrol.secret}</code>
            </p>
            <Input label={t("auth.mfaCode")} inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} wrapperClassName="w-48" />
          </div>
        </Modal>
      ) : null}

      {backupCodes ? (
        <Modal open title={t("profile.backupCodes")} description={t("profile.backupCodesHint")} onClose={() => setBackupCodes(null)} footer={<Button onClick={() => setBackupCodes(null)}>{t("profile.savedCodes")}</Button>}>
          <ul className="grid grid-cols-2 gap-2 font-mono text-sm" dir="ltr">
            {backupCodes.map((c) => (
              <li key={c} className="bg-ink-50 rounded-md px-3 py-2 text-center">
                {c}
              </li>
            ))}
          </ul>
        </Modal>
      ) : null}

      {disabling ? (
        <Modal
          open
          title={t("profile.disableMfa")}
          onClose={() => setDisabling(false)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setDisabling(false)}>
                {t("common.cancel")}
              </Button>
              <Button variant="danger" loading={disable.isPending} onClick={() => disable.mutate()}>
                {t("profile.disableMfa")}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-4">
            <Input label={t("auth.password")} type="password" autoComplete="current-password" value={disablePassword} onChange={(e) => setDisablePassword(e.target.value)} />
            <Input label={t("auth.mfaCode")} inputMode="numeric" value={disableCode} onChange={(e) => setDisableCode(e.target.value.replace(/\D/g, "").slice(0, 6))} />
          </div>
        </Modal>
      ) : null}
    </>
  );
}
