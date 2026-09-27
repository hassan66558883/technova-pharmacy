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
  "LICENSE_INACTIVE",
  "LICENSE_READ_ONLY",
  "FEATURE_NOT_IN_PLAN",
  "PLAN_LIMIT_REACHED",
  "PRESCRIPTION_REQUIRED",
  "IMMUTABLE_RECORD",
  "PAYMENT_EXCEEDS_BALANCE",
  "APPROVAL_REQUIRED",
  "RATE_LIMITED",
  "INTERNAL_ERROR",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

/** La licence de la pharmacie, telle que le client en a besoin pour s'afficher. */
export interface LicenseSummary {
  status: string;
  /** FULL | READ_ONLY | BLOCKED — voir `licenseAccess`. */
  access: "FULL" | "READ_ONLY" | "BLOCKED";
  planCode: string;
  planName: string;
  expiresAt: string;
  daysLeft: number;
  limits: { maxUsers: number | null; maxBranches: number | null; maxWarehouses: number | null; maxProducts: number | null };
}

/** L'acteur authentifié, tel que renvoyé par GET /auth/me. */
export interface AuthenticatedUser {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  status: string;
  language: "fr" | "ar";
  tenantId: string;
  tenantName: string | null;
  tenantLogoUrl: string | null;
  tenantCurrency: string;
  /** ONBOARDING : l'assistant d'ouverture n'est pas terminé. */
  tenantStatus: string;
  branchId: string | null;
  branchName: string | null;
  /** Toutes les agences accessibles (une seule pour la plupart des utilisateurs). */
  branches: Array<{ id: string; code: string; name: string }>;
  allBranches: boolean;
  warehouseId: string | null;
  mustChangePassword: boolean;
  mfaEnabled: boolean;
  /** Administrateur sans 2FA alors que la pharmacie l'exige : seule l'activation reste possible. */
  mfaSetupRequired: boolean;
  /** Déconnexion du poste après cette durée d'inactivité (paramètre de la pharmacie). */
  idleTimeoutMinutes: number;
  roles: Array<{ id: string; code: string; name: string }>;
  permissions: string[];
  isTenantAdmin: boolean;
  /** Fonctionnalités actives pour la pharmacie (plan ± ajustements de la licence). */
  features: string[];
  license: LicenseSummary | null;
  lastLoginAt: string | null;
}

/** Le compte TECHNOTCHAD authentifié sur l'administration TECHNOVA. */
export interface PlatformIdentity {
  id: string;
  email: string;
  fullName: string;
  role: string;
  language: "fr" | "ar";
  permissions: string[];
  mfaEnabled: boolean;
  mustChangePassword: boolean;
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
