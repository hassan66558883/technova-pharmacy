import { Injectable, type CanActivate, type ExecutionContext } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { PLATFORM_ROLE_PERMISSIONS, type PlatformRole } from "@technova/shared";
import type { Request } from "express";
import { recordAuditSafe } from "../audit.js";
import { auditActorFrom, clientIp } from "../context.js";
import { asSystem, currentScope, prisma } from "../db.js";
import { AppError, ForbiddenError, UnauthenticatedError } from "../errors.js";
import { loadEntitlements } from "../license.js";
import { readSetting } from "../../modules/settings/settings.service.js";
import { loadUserSecurity, type UserSecurity } from "../permissions.js";
import { hashToken, verifyAccessToken, verifyPlatformAccessToken } from "../tokens.js";
import {
  ALLOW_INACTIVE_LICENSE,
  ALLOW_MFA_SETUP,
  ALLOW_PASSWORD_CHANGE,
  ALLOW_READ_ONLY_WRITE,
  ANY_PERMISSION,
  IS_PUBLIC,
  PERMISSIONS,
  PLATFORM_PERMISSIONS,
  PLATFORM_ROUTE,
  REQUIRED_FEATURES,
} from "./decorators.js";

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function setScope(tenantId: string | null, bypass: boolean): void {
  const scope = currentScope();
  if (!scope) throw new Error("Contexte de base absent : le middleware scopeMiddleware n'est pas monté");
  scope.tenantId = tenantId;
  scope.bypass = bypass;
}

/**
 * Résout l'acteur d'une requête et pose le contexte de base.
 *
 * Deux espaces strictement séparés :
 *   · les routes `@PlatformRoute()` n'acceptent qu'un jeton de l'administration
 *     TECHNOVA (compte TECHNOTCHAD) et travaillent en contexte plateforme ;
 *   · toutes les autres n'acceptent qu'un jeton de pharmacie (ou une clé d'API),
 *     et travaillent dans le seul contexte de cette pharmacie : la RLS refuse le
 *     reste, même à un service qui oublierait de filtrer.
 *
 * Les permissions sont relues en base à chaque requête, pas lues dans le jeton —
 * un changement de rôle ou une désactivation prend effet tout de suite. La
 * licence (état, fonctionnalités) est relue toutes les 30 secondes au plus.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  private meta<T>(key: string, context: ExecutionContext): T | undefined {
    return this.reflector.getAllAndOverride<T>(key, [context.getHandler(), context.getClass()]);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (this.meta<boolean>(IS_PUBLIC, context)) return true;
    const req = context.switchToHttp().getRequest<Request>();
    if (this.meta<boolean>(PLATFORM_ROUTE, context)) return this.authenticatePlatform(req, context);

    const header = req.get("authorization");
    const apiKey = req.get("x-api-key");
    if (!header?.startsWith("Bearer ") && apiKey) return this.authenticateApiKey(req, apiKey.trim(), context);
    if (!header?.startsWith("Bearer ")) throw new UnauthenticatedError("Authentification requise", "UNAUTHENTICATED", "errors.unauthenticated");
    const claims = await verifyAccessToken(header.slice(7).trim());

    // Le locataire vient du jeton, jamais du client. La lecture du compte se fait
    // déjà sous la RLS de ce locataire : un jeton forgé pour une autre pharmacie
    // ne retrouve pas l'utilisateur.
    setScope(claims.tenantId, false);
    const user = await prisma.user.findFirst({
      where: { id: claims.sub, deletedAt: null },
      select: {
        id: true, email: true, fullName: true, status: true, tenantId: true, branchId: true, allBranches: true,
        warehouseId: true, language: true, mustChangePassword: true, lockedUntil: true,
        branchAccess: { select: { branchId: true } },
        mfaCredential: { select: { verifiedAt: true } },
      },
    });

    if (!user || user.tenantId !== claims.tenantId) throw new UnauthenticatedError("Ce compte n'existe plus", "UNAUTHENTICATED", "errors.accountGone");
    if (user.status !== "ACTIVE") throw new UnauthenticatedError("Ce compte n'est pas actif", "ACCOUNT_INACTIVE", "errors.accountInactive");
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new UnauthenticatedError("Ce compte est temporairement verrouillé", "ACCOUNT_LOCKED", "errors.accountLocked");
    }

    const security = await loadUserSecurity(prisma, user.id);
    const entitlements = await loadEntitlements(user.tenantId);
    const branchIds = user.allBranches || security.isTenantAdmin
      ? null
      : [...new Set([...(user.branchId ? [user.branchId] : []), ...user.branchAccess.map((b) => b.branchId)])];
    const requestedBranch = claims.branchId ?? user.branchId;
    const branchId = requestedBranch && (branchIds === null || branchIds.includes(requestedBranch)) ? requestedBranch : (branchIds?.[0] ?? user.branchId);

    req.actor = {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      tenantId: user.tenantId,
      branchId,
      branchIds,
      warehouseId: user.warehouseId,
      language: user.language === "en" ? "en" : "fr",
      mustChangePassword: user.mustChangePassword,
      sessionId: claims.sid,
      security,
      features: entitlements.features,
      licenseAccess: entitlements.access,
      kind: "USER",
    };

    // Un utilisateur qui doit changer son mot de passe n'atteint que ce qui le lui permet.
    if (user.mustChangePassword && !this.meta<boolean>(ALLOW_PASSWORD_CHANGE, context)) {
      throw new ForbiddenError("Vous devez changer votre mot de passe avant de continuer");
    }
    // La pharmacie exige la 2FA de ses administrateurs : tant qu'elle n'est pas
    // activée, l'administrateur n'atteint que ce qui permet de l'activer.
    if (security.isTenantAdmin && !user.mfaCredential?.verifiedAt && !this.meta<boolean>(ALLOW_MFA_SETUP, context) && (await readSetting<boolean>(prisma, claims.tenantId, "security.mfaRequiredForAdmins"))) {
      throw new AppError("MFA_REQUIRED", "Activez la vérification en deux étapes avant de continuer", 403, { messageKey: "errors.mfaSetupRequired" });
    }
    this.enforceLicense(req, context);
    return true;
  }

  /** Licence suspendue ou expirée : on bloque ; en période de grâce : lecture seule. */
  private enforceLicense(req: Request, context: ExecutionContext): void {
    const actor = req.actor!;
    if (this.meta<boolean>(ALLOW_INACTIVE_LICENSE, context)) return;
    if (actor.licenseAccess === "BLOCKED") {
      throw new AppError("LICENSE_INACTIVE", "L'abonnement de votre pharmacie est suspendu ou expiré. Contactez TECHNOTCHAD.", 402, {
        messageKey: "errors.licenseInactive",
      });
    }
    if (actor.licenseAccess === "READ_ONLY" && !READ_METHODS.has(req.method) && !this.meta<boolean>(ALLOW_READ_ONLY_WRITE, context)) {
      throw new AppError("LICENSE_READ_ONLY", "Votre abonnement a expiré : la pharmacie est en lecture seule jusqu'au renouvellement.", 402, {
        messageKey: "errors.licenseReadOnly",
      });
    }
  }

  /** Intégration externe : une clé d'API, rattachée à une pharmacie, limitée à ses portées. */
  private async authenticateApiKey(req: Request, rawKey: string, context: ExecutionContext): Promise<boolean> {
    const key = await asSystem(() =>
      prisma.apiKey.findUnique({
        where: { keyHash: hashToken(rawKey) },
        select: { id: true, tenantId: true, name: true, prefix: true, scopes: true, expiresAt: true, revokedAt: true },
      }),
    );
    if (!key || key.revokedAt || (key.expiresAt && key.expiresAt <= new Date())) {
      throw new UnauthenticatedError("Clé d'API invalide ou révoquée", "TOKEN_INVALID", "errors.apiKeyInvalid");
    }
    const entitlements = await loadEntitlements(key.tenantId);
    if (!entitlements.features.includes("API")) {
      throw new AppError("FEATURE_NOT_IN_PLAN", "L'accès par API n'est pas inclus dans l'abonnement de cette pharmacie", 403, { messageKey: "errors.featureNotInPlan" });
    }
    setScope(key.tenantId, false);
    void asSystem(() => prisma.apiKey.update({ where: { id: key.id }, data: { lastUsedAt: new Date(), lastUsedIp: clientIp(req) } })).catch(() => undefined);

    const security: UserSecurity = { roles: [], permissions: [...key.scopes].sort(), isTenantAdmin: false };
    req.actor = {
      id: key.id,
      email: `${key.prefix}@api`,
      fullName: key.name,
      tenantId: key.tenantId,
      branchId: null,
      branchIds: null,
      warehouseId: null,
      language: "fr",
      mustChangePassword: false,
      sessionId: key.id,
      security,
      features: entitlements.features,
      licenseAccess: entitlements.access,
      kind: "API_KEY",
    };
    // Une clé d'API ne fait que lire : les écritures restent signées par une personne.
    if (!READ_METHODS.has(req.method)) {
      throw new ForbiddenError("Une clé d'API ne peut que consulter : les écritures exigent un compte utilisateur");
    }
    this.enforceLicense(req, context);
    return true;
  }

  private async authenticatePlatform(req: Request, context: ExecutionContext): Promise<boolean> {
    const header = req.get("authorization");
    if (!header?.startsWith("Bearer ")) throw new UnauthenticatedError("Authentification requise", "UNAUTHENTICATED", "errors.unauthenticated");
    const claims = await verifyPlatformAccessToken(header.slice(7).trim());
    setScope(null, true);
    const user = await prisma.platformUser.findUnique({
      where: { id: claims.sub },
      select: { id: true, email: true, fullName: true, role: true, status: true, mustChangePassword: true, lockedUntil: true },
    });
    if (!user || user.status !== "ACTIVE") throw new UnauthenticatedError("Ce compte n'est pas actif", "ACCOUNT_INACTIVE", "errors.accountInactive");
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new UnauthenticatedError("Ce compte est temporairement verrouillé", "ACCOUNT_LOCKED", "errors.accountLocked");
    }
    const permissions = [...(PLATFORM_ROLE_PERMISSIONS[user.role as PlatformRole] ?? [])];
    req.platformActor = { id: user.id, email: user.email, fullName: user.fullName, role: user.role, permissions, sessionId: claims.sid };

    if (user.mustChangePassword && !this.meta<boolean>(ALLOW_PASSWORD_CHANGE, context)) {
      throw new ForbiddenError("Vous devez changer votre mot de passe avant de continuer");
    }
    const required = this.meta<string[]>(PLATFORM_PERMISSIONS, context) ?? [];
    if (!required.every((key) => (permissions as string[]).includes(key))) {
      void recordAuditSafe(auditActorFrom(req), {
        action: "PERMISSION_DENIED",
        module: "platform",
        summary: `Refusé ${req.method} ${req.originalUrl} (requiert ${required.join(", ")})`,
      });
      throw new ForbiddenError();
    }
    return true;
  }
}

/** Garde une route par une ou plusieurs permissions de la pharmacie. Les refus sont audités. */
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
      actor.security.isTenantAdmin ||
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

/** Garde une route par les fonctionnalités du plan de la pharmacie. */
@Injectable()
export class FeatureGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<string[] | undefined>(REQUIRED_FEATURES, [context.getHandler(), context.getClass()]);
    if (!required?.length) return true;
    const req = context.switchToHttp().getRequest<Request>();
    const actor = req.actor;
    if (!actor) return true; // route plateforme ou publique : pas de plan en jeu
    if (required.some((code) => actor.features.includes(code))) return true;
    void recordAuditSafe(auditActorFrom(req), {
      action: "LICENSE_DENIED",
      module: "security",
      summary: `Fonctionnalité absente du plan : ${required.join(" ou ")} (${req.method} ${req.originalUrl})`,
    });
    throw new AppError("FEATURE_NOT_IN_PLAN", "Cette fonctionnalité n'est pas incluse dans l'abonnement de votre pharmacie", 403, {
      messageKey: "errors.featureNotInPlan",
      messageParams: { feature: required.join(", ") },
    });
  }
}
