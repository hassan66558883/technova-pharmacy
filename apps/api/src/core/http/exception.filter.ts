import { Catch, HttpException, type ArgumentsHost, type ExceptionFilter } from "@nestjs/common";
import type { ApiFailure } from "@technova/shared";
import type { Request, Response } from "express";
import { AppError, isAppError } from "../errors.js";
import { logger } from "../logger.js";

/**
 * Gestion centralisée des erreurs. Le client reçoit un code, un message sûr,
 * une clé traduisible et l'identifiant de requête. Traces, SQL, chaînes de
 * connexion et détails Prisma ne quittent jamais le serveur.
 */

interface PrismaLikeError {
  code?: string;
  meta?: { target?: string[] | string; field_name?: string; constraint?: string };
}

function translatePrismaError(error: unknown): AppError | null {
  const candidate = error as PrismaLikeError;
  if (typeof candidate?.code !== "string" || !candidate.code.startsWith("P")) return null;
  switch (candidate.code) {
    case "P2002": {
      const target = candidate.meta?.target;
      const fields = Array.isArray(target) ? target.join(", ") : (target ?? "valeur");
      return new AppError("DUPLICATE", `Cette valeur (${fields}) est déjà utilisée`, 409, {
        messageKey: "errors.duplicate",
        details: [{ path: Array.isArray(target) ? String(target[0]) : String(fields), message: "Déjà utilisé" }],
      });
    }
    case "P2003":
      return new AppError("CONFLICT", "Un enregistrement lié manque ou est encore utilisé", 409, { messageKey: "errors.relatedInUse" });
    case "P2025":
      return new AppError("NOT_FOUND", "Enregistrement introuvable", 404, { messageKey: "errors.notFound" });
    case "P1001":
    case "P1002":
      return new AppError("INTERNAL_ERROR", "La base de données est injoignable", 503, { expose: false });
    default:
      return null;
  }
}

interface DriverCause {
  code?: string;
  originalCode?: string;
  constraint?: string;
  constraint_name?: string;
  message?: string;
  detail?: string;
}

function postgresCause(error: unknown): DriverCause | null {
  const nested = (error as { meta?: { driverAdapterError?: { cause?: DriverCause } } })?.meta?.driverAdapterError?.cause;
  if (nested && typeof (nested.code ?? nested.originalCode) === "string") return nested;
  const direct = error as DriverCause;
  if (typeof direct?.code === "string" && /^[0-9][0-9A-Z]{4}$/.test(direct.code)) return direct;
  return null;
}

function constraintNameOf(cause: DriverCause): string {
  const named = cause.constraint ?? cause.constraint_name;
  if (named) return named;
  const text = cause.message ?? "";
  const quoted = [...text.matchAll(/[«"]\s*([a-z][a-z0-9_]{3,})\s*[»"]/gi)].map((m) => m[1] ?? "");
  return quoted.at(-1) ?? "";
}

/**
 * Les noms de contraintes sont la seule poignée que la base nous donne ; ils
 * deviennent une clé de traduction `rules.<contrainte>` que le client connaît.
 */
function translatePostgresError(error: unknown): AppError | null {
  const cause = postgresCause(error);
  if (!cause) return null;
  const code = cause.code ?? cause.originalCode;
  const constraint = constraintNameOf(cause);
  if (typeof code !== "string") return null;

  if (code === "23514" || code === "P0001" || code === "23P01") {
    return new AppError("BUSINESS_RULE", cause.message?.split("\n")[0] ?? `Une règle de la base a refusé cette modification (${constraint || "sans nom"})`, 409, {
      messageKey: constraint ? `rules.${constraint}` : "rules.unknown",
    });
  }
  // RLS : une écriture visant une autre pharmacie, ou un champ réservé à la plateforme.
  if (code === "42501") return new AppError("FORBIDDEN", "Cette opération n'est pas permise dans votre espace", 403, { messageKey: "errors.forbidden" });
  if (code === "23505") return new AppError("DUPLICATE", "Cette valeur est déjà utilisée", 409, { messageKey: "errors.duplicate" });
  if (code === "23503") return new AppError("CONFLICT", "Un enregistrement lié manque ou est encore utilisé", 409, { messageKey: "errors.relatedInUse" });
  if (code === "22003") return new AppError("VALIDATION_ERROR", "Valeur numérique hors limites", 400, { messageKey: "errors.numericOverflow" });
  return null;
}

function translateNestException(error: unknown): AppError | null {
  if (!(error instanceof HttpException)) return null;
  const status = error.getStatus();
  const response = error.getResponse();
  const message = typeof response === "string" ? response : ((response as { message?: string }).message ?? error.message);
  if (status === 404) return new AppError("NOT_FOUND", "Route introuvable", 404, { messageKey: "errors.routeNotFound" });
  if (status === 413) return new AppError("VALIDATION_ERROR", "Le contenu envoyé est trop volumineux", 413, { messageKey: "errors.payloadTooLarge" });
  if (status === 401) return new AppError("UNAUTHENTICATED", String(message), 401);
  if (status === 403) return new AppError("FORBIDDEN", String(message), 403);
  if (status >= 500) return new AppError("INTERNAL_ERROR", String(message), status, { expose: false });
  return new AppError("VALIDATION_ERROR", String(message), status);
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request>();
    if (res.headersSent) return;

    const appError =
      (isAppError(error) ? error : null) ??
      translatePrismaError(error) ??
      translatePostgresError(error) ??
      translateNestException(error) ??
      new AppError("INTERNAL_ERROR", "Une erreur inattendue s'est produite", 500, { expose: false });

    const log = { err: error, requestId: req.requestId, method: req.method, path: req.originalUrl, userId: req.actor?.id, code: appError.code };
    if (appError.statusCode >= 500) logger.error(log, "requête en échec");
    else logger.warn(log, "requête refusée");

    const payload: ApiFailure = {
      success: false,
      error: {
        code: appError.code,
        message: appError.expose ? appError.message : "Une erreur inattendue s'est produite",
        ...(appError.messageKey && appError.expose ? { messageKey: appError.messageKey } : {}),
        ...(appError.messageParams && appError.expose ? { messageParams: appError.messageParams } : {}),
        ...(appError.details ? { details: appError.details } : {}),
      } as ApiFailure["error"],
      requestId: req.requestId,
    };
    res.status(appError.statusCode).json(payload);
  }
}
