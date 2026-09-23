import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { z } from "zod";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Field";
import { ErrorNotice } from "@/components/ui/Spinner";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";

const schema = z.object({ email: z.email() });
type FormValues = z.infer<typeof schema>;

export function ForgotPasswordPage() {
  const { t } = useTranslation();
  const [done, setDone] = useState(false);
  const [devToken, setDevToken] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<FormValues>({ resolver: zodResolver(schema) });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      const result = await api<{ token?: string } | null>("/auth/forgot-password", { method: "POST", body: values, skipRefresh: true });
      setDevToken(result?.token ?? null);
      setDone(true);
    } catch (error) {
      setFormError(apiErrorMessage(error, t));
    }
  });

  if (done) {
    return (
      <div className="flex flex-col gap-4">
        <h2 className="text-lg font-semibold text-ink-900">{t("auth.forgotTitle")}</h2>
        <p className="text-sm text-ink-700">{t("auth.forgotSent")}</p>
        {devToken ? (
          <p className="rounded-md border border-warn-100 bg-warn-50 px-3 py-2 text-xs text-warn-700">
            {t("auth.forgotDevHint")}{" "}
            <Link to={`/reinitialiser-mot-de-passe?token=${devToken}`} className="font-semibold underline">
              {t("auth.resetNow")}
            </Link>
          </p>
        ) : null}
        <Link to="/connexion" className="text-center text-sm text-brand-700 hover:underline">
          {t("auth.backToSignIn")}
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <div>
        <h2 className="text-lg font-semibold text-ink-900">{t("auth.forgotTitle")}</h2>
        <p className="mt-0.5 text-sm text-ink-500">{t("auth.forgotSubtitle")}</p>
      </div>
      {formError ? <ErrorNotice message={formError} /> : null}
      <Input label={t("auth.email")} type="email" autoComplete="username" autoFocus required error={formState.errors.email ? t("common.required") : undefined} {...register("email")} />
      <Button type="submit" loading={formState.isSubmitting} className="w-full">
        {t("auth.sendResetLink")}
      </Button>
      <Link to="/connexion" className="text-center text-sm text-brand-700 hover:underline">
        {t("auth.backToSignIn")}
      </Link>
    </form>
  );
}
