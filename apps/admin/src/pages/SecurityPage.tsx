import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorLine } from "@/components/common";
import { PageHeader } from "@/components/Layout";
import { Button } from "@/components/ui/Button";
import { SectionCard } from "@/components/ui/Cards";
import { Input } from "@/components/ui/Field";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDateTime } from "@/utils/format";

/** Le compte connecté : mot de passe (obligatoire après une réinitialisation) et second facteur. */
export function SecurityPage() {
  const { t } = useTranslation();
  const { user, logout, reload } = useAuth();
  const toast = useToast();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [pwError, setPwError] = useState<string | null>(null);
  const [enrolment, setEnrolment] = useState<{ secret: string; qrDataUrl: string } | null>(null);
  const [code, setCode] = useState("");
  const [disablePassword, setDisablePassword] = useState("");
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [mfaError, setMfaError] = useState<string | null>(null);

  const changePassword = useMutation({
    mutationFn: () => api("/platform/auth/change-password", { method: "POST", body: { currentPassword: current, newPassword: next } }),
    onSuccess: async () => {
      toast.success(t("security.passwordChanged"));
      await logout();
    },
    onError: (err) => setPwError(apiErrorMessage(err, t)),
  });
  const enrol = useMutation({
    mutationFn: () => api<{ secret: string; qrDataUrl: string }>("/platform/auth/mfa/enrol", { method: "POST" }),
    onSuccess: (data) => { setEnrolment(data); setMfaError(null); },
    onError: (err) => setMfaError(apiErrorMessage(err, t)),
  });
  const enable = useMutation({
    mutationFn: () => api<{ backupCodes: string[] }>("/platform/auth/mfa/enable", { method: "POST", body: { code: code.trim() } }),
    onSuccess: async (data) => { setBackupCodes(data.backupCodes); setEnrolment(null); setCode(""); await reload(); },
    onError: (err) => setMfaError(apiErrorMessage(err, t)),
  });
  const disable = useMutation({
    mutationFn: () => api("/platform/auth/mfa/disable", { method: "POST", body: { password: disablePassword, code: code.trim() } }),
    onSuccess: async () => { toast.success(t("security.mfaDisabled")); setCode(""); setDisablePassword(""); await reload(); },
    onError: (err) => setMfaError(apiErrorMessage(err, t)),
  });

  const passwordValid = current && next.length >= 10 && next === confirm && next !== current;
  return (
    <>
      <PageHeader title={t("security.title")} subtitle={user ? t("security.subtitle", { email: user.email, date: formatDateTime(user.lastLoginAt) }) : undefined} />
      {user?.mustChangePassword ? <p className="bg-warn-50 text-warn-700 mb-4 rounded-lg px-3 py-2 text-sm font-medium">{t("security.mustChange")}</p> : null}
      <div className="grid gap-5 lg:grid-cols-2">
        <SectionCard title={t("security.password")}>
          <div className="flex flex-col gap-3">
            <Input type="password" label={t("security.current")} value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required />
            <Input type="password" label={t("security.new")} value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" hint={t("security.rules")} required />
            <Input type="password" label={t("security.confirm")} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" error={confirm && confirm !== next ? t("security.mismatch") : undefined} required />
            <ErrorLine message={pwError} />
            <Button loading={changePassword.isPending} disabled={!passwordValid} onClick={() => { setPwError(null); changePassword.mutate(); }}>{t("security.change")}</Button>
          </div>
        </SectionCard>
        <SectionCard title={t("security.mfa")}>
          {backupCodes ? (
            <div className="flex flex-col gap-3">
              <p className="text-good-700 text-sm font-medium">{t("security.mfaEnabled")}</p>
              <p className="text-ink-600 text-sm">{t("security.backupCodes")}</p>
              <ul className="bg-ink-50 grid grid-cols-2 gap-1 rounded-lg p-3 font-mono text-sm">{backupCodes.map((c) => <li key={c}>{c}</li>)}</ul>
              <Button variant="secondary" onClick={() => setBackupCodes(null)}>{t("security.saved")}</Button>
            </div>
          ) : user?.mfaEnabled ? (
            <div className="flex flex-col gap-3">
              <p className="text-good-700 text-sm font-medium">{t("security.mfaOn")}</p>
              <Input type="password" label={t("security.current")} value={disablePassword} onChange={(e) => setDisablePassword(e.target.value)} />
              <Input label={t("security.code")} value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" />
              <ErrorLine message={mfaError} />
              <Button variant="danger" loading={disable.isPending} disabled={!disablePassword || code.trim().length < 6} onClick={() => { setMfaError(null); disable.mutate(); }}>{t("security.disable")}</Button>
            </div>
          ) : enrolment ? (
            <div className="flex flex-col gap-3">
              <p className="text-ink-600 text-sm">{t("security.scan")}</p>
              <img src={enrolment.qrDataUrl} alt={t("security.qr")} className="size-44 self-center rounded-lg bg-white p-2" />
              <p className="text-ink-500 text-center font-mono text-xs break-all">{enrolment.secret}</p>
              <Input label={t("security.code")} value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoFocus />
              <ErrorLine message={mfaError} />
              <Button loading={enable.isPending} disabled={code.trim().length < 6} onClick={() => { setMfaError(null); enable.mutate(); }}>{t("security.enable")}</Button>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <p className="text-ink-600 text-sm">{t("security.mfaOff")}</p>
              <ErrorLine message={mfaError} />
              <Button variant="secondary" loading={enrol.isPending} onClick={() => enrol.mutate()}>{t("security.start")}</Button>
            </div>
          )}
        </SectionCard>
      </div>
    </>
  );
}
