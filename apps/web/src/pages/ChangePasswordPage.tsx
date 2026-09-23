import { zodResolver } from "@hookform/resolvers/zod";
import { passwordSchema } from "@medpharma/shared";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { z } from "zod";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Field";
import { ErrorNotice } from "@/components/ui/Spinner";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";

const schema = z
  .object({ currentPassword: z.string().min(1), newPassword: passwordSchema, confirm: z.string() })
  .refine((v) => v.newPassword === v.confirm, { path: ["confirm"], message: "mismatch" })
  .refine((v) => v.newPassword !== v.currentPassword, { path: ["newPassword"], message: "same" });
type FormValues = z.infer<typeof schema>;

export function ChangePasswordPage() {
  const { t } = useTranslation();
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [formError, setFormError] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<FormValues>({ resolver: zodResolver(schema) });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      await api("/auth/change-password", { method: "POST", body: { currentPassword: values.currentPassword, newPassword: values.newPassword } });
      toast.success(t("auth.passwordChanged"));
      await signOut();
      navigate("/connexion", { replace: true });
    } catch (error) {
      setFormError(apiErrorMessage(error, t));
    }
  });

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <div>
        <h2 className="text-lg font-semibold text-ink-900">{t("auth.changePassword")}</h2>
        <p className="mt-0.5 text-sm text-ink-500">{user?.mustChangePassword ? t("auth.mustChangeHint") : t("auth.passwordPolicy")}</p>
      </div>
      {formError ? <ErrorNotice message={formError} /> : null}
      <Input label={t("auth.currentPassword")} type="password" autoComplete="current-password" autoFocus required error={formState.errors.currentPassword ? t("common.required") : undefined} {...register("currentPassword")} />
      <Input label={t("auth.newPassword")} type="password" autoComplete="new-password" required error={formState.errors.newPassword ? (formState.errors.newPassword.message === "same" ? t("auth.passwordSame") : t("auth.passwordPolicy")) : undefined} {...register("newPassword")} />
      <Input label={t("auth.confirmPassword")} type="password" autoComplete="new-password" required error={formState.errors.confirm ? t("auth.passwordMismatch") : undefined} {...register("confirm")} />
      <Button type="submit" loading={formState.isSubmitting} className="w-full">
        {t("auth.changePasswordSubmit")}
      </Button>
      {!user?.mustChangePassword ? (
        <button type="button" onClick={() => navigate(-1)} className="text-center text-sm text-brand-700 hover:underline">
          {t("common.back")}
        </button>
      ) : null}
    </form>
  );
}
