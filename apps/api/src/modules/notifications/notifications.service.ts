import { Injectable } from "@nestjs/common";
import type { RequestActor } from "../../core/context.js";
import { prisma, type DbClient } from "../../core/db.js";
import { MailService } from "./mail.service.js";
import { SmsService } from "./sms.service.js";

export type NotificationType =
  | "LOW_STOCK"
  | "OUT_OF_STOCK"
  | "EXPIRING"
  | "EXPIRED"
  | "APPROVAL_PENDING"
  | "UNPAID_INVOICE"
  | "PAYMENT_RECEIVED"
  | "PURCHASE_ORDER"
  | "DELIVERY"
  | "REGULATORY_EXPIRING"
  | "SYSTEM";

export interface NotifyInput {
  companyId: string;
  /** Destinataires nommés ; sinon, tous les détenteurs d'une permission. */
  userIds?: string[];
  permission?: string;
  type: NotificationType;
  severity?: "info" | "warning" | "critical";
  title: string;
  body?: string;
  link?: string;
  entityType?: string;
  entityId?: string;
  /** Une alerte par (type, entité, jour) : le même manque de stock n'est pas répété chaque heure. */
  dedupKey?: string;
  /** Canaux externes en plus de la notification interne. */
  channels?: Array<"EMAIL" | "SMS">;
}

/**
 * Notifications (§32). La notification interne est la source de vérité ; les
 * canaux externes sont des copies dont l'échec n'empêche jamais l'interne.
 */
@Injectable()
export class NotificationsService {
  constructor(
    private readonly mail: MailService,
    private readonly sms: SmsService,
  ) {}

  async notify(db: DbClient, input: NotifyInput): Promise<number> {
    let userIds = input.userIds ?? [];
    if (userIds.length === 0 && input.permission) {
      const users = await db.user.findMany({
        where: {
          companyId: input.companyId,
          status: "ACTIVE",
          deletedAt: null,
          OR: [
            { roles: { some: { role: { permissions: { some: { permission: { key: input.permission } } } } } } },
            { roles: { some: { role: { code: "SUPER_ADMIN" } } } },
          ],
        },
        select: { id: true },
      });
      userIds = users.map((u) => u.id);
    }
    if (userIds.length === 0) return 0;

    let created = 0;
    for (const userId of userIds) {
      const dedupKey = input.dedupKey ? `${input.dedupKey}:${userId}` : null;
      if (dedupKey) {
        const exists = await db.notification.findFirst({ where: { companyId: input.companyId, dedupKey }, select: { id: true } });
        if (exists) continue;
      }
      await db.notification.create({
        data: {
          companyId: input.companyId,
          userId,
          type: input.type,
          channel: "INTERNAL",
          severity: input.severity ?? "info",
          title: input.title,
          body: input.body ?? null,
          link: input.link ?? null,
          entityType: input.entityType ?? null,
          entityId: input.entityId ?? null,
          dedupKey,
        },
      });
      created += 1;
    }

    if (input.channels?.length) void this.dispatchExternal(input, userIds);
    return created;
  }

  private async dispatchExternal(input: NotifyInput, userIds: string[]): Promise<void> {
    const users = await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, email: true, phone: true } });
    for (const user of users) {
      const text = input.body ? `${input.title}\n\n${input.body}` : input.title;
      if (input.channels?.includes("EMAIL")) {
        const sent = await this.mail.send({ to: user.email, subject: `[Afrique Pharma] ${input.title}`, text });
        await prisma.notification.create({
          data: {
            companyId: input.companyId, userId: user.id, type: input.type, channel: "EMAIL", severity: input.severity ?? "info",
            title: input.title, body: input.body ?? null, link: input.link ?? null, sentAt: sent ? new Date() : null,
            deliveryError: sent ? null : "non envoyé", readAt: new Date(),
          },
        });
      }
      if (input.channels?.includes("SMS") && user.phone) {
        const sent = await this.sms.send(user.phone, text.slice(0, 480));
        await prisma.notification.create({
          data: {
            companyId: input.companyId, userId: user.id, type: input.type, channel: "SMS", severity: input.severity ?? "info",
            title: input.title, body: input.body ?? null, sentAt: sent ? new Date() : null, deliveryError: sent ? null : "non envoyé", readAt: new Date(),
          },
        });
      }
    }
  }

  async listForUser(actor: RequestActor, query: { page: number; pageSize: number; unreadOnly: boolean }) {
    const where = { companyId: actor.companyId, userId: actor.id, channel: "INTERNAL", ...(query.unreadOnly ? { readAt: null } : {}) };
    const [data, total, unread] = await Promise.all([
      prisma.notification.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        select: { id: true, type: true, severity: true, title: true, body: true, link: true, entityType: true, entityId: true, readAt: true, createdAt: true },
      }),
      prisma.notification.count({ where }),
      prisma.notification.count({ where: { companyId: actor.companyId, userId: actor.id, channel: "INTERNAL", readAt: null } }),
    ]);
    return { data, total, unread };
  }

  async unreadCount(actor: RequestActor): Promise<number> {
    return prisma.notification.count({ where: { companyId: actor.companyId, userId: actor.id, channel: "INTERNAL", readAt: null } });
  }

  async markRead(actor: RequestActor, id: string | "all"): Promise<void> {
    await prisma.notification.updateMany({
      where: { companyId: actor.companyId, userId: actor.id, readAt: null, ...(id === "all" ? {} : { id }) },
      data: { readAt: new Date() },
    });
  }
}
