import { Injectable } from "@nestjs/common";
import type { AdminResetPasswordInput, CreateUserInput, ListUsersQuery, SetUserStatusInput, UpdateUserInput } from "@medpharma/shared";
import { SUPER_ADMIN_ROLE } from "@medpharma/shared";
import { diffFields, recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient } from "../../core/db.js";
import { BusinessRuleError, ForbiddenError, NotFoundError } from "../../core/errors.js";
import { hashPassword } from "../../core/password.js";

const userSelect = {
  id: true,
  fullName: true,
  email: true,
  phone: true,
  status: true,
  language: true,
  branchId: true,
  warehouseId: true,
  mustChangePassword: true,
  lastLoginAt: true,
  createdAt: true,
  updatedAt: true,
  branch: { select: { id: true, name: true } },
  roles: { select: { role: { select: { id: true, code: true, name: true } } } },
  mfaCredential: { select: { verifiedAt: true } },
} as const;

function shape<T extends { roles: Array<{ role: unknown }>; mfaCredential: { verifiedAt: Date | null } | null }>(user: T) {
  const { roles, mfaCredential, ...rest } = user;
  return { ...rest, roles: roles.map((r) => r.role), mfaEnabled: Boolean(mfaCredential?.verifiedAt) };
}

@Injectable()
export class UsersService {
  private async assertRoles(db: DbClient, actor: RequestActor, roleIds: string[]): Promise<void> {
    const roles = await db.role.findMany({ where: { id: { in: roleIds }, companyId: actor.companyId }, select: { id: true, code: true } });
    if (roles.length !== new Set(roleIds).size) throw new NotFoundError("Rôle");
    // Seul un super administrateur peut en nommer un autre.
    if (roles.some((r) => r.code === SUPER_ADMIN_ROLE) && !actor.security.isSuperAdmin) {
      throw new ForbiddenError("Seul un super administrateur peut attribuer ce rôle");
    }
  }

  async list(actor: RequestActor, query: ListUsersQuery) {
    const where = {
      companyId: actor.companyId,
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.branchId ? { branchId: query.branchId } : {}),
      ...(query.roleId ? { roles: { some: { roleId: query.roleId } } } : {}),
      ...(query.q
        ? { OR: [{ fullName: { contains: query.q, mode: "insensitive" as const } }, { email: { contains: query.q, mode: "insensitive" as const } }] }
        : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.user.findMany({ where, select: userSelect, orderBy: { fullName: "asc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.user.count({ where }),
    ]);
    return { data: rows.map(shape), total };
  }

  async get(actor: RequestActor, id: string) {
    const user = await prisma.user.findFirst({ where: { id, companyId: actor.companyId, deletedAt: null }, select: userSelect });
    if (!user) throw new NotFoundError("Utilisateur");
    return shape(user);
  }

  async create(actor: RequestActor, input: CreateUserInput, auditor: AuditActor) {
    const passwordHash = await hashPassword(input.password);
    return transaction(async (tx) => {
      await this.assertRoles(tx, actor, input.roleIds);
      const created = await tx.user.create({
        data: {
          companyId: actor.companyId,
          branchId: input.branchId ?? null,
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
      const before = await tx.user.findFirst({ where: { id, companyId: actor.companyId, deletedAt: null }, select: userSelect });
      if (!before) throw new NotFoundError("Utilisateur");
      if (input.roleIds) await this.assertRoles(tx, actor, input.roleIds);

      const after = await tx.user.update({
        where: { id },
        data: {
          ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
          ...(input.email !== undefined ? { email: input.email } : {}),
          ...(input.phone !== undefined ? { phone: input.phone } : {}),
          ...(input.language !== undefined ? { language: input.language } : {}),
          ...(input.branchId !== undefined ? { branchId: input.branchId } : {}),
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
      const before = await tx.user.findFirst({ where: { id, companyId: actor.companyId, deletedAt: null }, select: userSelect });
      if (!before) throw new NotFoundError("Utilisateur");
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
      const user = await tx.user.findFirst({ where: { id, companyId: actor.companyId, deletedAt: null }, select: { id: true, fullName: true } });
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
      const user = await tx.user.findFirst({ where: { id, companyId: actor.companyId, deletedAt: null }, select: { id: true, fullName: true, email: true } });
      if (!user) throw new NotFoundError("Utilisateur");
      await tx.user.update({ where: { id }, data: { deletedAt: new Date(), status: "INACTIVE", updatedById: actor.id } });
      await tx.refreshToken.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: "archived" } });
      await recordAudit(tx, auditor, { action: "DELETE", module: "users", entityType: "user", entityId: id, summary: `Compte archivé : ${user.fullName} <${user.email}>` });
    });
  }
}
