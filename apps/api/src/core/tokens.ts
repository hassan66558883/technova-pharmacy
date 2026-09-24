import { createHash, randomBytes } from "node:crypto";
import { SignJWT, jwtVerify, type JWTPayload } from "jose";
import { env } from "../config/env.js";
import { UnauthenticatedError } from "./errors.js";

/**
 * Jetons d'accès des pharmacies : JWT de courte durée. Jetons de rafraîchissement : chaînes
 * aléatoires opaques, stockées hachées, tournées à chaque usage.
 */

const accessKey = new TextEncoder().encode(env.JWT_SECRET);
const challengeKey = new TextEncoder().encode(env.JWT_REFRESH_SECRET);
const ISSUER = "technova-pharmacy";
const AUDIENCE = "technova-pharmacy-api";

export interface AccessTokenPayload {
  sub: string;
  tenantId: string;
  branchId: string | null;
  roles: string[];
  /** Famille de session, pour relier un jeton à sa chaîne de rafraîchissement. */
  sid: string;
}

export type AccessTokenClaims = AccessTokenPayload & JWTPayload;

export async function signAccessToken(claims: AccessTokenPayload): Promise<string> {
  return new SignJWT({ ...claims })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuedAt()
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setExpirationTime(env.ACCESS_TOKEN_TTL)
    .sign(accessKey);
}

export async function verifyAccessToken(token: string): Promise<AccessTokenClaims> {
  try {
    const { payload } = await jwtVerify(token, accessKey, { issuer: ISSUER, audience: AUDIENCE, algorithms: ["HS256"] });
    if (payload.realm === "PLATFORM") throw new Error("mauvais espace");
    return payload as AccessTokenClaims;
  } catch (error) {
    const expired = error instanceof Error && error.name === "JWTExpired";
    throw new UnauthenticatedError(
      expired ? "Votre session a expiré. Reconnectez-vous." : "Jeton de session invalide.",
      expired ? "TOKEN_EXPIRED" : "TOKEN_INVALID",
      expired ? "errors.sessionExpired" : "errors.sessionInvalid",
    );
  }
}

/**
 * Jetons de l'administration TECHNOVA : même algorithme, autre audience. Un jeton
 * de pharmacie est refusé par la garde de la plateforme, et inversement.
 */
const PLATFORM_AUDIENCE = "technova-platform-api";

export interface PlatformAccessTokenPayload {
  sub: string;
  role: string;
  sid: string;
}

export async function signPlatformAccessToken(claims: PlatformAccessTokenPayload): Promise<string> {
  return new SignJWT({ ...claims, realm: "PLATFORM" })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuedAt()
    .setIssuer(ISSUER)
    .setAudience(PLATFORM_AUDIENCE)
    .setExpirationTime(env.ACCESS_TOKEN_TTL)
    .sign(accessKey);
}

export async function verifyPlatformAccessToken(token: string): Promise<PlatformAccessTokenPayload & JWTPayload> {
  try {
    const { payload } = await jwtVerify(token, accessKey, { issuer: ISSUER, audience: PLATFORM_AUDIENCE, algorithms: ["HS256"] });
    if (payload.realm !== "PLATFORM") throw new Error("mauvais espace");
    return payload as PlatformAccessTokenPayload & JWTPayload;
  } catch (error) {
    const expired = error instanceof Error && error.name === "JWTExpired";
    throw new UnauthenticatedError(
      expired ? "Votre session a expiré. Reconnectez-vous." : "Jeton de session invalide.",
      expired ? "TOKEN_EXPIRED" : "TOKEN_INVALID",
      expired ? "errors.sessionExpired" : "errors.sessionInvalid",
    );
  }
}

export type MfaRealm = "tenant" | "platform";

/** Jeton éphémère entre le mot de passe accepté et le code TOTP (5 minutes). */
export async function signMfaChallenge(userId: string, realm: MfaRealm = "tenant"): Promise<string> {
  return new SignJWT({ sub: userId, purpose: "mfa" })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuedAt()
    .setIssuer(ISSUER)
    .setAudience(`technova-${realm}-mfa`)
    .setExpirationTime("5m")
    .sign(challengeKey);
}

export async function verifyMfaChallenge(token: string, realm: MfaRealm = "tenant"): Promise<string> {
  try {
    const { payload } = await jwtVerify(token, challengeKey, { issuer: ISSUER, audience: `technova-${realm}-mfa`, algorithms: ["HS256"] });
    if (payload.purpose !== "mfa" || typeof payload.sub !== "string") throw new Error("mauvais usage");
    return payload.sub;
  } catch {
    throw new UnauthenticatedError("Le défi de vérification a expiré. Reconnectez-vous.", "TOKEN_EXPIRED", "errors.mfaChallengeExpired");
  }
}

export function generateRefreshToken(): { token: string; hash: string } {
  const token = randomBytes(48).toString("base64url");
  return { token, hash: hashToken(token) };
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function generateResetToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashToken(token) };
}

/** Codes de secours MFA : 10 codes de 10 caractères, présentés une seule fois. */
export function generateBackupCodes(count = 10): string[] {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from({ length: count }, () => {
    const bytes = randomBytes(10);
    const chars = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
    return `${chars.slice(0, 5)}-${chars.slice(5)}`;
  });
}

export function accessTokenTtlSeconds(): number {
  const ttl = env.ACCESS_TOKEN_TTL.trim();
  const match = /^(\d+)\s*(s|m|h|d)?$/i.exec(ttl);
  if (!match) return 900;
  const value = Number(match[1]);
  switch ((match[2] ?? "s").toLowerCase()) {
    case "d":
      return value * 86_400;
    case "h":
      return value * 3_600;
    case "m":
      return value * 60;
    default:
      return value;
  }
}
