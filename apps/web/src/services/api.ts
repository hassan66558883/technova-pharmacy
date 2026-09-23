import type { ApiFieldError, ErrorCode } from "@medpharma/shared";

/**
 * Le client HTTP unique.
 *
 * Le jeton d'accès ne vit qu'en mémoire — jamais dans localStorage, où un
 * script injecté pourrait le lire. Un rechargement récupère la session depuis
 * le cookie httpOnly de rafraîchissement. Un 401 déclenche exactement un
 * rafraîchissement silencieux et une nouvelle tentative ; un second échec
 * déconnecte.
 */

const BASE_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? "/api/v1";

let accessToken: string | null = null;
let onSessionLost: (() => void) | null = null;
let refreshInFlight: Promise<RefreshResult> | null = null;

export interface RefreshData {
  accessToken: string;
  expiresIn: number;
  user: unknown;
}

export type RefreshResult = { ok: true; data: RefreshData } | { ok: false };

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

export function onUnauthenticated(handler: () => void): void {
  onSessionLost = handler;
}

export class ApiError extends Error {
  readonly code: ErrorCode | "NETWORK_ERROR";
  readonly status: number;
  readonly details?: ApiFieldError[];
  readonly requestId?: string;
  readonly messageKey?: string;
  readonly messageParams?: Record<string, string | number>;

  constructor(
    code: ErrorCode | "NETWORK_ERROR",
    message: string,
    status: number,
    options: { details?: ApiFieldError[]; requestId?: string; messageKey?: string; messageParams?: Record<string, string | number> } = {},
  ) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.details = options.details;
    this.requestId = options.requestId;
    this.messageKey = options.messageKey;
    this.messageParams = options.messageParams;
  }

  /** Erreurs de champs → noms de champs react-hook-form. */
  fieldErrors(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const detail of this.details ?? []) {
      const field = detail.path.replace(/^body\./, "");
      out[field] ??= detail.message;
    }
    return out;
  }
}

export interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined | null>;
  skipRefresh?: boolean;
  signal?: AbortSignal;
}

function buildUrl(path: string, query?: RequestOptions["query"]): string {
  const url = `${BASE_URL}${path}`;
  if (!query) return url;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== "") params.set(key, String(value));
  }
  const qs = params.toString();
  return qs ? `${url}?${qs}` : url;
}

/** Le seul endroit où un rafraîchissement a lieu : un seul en vol à la fois. */
export async function refreshSession(): Promise<RefreshResult> {
  refreshInFlight ??= (async () => {
    try {
      const response = await fetch(`${BASE_URL}/auth/refresh`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
      });
      if (!response.ok) return { ok: false as const };
      const payload = (await response.json()) as { data?: RefreshData };
      if (!payload.data?.accessToken) return { ok: false as const };
      accessToken = payload.data.accessToken;
      return { ok: true as const, data: payload.data };
    } catch {
      return { ok: false as const };
    } finally {
      setTimeout(() => {
        refreshInFlight = null;
      }, 0);
    }
  })();
  return refreshInFlight;
}

interface FailurePayload {
  success: false;
  error?: { code: ErrorCode; message: string; messageKey?: string; messageParams?: Record<string, string | number>; details?: ApiFieldError[] };
  requestId?: string;
}

function toApiError(payload: FailurePayload | null, status: number): ApiError {
  return new ApiError(payload?.error?.code ?? "INTERNAL_ERROR", payload?.error?.message ?? "Erreur inattendue", status, {
    details: payload?.error?.details,
    requestId: payload?.requestId,
    messageKey: payload?.error?.messageKey,
    messageParams: payload?.error?.messageParams,
  });
}

async function send<T>(path: string, options: RequestOptions, isRetry: boolean): Promise<T> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (accessToken) headers.authorization = `Bearer ${accessToken}`;

  let response: Response;
  try {
    response = await fetch(buildUrl(path, options.query), {
      method: options.method ?? "GET",
      credentials: "include",
      headers,
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
    });
  } catch (error) {
    if ((error as Error).name === "AbortError") throw error;
    throw new ApiError("NETWORK_ERROR", "Serveur injoignable", 0);
  }

  if (response.status === 204) return undefined as T;
  const payload = (await response.json().catch(() => null)) as ({ success: true } & Record<string, unknown>) | FailurePayload | null;

  if (response.ok && payload?.success) return payload as T;

  const code = (payload as FailurePayload | null)?.error?.code ?? "INTERNAL_ERROR";
  const isAuthFailure = response.status === 401 && !["INVALID_CREDENTIALS", "ACCOUNT_LOCKED", "MFA_INVALID", "ACCOUNT_INACTIVE"].includes(code);
  if (isAuthFailure && !isRetry && !options.skipRefresh) {
    if ((await refreshSession()).ok) return send<T>(path, options, true);
    accessToken = null;
    onSessionLost?.();
  }
  throw toApiError(payload as FailurePayload | null, response.status);
}

/** La `data` d'une réponse simple. */
export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const payload = await send<{ data: T }>(path, options, false);
  return payload?.data as T;
}

export interface Paginated<T> {
  data: T[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
}

/** Lignes et méta de pagination d'une réponse de liste. */
export async function apiList<T>(path: string, options: RequestOptions = {}): Promise<Paginated<T>> {
  const payload = await send<Paginated<T>>(path, options, false);
  return { data: payload.data, meta: payload.meta };
}

/** Téléversement multipart : le navigateur fixe lui-même le content-type. */
export async function apiUpload<T>(path: string, form: FormData, options: { method?: "POST" | "PUT" | "PATCH" } = {}): Promise<T> {
  const doSend = async (): Promise<Response> =>
    fetch(`${BASE_URL}${path}`, {
      method: options.method ?? "POST",
      credentials: "include",
      headers: accessToken ? { authorization: `Bearer ${accessToken}` } : {},
      body: form,
    });
  let response: Response;
  try {
    response = await doSend();
    if (response.status === 401 && (await refreshSession()).ok) response = await doSend();
  } catch {
    throw new ApiError("NETWORK_ERROR", "Serveur injoignable", 0);
  }
  const payload = (await response.json().catch(() => null)) as { success: boolean; data?: T } | FailurePayload | null;
  if (response.ok && payload?.success) return (payload as { data?: T }).data as T;
  throw toApiError(payload as FailurePayload | null, response.status);
}

/** Téléchargement d'un fichier servi en pièce jointe (le jeton est en mémoire, pas dans un lien). */
export async function apiDownload(path: string, fileName: string, query?: RequestOptions["query"]): Promise<void> {
  const doSend = async (): Promise<Response> =>
    fetch(buildUrl(path, query), { credentials: "include", headers: accessToken ? { authorization: `Bearer ${accessToken}` } : {} });
  let response = await doSend();
  if (response.status === 401 && (await refreshSession()).ok) response = await doSend();
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as FailurePayload | null;
    throw toApiError(payload, response.status);
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
