import { z } from "zod";
import { USER_STATUSES } from "../constants/statuses.js";
import { emailSchema, languageSchema, paginationSchema, passwordSchema, phoneSchema } from "./common.js";

export const createUserSchema = z.object({
  fullName: z.string().trim().min(2, "Nom requis").max(120),
  email: emailSchema,
  phone: phoneSchema.optional(),
  password: passwordSchema,
  mustChangePassword: z.boolean().default(true),
  language: languageSchema.default("fr"),
  branchId: z.uuid().nullable().optional(),
  /** Agences supplémentaires accessibles (en plus de l'agence par défaut). */
  branchIds: z.array(z.uuid()).max(100).default([]),
  allBranches: z.boolean().default(false),
  warehouseId: z.uuid().nullable().optional(),
  roleIds: z.array(z.uuid()).min(1, "Au moins un rôle est requis"),
  status: z.enum(USER_STATUSES).default("ACTIVE"),
});
export type CreateUserInput = z.infer<typeof createUserSchema>;

export const updateUserSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  email: emailSchema.optional(),
  phone: phoneSchema.nullable().optional(),
  language: languageSchema.optional(),
  branchId: z.uuid().nullable().optional(),
  branchIds: z.array(z.uuid()).max(100).optional(),
  allBranches: z.boolean().optional(),
  warehouseId: z.uuid().nullable().optional(),
  roleIds: z.array(z.uuid()).min(1).optional(),
});
export type UpdateUserInput = z.infer<typeof updateUserSchema>;

export const setUserStatusSchema = z.object({
  status: z.enum(USER_STATUSES),
  reason: z.string().trim().max(500).optional(),
});
export type SetUserStatusInput = z.infer<typeof setUserStatusSchema>;

export const adminResetPasswordSchema = z.object({
  newPassword: passwordSchema,
  mustChangePassword: z.boolean().default(true),
});
export type AdminResetPasswordInput = z.infer<typeof adminResetPasswordSchema>;

export const listUsersSchema = paginationSchema.extend({
  status: z.enum(USER_STATUSES).optional(),
  roleId: z.uuid().optional(),
  branchId: z.uuid().optional(),
});
export type ListUsersQuery = z.infer<typeof listUsersSchema>;
