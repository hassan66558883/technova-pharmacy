import type { Request } from "express";
import type { AuditActor } from "./audit.js";
import type { UserSecurity } from "./permissions.js";

/**
 * L'acteur authentifié, résolu une fois par requête par le garde d'authentification
 * et lu par tout ce qui suit. Les services ne lisent jamais `req` — ils reçoivent ceci.
 */
export interface RequestActor {
  id: string;
  email: string;
  fullName: string;
  companyId: string;
  branchId: string | null;
  warehouseId: string | null;
  /** Compte du portail client (§10) : renseigné seulement pour un utilisateur rattaché à un client. */
  customerId: string | null;
  language: "fr" | "ar";
  mustChangePassword: boolean;
  sessionId: string;
  security: UserSecurity;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      requestId: string;
      actor?: RequestActor;
    }
  }
}

export function clientIp(req: Request): string | null {
  return req.ip ?? req.socket?.remoteAddress ?? null;
}

export function auditActorFrom(req: Request): AuditActor {
  return {
    id: req.actor?.id ?? null,
    label: req.actor ? `${req.actor.fullName} <${req.actor.email}>` : null,
    companyId: req.actor?.companyId ?? null,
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

export function requireActor(req: Request): RequestActor {
  const actor = req.actor;
  if (!actor) throw new Error("requireActor appelé sur une requête non authentifiée");
  return actor;
}
