import { SUPER_ADMIN_ROLE, WILDCARD_PERMISSION } from "@medpharma/shared";
import type { DbClient } from "./db.js";

/**
 * Résolution des permissions (§28). Les rôles et leurs droits vivent en base :
 * c'est une requête, pas une table codée en dur.
 */

export interface UserSecurity {
  roles: Array<{ id: string; code: string; name: string }>;
  permissions: string[];
  isSuperAdmin: boolean;
}

export async function loadUserSecurity(db: DbClient, userId: string): Promise<UserSecurity> {
  const assignments = await db.userRole.findMany({
    where: { userId },
    select: {
      role: {
        select: {
          id: true,
          code: true,
          name: true,
          permissions: { select: { permission: { select: { key: true } } } },
        },
      },
    },
  });

  const roles = assignments.map((a) => ({ id: a.role.id, code: a.role.code, name: a.role.name }));
  const permissions = new Set<string>();
  for (const a of assignments) for (const rp of a.role.permissions) permissions.add(rp.permission.key);

  const isSuperAdmin = roles.some((r) => r.code === SUPER_ADMIN_ROLE) || permissions.has(WILDCARD_PERMISSION);
  return { roles, permissions: [...permissions].sort(), isSuperAdmin };
}

export function hasPermission(security: UserSecurity, required: string): boolean {
  return security.isSuperAdmin || security.permissions.includes(required);
}

export function hasAnyPermission(security: UserSecurity, required: string[]): boolean {
  return security.isSuperAdmin || required.some((key) => security.permissions.includes(key));
}

export function hasAllPermissions(security: UserSecurity, required: string[]): boolean {
  return security.isSuperAdmin || required.every((key) => security.permissions.includes(key));
}
