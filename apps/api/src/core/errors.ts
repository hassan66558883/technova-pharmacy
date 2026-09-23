import type { ApiFieldError, ErrorCode } from "@medpharma/shared";

/**
 * La hiérarchie d'erreurs typées que chaque couche lève.
 *
 * Les services lèvent celles-ci ; le filtre d'exception les convertit en
 * enveloppe de réponse. Rien d'autre ne construit une réponse d'erreur à la
 * main, donc aucun détail interne ne peut fuir par accident.
 */
export class AppError extends Error {
  readonly statusCode: number;
  readonly code: ErrorCode;
  readonly details?: ApiFieldError[];
  /** Clé stable que le client traduit (fr/ar). */
  readonly messageKey?: string;
  readonly messageParams?: Record<string, string | number>;
  readonly expose: boolean;

  constructor(
    code: ErrorCode,
    message: string,
    statusCode: number,
    options: {
      details?: ApiFieldError[];
      expose?: boolean;
      cause?: unknown;
      messageKey?: string;
      messageParams?: Record<string, string | number>;
    } = {},
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = new.target.name;
    this.code = code;
    this.statusCode = statusCode;
    this.details = options.details;
    this.messageKey = options.messageKey;
    this.messageParams = options.messageParams;
    this.expose = options.expose ?? true;
    Error.captureStackTrace?.(this, new.target);
  }
}

export class ValidationError extends AppError {
  constructor(message = "Les données soumises sont invalides", details?: ApiFieldError[]) {
    super("VALIDATION_ERROR", message, 400, { details, messageKey: "errors.validation" });
  }
}

export class UnauthenticatedError extends AppError {
  constructor(message = "Authentification requise", code: ErrorCode = "UNAUTHENTICATED", messageKey?: string) {
    super(code, message, 401, { messageKey });
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "Vous n'avez pas la permission d'effectuer cette action") {
    super("FORBIDDEN", message, 403, { messageKey: "errors.forbidden" });
  }
}

export class NotFoundError extends AppError {
  constructor(resource = "Enregistrement") {
    super("NOT_FOUND", `${resource} introuvable`, 404, { messageKey: "errors.notFound" });
  }
}

export class ConflictError extends AppError {
  constructor(message: string, code: ErrorCode = "CONFLICT", details?: ApiFieldError[]) {
    super(code, message, 409, { details });
  }
}

/** Une règle métier a refusé l'opération — 409, toujours avec une raison. */
export class BusinessRuleError extends AppError {
  constructor(
    message: string,
    code: ErrorCode = "BUSINESS_RULE",
    options: { details?: ApiFieldError[]; messageKey?: string; messageParams?: Record<string, string | number> } = {},
  ) {
    super(code, message, 409, options);
  }
}

export class RateLimitError extends AppError {
  constructor(message = "Trop de requêtes. Réessayez dans un instant.") {
    super("RATE_LIMITED", message, 429, { messageKey: "errors.rateLimited" });
  }
}

export class InternalError extends AppError {
  constructor(message = "Une erreur inattendue s'est produite", cause?: unknown) {
    super("INTERNAL_ERROR", message, 500, { expose: false, cause });
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}
