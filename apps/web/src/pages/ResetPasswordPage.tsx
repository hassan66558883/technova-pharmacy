import { zodResolver } from "@hookform/resolvers/zod";
import { passwordSchema } from "@medpharma/shared";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { z } from "zod";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Field";
import { ErrorNotice } from "@/components/ui/Spinner";
import { useToast } from "@/contexts/ToastContext";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";

const schema = z
  .object({ newPassword: passwordSchema, confirm: z.string() })
  .refine((v) => v.newPassword === v.confirm, { path: ["confirm"], message: "mismatch" });
type FormValues = z.infer<typeof schema>;

export function ResetPasswordPage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const token = params.get("token") ?? "";
  const [formError, setFormError] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<FormValues>({ resolver: zodResolver(schema) });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      await api("/auth/reset-password", { method: "POST", body: { token, newPassword: values.newPassword }, skipRefresh: true });
      toast.success(t("auth.resetDone"));
      navigate("/connexion", { replace: true });
    } catch (error) {
      setFormError(apiErrorMessage(error, t));
    }
  });

  if (!token) {
    return (
      <div className="flex flex-col gap-4">
        <ErrorNotice message={t("errors.resetLinkInvalid")} />
        <Link to="/mot-de-passe-oublie" className="text-center text-sm text-brand-700 hover:underline">
          {t("auth.forgotPassword")}
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <div>
        <h2 className="text-lg font-semibold text-ink-900">{t("auth.resetTitle")}</h2>
        <p className="mt-0.5 text-sm text-ink-500">{t("auth.passwordPolicy")}</p>
      </div>
      {formError ? <ErrorNotice message={formError} /> : null}
      <Input label={t("auth.newPassword")} type="password" autoComplete="new-password" autoFocus required error={formState.errors.newPassword ? t("auth.passwordPolicy") : undefined} {...register("newPassword")} />
      <Input label={t("auth.confirmPassword")} type="password" autoComplete="new-password" required error={formState.errors.confirm ? t("auth.passwordMismatch") : undefined} {...register("confirm")} />
      <Button type="submit" loading={formState.isSubmitting} className="w-full">
        {t("auth.resetSubmit")}
      </Button>
    </form>
  );
}
