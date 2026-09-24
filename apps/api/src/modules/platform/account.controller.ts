import { Controller, Get, Post } from "@nestjs/common";
import {
  PLATFORM_SETTING_DEFAULTS,
  createSupportTicketSchema,
  idParamSchema,
  listSupportTicketsSchema,
  supportMessageSchema,
  type CreateSupportTicketInput,
  type ListSupportTicketsQuery,
  type SupportMessageInput,
} from "@technova/shared";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { asSystem, prisma } from "../../core/db.js";
import { Actor, AllowInactiveLicense, AllowReadOnlyWrite, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated } from "../../core/http/transform.interceptor.js";
import { loadEntitlements } from "../../core/license.js";
import { EngagementService } from "./engagement.service.js";

type Id = { id: string };

/**
 * L'espace « compte » d'une pharmacie : son abonnement et sa licence (lecture
 * seule — seul TECHNOTCHAD les modifie), les annonces qui la visent, et le
 * support. Ces routes restent ouvertes quand la licence est suspendue ou
 * expirée : c'est justement là qu'on en a besoin.
 */
@Controller("account")
@AllowInactiveLicense()
export class AccountController {
  constructor(private readonly engagement: EngagementService) {}

  @Get("subscription")
  async subscription(@Actor() actor: RequestActor) {
    const entitlements = await loadEntitlements(actor.tenantId, { fresh: true });
    const [subscription, payments, usage, plan] = await Promise.all([
      prisma.subscription.findFirst({
        where: { tenantId: actor.tenantId, status: { in: ["TRIAL", "ACTIVE", "PAST_DUE", "SUSPENDED"] } },
        select: { number: true, status: true, billingCycle: true, price: true, currency: true, startedAt: true, trialEndsAt: true, currentPeriodEnd: true, autoRenew: true },
      }),
      prisma.subscriptionPayment.findMany({ where: { tenantId: actor.tenantId }, orderBy: { paidAt: "desc" }, take: 12, select: { number: true, amount: true, currency: true, method: true, paidAt: true, periodEnd: true } }),
      Promise.all([
        prisma.user.count({ where: { tenantId: actor.tenantId, deletedAt: null, status: { not: "INACTIVE" } } }),
        prisma.branch.count({ where: { tenantId: actor.tenantId, deletedAt: null } }),
        prisma.warehouse.count({ where: { tenantId: actor.tenantId, deletedAt: null } }),
        prisma.product.count({ where: { tenantId: actor.tenantId, deletedAt: null } }),
      ]),
      // Le plan vit côté plateforme : son nom et ses fonctionnalités se lisent en contexte système.
      entitlements.license ? asSystem(() => prisma.feature.findMany({ where: { status: "ACTIVE" }, select: { code: true, name: true, category: true }, orderBy: { sortOrder: "asc" } })) : Promise.resolve([]),
    ]);
    return {
      license: entitlements.license,
      features: entitlements.features,
      catalogue: plan.map((f) => ({ ...f, enabled: entitlements.features.includes(f.code) })),
      limits: entitlements.limits,
      usage: { users: usage[0], branches: usage[1], warehouses: usage[2], products: usage[3] },
      subscription: subscription
        ? { ...subscription, price: subscription.price.toFixed(2), startedAt: subscription.startedAt.toISOString(), trialEndsAt: subscription.trialEndsAt?.toISOString() ?? null, currentPeriodEnd: subscription.currentPeriodEnd.toISOString() }
        : null,
      payments: payments.map((p) => ({ ...p, amount: p.amount.toFixed(2), paidAt: p.paidAt.toISOString(), periodEnd: p.periodEnd.toISOString() })),
    };
  }

  @Get("announcements")
  announcements(@Actor() actor: RequestActor) {
    return this.engagement.announcementsFor(actor.tenantId);
  }

  /** Les coordonnées du support TECHNOVA (paramètres de la plateforme). */
  @Get("support/contact")
  async supportContact() {
    const rows = await asSystem(() => prisma.platformSetting.findMany({ where: { key: { startsWith: "support." } } }));
    const values: Record<string, unknown> = Object.fromEntries(Object.entries(PLATFORM_SETTING_DEFAULTS).filter(([k]) => k.startsWith("support.")));
    for (const row of rows) values[row.key] = row.value;
    return values;
  }

  @Get("support/tickets")
  @Permissions("support.view")
  async tickets(@Actor() actor: RequestActor, @ZQuery(listSupportTicketsSchema) query: ListSupportTicketsQuery) {
    const { data, total } = await this.engagement.listTickets(query, actor.tenantId);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get("support/tickets/:id")
  @Permissions("support.view")
  ticket(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: Id) {
    return this.engagement.ticket(id, { tenantId: actor.tenantId });
  }

  @Post("support/tickets")
  @AllowReadOnlyWrite()
  @Permissions("support.create")
  open(@Actor() actor: RequestActor, @ZBody(createSupportTicketSchema) body: CreateSupportTicketInput, @Auditor() auditor: AuditActor) {
    return this.engagement.openTicket(actor, body, auditor);
  }

  @Post("support/tickets/:id/messages")
  @AllowReadOnlyWrite()
  @Permissions("support.create")
  reply(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: Id, @ZBody(supportMessageSchema) body: SupportMessageInput, @Auditor() auditor: AuditActor) {
    return this.engagement.tenantReply(actor, id, body, auditor);
  }
}
