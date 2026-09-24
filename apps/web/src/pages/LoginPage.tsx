import { zodResolver } from "@hookform/resolvers/zod";
import { KeyRound } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { z } from "zod";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Field";
import { ErrorNotice } from "@/components/ui/Spinner";
import { useAuth } from "@/contexts/AuthContext";
import { apiErrorMessage } from "@/services/errors";

const schema = z.object({ email: z.email(), password: z.string().min(1) });
type FormValues = z.infer<typeof schema>;

const codeSchema = z.object({ code: z.string().trim().min(6).max(12) });
type CodeValues = z.infer<typeof codeSchema>;

export function LoginPage() {
  const { t } = useTranslation();
  const { signIn, verifyMfa } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [formError, setFormError] = useState<string | null>(null);
  // Déconnecté pour inactivité : on le dit une fois, à l'écran de connexion.
  const [idleNotice] = useState(() => {
    try {
      const flagged = sessionStorage.getItem("technova.idleLogout") === "1";
      sessionStorage.removeItem("technova.idleLogout");
      return flagged;
    } catch {
      return false;
    }
  });
  const [challenge, setChallenge] = useState<string | null>(null);

  const form = useForm<FormValues>({ resolver: zodResolver(schema) });
  const codeForm = useForm<CodeValues>({ resolver: zodResolver(codeSchema) });

  const goHome = (mustChangePassword: boolean) => {
    const from = (location.state as { from?: { pathname: string } } | null)?.from?.pathname;
    navigate(mustChangePassword ? "/changer-mot-de-passe" : (from ?? "/"), { replace: true });
  };

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      const outcome = await signIn(values.email, values.password);
      if (outcome.kind === "mfa") setChallenge(outcome.challengeToken);
      else goHome(outcome.user.mustChangePassword);
    } catch (error) {
      setFormError(apiErrorMessage(error, t));
    }
  });

  const onCode = codeForm.handleSubmit(async (values) => {
    if (!challenge) return;
    setFormError(null);
    try {
      const user = await verifyMfa(challenge, values.code);
      goHome(user.mustChangePassword);
    } catch (error) {
      setFormError(apiErrorMessage(error, t));
    }
  });

  if (challenge) {
    return (
      <form onSubmit={onCode} className="flex flex-col gap-4" noValidate>
        <div className="flex items-start gap-3">
          <span className="bg-brand-50 text-brand-600 grid size-10 shrink-0 place-items-center rounded-lg">
            <KeyRound className="size-5" aria-hidden />
          </span>
          <div>
            <h2 className="text-lg font-semibold text-ink-900">{t("auth.mfaTitle")}</h2>
            <p className="mt-0.5 text-sm text-ink-500">{t("auth.mfaSubtitle")}</p>
          </div>
        </div>
        {formError ? <ErrorNotice message={formError} /> : null}
        <Input label={t("auth.mfaCode")} inputMode="numeric" autoComplete="one-time-code" autoFocus required error={codeForm.formState.errors.code ? t("common.required") : undefined} {...codeForm.register("code")} />
        <Button type="submit" loading={codeForm.formState.isSubmitting} className="w-full">
          {t("auth.verify")}
        </Button>
        <button type="button" onClick={() => setChallenge(null)} className="text-center text-sm text-brand-700 hover:underline">
          {t("common.back")}
        </button>
      </form>
    );
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <div>
        <h2 className="text-lg font-semibold text-ink-900">{t("auth.signInTitle")}</h2>
        <p className="mt-0.5 text-sm text-ink-500">{t("auth.signInSubtitle")}</p>
      </div>
      {formError ? <ErrorNotice message={formError} /> : null}
      {idleNotice && !formError ? <p className="bg-warn-50 text-warn-700 rounded-lg px-3 py-2 text-sm" role="status">{t("auth.idleLoggedOut")}</p> : null}
      <Input label={t("auth.email")} type="email" autoComplete="username" autoFocus required error={form.formState.errors.email ? t("common.required") : undefined} {...form.register("email")} />
      <Input label={t("auth.password")} type="password" autoComplete="current-password" required error={form.formState.errors.password ? t("common.required") : undefined} {...form.register("password")} />
      <Button type="submit" loading={form.formState.isSubmitting} className="w-full">
        {form.formState.isSubmitting ? t("auth.signingIn") : t("auth.signIn")}
      </Button>
      <Link to="/mot-de-passe-oublie" className="text-center text-sm text-brand-700 hover:underline">
        {t("auth.forgotPassword")}
      </Link>
    </form>
  );
}
