import { Controller, Get } from "@nestjs/common";
import { AUDIT_ACTIONS, paginationSchema } from "@medpharma/shared";
import { z } from "zod";
import { verifyChain } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma } from "../../core/db.js";
import { Actor, Permissions, ZQuery } from "../../core/http/decorators.js";
import { paginated } from "../../core/http/transform.interceptor.js";

const listAuditSchema = paginationSchema.extend({
  action: z.enum(AUDIT_ACTIONS).optional(),
  module: z.string().max(40).optional(),
  userId: z.uuid().optional(),
  entityType: z.string().max(40).optional(),
  entityId: z.string().max(80).optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
});
type ListAuditQuery = z.infer<typeof listAuditSchema>;

/**
 * Lecture seule du journal d'audit (§30). Aucune création, modification ni
 * suppression ici : les entrées sont écrites par l'enregistreur dans la
 * transaction de l'action qu'elles décrivent, et rien ne les change ensuite.
 */
@Controller("audit-logs")
export class AuditController {
  @Get()
  @Permissions("audit.view")
  async list(@Actor() actor: RequestActor, @ZQuery(listAuditSchema) query: ListAuditQuery) {
    const where = {
      companyId: actor.companyId,
      ...(query.action ? { action: query.action } : {}),
      ...(query.module ? { module: query.module } : {}),
      ...(query.userId ? { userId: query.userId } : {}),
      ...(query.entityType ? { entityType: query.entityType } : {}),
      ...(query.entityId ? { entityId: query.entityId } : {}),
      ...(query.from || query.to
        ? { createdAt: { ...(query.from ? { gte: new Date(query.from) } : {}), ...(query.to ? { lte: new Date(query.to) } : {}) } }
        : {}),
      ...(query.q ? { OR: [{ summary: { contains: query.q, mode: "insensitive" as const } }, { actorLabel: { contains: query.q, mode: "insensitive" as const } }] } : {}),
    };
    const [data, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        select: {
          id: true, sequence: true, action: true, module: true, entityType: true, entityId: true, summary: true, before: true, after: true,
          actorLabel: true, userId: true, ipAddress: true, sessionId: true, requestId: true, createdAt: true,
        },
      }),
      prisma.auditLog.count({ where }),
    ]);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get("verify")
  @Permissions("audit.view")
  verify(@Actor() actor: RequestActor) {
    return verifyChain(actor.companyId);
  }

  @Get("modules")
  @Permissions("audit.view")
  async modules(@Actor() actor: RequestActor) {
    const rows = await prisma.auditLog.groupBy({ by: ["module"], where: { companyId: actor.companyId }, _count: { _all: true } });
    return rows.map((r) => ({ module: r.module, count: r._count._all })).sort((a, b) => a.module.localeCompare(b.module));
  }
}
