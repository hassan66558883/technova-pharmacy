import { randomUUID } from "node:crypto";
import { Injectable } from "@nestjs/common";
import type { AuthenticatedUser, ChangePasswordInput, LoginInput } from "@technova/shared";
import { generateSecret, generateURI, verify as verifyTotp } from "otplib";
import QRCode from "qrcode";
import { env } from "../../config/env.js";
import { recordAudit, recordAuditSafe, type AuditActor } from "../../core/audit.js";
import type { RequestContext } from "../../core/context.js";
import { decryptSecret, encryptSecret } from "../../core/crypto.js";
import { asSystem, asTenant, prisma, transaction, type DbClient } from "../../core/db.js";
import { loadEntitlements } from "../../core/license.js";
import { BusinessRuleError, NotFoundError, UnauthenticatedError } from "../../core/errors.js";
import { logger } from "../../core/logger.js";
import { loadUserSecurity } from "../../core/permissions.js";
import { burnPasswordTime, hashPassword, verifyPassword } from "../../core/password.js";
import {
  accessTokenTtlSeconds,
  generateBackupCodes,
  generateRefreshToken,
  generateResetToken,
  hashToken,
  signAccessToken,
  signMfaChallenge,
  verifyMfaChallenge,
} from "../../core/tokens.js";
import { readSetting } from "../settings/settings.service.js";
import { MailService } from "../notifications/mail.service.js";

export interface LoginResponse {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: AuthenticatedUser;
}

export type LoginOutcome = LoginResponse | { mfaRequired: true; challengeToken: string };

const INVALID_CREDENTIALS = "Adresse courriel ou mot de passe incorrect";

type UserCore = { id: string; fullName: string; email: string; tenantId: string; branchId: string | null };

function actorFor(user: UserCore, ctx: RequestContext, sessionId?: string): AuditActor {
  return {
    id: user.id,
    label: `${user.fullName} <${user.email}>`,
    tenantId: user.tenantId,
    branchId: user.branchId,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
    requestId: ctx.requestId,
    sessionId: sessionId ?? null,
  };
}

@Injectable()
export class AuthService {
  constructor(private readonly mail: MailService) {}

  async buildAuthenticatedUser(db: DbClient, userId: string, branchId: string | null): Promise<AuthenticatedUser> {
    const user = await db.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: {
        id: true, email: true, fullName: true, phone: true, status: true, language: true, tenantId: true,
        branchId: true, allBranches: true, warehouseId: true, mustChangePassword: true, lastLoginAt: true,
        mfaCredential: { select: { verifiedAt: true } },
        branchAccess: { select: { branchId: true } },
      },
    });
    if (!user) throw new NotFoundError("Utilisateur");

    const security = await loadUserSecurity(db, user.id);
    const tenant = await db.tenant.findUnique({ where: { id: user.tenantId }, select: { name: true, logoUrl: true, currency: true, status: true } });
    const entitlements = await loadEntitlements(user.tenantId);
    const seesAll = user.allBranches || security.isTenantAdmin;
    const accessible = seesAll ? null : new Set([...(user.branchId ? [user.branchId] : []), ...user.branchAccess.map((b) => b.branchId)]);
    const branches = await db.branch.findMany({
      where: { tenantId: user.tenantId, deletedAt: null, status: "ACTIVE", ...(accessible ? { id: { in: [...accessible] } } : {}) },
      select: { id: true, code: true, name: true },
      orderBy: [{ isMain: "desc" }, { name: "asc" }],
    });
    const wanted = branchId ?? user.branchId;
    const branch = branches.find((b) => b.id === wanted) ?? branches[0] ?? null;

    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      phone: user.phone,
      status: user.status,
      language: user.language === "en" ? "en" : "fr",
      tenantId: user.tenantId,
      tenantName: tenant?.name ?? null,
      tenantLogoUrl: tenant?.logoUrl ?? null,
      tenantCurrency: tenant?.currency ?? "XAF",
      tenantStatus: tenant?.status ?? "ACTIVE",
      branchId: branch?.id ?? null,
      branchName: branch?.name ?? null,
      branches,
      allBranches: seesAll,
      warehouseId: user.warehouseId,
      mustChangePassword: user.mustChangePassword,
      mfaEnabled: Boolean(user.mfaCredential?.verifiedAt),
      mfaSetupRequired: security.isTenantAdmin && !user.mfaCredential?.verifiedAt && Boolean(await readSetting<boolean>(db, user.tenantId, "security.mfaRequiredForAdmins")),
      idleTimeoutMinutes: Number(await readSetting<number>(db, user.tenantId, "security.sessionIdleMinutes")) || 30,
      roles: security.roles,
      permissions: security.permissions,
      isTenantAdmin: security.isTenantAdmin,
      features: entitlements.features,
      license: entitlements.license,
      lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
    };
  }

  /** Change l'agence de travail de la session : un nouveau jeton d'accès, même session. */
  async switchBranch(
    actor: { id: string; tenantId: string; sessionId: string; branchIds: string[] | null },
    branchId: string,
    auditor: AuditActor,
  ): Promise<{ accessToken: string; expiresIn: number; user: AuthenticatedUser }> {
    if (actor.branchIds !== null && !actor.branchIds.includes(branchId)) {
      throw new BusinessRuleError("Vous n'avez pas accès à cette agence", "FORBIDDEN", { messageKey: "errors.branchForbidden" });
    }
    const branch = await prisma.branch.findFirst({ where: { id: branchId, tenantId: actor.tenantId, deletedAt: null, status: "ACTIVE" }, select: { id: true, name: true } });
    if (!branch) throw new NotFoundError("Agence");
    await prisma.refreshToken.updateMany({ where: { userId: actor.id, familyId: actor.sessionId, revokedAt: null }, data: { branchId } });
    const security = await loadUserSecurity(prisma, actor.id);
    const accessToken = await signAccessToken({ sub: actor.id, tenantId: actor.tenantId, branchId, roles: security.roles.map((r) => r.code), sid: actor.sessionId });
    await recordAuditSafe({ ...auditor, branchId }, { action: "UPDATE", module: "auth", entityType: "branch", entityId: branchId, summary: `Agence de travail : ${branch.name}` });
    return { accessToken, expiresIn: accessTokenTtlSeconds(), user: await this.buildAuthenticatedUser(prisma, actor.id, branchId) };
  }

  private async recordLoginAttempt(email: string, success: boolean, ctx: RequestContext, reason?: string): Promise<void> {
    await asSystem(() =>
      prisma.loginAttempt.create({
        data: { realm: "TENANT", email, success, reason: reason ?? null, ipAddress: ctx.ipAddress, userAgent: ctx.userAgent },
      }),
    );
  }

  /**
   * Connexion (§31). Les échecs sont comptés par compte et le verrouillent pour
   * une durée configurée ; la réponse est identique pour un courriel inconnu et
   * un mot de passe faux. Si le compte a un second facteur, un défi est renvoyé
   * à la place de la session.
   */
  async login(input: LoginInput, ctx: RequestContext): Promise<LoginOutcome> {
    const user = await prisma.user.findFirst({
      where: { email: input.email, deletedAt: null },
      select: {
        id: true, email: true, fullName: true, passwordHash: true, status: true, tenantId: true, branchId: true,
        failedLoginCount: true, lockedUntil: true, mfaCredential: { select: { verifiedAt: true } },
      },
    });

    if (!user) {
      await burnPasswordTime();
      await this.recordLoginAttempt(input.email, false, ctx, "unknown_account");
      throw new UnauthenticatedError(INVALID_CREDENTIALS, "INVALID_CREDENTIALS", "errors.invalidCredentials");
    }

    const now = new Date();
    if (user.lockedUntil && user.lockedUntil > now) {
      await this.recordLoginAttempt(input.email, false, ctx, "locked");
      const minutes = Math.ceil((user.lockedUntil.getTime() - now.getTime()) / 60_000);
      throw new UnauthenticatedError(`Ce compte est verrouillé. Réessayez dans ${minutes} minute(s).`, "ACCOUNT_LOCKED", "errors.accountLockedMinutes");
    }

    const passwordValid = await verifyPassword(input.password, user.passwordHash);
    if (!passwordValid) {
      const attempts = user.failedLoginCount + 1;
      const shouldLock = attempts >= env.MAX_LOGIN_ATTEMPTS;
      await prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginCount: shouldLock ? 0 : attempts,
          lockedUntil: shouldLock ? new Date(now.getTime() + env.LOGIN_LOCKOUT_MINUTES * 60_000) : null,
        },
      });
      await this.recordLoginAttempt(input.email, false, ctx, shouldLock ? "locked_now" : "bad_password");
      await recordAuditSafe(actorFor(user, ctx), {
        action: shouldLock ? "ACCOUNT_LOCKED" : "LOGIN_FAILED",
        module: "auth",
        entityType: "user",
        entityId: user.id,
        summary: shouldLock
          ? `Compte verrouillé après ${env.MAX_LOGIN_ATTEMPTS} tentatives échouées`
          : `Tentative de connexion échouée (${attempts}/${env.MAX_LOGIN_ATTEMPTS})`,
      });
      if (shouldLock) {
        throw new UnauthenticatedError(`Ce compte est verrouillé ${env.LOGIN_LOCKOUT_MINUTES} minutes après trop de tentatives.`, "ACCOUNT_LOCKED", "errors.accountLocked");
      }
      throw new UnauthenticatedError(INVALID_CREDENTIALS, "INVALID_CREDENTIALS", "errors.invalidCredentials");
    }

    const tenant = await prisma.tenant.findUnique({ where: { id: user.tenantId }, select: { status: true } });
    if (!tenant || tenant.status === "CANCELLED") {
      await this.recordLoginAttempt(input.email, false, ctx, "tenant_cancelled");
      throw new UnauthenticatedError("Le compte de cette pharmacie a été fermé. Contactez TECHNOTCHAD.", "ACCOUNT_INACTIVE", "errors.tenantCancelled");
    }

    if (user.status !== "ACTIVE") {
      await this.recordLoginAttempt(input.email, false, ctx, "inactive");
      throw new UnauthenticatedError("Ce compte n'est pas actif. Demandez à un administrateur de le réactiver.", "ACCOUNT_INACTIVE", "errors.accountInactive");
    }

    if (user.mfaCredential?.verifiedAt) {
      await this.recordLoginAttempt(input.email, true, ctx, "mfa_challenge");
      return { mfaRequired: true, challengeToken: await signMfaChallenge(user.id) };
    }

    return this.openSession(user, ctx);
  }

  /** Second étape de connexion : le code TOTP (ou un code de secours). */
  async verifyMfa(challengeToken: string, code: string, ctx: RequestContext): Promise<LoginResponse> {
    const userId = await verifyMfaChallenge(challengeToken);
    const user = await prisma.user.findFirst({
      where: { id: userId, deletedAt: null, status: "ACTIVE" },
      select: {
        id: true, email: true, fullName: true, tenantId: true, branchId: true, failedLoginCount: true, lockedUntil: true,
        mfaCredential: { select: { id: true, secretEncrypted: true, backupCodeHashes: true, verifiedAt: true, lastUsedStep: true } },
      },
    });
    if (!user?.mfaCredential?.verifiedAt) throw new UnauthenticatedError("Ce compte n'a pas de second facteur", "MFA_INVALID", "errors.mfaInvalid");
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new UnauthenticatedError("Ce compte est temporairement verrouillé", "ACCOUNT_LOCKED", "errors.accountLocked");
    }

    const accepted = await this.checkTotpOrBackup(user.mfaCredential, code);
    if (!accepted) {
      const attempts = user.failedLoginCount + 1;
      const shouldLock = attempts >= env.MAX_LOGIN_ATTEMPTS;
      await prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginCount: shouldLock ? 0 : attempts,
          lockedUntil: shouldLock ? new Date(Date.now() + env.LOGIN_LOCKOUT_MINUTES * 60_000) : null,
        },
      });
      await this.recordLoginAttempt(user.email, false, ctx, "mfa_failed");
      await recordAuditSafe(actorFor(user, ctx), {
        action: shouldLock ? "ACCOUNT_LOCKED" : "MFA_FAILED",
        module: "auth",
        entityType: "user",
        entityId: user.id,
        summary: shouldLock ? "Compte verrouillé après des codes MFA erronés" : "Code de vérification erroné",
      });
      throw new UnauthenticatedError("Code de vérification incorrect", "MFA_INVALID", "errors.mfaInvalid");
    }

    return this.openSession(user, ctx);
  }

  private async checkTotpOrBackup(
    credential: { id: string; secretEncrypted: string; backupCodeHashes: string[]; lastUsedStep: bigint | null },
    code: string,
  ): Promise<boolean> {
    const normalised = code.trim().toUpperCase();
    if (/^\d{6}$/.test(normalised)) {
      const secret = decryptSecret(credential.secretEncrypted);
      const result = await verifyTotp({ token: normalised, secret });
      if (!result.valid) return false;
      // Un code TOTP ne sert qu'une fois : le pas de temps est mémorisé.
      const step = BigInt(Math.floor(Date.now() / 1000 / 30));
      if (credential.lastUsedStep != null && step <= credential.lastUsedStep) return false;
      await prisma.mfaCredential.update({ where: { id: credential.id }, data: { lastUsedStep: step, lastUsedAt: new Date() } });
      return true;
    }
    const hash = hashToken(normalised);
    if (!credential.backupCodeHashes.includes(hash)) return false;
    await prisma.mfaCredential.update({
      where: { id: credential.id },
      data: { backupCodeHashes: credential.backupCodeHashes.filter((h) => h !== hash), lastUsedAt: new Date() },
    });
    return true;
  }

  private async openSession(user: UserCore, ctx: RequestContext): Promise<LoginResponse> {
    const now = new Date();
    const sessionId = randomUUID();
    const refresh = generateRefreshToken();
    const security = await loadUserSecurity(prisma, user.id);

    const result = await asTenant(user.tenantId, () => transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: now } });
      await tx.refreshToken.create({
        data: {
          tenantId: user.tenantId,
          userId: user.id,
          tokenHash: refresh.hash,
          familyId: sessionId,
          branchId: user.branchId,
          expiresAt: new Date(now.getTime() + env.REFRESH_TOKEN_TTL_DAYS * 86_400_000),
          ipAddress: ctx.ipAddress,
          userAgent: ctx.userAgent,
        },
      });
      await recordAudit(tx, actorFor(user, ctx, sessionId), {
        action: "LOGIN",
        module: "auth",
        entityType: "user",
        entityId: user.id,
        summary: "Connexion",
      });
      return this.buildAuthenticatedUser(tx, user.id, user.branchId);
    }));

    await this.recordLoginAttempt(user.email, true, ctx);
    const accessToken = await signAccessToken({
      sub: user.id,
      tenantId: user.tenantId,
      branchId: result.branchId,
      roles: security.roles.map((r) => r.code),
      sid: sessionId,
    });
    return { accessToken, refreshToken: refresh.token, expiresIn: accessTokenTtlSeconds(), user: result };
  }

  /**
   * Rafraîchissement avec rotation et détection de réutilisation. Présenter un
   * jeton déjà tourné hors de la fenêtre de grâce signifie qu'il a fuité : la
   * famille entière est révoquée et l'événement audité.
   */
  async refresh(rawToken: string, ctx: RequestContext): Promise<LoginResponse> {
    const tokenHash = hashToken(rawToken);
    const existing = await prisma.refreshToken.findUnique({
      where: { tokenHash },
      select: {
        id: true, userId: true, familyId: true, branchId: true, expiresAt: true, revokedAt: true, revokedReason: true,
        user: { select: { id: true, email: true, fullName: true, status: true, tenantId: true, branchId: true, deletedAt: true } },
      },
    });
    if (!existing) throw new UnauthenticatedError("Votre session n'est plus valide", "TOKEN_INVALID", "errors.sessionInvalid");

    if (existing.revokedAt) {
      const withinGrace =
        existing.revokedReason === "rotated" &&
        Date.now() - existing.revokedAt.getTime() <= env.REFRESH_REUSE_GRACE_SECONDS * 1000;
      if (!withinGrace) {
        await prisma.refreshToken.updateMany({
          where: { familyId: existing.familyId, revokedAt: null },
          data: { revokedAt: new Date(), revokedReason: "reuse_detected" },
        });
        await recordAuditSafe(actorFor(existing.user, ctx, existing.familyId), {
          action: "TOKEN_REUSE_DETECTED",
          module: "auth",
          entityType: "user",
          entityId: existing.userId,
          summary: "Un jeton révoqué a été rejoué ; toutes les sessions de cette famille ont été révoquées",
        });
        logger.warn({ userId: existing.userId }, "réutilisation d'un jeton de rafraîchissement détectée");
        throw new UnauthenticatedError("Votre session a été fermée pour des raisons de sécurité", "TOKEN_INVALID", "errors.sessionRevoked");
      }
    }

    if (existing.expiresAt <= new Date() || existing.user.deletedAt) {
      throw new UnauthenticatedError("Votre session a expiré. Reconnectez-vous.", "TOKEN_EXPIRED", "errors.sessionExpired");
    }
    if (existing.user.status !== "ACTIVE") {
      throw new UnauthenticatedError("Ce compte n'est pas actif", "ACCOUNT_INACTIVE", "errors.accountInactive");
    }

    const rotated = generateRefreshToken();
    const now = new Date();
    const user = await asTenant(existing.user.tenantId, () => transaction(async (tx) => {
      const replacement = await tx.refreshToken.create({
        data: {
          tenantId: existing.user.tenantId,
          userId: existing.userId,
          tokenHash: rotated.hash,
          familyId: existing.familyId,
          branchId: existing.branchId,
          expiresAt: new Date(now.getTime() + env.REFRESH_TOKEN_TTL_DAYS * 86_400_000),
          ipAddress: ctx.ipAddress,
          userAgent: ctx.userAgent,
        },
        select: { id: true },
      });
      if (!existing.revokedAt) {
        await tx.refreshToken.update({
          where: { id: existing.id },
          data: { revokedAt: now, revokedReason: "rotated", replacedById: replacement.id },
        });
      }
      return this.buildAuthenticatedUser(tx, existing.userId, existing.branchId);
    }));

    const security = await loadUserSecurity(prisma, existing.userId);
    const accessToken = await signAccessToken({
      sub: existing.userId,
      tenantId: existing.user.tenantId,
      branchId: existing.branchId,
      roles: security.roles.map((r) => r.code),
      sid: existing.familyId,
    });
    return { accessToken, refreshToken: rotated.token, expiresIn: accessTokenTtlSeconds(), user };
  }

  async logout(rawToken: string | undefined, actor: AuditActor): Promise<void> {
    if (rawToken) {
      const token = await prisma.refreshToken.findUnique({ where: { tokenHash: hashToken(rawToken) }, select: { familyId: true } });
      if (token) {
        await prisma.refreshToken.updateMany({
          where: { familyId: token.familyId, revokedAt: null },
          data: { revokedAt: new Date(), revokedReason: "logout" },
        });
      }
    }
    await recordAuditSafe(actor, { action: "LOGOUT", module: "auth", summary: "Déconnexion" });
  }

  async changePassword(userId: string, input: ChangePasswordInput, actor: AuditActor): Promise<void> {
    const user = await prisma.user.findFirst({ where: { id: userId, deletedAt: null }, select: { id: true, passwordHash: true } });
    if (!user) throw new NotFoundError("Utilisateur");
    const valid = await verifyPassword(input.currentPassword, user.passwordHash);
    if (!valid) throw new BusinessRuleError("Le mot de passe actuel est incorrect", "VALIDATION_ERROR", { messageKey: "errors.currentPasswordWrong" });

    const passwordHash = await hashPassword(input.newPassword);
    await transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { passwordHash, mustChangePassword: false, passwordChangedAt: new Date() } });
      await tx.refreshToken.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: "password_changed" } });
      await recordAudit(tx, actor, {
        action: "PASSWORD_CHANGED",
        module: "auth",
        entityType: "user",
        entityId: user.id,
        summary: "Mot de passe modifié ; toutes les autres sessions révoquées",
      });
    });
  }

  async updatePreferences(userId: string, language: "fr" | "en", actor: AuditActor): Promise<void> {
    await transaction(async (tx) => {
      const before = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { language: true } });
      await tx.user.update({ where: { id: userId }, data: { language } });
      if (before.language !== language) {
        await recordAudit(tx, actor, {
          action: "UPDATE",
          module: "auth",
          entityType: "user",
          entityId: userId,
          summary: `Langue de l'interface : ${language}`,
          before: { language: before.language },
          after: { language },
        });
      }
    });
  }

  /** Mot de passe oublié : réponse identique que le compte existe ou non. */
  async forgotPassword(email: string, ctx: RequestContext): Promise<{ token: string } | null> {
    const user = await prisma.user.findFirst({
      where: { email, deletedAt: null, status: "ACTIVE" },
      select: { id: true, email: true, fullName: true, tenantId: true, branchId: true, language: true },
    });
    if (!user) return null;

    const reset = generateResetToken();
    await prisma.passwordResetToken.create({
      data: { tenantId: user.tenantId, userId: user.id, tokenHash: reset.hash, expiresAt: new Date(Date.now() + 30 * 60_000), ipAddress: ctx.ipAddress },
    });
    await recordAuditSafe(actorFor(user, ctx), {
      action: "PASSWORD_RESET",
      module: "auth",
      entityType: "user",
      entityId: user.id,
      summary: "Réinitialisation de mot de passe demandée",
    });

    const link = `${env.FRONTEND_URL}/reinitialiser-mot-de-passe?token=${reset.token}`;
    await this.mail.send({
      to: user.email,
      subject: user.language === "en" ? "Reset your TECHNOVA PHARMACY password" : "Réinitialisation de votre mot de passe TECHNOVA PHARMACY",
      text:
        user.language === "en"
          ? `Hello ${user.fullName},\n\nTo reset your password, open this link (valid for 30 minutes):\n${link}\n\nIf you did not ask for this, ignore this message.`
          : `Bonjour ${user.fullName},\n\nPour réinitialiser votre mot de passe, ouvrez ce lien (valable 30 minutes) :\n${link}\n\nSi vous n'êtes pas à l'origine de cette demande, ignorez ce message.`,
    });

    // Hors production, le jeton est renvoyé pour permettre une réinitialisation sans serveur de courriel.
    return env.isProduction ? null : { token: reset.token };
  }

  async resetPassword(rawToken: string, newPassword: string, ctx: RequestContext): Promise<void> {
    const record = await prisma.passwordResetToken.findUnique({
      where: { tokenHash: hashToken(rawToken) },
      select: {
        id: true, usedAt: true, expiresAt: true,
        user: { select: { id: true, email: true, fullName: true, tenantId: true, branchId: true } },
      },
    });
    if (!record || record.usedAt || record.expiresAt <= new Date()) {
      throw new UnauthenticatedError("Ce lien de réinitialisation est invalide ou a expiré", "TOKEN_INVALID", "errors.resetLinkInvalid");
    }
    const passwordHash = await hashPassword(newPassword);
    await asTenant(record.user.tenantId, () => transaction(async (tx) => {
      await tx.passwordResetToken.update({ where: { id: record.id }, data: { usedAt: new Date() } });
      await tx.user.update({
        where: { id: record.user.id },
        data: { passwordHash, mustChangePassword: false, passwordChangedAt: new Date(), failedLoginCount: 0, lockedUntil: null },
      });
      await tx.refreshToken.updateMany({ where: { userId: record.user.id, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: "password_reset" } });
      await recordAudit(tx, actorFor(record.user, ctx), {
        action: "PASSWORD_RESET",
        module: "auth",
        entityType: "user",
        entityId: record.user.id,
        summary: "Réinitialisation de mot de passe effectuée ; toutes les sessions révoquées",
      });
    }));
  }

  // --- MFA / TOTP (§8) -------------------------------------------------------

  /** Commence l'enrôlement : génère un secret, le stocke chiffré, renvoie le QR. */
  async beginMfaEnrolment(userId: string, email: string): Promise<{ secret: string; otpauthUrl: string; qrDataUrl: string }> {
    const existing = await prisma.mfaCredential.findUnique({ where: { userId }, select: { verifiedAt: true } });
    if (existing?.verifiedAt) throw new BusinessRuleError("Le second facteur est déjà activé", "BUSINESS_RULE", { messageKey: "errors.mfaAlreadyEnabled" });

    const secret = generateSecret();
    const otpauthUrl = generateURI({ issuer: "TECHNOVA PHARMACY", label: email, secret });
    await prisma.mfaCredential.upsert({
      where: { userId },
      update: { secretEncrypted: encryptSecret(secret), backupCodeHashes: [], verifiedAt: null, lastUsedStep: null },
      create: { userId, secretEncrypted: encryptSecret(secret), backupCodeHashes: [] },
    });
    const qrDataUrl = await QRCode.toDataURL(otpauthUrl, { margin: 1, width: 220 });
    return { secret, otpauthUrl, qrDataUrl };
  }

  /** Confirme l'enrôlement avec un premier code valide ; renvoie les codes de secours (une seule fois). */
  async enableMfa(userId: string, code: string, actor: AuditActor): Promise<{ backupCodes: string[] }> {
    const credential = await prisma.mfaCredential.findUnique({ where: { userId } });
    if (!credential) throw new BusinessRuleError("Commencez d'abord l'enrôlement", "BUSINESS_RULE", { messageKey: "errors.mfaNotStarted" });
    if (credential.verifiedAt) throw new BusinessRuleError("Le second facteur est déjà activé", "BUSINESS_RULE", { messageKey: "errors.mfaAlreadyEnabled" });

    const check = await verifyTotp({ token: code, secret: decryptSecret(credential.secretEncrypted) });
    if (!check.valid) throw new UnauthenticatedError("Code de vérification incorrect", "MFA_INVALID", "errors.mfaInvalid");

    const backupCodes = generateBackupCodes();
    await transaction(async (tx) => {
      await tx.mfaCredential.update({
        where: { id: credential.id },
        data: {
          verifiedAt: new Date(),
          backupCodeHashes: backupCodes.map(hashToken),
          lastUsedStep: BigInt(Math.floor(Date.now() / 1000 / 30)),
        },
      });
      await tx.refreshToken.updateMany({
        where: { userId, revokedAt: null, NOT: { familyId: actor.sessionId ?? undefined } },
        data: { revokedAt: new Date(), revokedReason: "mfa_enabled" },
      });
      await recordAudit(tx, actor, { action: "MFA_ENABLED", module: "auth", entityType: "user", entityId: userId, summary: "Authentification à deux facteurs activée" });
    });
    return { backupCodes };
  }

  async disableMfa(userId: string, password: string, code: string, actor: AuditActor): Promise<void> {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { passwordHash: true, mfaCredential: true } });
    if (!(await verifyPassword(password, user.passwordHash))) {
      throw new BusinessRuleError("Le mot de passe est incorrect", "VALIDATION_ERROR", { messageKey: "errors.currentPasswordWrong" });
    }
    const credential = user.mfaCredential;
    if (!credential?.verifiedAt) throw new BusinessRuleError("Le second facteur n'est pas activé", "BUSINESS_RULE", { messageKey: "errors.mfaNotEnabled" });
    const check = await verifyTotp({ token: code, secret: decryptSecret(credential.secretEncrypted) });
    if (!check.valid) {
      throw new UnauthenticatedError("Code de vérification incorrect", "MFA_INVALID", "errors.mfaInvalid");
    }
    await transaction(async (tx) => {
      await tx.mfaCredential.delete({ where: { id: credential.id } });
      await recordAudit(tx, actor, { action: "MFA_DISABLED", module: "auth", entityType: "user", entityId: userId, summary: "Authentification à deux facteurs désactivée" });
    });
  }

  /** Un administrateur retire le second facteur d'un collaborateur qui a perdu son téléphone. */
  async adminResetMfa(targetUserId: string, actor: AuditActor): Promise<void> {
    await transaction(async (tx) => {
      await tx.mfaCredential.deleteMany({ where: { userId: targetUserId } });
      await tx.refreshToken.updateMany({ where: { userId: targetUserId, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: "mfa_reset" } });
      await recordAudit(tx, actor, { action: "MFA_DISABLED", module: "users", entityType: "user", entityId: targetUserId, summary: "Second facteur réinitialisé par un administrateur" });
    });
  }

  async listSessions(userId: string) {
    const rows = await prisma.refreshToken.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { familyId: true, ipAddress: true, userAgent: true, createdAt: true, expiresAt: true },
      orderBy: { createdAt: "desc" },
    });
    const byFamily = new Map<string, (typeof rows)[number]>();
    for (const row of rows) if (!byFamily.has(row.familyId)) byFamily.set(row.familyId, row);
    return [...byFamily.values()].map((r) => ({
      sessionId: r.familyId,
      ipAddress: r.ipAddress,
      userAgent: r.userAgent,
      startedAt: r.createdAt.toISOString(),
      expiresAt: r.expiresAt.toISOString(),
    }));
  }

  async revokeSession(userId: string, sessionId: string, actor: AuditActor): Promise<void> {
    await prisma.refreshToken.updateMany({ where: { userId, familyId: sessionId, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: "revoked_by_user" } });
    await recordAuditSafe(actor, { action: "LOGOUT", module: "auth", entityType: "session", entityId: sessionId, summary: "Session révoquée" });
  }
}
