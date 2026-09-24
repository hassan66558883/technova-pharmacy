import { Controller, Get, HttpCode, Post, Req, Res } from "@nestjs/common";
import {
  changePasswordSchema,
  loginSchema,
  mfaDisableSchema,
  mfaEnableSchema,
  mfaVerifySchema,
  type ChangePasswordInput,
  type LoginInput,
  type MfaDisableInput,
  type MfaEnableInput,
  type MfaVerifyInput,
} from "@technova/shared";
import type { Request, Response } from "express";
import { env } from "../../config/env.js";
import type { AuditActor } from "../../core/audit.js";
import type { PlatformActor, RequestContext } from "../../core/context.js";
import { asSystem } from "../../core/db.js";
import { AllowPasswordChange, Auditor, PlatformActorParam, PlatformRoute, Public, ReqContext, ZBody } from "../../core/http/decorators.js";
import { withMessage } from "../../core/http/transform.interceptor.js";
import { PlatformAuthService } from "./platform-auth.service.js";

export const PLATFORM_REFRESH_COOKIE = "technova_prt";
const COOKIE_PATH = "/api/v1/platform/auth";

function setCookie(res: Response, token: string): void {
  res.cookie(PLATFORM_REFRESH_COOKIE, token, { httpOnly: true, secure: env.isProduction, sameSite: "strict", path: COOKIE_PATH, maxAge: env.REFRESH_TOKEN_TTL_DAYS * 86_400_000 });
}

function clearCookie(res: Response): void {
  res.clearCookie(PLATFORM_REFRESH_COOKIE, { path: COOKIE_PATH });
}

/** Connexion à l'administration TECHNOVA. Un compte de pharmacie n'y existe pas. */
@Controller("platform/auth")
export class PlatformAuthController {
  constructor(private readonly auth: PlatformAuthService) {}

  @Public()
  @HttpCode(200)
  @Post("login")
  async login(@ZBody(loginSchema) body: LoginInput, @ReqContext() ctx: RequestContext, @Res({ passthrough: true }) res: Response) {
    const result = await asSystem(() => this.auth.login(body, ctx));
    if ("mfaRequired" in result) return result;
    setCookie(res, result.refreshToken);
    return { accessToken: result.accessToken, expiresIn: result.expiresIn, user: result.user };
  }

  @Public()
  @HttpCode(200)
  @Post("mfa/verify")
  async verify(@ZBody(mfaVerifySchema) body: MfaVerifyInput, @ReqContext() ctx: RequestContext, @Res({ passthrough: true }) res: Response) {
    const result = await asSystem(() => this.auth.verifyMfa(body.challengeToken, body.code, ctx));
    setCookie(res, result.refreshToken);
    return { accessToken: result.accessToken, expiresIn: result.expiresIn, user: result.user };
  }

  @Public()
  @HttpCode(200)
  @Post("refresh")
  async refresh(@Req() req: Request, @ReqContext() ctx: RequestContext, @Res({ passthrough: true }) res: Response) {
    const token = (req as Request & { cookies?: Record<string, string> }).cookies?.[PLATFORM_REFRESH_COOKIE];
    if (!token) {
      clearCookie(res);
      res.status(401).json({ success: false, error: { code: "UNAUTHENTICATED", message: "Aucune session à rafraîchir", messageKey: "errors.noSession" }, requestId: req.requestId });
      return undefined;
    }
    const result = await asSystem(() => this.auth.refresh(token, ctx));
    setCookie(res, result.refreshToken);
    return { accessToken: result.accessToken, expiresIn: result.expiresIn, user: result.user };
  }

  @Public()
  @HttpCode(200)
  @Post("logout")
  async logout(@Req() req: Request, @Auditor() auditor: AuditActor, @Res({ passthrough: true }) res: Response) {
    const token = (req as Request & { cookies?: Record<string, string> }).cookies?.[PLATFORM_REFRESH_COOKIE];
    await asSystem(() => this.auth.logout(token, auditor));
    clearCookie(res);
    return withMessage(null, "Déconnecté");
  }

  @PlatformRoute()
  @AllowPasswordChange()
  @Get("me")
  me(@PlatformActorParam() actor: PlatformActor) {
    return this.auth.identity(actor.id);
  }

  @PlatformRoute()
  @AllowPasswordChange()
  @HttpCode(200)
  @Post("change-password")
  async changePassword(@PlatformActorParam() actor: PlatformActor, @ZBody(changePasswordSchema) body: ChangePasswordInput, @Auditor() auditor: AuditActor, @Res({ passthrough: true }) res: Response) {
    await this.auth.changePassword(actor.id, body, auditor);
    clearCookie(res);
    return withMessage(null, "Mot de passe modifié. Reconnectez-vous.");
  }

  @PlatformRoute()
  @HttpCode(200)
  @Post("mfa/enrol")
  enrol(@PlatformActorParam() actor: PlatformActor) {
    return this.auth.beginMfa(actor.id);
  }

  @PlatformRoute()
  @HttpCode(200)
  @Post("mfa/enable")
  enable(@PlatformActorParam() actor: PlatformActor, @ZBody(mfaEnableSchema) body: MfaEnableInput, @Auditor() auditor: AuditActor) {
    return this.auth.enableMfa(actor.id, body.code, auditor);
  }

  @PlatformRoute()
  @HttpCode(200)
  @Post("mfa/disable")
  async disable(@PlatformActorParam() actor: PlatformActor, @ZBody(mfaDisableSchema) body: MfaDisableInput, @Auditor() auditor: AuditActor) {
    await this.auth.disableMfa(actor.id, body.password, body.code, auditor);
    return withMessage(null, "Second facteur désactivé");
  }
}
