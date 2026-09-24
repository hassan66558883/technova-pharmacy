import { Controller, Get, HttpCode, Patch, Post } from "@nestjs/common";
import {
  cancelSubscriptionSchema,
  changeSubscriptionSchema,
  createAnnouncementSchema,
  createPlanSchema,
  createPlatformUserSchema,
  createTenantSchema,
  idParamSchema,
  listSubscriptionsSchema,
  listSupportTicketsSchema,
  listTenantsSchema,
  paginationSchema,
  recordSubscriptionPaymentSchema,
  setTenantStatusSchema,
  supportMessageSchema,
  suspendLicenseSchema,
  updateAnnouncementSchema,
  updateFeatureSchema,
  updateLicenseSchema,
  updatePlanSchema,
  updatePlatformSettingsSchema,
  updatePlatformUserSchema,
  updateSupportTicketSchema,
  updateTenantPlatformSchema,
  type CancelSubscriptionInput,
  type ChangeSubscriptionInput,
  type CreateAnnouncementInput,
  type CreatePlanInput,
  type CreatePlatformUserInput,
  type CreateTenantInput,
  type ListSubscriptionsQuery,
  type ListSupportTicketsQuery,
  type ListTenantsQuery,
  type RecordSubscriptionPaymentInput,
  type SetTenantStatusInput,
  type SupportMessageInput,
  type SuspendLicenseInput,
  type UpdateAnnouncementInput,
  type UpdateFeatureInput,
  type UpdateLicenseInput,
  type UpdatePlanInput,
  type UpdatePlatformSettingsInput,
  type UpdatePlatformUserInput,
  type UpdateSupportTicketInput,
  type UpdateTenantPlatformInput,
} from "@technova/shared";
import type { AuditActor } from "../../core/audit.js";
import type { PlatformActor } from "../../core/context.js";
import { Auditor, PlatformActorParam, PlatformPermissions, PlatformRoute, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated, withMessage } from "../../core/http/transform.interceptor.js";
import { PlatformAdministrationService } from "./administration.service.js";
import { PlatformCatalogService } from "./catalog.service.js";
import { EngagementService } from "./engagement.service.js";
import { PlatformSubscriptionsService } from "./subscriptions.service.js";
import { PlatformTenantsService } from "./tenants.service.js";

type Id = { id: string };

/** Les pharmacies clientes. */
@Controller("platform/tenants")
@PlatformRoute()
export class PlatformTenantsController {
  constructor(
    private readonly tenants: PlatformTenantsService,
    private readonly subscriptions: PlatformSubscriptionsService,
  ) {}

  @Get()
  @PlatformPermissions("tenants.view")
  async list(@ZQuery(listTenantsSchema) query: ListTenantsQuery) {
    const { data, total } = await this.tenants.list(query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Post()
  @PlatformPermissions("tenants.manage")
  create(@PlatformActorParam() actor: PlatformActor, @ZBody(createTenantSchema) body: CreateTenantInput, @Auditor() auditor: AuditActor) {
    return this.tenants.create(actor, body, auditor);
  }

  @Get(":id")
  @PlatformPermissions("tenants.view")
  get(@ZParams(idParamSchema) { id }: Id) {
    return this.tenants.get(id);
  }

  @Patch(":id")
  @PlatformPermissions("tenants.manage")
  update(@ZParams(idParamSchema) { id }: Id, @ZBody(updateTenantPlatformSchema) body: UpdateTenantPlatformInput, @Auditor() auditor: AuditActor) {
    return this.tenants.update(id, body, auditor);
  }

  @HttpCode(200)
  @Post(":id/status")
  @PlatformPermissions("tenants.manage")
  status(@ZParams(idParamSchema) { id }: Id, @ZBody(setTenantStatusSchema) body: SetTenantStatusInput, @Auditor() auditor: AuditActor) {
    return this.tenants.setStatus(id, body, auditor);
  }

  // --- Abonnement et licence d'une pharmacie ----------------------------------

  @HttpCode(200)
  @Post(":id/subscription")
  @PlatformPermissions("subscriptions.manage")
  changeSubscription(@PlatformActorParam() actor: PlatformActor, @ZParams(idParamSchema) { id }: Id, @ZBody(changeSubscriptionSchema) body: ChangeSubscriptionInput, @Auditor() auditor: AuditActor) {
    return this.subscriptions.change(actor, id, body, auditor);
  }

  @Post(":id/subscription/payments")
  @PlatformPermissions("subscriptions.manage")
  recordPayment(@PlatformActorParam() actor: PlatformActor, @ZParams(idParamSchema) { id }: Id, @ZBody(recordSubscriptionPaymentSchema) body: RecordSubscriptionPaymentInput, @Auditor() auditor: AuditActor) {
    return this.subscriptions.recordPayment(actor, id, body, auditor);
  }

  @HttpCode(200)
  @Post(":id/subscription/cancel")
  @PlatformPermissions("subscriptions.manage")
  cancelSubscription(@ZParams(idParamSchema) { id }: Id, @ZBody(cancelSubscriptionSchema) body: CancelSubscriptionInput, @Auditor() auditor: AuditActor) {
    return this.subscriptions.cancel(id, body, auditor);
  }

  @Get(":id/license")
  @PlatformPermissions("licenses.view")
  license(@ZParams(idParamSchema) { id }: Id) {
    return this.subscriptions.license(id);
  }

  @Patch(":id/license")
  @PlatformPermissions("licenses.manage")
  updateLicense(@ZParams(idParamSchema) { id }: Id, @ZBody(updateLicenseSchema) body: UpdateLicenseInput, @Auditor() auditor: AuditActor) {
    return this.subscriptions.updateLicense(id, body, auditor);
  }

  @HttpCode(200)
  @Post(":id/license/suspend")
  @PlatformPermissions("licenses.manage")
  suspend(@ZParams(idParamSchema) { id }: Id, @ZBody(suspendLicenseSchema) body: SuspendLicenseInput, @Auditor() auditor: AuditActor) {
    return this.subscriptions.suspend(id, body, auditor);
  }

  @HttpCode(200)
  @Post(":id/license/reactivate")
  @PlatformPermissions("licenses.manage")
  reactivate(@ZParams(idParamSchema) { id }: Id, @Auditor() auditor: AuditActor) {
    return this.subscriptions.reactivate(id, auditor);
  }
}

@Controller("platform/subscriptions")
@PlatformRoute()
export class PlatformSubscriptionsController {
  constructor(private readonly subscriptions: PlatformSubscriptionsService) {}

  @Get()
  @PlatformPermissions("subscriptions.view")
  async list(@ZQuery(listSubscriptionsSchema) query: ListSubscriptionsQuery) {
    const { data, total } = await this.subscriptions.list(query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }
}

/** Plans et fonctionnalités : le catalogue commercial. */
@Controller("platform")
@PlatformRoute()
export class PlatformCatalogController {
  constructor(private readonly catalog: PlatformCatalogService) {}

  @Get("features")
  @PlatformPermissions("tenants.view")
  features() {
    return this.catalog.features();
  }

  @Patch("features/:id")
  @PlatformPermissions("features.manage")
  updateFeature(@ZParams(idParamSchema) { id }: Id, @ZBody(updateFeatureSchema) body: UpdateFeatureInput, @Auditor() auditor: AuditActor) {
    return this.catalog.updateFeature(id, body, auditor);
  }

  @Get("plans")
  @PlatformPermissions("tenants.view")
  plans() {
    return this.catalog.plans();
  }

  @Get("plans/:id")
  @PlatformPermissions("tenants.view")
  plan(@ZParams(idParamSchema) { id }: Id) {
    return this.catalog.plan(id);
  }

  @Post("plans")
  @PlatformPermissions("plans.manage")
  createPlan(@ZBody(createPlanSchema) body: CreatePlanInput, @Auditor() auditor: AuditActor) {
    return this.catalog.createPlan(body, auditor);
  }

  @Patch("plans/:id")
  @PlatformPermissions("plans.manage")
  updatePlan(@ZParams(idParamSchema) { id }: Id, @ZBody(updatePlanSchema) body: UpdatePlanInput, @Auditor() auditor: AuditActor) {
    return this.catalog.updatePlan(id, body, auditor);
  }
}

/** Annonces et support. */
@Controller("platform")
@PlatformRoute()
export class PlatformEngagementController {
  constructor(private readonly engagement: EngagementService) {}

  @Get("announcements")
  @PlatformPermissions("announcements.manage")
  announcements() {
    return this.engagement.listAnnouncements();
  }

  @Post("announcements")
  @PlatformPermissions("announcements.manage")
  createAnnouncement(@PlatformActorParam() actor: PlatformActor, @ZBody(createAnnouncementSchema) body: CreateAnnouncementInput, @Auditor() auditor: AuditActor) {
    return this.engagement.createAnnouncement(actor, body, auditor);
  }

  @Patch("announcements/:id")
  @PlatformPermissions("announcements.manage")
  updateAnnouncement(@ZParams(idParamSchema) { id }: Id, @ZBody(updateAnnouncementSchema) body: UpdateAnnouncementInput, @Auditor() auditor: AuditActor) {
    return this.engagement.updateAnnouncement(id, body, auditor);
  }

  @Get("support/tickets")
  @PlatformPermissions("support.view")
  async tickets(@ZQuery(listSupportTicketsSchema) query: ListSupportTicketsQuery) {
    const { data, total } = await this.engagement.listTickets(query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get("support/tickets/:id")
  @PlatformPermissions("support.view")
  ticket(@ZParams(idParamSchema) { id }: Id) {
    return this.engagement.ticket(id, {});
  }

  @Post("support/tickets/:id/messages")
  @PlatformPermissions("support.manage")
  reply(@PlatformActorParam() actor: PlatformActor, @ZParams(idParamSchema) { id }: Id, @ZBody(supportMessageSchema) body: SupportMessageInput, @Auditor() auditor: AuditActor) {
    return this.engagement.platformReply(actor, id, body, auditor);
  }

  @Patch("support/tickets/:id")
  @PlatformPermissions("support.manage")
  updateTicket(@ZParams(idParamSchema) { id }: Id, @ZBody(updateSupportTicketSchema) body: UpdateSupportTicketInput, @Auditor() auditor: AuditActor) {
    return this.engagement.updateTicket(id, body, auditor);
  }
}

/** Comptes TECHNOTCHAD, paramètres, surveillance, journal. */
@Controller("platform")
@PlatformRoute()
export class PlatformAdministrationController {
  constructor(private readonly administration: PlatformAdministrationService) {}

  @Get("users")
  @PlatformPermissions("platform_users.manage")
  users() {
    return this.administration.users();
  }

  @Post("users")
  @PlatformPermissions("platform_users.manage")
  createUser(@ZBody(createPlatformUserSchema) body: CreatePlatformUserInput, @Auditor() auditor: AuditActor) {
    return this.administration.createUser(body, auditor);
  }

  @Patch("users/:id")
  @PlatformPermissions("platform_users.manage")
  updateUser(@PlatformActorParam() actor: PlatformActor, @ZParams(idParamSchema) { id }: Id, @ZBody(updatePlatformUserSchema) body: UpdatePlatformUserInput, @Auditor() auditor: AuditActor) {
    return this.administration.updateUser(actor, id, body, auditor);
  }

  @HttpCode(200)
  @Post("users/:id/reset-password")
  @PlatformPermissions("platform_users.manage")
  async resetPassword(@ZParams(idParamSchema) { id }: Id, @Auditor() auditor: AuditActor) {
    return withMessage(await this.administration.resetUserPassword(id, auditor), "Mot de passe temporaire généré : communiquez-le hors ligne.");
  }

  @Get("settings")
  @PlatformPermissions("tenants.view")
  settings() {
    return this.administration.settings();
  }

  @Patch("settings")
  @PlatformPermissions("settings.manage")
  updateSettings(@PlatformActorParam() actor: PlatformActor, @ZBody(updatePlatformSettingsSchema) body: UpdatePlatformSettingsInput, @Auditor() auditor: AuditActor) {
    return this.administration.updateSettings(actor, body, auditor);
  }

  @Get("monitoring")
  @PlatformPermissions("monitoring.view")
  monitoring() {
    return this.administration.monitoring();
  }

  @Get("audit")
  @PlatformPermissions("audit.view")
  async audit(@ZQuery(paginationSchema) query: { page: number; pageSize: number; q?: string }) {
    // Pas d'enveloppe paginée : la réponse porte aussi l'état de la chaîne d'audit.
    const { data, total, chain } = await this.administration.audit(query);
    return { items: data, page: query.page, pageSize: query.pageSize, total, chain };
  }
}

