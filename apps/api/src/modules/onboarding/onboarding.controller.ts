import { Controller, Get, HttpCode, Post } from "@nestjs/common";
import { onboardingSchema, tenantSignupSchema, type OnboardingInput, type TenantSignupInput } from "@technova/shared";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, Auditor, Public, ZBody } from "../../core/http/decorators.js";
import { OnboardingService } from "./onboarding.service.js";

/**
 * L'assistant d'ouverture d'une pharmacie, et l'inscription libre (quand
 * TECHNOTCHAD l'ouvre). L'état se lit par tout utilisateur de la pharmacie —
 * l'écran d'attente en a besoin ; seul son administrateur le valide.
 */
@Controller("onboarding")
export class OnboardingController {
  constructor(private readonly onboarding: OnboardingService) {}

  @Get()
  state(@Actor() actor: RequestActor) {
    return this.onboarding.state(actor);
  }

  @HttpCode(200)
  @Post("complete")
  complete(@Actor() actor: RequestActor, @ZBody(onboardingSchema) body: OnboardingInput, @Auditor() auditor: AuditActor) {
    return this.onboarding.complete(actor, body, auditor);
  }

  @Public()
  @Get("signup")
  signupStatus() {
    return this.onboarding.signupOpen();
  }

  @Public()
  @Post("signup")
  signup(@ZBody(tenantSignupSchema) body: TenantSignupInput, @Auditor() auditor: AuditActor) {
    return this.onboarding.signup(body, auditor);
  }
}
