import { randomUUID } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { PLATFORM_ROLE_PERMISSIONS, type ChangePasswordInput, type LoginInput, type PlatformIdentity, type PlatformRole } from "@technova/shared";
import { generateSecret, generateURI, verify as verifyTotp } from "otplib";
import QRCode from "qrcode";
import { env } from "../../config/env.js";
import { recordAudit, recordAuditSafe, type AuditActor } from "../../core/audit.js";
import type { RequestContext } from "../../core/context.js";
import { decryptSecret, encryptSecret } from "../../core/crypto.js";
import { prisma, transaction } from "../../core/db.js";
import { BusinessRuleError, NotFoundError, UnauthenticatedError } from "../../core/errors.js";
import { burnPasswordTime, hashPassword, verifyPassword } from "../../core/password.js";
import {
  accessTokenTtlSeconds,
  generateBackupCodes,
  generateRefreshToken,
  hashToken,
  signMfaChallenge,
  signPlatformAccessToken,
  verifyMfaChallenge,
} from "../../core/tokens.js";

/**
 * Authentification de l'administration TECHNOVA (comptes TECHNOTCHAD).
 *
 * Même rigueur que pour les pharmacies — verrouillage après échecs, second
 * facteur TOTP, jetons de rafraîchissement tournants et détection de rejeu —
 * mais tables, jetons et cookie distincts : aucun chemin ne mène d'un compte de
 * pharmacie à l'administration, ni l'inverse.
 */

export interface PlatformLoginResponse {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: PlatformIdentity;
}

const INVALID = "Adresse courriel ou mot de passe incorrect";

type Core = { id: string; email: string; fullName: string };

function actorFor(user: Core, ctx: RequestContext, sessionId?: string): AuditActor {
  return {
    id: null,
    platformUserId: user.id,
    label: `TECHNOVA · ${user.fullName} <${user.email}>`,
    tenantId: null,
    branchId: null,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
    requestId: ctx.requestId,
    sessionId: sessionId ?? null,
  };
}

@Injectable()
export class PlatformAuthService {
  async identity(id: string): Promise<PlatformIdentity> {
    const user = await prisma.platformUser.findUnique({ where: { id } });
    if (!user) throw new NotFoundError("Compte");
    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
      language: user.language === "ar" ? "ar" : "fr",
      permissions: [...(PLATFORM_ROLE_PERMISSIONS[user.role as PlatformRole] ?? [])],
      mfaEnabled: Boolean(user.mfaEnabledAt),
      mustChangePassword: user.mustChangePassword,
      lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
    };
  }

  private async attempt(email: string, success: boolean, ctx: RequestContext, reason?: string) {
    await prisma.loginAttempt.create({ data: { realm: "PLATFORM", email, success, reason: reason ?? null, ipAddress: ctx.ipAddress, userAgent: ctx.userAgent } });
  }

  private async fail(user: { id: string; email: string; fullName: string; failedLoginCount: number }, ctx: RequestContext, reason: string): Promise<never> {
    const attempts = user.failedLoginCount + 1;
    const lock = attempts >= env.MAX_LOGIN_ATTEMPTS;
    await prisma.platformUser.update({
      where: { id: user.id },
      data: { failedLoginCount: lock ? 0 : attempts, lockedUntil: lock ? new Date(Date.now() + env.LOGIN_LOCKOUT_MINUTES * 60_000) : null },
    });
    await this.attempt(user.email, false, ctx, lock ? "locked_now" : reason);
    await recordAuditSafe(actorFor(user, ctx), {
      action: lock ? "ACCOUNT_LOCKED" : reason === "mfa_failed" ? "MFA_FAILED" : "LOGIN_FAILED",
      module: "platform.auth",
      entityType: "platform_user",
      entityId: user.id,
      summary: lock ? `Compte TECHNOVA verrouillé après ${env.MAX_LOGIN_ATTEMPTS} échecs` : `Échec de connexion TECHNOVA (${attempts}/${env.MAX_LOGIN_ATTEMPTS})`,
    });
    if (lock) throw new UnauthenticatedError(`Ce compte est verrouillé ${env.LOGIN_LOCKOUT_MINUTES} minutes après trop de tentatives.`, "ACCOUNT_LOCKED", "errors.accountLocked");
    throw new UnauthenticatedError(reason === "mfa_failed" ? "Code de vérification incorrect" : INVALID, reason === "mfa_failed" ? "MFA_INVALID" : "INVALID_CREDENTIALS", reason === "mfa_failed" ? "errors.mfaInvalid" : "errors.invalidCredentials");
  }

  async login(input: LoginInput, ctx: RequestContext): Promise<PlatformLoginResponse | { mfaRequired: true; challengeToken: string }> {
    const user = await prisma.platformUser.findUnique({ where: { email: input.email } });
    if (!user) {
      await burnPasswordTime();
      await this.attempt(input.email, false, ctx, "unknown_account");
      throw new UnauthenticatedError(INVALID, "INVALID_CREDENTIALS", "errors.invalidCredentials");
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      await this.attempt(input.email, false, ctx, "locked");
      throw new UnauthenticatedError("Ce compte est temporairement verrouillé", "ACCOUNT_LOCKED", "errors.accountLocked");
    }
    if (!(await verifyPassword(input.password, user.passwordHash))) return this.fail(user, ctx, "bad_password");
    if (user.status !== "ACTIVE") {
      await this.attempt(input.email, false, ctx, "inactive");
      throw new UnauthenticatedError("Ce compte n'est pas actif", "ACCOUNT_INACTIVE", "errors.accountInactive");
    }
    if (user.mfaEnabledAt) {
      await this.attempt(input.email, true, ctx, "mfa_challenge");
      return { mfaRequired: true, challengeToken: await signMfaChallenge(user.id, "platform") };
    }
    return this.openSession(user, ctx);
  }

  async verifyMfa(challengeToken: string, code: string, ctx: RequestContext): Promise<PlatformLoginResponse> {
    const userId = await verifyMfaChallenge(challengeToken, "platform");
    const user = await prisma.platformUser.findUnique({ where: { id: userId } });
    if (!user || user.status !== "ACTIVE" || !user.mfaEnabledAt || !user.mfaSecretEncrypted) {
      throw new UnauthenticatedError("Ce compte n'a pas de second facteur", "MFA_INVALID", "errors.mfaInvalid");
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) throw new UnauthenticatedError("Ce compte est temporairement verrouillé", "ACCOUNT_LOCKED", "errors.accountLocked");
    if (!(await this.checkCode(user, code))) return this.fail(user, ctx, "mfa_failed");
    return this.openSession(user, ctx);
  }

  private async checkCode(user: { id: string; mfaSecretEncrypted: string | null; mfaBackupCodes: string[]; mfaLastUsedStep: bigint | null }, code: string): Promise<boolean> {
    const normalised = code.trim().toUpperCase();
    if (/^\d{6}$/.test(normalised)) {
      if (!user.mfaSecretEncrypted) return false;
      const result = await verifyTotp({ token: normalised, secret: decryptSecret(user.mfaSecretEncrypted) });
      if (!result.valid) return false;
      const step = BigInt(Math.floor(Date.now() / 1000 / 30));
      if (user.mfaLastUsedStep != null && step <= user.mfaLastUsedStep) return false;
      await prisma.platformUser.update({ where: { id: user.id }, data: { mfaLastUsedStep: step } });
      return true;
    }
    const hash = hashToken(normalised);
    if (!user.mfaBackupCodes.includes(hash)) return false;
    await prisma.platformUser.update({ where: { id: user.id }, data: { mfaBackupCodes: user.mfaBackupCodes.filter((h) => h !== hash) } });
    return true;
  }

  private async openSession(user: Core, ctx: RequestContext): Promise<PlatformLoginResponse> {
    const sessionId = randomUUID();
    const refresh = generateRefreshToken();
    const full = await prisma.platformUser.findUniqueOrThrow({ where: { id: user.id }, select: { role: true } });
    await transaction(async (tx) => {
      await tx.platformUser.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() } });
      await tx.platformSession.create({
        data: {
          platformUserId: user.id, tokenHash: refresh.hash, familyId: sessionId,
          expiresAt: new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 86_400_000), ipAddress: ctx.ipAddress, userAgent: ctx.userAgent,
        },
      });
      await recordAudit(tx, actorFor(user, ctx, sessionId), { action: "LOGIN", module: "platform.auth", entityType: "platform_user", entityId: user.id, summary: "Connexion à l'administration TECHNOVA" });
    });
    await this.attempt(user.email, true, ctx);
    const accessToken = await signPlatformAccessToken({ sub: user.id, role: full.role, sid: sessionId });
    return { accessToken, refreshToken: refresh.token, expiresIn: accessTokenTtlSeconds(), user: await this.identity(user.id) };
  }

  async refresh(rawToken: string, ctx: RequestContext): Promise<PlatformLoginResponse> {
    const existing = await prisma.platformSession.findUnique({ where: { tokenHash: hashToken(rawToken) }, include: { platformUser: true } });
    if (!existing) throw new UnauthenticatedError("Votre session n'est plus valide", "TOKEN_INVALID", "errors.sessionInvalid");
    const user = existing.platformUser;
    if (existing.revokedAt) {
      const withinGrace = existing.revokedReason === "rotated" && Date.now() - existing.revokedAt.getTime() <= env.REFRESH_REUSE_GRACE_SECONDS * 1000;
      if (!withinGrace) {
        await prisma.platformSession.updateMany({ where: { familyId: existing.familyId, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: "reuse_detected" } });
        await recordAuditSafe(actorFor(user, ctx, existing.familyId), {
          action: "TOKEN_REUSE_DETECTED", module: "platform.auth", entityType: "platform_user", entityId: user.id,
          summary: "Un jeton révoqué a été rejoué ; toute la session TECHNOVA est révoquée",
        });
        throw new UnauthenticatedError("Votre session a été fermée pour des raisons de sécurité", "TOKEN_INVALID", "errors.sessionRevoked");
      }
    }
    if (existing.expiresAt <= new Date()) throw new UnauthenticatedError("Votre session a expiré. Reconnectez-vous.", "TOKEN_EXPIRED", "errors.sessionExpired");
    if (user.status !== "ACTIVE") throw new UnauthenticatedError("Ce compte n'est pas actif", "ACCOUNT_INACTIVE", "errors.accountInactive");

    const rotated = generateRefreshToken();
    await transaction(async (tx) => {
      const replacement = await tx.platformSession.create({
        data: {
          platformUserId: user.id, tokenHash: rotated.hash, familyId: existing.familyId,
          expiresAt: new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 86_400_000), ipAddress: ctx.ipAddress, userAgent: ctx.userAgent,
        },
        select: { id: true },
      });
      if (!existing.revokedAt) {
        await tx.platformSession.update({ where: { id: existing.id }, data: { revokedAt: new Date(), revokedReason: "rotated", replacedById: replacement.id } });
      }
    });
    const accessToken = await signPlatformAccessToken({ sub: user.id, role: user.role, sid: existing.familyId });
    return { accessToken, refreshToken: rotated.token, expiresIn: accessTokenTtlSeconds(), user: await this.identity(user.id) };
  }

  async logout(rawToken: string | undefined, auditor: AuditActor): Promise<void> {
    if (rawToken) {
      const session = await prisma.platformSession.findUnique({ where: { tokenHash: hashToken(rawToken) }, select: { familyId: true } });
      if (session) await prisma.platformSession.updateMany({ where: { familyId: session.familyId, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: "logout" } });
    }
    await recordAuditSafe(auditor, { action: "LOGOUT", module: "platform.auth", summary: "Déconnexion de l'administration TECHNOVA" });
  }

  async changePassword(id: string, input: ChangePasswordInput, auditor: AuditActor): Promise<void> {
    const user = await prisma.platformUser.findUniqueOrThrow({ where: { id } });
    if (!(await verifyPassword(input.currentPassword, user.passwordHash))) {
      throw new BusinessRuleError("Le mot de passe actuel est incorrect", "VALIDATION_ERROR", { messageKey: "errors.currentPasswordWrong" });
    }
    const passwordHash = await hashPassword(input.newPassword);
    await transaction(async (tx) => {
      await tx.platformUser.update({ where: { id }, data: { passwordHash, mustChangePassword: false, passwordChangedAt: new Date() } });
      await tx.platformSession.updateMany({ where: { platformUserId: id, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: "password_changed" } });
      await recordAudit(tx, auditor, { action: "PASSWORD_CHANGED", module: "platform.auth", entityType: "platform_user", entityId: id, summary: "Mot de passe TECHNOVA modifié ; sessions révoquées" });
    });
  }

  async beginMfa(id: string): Promise<{ secret: string; otpauthUrl: string; qrDataUrl: string }> {
    const user = await prisma.platformUser.findUniqueOrThrow({ where: { id } });
    if (user.mfaEnabledAt) throw new BusinessRuleError("Le second facteur est déjà activé", "BUSINESS_RULE", { messageKey: "errors.mfaAlreadyEnabled" });
    const secret = generateSecret();
    const otpauthUrl = generateURI({ issuer: "TECHNOVA Admin", label: user.email, secret });
    await prisma.platformUser.update({ where: { id }, data: { mfaSecretEncrypted: encryptSecret(secret), mfaBackupCodes: [], mfaLastUsedStep: null } });
    return { secret, otpauthUrl, qrDataUrl: await QRCode.toDataURL(otpauthUrl, { margin: 1, width: 220 }) };
  }

  async enableMfa(id: string, code: string, auditor: AuditActor): Promise<{ backupCodes: string[] }> {
    const user = await prisma.platformUser.findUniqueOrThrow({ where: { id } });
    if (!user.mfaSecretEncrypted) throw new BusinessRuleError("Commencez d'abord l'enrôlement", "BUSINESS_RULE", { messageKey: "errors.mfaNotStarted" });
    if (user.mfaEnabledAt) throw new BusinessRuleError("Le second facteur est déjà activé", "BUSINESS_RULE", { messageKey: "errors.mfaAlreadyEnabled" });
    const check = await verifyTotp({ token: code, secret: decryptSecret(user.mfaSecretEncrypted) });
    if (!check.valid) throw new UnauthenticatedError("Code de vérification incorrect", "MFA_INVALID", "errors.mfaInvalid");
    const backupCodes = generateBackupCodes();
    await transaction(async (tx) => {
      await tx.platformUser.update({
        where: { id },
        data: { mfaEnabledAt: new Date(), mfaBackupCodes: backupCodes.map(hashToken), mfaLastUsedStep: BigInt(Math.floor(Date.now() / 1000 / 30)) },
      });
      await recordAudit(tx, auditor, { action: "MFA_ENABLED", module: "platform.auth", entityType: "platform_user", entityId: id, summary: "Second facteur activé (TECHNOVA)" });
    });
    return { backupCodes };
  }

  async disableMfa(id: string, password: string, code: string, auditor: AuditActor): Promise<void> {
    const user = await prisma.platformUser.findUniqueOrThrow({ where: { id } });
    if (!(await verifyPassword(password, user.passwordHash))) throw new BusinessRuleError("Le mot de passe est incorrect", "VALIDATION_ERROR", { messageKey: "errors.currentPasswordWrong" });
    if (!user.mfaEnabledAt || !user.mfaSecretEncrypted) throw new BusinessRuleError("Le second facteur n'est pas activé", "BUSINESS_RULE", { messageKey: "errors.mfaNotEnabled" });
    const check = await verifyTotp({ token: code, secret: decryptSecret(user.mfaSecretEncrypted) });
    if (!check.valid) throw new UnauthenticatedError("Code de vérification incorrect", "MFA_INVALID", "errors.mfaInvalid");
    await transaction(async (tx) => {
      await tx.platformUser.update({ where: { id }, data: { mfaEnabledAt: null, mfaSecretEncrypted: null, mfaBackupCodes: [], mfaLastUsedStep: null } });
      await recordAudit(tx, auditor, { action: "MFA_DISABLED", module: "platform.auth", entityType: "platform_user", entityId: id, summary: "Second facteur désactivé (TECHNOVA)" });
    });
  }
}
