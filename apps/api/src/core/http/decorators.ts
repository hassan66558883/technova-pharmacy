import { createParamDecorator, SetMetadata, type ExecutionContext } from "@nestjs/common";
import type { Request } from "express";
import type { ZodType } from "zod";
import { auditActorFrom, requestContextFrom, requireActor } from "../context.js";
import { ValidationError } from "../errors.js";

/**
 * Décorateurs HTTP.
 *
 * Validation à la frontière : rien n'atteint un service avant d'avoir été
 * analysé par un schéma zod, et c'est la valeur analysée — pas la requête brute
 * — que le contrôleur reçoit.
 */

export const IS_PUBLIC = "medpharma:public";
export const ALLOW_PASSWORD_CHANGE = "medpharma:allow-password-change";
export const PERMISSIONS = "medpharma:permissions";
export const ANY_PERMISSION = "medpharma:any-permission";

/** Route accessible sans session. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Route atteignable même quand un changement de mot de passe est exigé. */
export const AllowPasswordChange = () => SetMetadata(ALLOW_PASSWORD_CHANGE, true);

/** Toutes les permissions listées sont requises. */
export const Permissions = (...keys: string[]) => SetMetadata(PERMISSIONS, keys);

/** Une seule des permissions listées suffit. */
export const AnyPermission = (...keys: string[]) => SetMetadata(ANY_PERMISSION, keys);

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

/** L'acteur tel que l'audit le consigne (avec IP, agent, requête). */
export const Auditor = createParamDecorator((_: unknown, ctx: ExecutionContext) =>
  auditActorFrom(ctx.switchToHttp().getRequest<Request>()),
);

/** IP, agent utilisateur et identifiant de requête. */
export const ReqContext = createParamDecorator((_: unknown, ctx: ExecutionContext) =>
  requestContextFrom(ctx.switchToHttp().getRequest<Request>()),
);
