import { Injectable } from "@nestjs/common";
import type { AdminResetPasswordInput, CreateUserInput, ListUsersQuery, SetUserStatusInput, UpdateUserInput } from "@technova/shared";
import { TENANT_ADMIN_ROLE } from "@technova/shared";
import { diffFields, recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient } from "../../core/db.js";
import { BusinessRuleError, ForbiddenError, NotFoundError } from "../../core/errors.js";
import { assertBranchAccess } from "../../core/branches.js";
import { assertWithinLimit } from "../../core/license.js";
import { hashPassword } from "../../core/password.js";

const userSelect = {
  id: true,
  fullName: true,
  email: true,
  phone: true,
  status: true,
  language: true,
  branchId: true,
  allBranches: true,
  warehouseId: true,
  mustChangePassword: true,
  lastLoginAt: true,
  createdAt: true,
  updatedAt: true,
  branch: { select: { id: true, name: true } },
  branchAccess: { select: { branch: { select: { id: true, code: true, name: true } } } },
  roles: { select: { role: { select: { id: true, code: true, name: true } } } },
  mfaCredential: { select: { verifiedAt: true } },
} as const;

function shape<T extends { roles: Array<{ role: unknown }>; mfaCredential: { verifiedAt: Date | null } | null; branchAccess: Array<{ branch: unknown }> }>(user: T) {
  const { roles, mfaCredential, branchAccess, ...rest } = user;
  return { ...rest, roles: roles.map((r) => r.role), branches: branchAccess.map((b) => b.branch), mfaEnabled: Boolean(mfaCredential?.verifiedAt) };
}

@Injectable()
export class UsersService {
  private async assertRoles(db: DbClient, actor: RequestActor, roleIds: string[]): Promise<void> {
    const roles = await db.role.findMany({ where: { id: { in: roleIds }, tenantId: actor.tenantId }, select: { id: true, code: true } });
    if (roles.length !== new Set(roleIds).size) throw new NotFoundError("Rôle");
    // Seul un administrateur de la pharmacie peut en nommer un autre.
    if (roles.some((r) => r.code === TENANT_ADMIN_ROLE) && !actor.security.isTenantAdmin) {
      throw new ForbiddenError("Seul un administrateur de la pharmacie peut attribuer ce rôle");
    }
  }

  /**
   * Les agences d'un compte : elles doivent appartenir à la pharmacie, et on ne
   * donne accès qu'aux agences auxquelles on a soi-même accès. Seul un utilisateur
   * « toutes agences » peut en créer un autre.
   */
  private async assertBranches(db: DbClient, actor: RequestActor, input: { branchId?: string | null; branchIds?: string[]; allBranches?: boolean }): Promise<void> {
    const ids = [...new Set([...(input.branchId ? [input.branchId] : []), ...(input.branchIds ?? [])])];
    for (const id of ids) assertBranchAccess(actor, id);
    if (ids.length > 0) {
      const found = await db.branch.count({ where: { tenantId: actor.tenantId, id: { in: ids }, deletedAt: null } });
      if (found !== ids.length) throw new NotFoundError("Agence");
    }
    if (input.allBranches && actor.branchIds !== null) {
      throw new ForbiddenError("Seul un utilisateur ayant accès à toutes les agences peut accorder cet accès");
    }
  }

  async list(actor: RequestActor, query: ListUsersQuery) {
    const where = {
      tenantId: actor.tenantId,
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.branchId ? { OR: [{ branchId: query.branchId }, { branchAccess: { some: { branchId: query.branchId } } }] } : {}),
      // Un responsable d'agence ne voit que les comptes de ses agences.
      ...(actor.branchIds === null ? {} : { AND: [{ OR: [{ branchId: { in: actor.branchIds } }, { branchAccess: { some: { branchId: { in: actor.branchIds } } } }] }] }),
      ...(query.roleId ? { roles: { some: { roleId: query.roleId } } } : {}),
      ...(query.q
        ? { AND: [...(actor.branchIds === null ? [] : [{ OR: [{ branchId: { in: actor.branchIds } }, { branchAccess: { some: { branchId: { in: actor.branchIds } } } }] }]), { OR: [{ fullName: { contains: query.q, mode: "insensitive" as const } }, { email: { contains: query.q, mode: "insensitive" as const } }] }] }
        : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.user.findMany({ where, select: userSelect, orderBy: { fullName: "asc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.user.count({ where }),
    ]);
    return { data: rows.map(shape), total };
  }

  async get(actor: RequestActor, id: string) {
    const user = await prisma.user.findFirst({ where: { id, tenantId: actor.tenantId, deletedAt: null }, select: userSelect });
    if (!user) throw new NotFoundError("Utilisateur");
    return shape(user);
  }

  async create(actor: RequestActor, input: CreateUserInput, auditor: AuditActor) {
    const passwordHash = await hashPassword(input.password);
    return transaction(async (tx) => {
      await this.assertRoles(tx, actor, input.roleIds);
      await this.assertBranches(tx, actor, input);
      if (input.status !== "INACTIVE") await assertWithinLimit(tx, actor.tenantId, "users");
      const extraBranches = [...new Set(input.branchIds)].filter((id) => id !== input.branchId);
      const created = await tx.user.create({
        data: {
          tenantId: actor.tenantId,
          branchId: input.branchId ?? null,
          allBranches: input.allBranches,
          branchAccess: { create: extraBranches.map((branchId) => ({ branchId })) },
          warehouseId: input.warehouseId ?? null,
          fullName: input.fullName,
          email: input.email,
          phone: input.phone ?? null,
          passwordHash,
          language: input.language,
          status: input.status,
          mustChangePassword: input.mustChangePassword,
          createdById: actor.id,
          roles: { create: input.roleIds.map((roleId) => ({ roleId, assignedById: actor.id })) },
        },
        select: userSelect,
      });
      await recordAudit(tx, auditor, {
        action: "CREATE",
        module: "users",
        entityType: "user",
        entityId: created.id,
        summary: `Compte créé : ${created.fullName} <${created.email}>`,
        after: { fullName: created.fullName, email: created.email, roles: created.roles.map((r) => r.role.code), status: created.status },
      });
      return shape(created);
    });
  }

  async update(actor: RequestActor, id: string, input: UpdateUserInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await tx.user.findFirst({ where: { id, tenantId: actor.tenantId, deletedAt: null }, select: userSelect });
      if (!before) throw new NotFoundError("Utilisateur");
      if (input.roleIds) await this.assertRoles(tx, actor, input.roleIds);
      await this.assertBranches(tx, actor, input);
      const nextDefault = input.branchId !== undefined ? input.branchId : before.branchId;

      const after = await tx.user.update({
        where: { id },
        data: {
          ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
          ...(input.email !== undefined ? { email: input.email } : {}),
          ...(input.phone !== undefined ? { phone: input.phone } : {}),
          ...(input.language !== undefined ? { language: input.language } : {}),
          ...(input.branchId !== undefined ? { branchId: input.branchId } : {}),
          ...(input.allBranches !== undefined ? { allBranches: input.allBranches } : {}),
          ...(input.branchIds
            ? { branchAccess: { deleteMany: {}, create: [...new Set(input.branchIds)].filter((b) => b !== nextDefault).map((branchId) => ({ branchId })) } }
            : {}),
          ...(input.warehouseId !== undefined ? { warehouseId: input.warehouseId } : {}),
          updatedById: actor.id,
          ...(input.roleIds
            ? { roles: { deleteMany: {}, create: input.roleIds.map((roleId) => ({ roleId, assignedById: actor.id })) } }
            : {}),
        },
        select: userSelect,
      });
      const flat = (u: typeof before) => ({
        fullName: u.fullName, email: u.email, phone: u.phone, language: u.language, branchId: u.branchId, warehouseId: u.warehouseId,
        allBranches: u.allBranches, branches: u.branchAccess.map((b) => b.branch.code).sort(),
        roles: u.roles.map((r) => r.role.code).sort(),
      });
      await recordAudit(tx, auditor, {
        action: "UPDATE",
        module: "users",
        entityType: "user",
        entityId: id,
        summary: `Compte modifié : ${after.fullName}`,
        ...diffFields(flat(before), flat(after)),
      });
      return shape(after);
    });
  }

  async setStatus(actor: RequestActor, id: string, input: SetUserStatusInput, auditor: AuditActor) {
    if (id === actor.id) throw new BusinessRuleError("Vous ne pouvez pas changer le statut de votre propre compte", "BUSINESS_RULE", { messageKey: "errors.ownAccountStatus" });
    return transaction(async (tx) => {
      const before = await tx.user.findFirst({ where: { id, tenantId: actor.tenantId, deletedAt: null }, select: userSelect });
      if (!before) throw new NotFoundError("Utilisateur");
      // Réactiver un compte le fait compter de nouveau dans la limite du plan.
      if (before.status === "INACTIVE" && input.status !== "INACTIVE") await assertWithinLimit(tx, actor.tenantId, "users");
      const after = await tx.user.update({
        where: { id },
        data: { status: input.status, updatedById: actor.id, ...(input.status === "ACTIVE" ? { lockedUntil: null, failedLoginCount: 0 } : {}) },
        select: userSelect,
      });
      if (input.status !== "ACTIVE") {
        await tx.refreshToken.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: "deactivated" } });
      }
      await recordAudit(tx, auditor, {
        action: "STATUS_CHANGE",
        module: "users",
        entityType: "user",
        entityId: id,
        summary: `Statut ${before.status} → ${input.status}${input.reason ? ` (${input.reason})` : ""}`,
        before: { status: before.status },
        after: { status: after.status },
      });
      return shape(after);
    });
  }

  async resetPassword(actor: RequestActor, id: string, input: AdminResetPasswordInput, auditor: AuditActor): Promise<void> {
    const passwordHash = await hashPassword(input.newPassword);
    await transaction(async (tx) => {
      const user = await tx.user.findFirst({ where: { id, tenantId: actor.tenantId, deletedAt: null }, select: { id: true, fullName: true } });
      if (!user) throw new NotFoundError("Utilisateur");
      await tx.user.update({
        where: { id },
        data: { passwordHash, mustChangePassword: input.mustChangePassword, passwordChangedAt: new Date(), failedLoginCount: 0, lockedUntil: null, updatedById: actor.id },
      });
      await tx.refreshToken.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: "admin_reset" } });
      await recordAudit(tx, auditor, {
        action: "PASSWORD_RESET",
        module: "users",
        entityType: "user",
        entityId: id,
        summary: `Mot de passe réinitialisé par un administrateur pour ${user.fullName}`,
      });
    });
  }

  async remove(actor: RequestActor, id: string, auditor: AuditActor): Promise<void> {
    if (id === actor.id) throw new BusinessRuleError("Vous ne pouvez pas archiver votre propre compte", "BUSINESS_RULE", { messageKey: "errors.ownAccountStatus" });
    await transaction(async (tx) => {
      const user = await tx.user.findFirst({ where: { id, tenantId: actor.tenantId, deletedAt: null }, select: { id: true, fullName: true, email: true } });
      if (!user) throw new NotFoundError("Utilisateur");
      await tx.user.update({ where: { id }, data: { deletedAt: new Date(), status: "INACTIVE", updatedById: actor.id } });
      await tx.refreshToken.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: "archived" } });
      await recordAudit(tx, auditor, { action: "DELETE", module: "users", entityType: "user", entityId: id, summary: `Compte archivé : ${user.fullName} <${user.email}>` });
    });
  }
}
