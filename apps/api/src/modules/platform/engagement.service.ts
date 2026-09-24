import { Injectable } from "@nestjs/common";
import type {
  CreateAnnouncementInput,
  CreateSupportTicketInput,
  ListSupportTicketsQuery,
  SupportMessageInput,
  UpdateAnnouncementInput,
  UpdateSupportTicketInput,
} from "@technova/shared";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import type { PlatformActor, RequestActor } from "../../core/context.js";
import { asSystem, prisma, transaction } from "../../core/db.js";
import { BusinessRuleError, NotFoundError } from "../../core/errors.js";
import { nextPlatformNumber } from "../../core/numbering.js";
import type { Prisma } from "../../generated/prisma/client.js";

/**
 * Ce qui relie TECHNOTCHAD à ses pharmacies : les annonces (maintenance,
 * nouveautés) et le support (tickets et échanges). Les annonces vivent côté
 * plateforme ; une pharmacie ne lit que celles qui la visent et qui sont en
 * cours. Un ticket appartient à sa pharmacie ; les notes internes de TECHNOTCHAD
 * ne lui sont jamais renvoyées.
 */

function shapeAnnouncement<T extends { startsAt: Date; endsAt: Date | null; createdAt: Date; updatedAt: Date }>(a: T) {
  return { ...a, startsAt: a.startsAt.toISOString(), endsAt: a.endsAt?.toISOString() ?? null, createdAt: a.createdAt.toISOString(), updatedAt: a.updatedAt.toISOString() };
}

const ticketSelect = {
  id: true, tenantId: true, number: true, subject: true, category: true, priority: true, status: true, resolvedAt: true, createdAt: true, updatedAt: true,
  tenant: { select: { id: true, name: true, slug: true } },
  openedBy: { select: { id: true, fullName: true, email: true } },
  assignedTo: { select: { id: true, fullName: true } },
  _count: { select: { messages: true } },
} satisfies Prisma.SupportTicketSelect;

@Injectable()
export class EngagementService {
  // --- Annonces (plateforme) --------------------------------------------------

  async listAnnouncements() {
    const rows = await prisma.announcement.findMany({ orderBy: { createdAt: "desc" }, take: 200 });
    return rows.map(shapeAnnouncement);
  }

  async createAnnouncement(actor: PlatformActor, input: CreateAnnouncementInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const created = await tx.announcement.create({
        data: {
          title: input.title, body: input.body, severity: input.severity, audience: input.audience,
          targetTenantIds: input.audience === "SELECTED" ? input.targetTenantIds : [],
          startsAt: input.startsAt ? new Date(input.startsAt) : new Date(), endsAt: input.endsAt ? new Date(input.endsAt) : null,
          status: input.status, createdById: actor.id,
        },
      });
      await recordAudit(tx, auditor, { action: "CREATE", module: "platform", entityType: "announcement", entityId: created.id, summary: `Annonce « ${created.title} » (${created.status})` });
      return shapeAnnouncement(created);
    });
  }

  async updateAnnouncement(id: string, input: UpdateAnnouncementInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await tx.announcement.findUnique({ where: { id } });
      if (!before) throw new NotFoundError("Annonce");
      const audience = input.audience ?? before.audience;
      const targets = input.targetTenantIds ?? before.targetTenantIds;
      if (audience === "SELECTED" && targets.length === 0) throw new BusinessRuleError("Choisissez au moins une pharmacie", "VALIDATION_ERROR", { messageKey: "platform.errors.announcementTargets" });
      const after = await tx.announcement.update({
        where: { id },
        data: {
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.body !== undefined ? { body: input.body } : {}),
          ...(input.severity !== undefined ? { severity: input.severity } : {}),
          audience,
          targetTenantIds: audience === "SELECTED" ? targets : [],
          ...(input.startsAt !== undefined ? { startsAt: new Date(input.startsAt) } : {}),
          ...(input.endsAt !== undefined ? { endsAt: input.endsAt ? new Date(input.endsAt) : null } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
        },
      });
      await recordAudit(tx, auditor, { action: "UPDATE", module: "platform", entityType: "announcement", entityId: id, summary: `Annonce « ${after.title} » modifiée (${before.status} → ${after.status})` });
      return shapeAnnouncement(after);
    });
  }

  /** Les annonces en cours pour une pharmacie. Lues en contexte plateforme, filtrées ici. */
  async announcementsFor(tenantId: string) {
    const now = new Date();
    const rows = await asSystem(() =>
      prisma.announcement.findMany({
        where: {
          status: "PUBLISHED",
          startsAt: { lte: now },
          OR: [{ endsAt: null }, { endsAt: { gt: now } }],
          AND: [{ OR: [{ audience: "ALL" }, { targetTenantIds: { has: tenantId } }] }],
        },
        orderBy: [{ severity: "desc" }, { startsAt: "desc" }],
        select: { id: true, title: true, body: true, severity: true, startsAt: true, endsAt: true, createdAt: true, updatedAt: true },
      }),
    );
    return rows.map(shapeAnnouncement);
  }

  // --- Support ------------------------------------------------------------------

  async listTickets(query: ListSupportTicketsQuery, tenantId?: string) {
    const where: Prisma.SupportTicketWhereInput = {
      ...(tenantId ? { tenantId } : query.tenantId ? { tenantId: query.tenantId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.q ? { OR: [{ number: { contains: query.q, mode: "insensitive" } }, { subject: { contains: query.q, mode: "insensitive" } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.supportTicket.findMany({ where, select: ticketSelect, orderBy: { updatedAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.supportTicket.count({ where }),
    ]);
    return { data: rows.map((t) => ({ ...t, resolvedAt: t.resolvedAt?.toISOString() ?? null, createdAt: t.createdAt.toISOString(), updatedAt: t.updatedAt.toISOString(), messageCount: t._count.messages })), total };
  }

  async ticket(id: string, view: { tenantId?: string }) {
    const ticket = await prisma.supportTicket.findFirst({ where: { id, ...(view.tenantId ? { tenantId: view.tenantId } : {}) }, select: ticketSelect });
    if (!ticket) throw new NotFoundError("Ticket");
    const messages = await prisma.supportMessage.findMany({
      where: { ticketId: id, ...(view.tenantId ? { internal: false } : {}) },
      orderBy: { createdAt: "asc" },
      select: { id: true, authorType: true, body: true, internal: true, createdAt: true, user: { select: { fullName: true } }, platformUser: { select: { fullName: true } } },
    });
    return {
      ...ticket,
      resolvedAt: ticket.resolvedAt?.toISOString() ?? null,
      createdAt: ticket.createdAt.toISOString(),
      updatedAt: ticket.updatedAt.toISOString(),
      messages: messages.map((m) => ({
        id: m.id,
        authorType: m.authorType,
        // Côté pharmacie, l'agent TECHNOTCHAD reste « Support TECHNOVA ».
        authorName: m.authorType === "TENANT" ? (m.user?.fullName ?? null) : view.tenantId ? "Support TECHNOVA" : (m.platformUser?.fullName ?? "Support TECHNOVA"),
        body: m.body,
        internal: m.internal,
        createdAt: m.createdAt.toISOString(),
      })),
    };
  }

  /** Une pharmacie ouvre un ticket. Le numéro vient de la séquence de la plateforme. */
  async openTicket(actor: RequestActor, input: CreateSupportTicketInput, auditor: AuditActor) {
    // Relu après la validation : la connexion partagée ne voit pas une transaction encore ouverte.
    const ticketId = await transaction(async (tx) => {
      const number = await asSystem(() => transaction((ptx) => nextPlatformNumber(ptx, "SUPPORT_TICKET")));
      const ticket = await tx.supportTicket.create({
        data: {
          tenantId: actor.tenantId, openedById: actor.id, number, subject: input.subject, category: input.category, priority: input.priority,
          messages: { create: [{ tenantId: actor.tenantId, authorType: "TENANT", userId: actor.id, body: input.body }] },
        },
        select: { id: true, number: true },
      });
      await recordAudit(tx, auditor, { action: "CREATE", module: "support", entityType: "support_ticket", entityId: ticket.id, summary: `Ticket de support ${ticket.number} ouvert : ${input.subject}` });
      return ticket.id;
    });
    return this.ticket(ticketId, { tenantId: actor.tenantId });
  }

  async tenantReply(actor: RequestActor, id: string, input: SupportMessageInput, auditor: AuditActor) {
    // Relu après la validation : la connexion partagée ne voit pas une transaction encore ouverte.
    const ticketId = await transaction(async (tx) => {
      const ticket = await tx.supportTicket.findFirst({ where: { id, tenantId: actor.tenantId }, select: { id: true, number: true, status: true } });
      if (!ticket) throw new NotFoundError("Ticket");
      if (ticket.status === "CLOSED") throw new BusinessRuleError("Ce ticket est clos : ouvrez-en un nouveau", "BUSINESS_RULE", { messageKey: "support.errors.closed" });
      await tx.supportMessage.create({ data: { tenantId: actor.tenantId, ticketId: id, authorType: "TENANT", userId: actor.id, body: input.body, internal: false } });
      await tx.supportTicket.update({ where: { id }, data: { status: ticket.status === "WAITING_CUSTOMER" || ticket.status === "RESOLVED" ? "OPEN" : ticket.status } });
      await recordAudit(tx, auditor, { action: "UPDATE", module: "support", entityType: "support_ticket", entityId: id, summary: `Réponse au ticket ${ticket.number}` });
      return id;
    });
    return this.ticket(ticketId, { tenantId: actor.tenantId });
  }

  async platformReply(actor: PlatformActor, id: string, input: SupportMessageInput, auditor: AuditActor) {
    // Relu après la validation : la connexion partagée ne voit pas une transaction encore ouverte.
    const ticketId = await transaction(async (tx) => {
      const ticket = await tx.supportTicket.findUnique({ where: { id }, select: { id: true, tenantId: true, number: true, status: true, openedById: true, subject: true } });
      if (!ticket) throw new NotFoundError("Ticket");
      await tx.supportMessage.create({ data: { tenantId: ticket.tenantId, ticketId: id, authorType: "PLATFORM", platformUserId: actor.id, body: input.body, internal: input.internal } });
      if (!input.internal) {
        await tx.supportTicket.update({ where: { id }, data: { status: ticket.status === "OPEN" ? "WAITING_CUSTOMER" : ticket.status, assignedToId: actor.id } });
        if (ticket.openedById) {
          await tx.notification.create({
            data: { tenantId: ticket.tenantId, userId: ticket.openedById, type: "SUPPORT", severity: "info", title: `Réponse du support TECHNOVA — ${ticket.number}`, body: ticket.subject, link: `/support?id=${id}`, entityType: "support_ticket", entityId: id },
          });
        }
      }
      await recordAudit(tx, auditor, { action: "UPDATE", module: "platform", entityType: "support_ticket", entityId: id, summary: `${input.internal ? "Note interne" : "Réponse"} sur le ticket ${ticket.number}` });
      return id;
    });
    return this.ticket(ticketId, {});
  }

  async updateTicket(id: string, input: UpdateSupportTicketInput, auditor: AuditActor) {
    // Relu après la validation : la connexion partagée ne voit pas une transaction encore ouverte.
    const ticketId = await transaction(async (tx) => {
      const before = await tx.supportTicket.findUnique({ where: { id } });
      if (!before) throw new NotFoundError("Ticket");
      if (input.assignedToId) {
        const agent = await tx.platformUser.findUnique({ where: { id: input.assignedToId }, select: { status: true } });
        if (!agent || agent.status !== "ACTIVE") throw new NotFoundError("Agent");
      }
      await tx.supportTicket.update({
        where: { id },
        data: {
          ...input,
          ...(input.status === "RESOLVED" || input.status === "CLOSED" ? { resolvedAt: before.resolvedAt ?? new Date() } : {}),
        },
      });
      await recordAudit(tx, auditor, { action: "UPDATE", module: "platform", entityType: "support_ticket", entityId: id, summary: `Ticket ${before.number} : ${before.status} → ${input.status ?? before.status}`, before: { status: before.status, priority: before.priority, assignedToId: before.assignedToId }, after: input });
      return id;
    });
    return this.ticket(ticketId, {});
  }
}
