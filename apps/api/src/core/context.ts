import type { Request } from "express";
import type { AuditActor } from "./audit.js";
import type { LicenseAccess } from "@technova/shared";
import type { UserSecurity } from "./permissions.js";

/**
 * L'acteur authentifié d'une pharmacie, résolu une fois par requête par la garde
 * d'authentification et lu par tout ce qui suit. Les services ne lisent jamais
 * `req` — ils reçoivent ceci.
 */
export interface RequestActor {
  id: string;
  email: string;
  fullName: string;
  tenantId: string;
  /** L'agence de travail de la session (choisie à la connexion ou changée ensuite). */
  branchId: string | null;
  /** Agences accessibles. `null` = toutes (accès pharmacie entière). */
  branchIds: string[] | null;
  warehouseId: string | null;
  language: "fr" | "en";
  mustChangePassword: boolean;
  sessionId: string;
  security: UserSecurity;
  /** Fonctionnalités actives de la pharmacie (plan ± licence). */
  features: string[];
  /** FULL | READ_ONLY | BLOCKED */
  licenseAccess: LicenseAccess;
  /** USER : une personne ; API_KEY : une intégration authentifiée par clé. */
  kind: "USER" | "API_KEY";
}

/** L'acteur authentifié de l'administration TECHNOVA (compte TECHNOTCHAD). */
export interface PlatformActor {
  id: string;
  email: string;
  fullName: string;
  role: string;
  permissions: string[];
  sessionId: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      requestId: string;
      actor?: RequestActor;
      platformActor?: PlatformActor;
    }
  }
}

export function clientIp(req: Request): string | null {
  return req.ip ?? req.socket?.remoteAddress ?? null;
}

export function auditActorFrom(req: Request): AuditActor {
  if (req.platformActor) {
    return {
      id: null,
      platformUserId: req.platformActor.id,
      label: `TECHNOVA · ${req.platformActor.fullName} <${req.platformActor.email}>`,
      tenantId: null,
      branchId: null,
      ipAddress: clientIp(req),
      userAgent: req.get("user-agent") ?? null,
      requestId: req.requestId,
      sessionId: req.platformActor.sessionId,
    };
  }
  return {
    id: req.actor?.kind === "API_KEY" ? null : (req.actor?.id ?? null),
    label: req.actor ? (req.actor.kind === "API_KEY" ? `Clé d'API ${req.actor.fullName}` : `${req.actor.fullName} <${req.actor.email}>`) : null,
    tenantId: req.actor?.tenantId ?? null,
    branchId: req.actor?.branchId ?? null,
    ipAddress: clientIp(req),
    userAgent: req.get("user-agent") ?? null,
    requestId: req.requestId,
    sessionId: req.actor?.sessionId ?? null,
  };
}

export interface RequestContext {
  ipAddress: string | null;
  userAgent: string | null;
  requestId: string;
}

export function requestContextFrom(req: Request): RequestContext {
  return { ipAddress: clientIp(req), userAgent: req.get("user-agent") ?? null, requestId: req.requestId };
}

export function requirePlatformActor(req: Request): PlatformActor {
  const actor = req.platformActor;
  if (!actor) throw new Error("requirePlatformActor appelé hors de l'administration TECHNOVA");
  return actor;
}

export function requireActor(req: Request): RequestActor {
  const actor = req.actor;
  if (!actor) throw new Error("requireActor appelé sur une requête non authentifiée");
  return actor;
}
