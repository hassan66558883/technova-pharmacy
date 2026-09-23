import { Injectable, type CanActivate, type ExecutionContext } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";
import { recordAuditSafe } from "../audit.js";
import { auditActorFrom } from "../context.js";
import { prisma } from "../db.js";
import { ForbiddenError, UnauthenticatedError } from "../errors.js";
import { loadUserSecurity } from "../permissions.js";
import { verifyAccessToken } from "../tokens.js";
import { ALLOW_PASSWORD_CHANGE, ANY_PERMISSION, IS_PUBLIC, PERMISSIONS } from "./decorators.js";

/**
 * Résout l'acteur d'une requête : vérifie le jeton, puis relit le compte et
 * ses permissions en base. Les permissions ne sont délibérément pas lues dans
 * le jeton — un changement de rôle ou une désactivation prend effet à la
 * requête suivante, pas dans quinze minutes.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [context.getHandler(), context.getClass()]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest<Request>();
    const header = req.get("authorization");
    if (!header?.startsWith("Bearer ")) throw new UnauthenticatedError("Authentification requise", "UNAUTHENTICATED", "errors.unauthenticated");
    const claims = await verifyAccessToken(header.slice(7).trim());

    const user = await prisma.user.findFirst({
      where: { id: claims.sub, deletedAt: null },
      select: {
        id: true, email: true, fullName: true, status: true, companyId: true, branchId: true,
        warehouseId: true, customerId: true, language: true, mustChangePassword: true, lockedUntil: true,
      },
    });

    if (!user) throw new UnauthenticatedError("Ce compte n'existe plus", "UNAUTHENTICATED", "errors.accountGone");
    if (user.status !== "ACTIVE") throw new UnauthenticatedError("Ce compte n'est pas actif", "ACCOUNT_INACTIVE", "errors.accountInactive");
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new UnauthenticatedError("Ce compte est temporairement verrouillé", "ACCOUNT_LOCKED", "errors.accountLocked");
    }

    const security = await loadUserSecurity(prisma, user.id);
    req.actor = {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      companyId: user.companyId,
      branchId: claims.branchId ?? user.branchId,
      warehouseId: user.warehouseId,
      customerId: user.customerId,
      language: user.language === "ar" ? "ar" : "fr",
      mustChangePassword: user.mustChangePassword,
      sessionId: claims.sid,
      security,
    };

    // Un utilisateur qui doit changer son mot de passe n'atteint que ce qui le lui permet.
    const allowPasswordChange = this.reflector.getAllAndOverride<boolean>(ALLOW_PASSWORD_CHANGE, [context.getHandler(), context.getClass()]);
    if (user.mustChangePassword && !allowPasswordChange) {
      throw new ForbiddenError("Vous devez changer votre mot de passe avant de continuer");
    }
    return true;
  }
}

/** Garde une route par une ou plusieurs permissions (§28). Les refus sont audités. */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const all = this.reflector.getAllAndOverride<string[] | undefined>(PERMISSIONS, [context.getHandler(), context.getClass()]);
    const any = this.reflector.getAllAndOverride<string[] | undefined>(ANY_PERMISSION, [context.getHandler(), context.getClass()]);
    if (!all?.length && !any?.length) return true;

    const req = context.switchToHttp().getRequest<Request>();
    const actor = req.actor;
    if (!actor) throw new UnauthenticatedError();

    const granted =
      actor.security.isSuperAdmin ||
      ((!all?.length || all.every((key) => actor.security.permissions.includes(key))) &&
        (!any?.length || any.some((key) => actor.security.permissions.includes(key))));

    if (!granted) {
      void recordAuditSafe(auditActorFrom(req), {
        action: "PERMISSION_DENIED",
        module: "security",
        summary: `Refusé ${req.method} ${req.originalUrl} (requiert ${[...(all ?? []), ...(any ?? [])].join(", ")})`,
      });
      throw new ForbiddenError();
    }
    return true;
  }
}
