import { randomUUID } from "node:crypto";
import type { ApiFailure } from "@medpharma/shared";
import type { NextFunction, Request, Response } from "express";
import rateLimit from "express-rate-limit";
import { env } from "../../config/env.js";

/** Un identifiant par requête, repris dans les journaux et les réponses d'erreur. */
export function requestId(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.get("x-request-id");
  req.requestId = incoming && /^[A-Za-z0-9-]{8,64}$/.test(incoming) ? incoming : randomUUID();
  res.setHeader("x-request-id", req.requestId);
  next();
}

function limitResponse(req: Request, res: Response): void {
  const payload: ApiFailure = {
    success: false,
    error: { code: "RATE_LIMITED", message: "Trop de requêtes. Réessayez dans un instant.", messageKey: "errors.rateLimited" },
    requestId: req.requestId,
  };
  res.status(429).json(payload);
}

/** Limitation de débit (§31) : large pour le trafic normal, stricte sur les points sensibles. */
export const generalLimiter = rateLimit({
  windowMs: 60_000,
  limit: env.isTest ? 100_000 : 900,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  handler: limitResponse,
});

export const authLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: env.isTest ? 100_000 : 40,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  handler: limitResponse,
});
