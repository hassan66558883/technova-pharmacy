import { createParamDecorator, SetMetadata, type ExecutionContext } from "@nestjs/common";
import type { Request } from "express";
import type { ZodType } from "zod";
import { auditActorFrom, requestContextFrom, requireActor, requirePlatformActor } from "../context.js";
import { ValidationError } from "../errors.js";

/**
 * Décorateurs HTTP.
 *
 * Validation à la frontière : rien n'atteint un service avant d'avoir été
 * analysé par un schéma zod, et c'est la valeur analysée — pas la requête brute
 * — que le contrôleur reçoit.
 */

export const IS_PUBLIC = "technova:public";
export const ALLOW_PASSWORD_CHANGE = "technova:allow-password-change";
export const PERMISSIONS = "technova:permissions";
export const ANY_PERMISSION = "technova:any-permission";
export const REQUIRED_FEATURES = "technova:features";
export const ALLOW_INACTIVE_LICENSE = "technova:allow-inactive-license";
export const ALLOW_READ_ONLY_WRITE = "technova:allow-read-only-write";
export const ALLOW_MFA_SETUP = "technova:allow-mfa-setup";
export const PLATFORM_ROUTE = "technova:platform";
export const PLATFORM_PERMISSIONS = "technova:platform-permissions";

/** Route accessible sans session. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Route atteignable même quand un changement de mot de passe est exigé. */
export const AllowPasswordChange = () => SetMetadata(ALLOW_PASSWORD_CHANGE, true);

/** Toutes les permissions listées sont requises. */
export const Permissions = (...keys: string[]) => SetMetadata(PERMISSIONS, keys);

/** Une seule des permissions listées suffit. */
export const AnyPermission = (...keys: string[]) => SetMetadata(ANY_PERMISSION, keys);

/** La route n'existe que si le plan de la pharmacie inclut l'une de ces fonctionnalités. */
export const RequireFeature = (...codes: string[]) => SetMetadata(REQUIRED_FEATURES, codes);

/** Route utilisable même licence suspendue ou expirée (profil, déconnexion, état de la licence, support). */
export const AllowInactiveLicense = () => SetMetadata(ALLOW_INACTIVE_LICENSE, true);

/** Écriture permise pendant la période de lecture seule (préférences, mot de passe, support). */
export const AllowReadOnlyWrite = () => SetMetadata(ALLOW_READ_ONLY_WRITE, true);

/** Route ouverte à un administrateur qui doit encore activer sa 2FA (identité, activation, préférences). */
export const AllowMfaSetup = () => SetMetadata(ALLOW_MFA_SETUP, true);

/** Route de l'administration TECHNOVA : authentifiée par un compte TECHNOTCHAD, jamais par une pharmacie. */
export const PlatformRoute = () => SetMetadata(PLATFORM_ROUTE, true);

/** Permissions de la plateforme exigées (toutes). */
export const PlatformPermissions = (...keys: string[]) => SetMetadata(PLATFORM_PERMISSIONS, keys);

function parseOrThrow<T>(schema: ZodType<T>, value: unknown, source: string): T {
  const result = schema.safeParse(value ?? {});
  if (result.success) return result.data;
  throw new ValidationError(
    "Les données soumises sont invalides",
    result.error.issues.map((issue) => ({
      path: [source, ...issue.path.map(String)].join("."),
      message: issue.message,
    })),
  );
}

export const ZBody = <T>(schema: ZodType<T>) =>
  createParamDecorator((_: unknown, ctx: ExecutionContext) =>
    parseOrThrow(schema, ctx.switchToHttp().getRequest<Request>().body, "body"),
  )();

export const ZQuery = <T>(schema: ZodType<T>) =>
  createParamDecorator((_: unknown, ctx: ExecutionContext) =>
    parseOrThrow(schema, ctx.switchToHttp().getRequest<Request>().query, "query"),
  )();

export const ZParams = <T>(schema: ZodType<T>) =>
  createParamDecorator((_: unknown, ctx: ExecutionContext) =>
    parseOrThrow(schema, ctx.switchToHttp().getRequest<Request>().params, "params"),
  )();

/** L'acteur authentifié. */
export const Actor = createParamDecorator((_: unknown, ctx: ExecutionContext) =>
  requireActor(ctx.switchToHttp().getRequest<Request>()),
);

/** Le compte TECHNOTCHAD authentifié (administration TECHNOVA). */
export const PlatformActorParam = createParamDecorator((_: unknown, ctx: ExecutionContext) =>
  requirePlatformActor(ctx.switchToHttp().getRequest<Request>()),
);

/** L'acteur tel que l'audit le consigne (avec IP, agent, requête). */
export const Auditor = createParamDecorator((_: unknown, ctx: ExecutionContext) =>
  auditActorFrom(ctx.switchToHttp().getRequest<Request>()),
);

/** IP, agent utilisateur et identifiant de requête. */
export const ReqContext = createParamDecorator((_: unknown, ctx: ExecutionContext) =>
  requestContextFrom(ctx.switchToHttp().getRequest<Request>()),
);
