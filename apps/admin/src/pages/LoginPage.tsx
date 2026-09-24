import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { ErrorLine } from "@/components/common";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Field";
import { useAuth } from "@/contexts/AuthContext";
import { apiErrorMessage } from "@/services/errors";

/** Connexion des comptes TECHNOTCHAD, avec le second facteur quand il est activé. */
export function LoginPage() {
  const { t } = useTranslation();
  const { login, verifyMfa } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [challenge, setChallenge] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (challenge) {
        await verifyMfa(challenge, code.trim());
        navigate("/", { replace: true });
      } else {
        const result = await login(email.trim(), password);
        if (result.status === "mfa") setChallenge(result.challengeToken);
        else navigate("/", { replace: true });
      }
    } catch (err) {
      setError(apiErrorMessage(err, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="from-navy-950 via-navy-900 to-brand-700 flex min-h-dvh items-center justify-center bg-gradient-to-br px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center gap-2 text-center text-white">
          <img src="/brand/logo-white.svg" alt="TECHNOVA PHARMACY — TECHNOTCHAD" className="h-16 w-auto" />
          <p className="text-sm text-white/70">{t("login.subtitle")}</p>
        </div>
        <form onSubmit={(e) => void submit(e)} className="bg-surface flex flex-col gap-4 rounded-2xl p-6 shadow-lg">
          <h1 className="text-ink-900 text-lg font-bold">{challenge ? t("login.mfaTitle") : t("login.title")}</h1>
          {challenge ? (
            <Input label={t("login.code")} value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" autoFocus required hint={t("login.codeHint")} />
          ) : (
            <>
              <Input type="email" label={t("login.email")} value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" autoFocus required />
              <Input type="password" label={t("login.password")} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
            </>
          )}
          <ErrorLine message={error} />
          <Button type="submit" loading={busy} disabled={challenge ? code.trim().length < 6 : !email || !password}>{challenge ? t("login.verify") : t("login.submit")}</Button>
          {challenge ? <Button variant="ghost" onClick={() => { setChallenge(null); setCode(""); }}>{t("common.back")}</Button> : null}
        </form>
        <p className="mt-6 text-center text-xs text-white/50">{t("app.tagline")}</p>
      </div>
    </div>
  );
}
