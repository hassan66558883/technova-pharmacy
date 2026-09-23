import { Injectable } from "@nestjs/common";
import { PERMISSION_CATALOGUE, SUPER_ADMIN_ROLE, WILDCARD_PERMISSION, type CreateRoleInput, type UpdateRoleInput } from "@medpharma/shared";
import { diffFields, recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient } from "../../core/db.js";
import { BusinessRuleError, NotFoundError, ValidationError } from "../../core/errors.js";

const roleSelect = {
  id: true,
  code: true,
  name: true,
  nameAr: true,
  description: true,
  isSystem: true,
  createdAt: true,
  updatedAt: true,
  permissions: { select: { permission: { select: { key: true } } } },
  _count: { select: { users: true } },
} as const;

function shape(role: { permissions: Array<{ permission: { key: string } }>; _count: { users: number } } & Record<string, unknown>) {
  const { permissions, _count, ...rest } = role;
  return { ...rest, permissionKeys: permissions.map((p) => p.permission.key).sort(), userCount: _count.users };
}

@Injectable()
export class RolesService {
  async list(actor: RequestActor) {
    const roles = await prisma.role.findMany({ where: { companyId: actor.companyId }, select: roleSelect, orderBy: [{ isSystem: "desc" }, { name: "asc" }] });
    return roles.map(shape);
  }

  async get(actor: RequestActor, id: string) {
    const role = await prisma.role.findFirst({ where: { id, companyId: actor.companyId }, select: roleSelect });
    if (!role) throw new NotFoundError("Rôle");
    return shape(role);
  }

  /** Le catalogue, pour l'éditeur de rôles. */
  catalogue() {
    return PERMISSION_CATALOGUE;
  }

  private async resolvePermissions(db: DbClient, keys: string[]): Promise<string[]> {
    const unique = [...new Set(keys)];
    if (unique.includes(WILDCARD_PERMISSION)) {
      throw new ValidationError("Le joker ne peut être accordé qu'au super administrateur", [{ path: "body.permissionKeys", message: "Joker interdit" }]);
    }
    const rows = await db.permission.findMany({ where: { key: { in: unique } }, select: { id: true, key: true } });
    if (rows.length !== unique.length) {
      const known = new Set(rows.map((r) => r.key));
      const unknown = unique.filter((k) => !known.has(k));
      throw new ValidationError("Permissions inconnues", unknown.map((k) => ({ path: "body.permissionKeys", message: `Inconnue : ${k}` })));
    }
    return rows.map((r) => r.id);
  }

  async create(actor: RequestActor, input: CreateRoleInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const permissionIds = await this.resolvePermissions(tx, input.permissionKeys);
      const role = await tx.role.create({
        data: {
          companyId: actor.companyId,
          code: input.code,
          name: input.name,
          nameAr: input.nameAr ?? null,
          description: input.description ?? null,
          isSystem: false,
          permissions: { create: permissionIds.map((permissionId) => ({ permissionId })) },
        },
        select: roleSelect,
      });
      await recordAudit(tx, auditor, {
        action: "CREATE",
        module: "roles",
        entityType: "role",
        entityId: role.id,
        summary: `Rôle créé : ${role.name} (${role.code})`,
        after: { code: role.code, name: role.name, permissionKeys: input.permissionKeys },
      });
      return shape(role);
    });
  }

  async update(actor: RequestActor, id: string, input: UpdateRoleInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await tx.role.findFirst({ where: { id, companyId: actor.companyId }, select: roleSelect });
      if (!before) throw new NotFoundError("Rôle");
      if (before.code === SUPER_ADMIN_ROLE) {
        throw new BusinessRuleError("Le rôle super administrateur ne peut pas être modifié", "IMMUTABLE_RECORD", { messageKey: "errors.superAdminImmutable" });
      }
      const permissionIds = input.permissionKeys ? await this.resolvePermissions(tx, input.permissionKeys) : null;
      const after = await tx.role.update({
        where: { id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.nameAr !== undefined ? { nameAr: input.nameAr } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(permissionIds ? { permissions: { deleteMany: {}, create: permissionIds.map((permissionId) => ({ permissionId })) } } : {}),
        },
        select: roleSelect,
      });
      const flat = (r: typeof before) => ({ name: r.name, nameAr: r.nameAr, description: r.description, permissionKeys: r.permissions.map((p) => p.permission.key).sort() });
      await recordAudit(tx, auditor, {
        action: "UPDATE",
        module: "roles",
        entityType: "role",
        entityId: id,
        summary: `Rôle modifié : ${after.name}`,
        ...diffFields(flat(before), flat(after)),
      });
      return shape(after);
    });
  }

  async remove(actor: RequestActor, id: string, auditor: AuditActor): Promise<void> {
    await transaction(async (tx) => {
      const role = await tx.role.findFirst({ where: { id, companyId: actor.companyId }, select: { id: true, code: true, name: true, isSystem: true, _count: { select: { users: true } } } });
      if (!role) throw new NotFoundError("Rôle");
      if (role.isSystem) throw new BusinessRuleError("Un rôle système ne peut pas être supprimé", "IMMUTABLE_RECORD", { messageKey: "errors.systemRoleImmutable" });
      if (role._count.users > 0) throw new BusinessRuleError("Ce rôle est encore attribué à des utilisateurs", "CONFLICT", { messageKey: "errors.roleInUse" });
      await tx.role.delete({ where: { id } });
      await recordAudit(tx, auditor, { action: "DELETE", module: "roles", entityType: "role", entityId: id, summary: `Rôle supprimé : ${role.name} (${role.code})` });
    });
  }
}
