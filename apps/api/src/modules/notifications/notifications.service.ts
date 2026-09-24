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
  | "PURCHASE_PENDING"
  | "PURCHASE_ORDER"
  | "PAYMENT_PENDING"
  | "PAYMENT_RECEIVED"
  | "LICENSE_EXPIRING"
  | "SUBSCRIPTION_EXPIRING"
  | "ANNOUNCEMENT"
  | "SUPPORT"
  | "SYSTEM";

export interface NotifyInput {
  tenantId: string;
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
 * Notifications. La notification interne est la source de vérité ; les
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
          tenantId: input.tenantId,
          status: "ACTIVE",
          deletedAt: null,
          OR: [
            { roles: { some: { role: { permissions: { some: { permission: { key: input.permission } } } } } } },
            { roles: { some: { role: { code: "TENANT_ADMIN" } } } },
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
        const exists = await db.notification.findFirst({ where: { tenantId: input.tenantId, dedupKey }, select: { id: true } });
        if (exists) continue;
      }
      await db.notification.create({
        data: {
          tenantId: input.tenantId,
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
        const sent = await this.mail.send({ to: user.email, subject: `[TECHNOVA PHARMACY] ${input.title}`, text });
        await prisma.notification.create({
          data: {
            tenantId: input.tenantId, userId: user.id, type: input.type, channel: "EMAIL", severity: input.severity ?? "info",
            title: input.title, body: input.body ?? null, link: input.link ?? null, sentAt: sent ? new Date() : null,
            deliveryError: sent ? null : "non envoyé", readAt: new Date(),
          },
        });
      }
      if (input.channels?.includes("SMS") && user.phone) {
        const sent = await this.sms.send(user.phone, text.slice(0, 480));
        await prisma.notification.create({
          data: {
            tenantId: input.tenantId, userId: user.id, type: input.type, channel: "SMS", severity: input.severity ?? "info",
            title: input.title, body: input.body ?? null, sentAt: sent ? new Date() : null, deliveryError: sent ? null : "non envoyé", readAt: new Date(),
          },
        });
      }
    }
  }

  async listForUser(actor: RequestActor, query: { page: number; pageSize: number; unreadOnly: boolean }) {
    const where = { tenantId: actor.tenantId, userId: actor.id, channel: "INTERNAL", ...(query.unreadOnly ? { readAt: null } : {}) };
    const [data, total, unread] = await Promise.all([
      prisma.notification.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        select: { id: true, type: true, severity: true, title: true, body: true, link: true, entityType: true, entityId: true, readAt: true, createdAt: true },
      }),
      prisma.notification.count({ where }),
      prisma.notification.count({ where: { tenantId: actor.tenantId, userId: actor.id, channel: "INTERNAL", readAt: null } }),
    ]);
    return { data, total, unread };
  }

  async unreadCount(actor: RequestActor): Promise<number> {
    return prisma.notification.count({ where: { tenantId: actor.tenantId, userId: actor.id, channel: "INTERNAL", readAt: null } });
  }

  async markRead(actor: RequestActor, id: string | "all"): Promise<void> {
    await prisma.notification.updateMany({
      where: { tenantId: actor.tenantId, userId: actor.id, readAt: null, ...(id === "all" ? {} : { id }) },
      data: { readAt: new Date() },
    });
  }
}
