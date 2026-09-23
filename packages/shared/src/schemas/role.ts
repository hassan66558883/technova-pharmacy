import { z } from "zod";
import { codeSchema } from "./common.js";

export const createRoleSchema = z.object({
  code: codeSchema.transform((v) => v.toUpperCase()),
  name: z.string().trim().min(2).max(80),
  nameAr: z.string().trim().max(80).optional(),
  description: z.string().trim().max(500).optional(),
  permissionKeys: z.array(z.string().min(3).max(80)).default([]),
});
export type CreateRoleInput = z.infer<typeof createRoleSchema>;

export const updateRoleSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  nameAr: z.string().trim().max(80).nullable().optional(),
  description: z.string().trim().max(500).nullable().optional(),
  permissionKeys: z.array(z.string().min(3).max(80)).optional(),
});
export type UpdateRoleInput = z.infer<typeof updateRoleSchema>;
