/** L'enveloppe de réponse unique utilisée par chaque point d'entrée de l'API. */

export interface ApiSuccess<T> {
  success: true;
  data: T;
  message?: string;
}

export interface PaginationMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface ApiList<T> extends ApiSuccess<T[]> {
  meta: PaginationMeta;
}

export interface ApiFieldError {
  path: string;
  message: string;
}

export interface ApiFailure {
  success: false;
  error: {
    code: ErrorCode;
    /** Texte lisible, toujours présent. Le client préfère `messageKey` quand il sait le traduire. */
    message: string;
    /** Identifiant stable de la règle, ex. "rules.expiredBatch". Traduit côté client (fr/ar). */
    messageKey?: string;
    details?: ApiFieldError[];
  };
  requestId: string;
}

export type ApiResponse<T> = ApiSuccess<T> | ApiFailure;

/** Codes d'erreur lisibles par la machine. Le client bascule dessus. */
export const ERROR_CODES = [
  "VALIDATION_ERROR",
  "UNAUTHENTICATED",
  "INVALID_CREDENTIALS",
  "ACCOUNT_LOCKED",
  "ACCOUNT_INACTIVE",
  "MFA_REQUIRED",
  "MFA_INVALID",
  "TOKEN_EXPIRED",
  "TOKEN_INVALID",
  "FORBIDDEN",
  "NOT_FOUND",
  "CONFLICT",
  "DUPLICATE",
  "BUSINESS_RULE",
  "INSUFFICIENT_STOCK",
  "EXPIRED_STOCK",
  "BLOCKED_STOCK",
  "CREDIT_LIMIT_EXCEEDED",
  "IMMUTABLE_RECORD",
  "PAYMENT_EXCEEDS_BALANCE",
  "APPROVAL_REQUIRED",
  "RATE_LIMITED",
  "INTERNAL_ERROR",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

/** L'acteur authentifié, tel que renvoyé par GET /auth/me. */
export interface AuthenticatedUser {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  status: string;
  language: "fr" | "ar";
  companyId: string;
  companyName: string | null;
  companyLogoUrl: string | null;
  companyCurrency: string;
  branchId: string | null;
  branchName: string | null;
  warehouseId: string | null;
  /** Compte du portail client : renseigné uniquement pour un utilisateur rattaché à un client. */
  customerId: string | null;
  mustChangePassword: boolean;
  mfaEnabled: boolean;
  roles: Array<{ id: string; code: string; name: string }>;
  permissions: string[];
  isSuperAdmin: boolean;
  lastLoginAt: string | null;
}

export interface LoginResult {
  accessToken: string;
  /** Secondes avant l'expiration du jeton d'accès. */
  expiresIn: number;
  user: AuthenticatedUser;
}

/** Réponse de /auth/login quand un second facteur est exigé. */
export interface MfaChallengeResult {
  mfaRequired: true;
  /** Jeton éphémère (5 min) à renvoyer avec le code TOTP sur /auth/mfa/verify. */
  challengeToken: string;
}
