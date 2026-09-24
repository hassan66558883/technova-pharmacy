import { Controller, Delete, Get, HttpCode, Param, Post, Req, Res } from "@nestjs/common";
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  mfaDisableSchema,
  mfaEnableSchema,
  mfaVerifySchema,
  resetPasswordSchema,
  switchBranchSchema,
  updatePreferencesSchema,
  type ChangePasswordInput,
  type ForgotPasswordInput,
  type LoginInput,
  type MfaDisableInput,
  type MfaEnableInput,
  type MfaVerifyInput,
  type ResetPasswordInput,
  type SwitchBranchInput,
  type UpdatePreferencesInput,
} from "@technova/shared";
import type { Request, Response } from "express";
import { env } from "../../config/env.js";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor, RequestContext } from "../../core/context.js";
import { asSystem, prisma } from "../../core/db.js";
import { Actor, AllowInactiveLicense, AllowMfaSetup, AllowPasswordChange, AllowReadOnlyWrite, Auditor, Public, ReqContext, ZBody } from "../../core/http/decorators.js";
import { withMessage } from "../../core/http/transform.interceptor.js";
import { AuthService } from "./auth.service.js";

export const REFRESH_COOKIE = "technova_rt";
const REFRESH_COOKIE_PATH = "/api/v1/auth";

function setRefreshCookie(res: Response, token: string): void {
  res.cookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    secure: env.isProduction,
    sameSite: "lax",
    path: REFRESH_COOKIE_PATH,
    maxAge: env.REFRESH_TOKEN_TTL_DAYS * 86_400_000,
  });
}

function clearRefreshCookie(res: Response): void {
  res.clearCookie(REFRESH_COOKIE, { path: REFRESH_COOKIE_PATH });
}

@Controller("auth")
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @HttpCode(200)
  @Post("login")
  async login(@ZBody(loginSchema) body: LoginInput, @ReqContext() ctx: RequestContext, @Res({ passthrough: true }) res: Response) {
    // Avant l'authentification, aucune pharmacie n'est connue : contexte système.
    const result = await asSystem(() => this.auth.login(body, ctx));
    if ("mfaRequired" in result) return result;
    setRefreshCookie(res, result.refreshToken);
    return { accessToken: result.accessToken, expiresIn: result.expiresIn, user: result.user };
  }

  @Public()
  @HttpCode(200)
  @Post("mfa/verify")
  async verifyMfa(@ZBody(mfaVerifySchema) body: MfaVerifyInput, @ReqContext() ctx: RequestContext, @Res({ passthrough: true }) res: Response) {
    const result = await asSystem(() => this.auth.verifyMfa(body.challengeToken, body.code, ctx));
    setRefreshCookie(res, result.refreshToken);
    return { accessToken: result.accessToken, expiresIn: result.expiresIn, user: result.user };
  }

  @Public()
  @HttpCode(200)
  @Post("refresh")
  async refresh(@Req() req: Request, @ReqContext() ctx: RequestContext, @Res({ passthrough: true }) res: Response) {
    const cookies = (req as Request & { cookies?: Record<string, string> }).cookies;
    const bodyToken = (req.body as { refreshToken?: unknown } | undefined)?.refreshToken;
    const token = cookies?.[REFRESH_COOKIE] ?? (typeof bodyToken === "string" ? bodyToken : undefined);
    if (!token) {
      clearRefreshCookie(res);
      res.status(401).json({
        success: false,
        error: { code: "UNAUTHENTICATED", message: "Aucune session à rafraîchir", messageKey: "errors.noSession" },
        requestId: req.requestId,
      });
      return undefined;
    }
    const result = await asSystem(() => this.auth.refresh(token, ctx));
    setRefreshCookie(res, result.refreshToken);
    return { accessToken: result.accessToken, expiresIn: result.expiresIn, user: result.user };
  }

  @Public()
  @HttpCode(200)
  @Post("logout")
  async logout(@Req() req: Request, @Auditor() auditor: AuditActor, @Res({ passthrough: true }) res: Response) {
    const cookies = (req as Request & { cookies?: Record<string, string> }).cookies;
    await asSystem(() => this.auth.logout(cookies?.[REFRESH_COOKIE], auditor));
    clearRefreshCookie(res);
    return withMessage(null, "Déconnecté");
  }

  @AllowInactiveLicense()
  @AllowPasswordChange()
  @AllowMfaSetup()
  @Get("me")
  me(@Actor() actor: RequestActor) {
    return this.auth.buildAuthenticatedUser(prisma, actor.id, actor.branchId);
  }

  @AllowInactiveLicense()
  @AllowReadOnlyWrite()
  @AllowPasswordChange()
  @AllowMfaSetup()
  @HttpCode(200)
  @Post("change-password")
  async changePassword(
    @Actor() actor: RequestActor,
    @ZBody(changePasswordSchema) body: ChangePasswordInput,
    @Auditor() auditor: AuditActor,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.auth.changePassword(actor.id, body, auditor);
    clearRefreshCookie(res);
    return withMessage(null, "Mot de passe modifié. Reconnectez-vous avec le nouveau.");
  }

  @AllowInactiveLicense()
  @AllowReadOnlyWrite()
  @AllowPasswordChange()
  @AllowMfaSetup()
  @HttpCode(200)
  @Post("preferences")
  async preferences(@Actor() actor: RequestActor, @ZBody(updatePreferencesSchema) body: UpdatePreferencesInput, @Auditor() auditor: AuditActor) {
    await this.auth.updatePreferences(actor.id, body.language, auditor);
    return { language: body.language };
  }

  /** Change l'agence de travail (utilisateurs multi-agences). */
  @AllowReadOnlyWrite()
  @HttpCode(200)
  @Post("branch")
  switchBranch(@Actor() actor: RequestActor, @ZBody(switchBranchSchema) body: SwitchBranchInput, @Auditor() auditor: AuditActor) {
    return this.auth.switchBranch(actor, body.branchId, auditor);
  }

  @Public()
  @HttpCode(200)
  @Post("forgot-password")
  async forgotPassword(@ZBody(forgotPasswordSchema) body: ForgotPasswordInput, @ReqContext() ctx: RequestContext) {
    const result = await asSystem(() => this.auth.forgotPassword(body.email, ctx));
    return withMessage(env.isProduction ? null : result, "Si cette adresse a un compte, un lien de réinitialisation a été envoyé.");
  }

  @Public()
  @HttpCode(200)
  @Post("reset-password")
  async resetPassword(@ZBody(resetPasswordSchema) body: ResetPasswordInput, @ReqContext() ctx: RequestContext) {
    await asSystem(() => this.auth.resetPassword(body.token, body.newPassword, ctx));
    return withMessage(null, "Mot de passe réinitialisé. Vous pouvez vous connecter.");
  }

  // --- MFA -------------------------------------------------------------------

  @AllowInactiveLicense()
  @AllowReadOnlyWrite()
  @AllowMfaSetup()
  @HttpCode(200)
  @Post("mfa/enrol")
  beginMfa(@Actor() actor: RequestActor) {
    return this.auth.beginMfaEnrolment(actor.id, actor.email);
  }

  @AllowInactiveLicense()
  @AllowReadOnlyWrite()
  @AllowMfaSetup()
  @HttpCode(200)
  @Post("mfa/enable")
  enableMfa(@Actor() actor: RequestActor, @ZBody(mfaEnableSchema) body: MfaEnableInput, @Auditor() auditor: AuditActor) {
    return this.auth.enableMfa(actor.id, body.code, auditor);
  }

  @AllowInactiveLicense()
  @AllowReadOnlyWrite()
  @HttpCode(200)
  @Post("mfa/disable")
  async disableMfa(@Actor() actor: RequestActor, @ZBody(mfaDisableSchema) body: MfaDisableInput, @Auditor() auditor: AuditActor) {
    await this.auth.disableMfa(actor.id, body.password, body.code, auditor);
    return withMessage(null, "Second facteur désactivé");
  }

  // --- Sessions ----------------------------------------------------------------

  @AllowInactiveLicense()
  @AllowMfaSetup()
  @Get("sessions")
  sessions(@Actor() actor: RequestActor) {
    return this.auth.listSessions(actor.id);
  }

  @AllowInactiveLicense()
  @AllowReadOnlyWrite()
  @Delete("sessions/:id")
  async revokeSession(@Actor() actor: RequestActor, @Param("id") id: string, @Auditor() auditor: AuditActor) {
    await this.auth.revokeSession(actor.id, id, auditor);
    return withMessage(null, "Session révoquée");
  }
}
