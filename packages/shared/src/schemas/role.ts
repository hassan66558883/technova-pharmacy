import { z } from "zod";
import { codeSchema } from "./common.js";

export const createRoleSchema = z.object({
  code: codeSchema.transform((v) => v.toUpperCase()),
  name: z.string().trim().min(2).max(80),
  nameEn: z.string().trim().max(80).optional(),
  description: z.string().trim().max(500).optional(),
  permissionKeys: z.array(z.string().min(3).max(80)).default([]),
});
export type CreateRoleInput = z.infer<typeof createRoleSchema>;

export const updateRoleSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  nameEn: z.string().trim().max(80).nullable().optional(),
  description: z.string().trim().max(500).nullable().optional(),
  permissionKeys: z.array(z.string().min(3).max(80)).optional(),
});
export type UpdateRoleInput = z.infer<typeof updateRoleSchema>;

// --- Clés d'API -------------------------------------------------------------

/** Une clé d'intégration : ses portées sont des permissions, jamais celles qui gèrent les accès. */
export const createApiKeySchema = z.object({
  name: z.string().trim().min(2).max(80),
  scopes: z.array(z.string().trim().min(3).max(60)).min(1, "Au moins une permission").max(200),
  expiresAt: z.iso.date().nullish(),
});
export type CreateApiKeyInput = z.infer<typeof createApiKeySchema>;

/** Les permissions qu'une clé d'API ne peut jamais porter : la gestion des comptes, des rôles et des clés. */
export const API_KEY_FORBIDDEN_PREFIXES = ["users.", "roles.", "api_keys.", "settings.", "company."] as const;

/**
 * Une clé d'API est une intégration en lecture : consulter, exporter,
 * imprimer. Les écritures restent aux personnes, dont chaque action est
 * signée d'un compte.
 */
export const API_KEY_ACTIONS = ["view", "export", "print"] as const;

export function isApiKeyScope(key: string): boolean {
  const action = key.slice(key.lastIndexOf(".") + 1);
  return (API_KEY_ACTIONS as readonly string[]).includes(action) && !API_KEY_FORBIDDEN_PREFIXES.some((p) => key.startsWith(p));
}
