import { z } from "zod";
import { emailSchema, languageSchema, passwordSchema } from "./common.js";

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Mot de passe requis").max(128),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const totpCodeSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, "Le code doit contenir 6 chiffres");

export const mfaVerifySchema = z.object({
  challengeToken: z.string().min(20).max(2000),
  code: z.union([totpCodeSchema, z.string().trim().regex(/^[A-Za-z0-9-]{8,12}$/, "Code de secours invalide")]),
});
export type MfaVerifyInput = z.infer<typeof mfaVerifySchema>;

export const mfaEnableSchema = z.object({
  code: totpCodeSchema,
});
export type MfaEnableInput = z.infer<typeof mfaEnableSchema>;

export const mfaDisableSchema = z.object({
  password: z.string().min(1).max(128),
  code: totpCodeSchema,
});
export type MfaDisableInput = z.infer<typeof mfaDisableSchema>;

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "Mot de passe actuel requis").max(128),
    newPassword: passwordSchema,
  })
  .refine((v) => v.currentPassword !== v.newPassword, {
    path: ["newPassword"],
    message: "Le nouveau mot de passe doit différer de l'actuel",
  });
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

export const forgotPasswordSchema = z.object({ email: emailSchema });
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;

export const resetPasswordSchema = z.object({
  token: z.string().min(20).max(200),
  newPassword: passwordSchema,
});
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

export const updatePreferencesSchema = z.object({
  language: languageSchema,
});
export type UpdatePreferencesInput = z.infer<typeof updatePreferencesSchema>;

export const switchBranchSchema = z.object({ branchId: z.uuid({ message: "Agence invalide" }) });
export type SwitchBranchInput = z.infer<typeof switchBranchSchema>;
