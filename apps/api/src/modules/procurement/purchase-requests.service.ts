import { Injectable } from "@nestjs/common";
import { money, quantity, type CreatePurchaseRequestInput, type ListPurchaseRequestsQuery, type UpdatePurchaseRequestInput } from "@medpharma/shared";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient } from "../../core/db.js";
import { BusinessRuleError, NotFoundError } from "../../core/errors.js";
import { nextDocumentNumber } from "../../core/numbering.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { dateOnly, m, productSelect, productsOf, q, shapeProduct, toDate, userLabels, warehouseOf } from "./common.js";

/**
 * Demandes d'achat (§14) : un brouillon à lignes, soumis, puis approuvé par
 * quelqu'un d'autre que le demandeur. Une demande approuvée nourrit les
 * demandes de prix et les bons de commande.
 */

const requestSelect = {
  id: true, number: true, status: true, priority: true, neededBy: true, justification: true, notes: true,
  requestedById: true, submittedAt: true, approvedById: true, approvedAt: true, rejectedReason: true, cancelledAt: true, createdAt: true, updatedAt: true,
  warehouse: { select: { id: true, code: true, name: true } },
  items: { select: { id: true, productId: true, quantity: true, estimatedUnitPrice: true, notes: true, product: productSelect }, orderBy: { id: "asc" as const } },
  quotations: { select: { id: true, number: true, status: true, supplier: { select: { id: true, name: true } } } },
  orders: { select: { id: true, number: true, status: true } },
} satisfies Prisma.PurchaseRequestSelect;

type RequestRow = Prisma.PurchaseRequestGetPayload<{ select: typeof requestSelect }>;

function shape(row: RequestRow, names: Map<string, string>) {
  const items = row.items.map((i) => ({
    id: i.id,
    productId: i.productId,
    product: shapeProduct(i.product),
    quantity: q(i.quantity),
    estimatedUnitPrice: m(i.estimatedUnitPrice),
    estimatedTotal: money.multiply(m(i.estimatedUnitPrice), q(i.quantity)),
    notes: i.notes,
  }));
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    priority: row.priority,
    neededBy: dateOnly(row.neededBy),
    justification: row.justification,
    notes: row.notes,
    warehouse: row.warehouse,
    requestedById: row.requestedById,
    requestedByName: row.requestedById ? (names.get(row.requestedById) ?? null) : null,
    submittedAt: row.submittedAt?.toISOString() ?? null,
    approvedById: row.approvedById,
    approvedByName: row.approvedById ? (names.get(row.approvedById) ?? null) : null,
    approvedAt: row.approvedAt?.toISOString() ?? null,
    rejectedReason: row.rejectedReason,
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    estimatedTotal: money.sum(items.map((i) => i.estimatedTotal)),
    items,
    quotations: row.quotations,
    orders: row.orders,
  };
}

@Injectable()
export class PurchaseRequestsService {
  constructor(private readonly notifications: NotificationsService) {}

  private async load(db: DbClient, companyId: string, id: string): Promise<RequestRow> {
    const row = await db.purchaseRequest.findFirst({ where: { id, companyId }, select: requestSelect });
    if (!row) throw new NotFoundError("Demande d'achat");
    return row;
  }

  private async shaped(db: DbClient, row: RequestRow) {
    return shape(row, await userLabels(db, [row.requestedById, row.approvedById]));
  }

  async list(actor: RequestActor, query: ListPurchaseRequestsQuery) {
    const where: Prisma.PurchaseRequestWhereInput = {
      companyId: actor.companyId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.priority ? { priority: query.priority } : {}),
      ...(query.warehouseId ? { warehouseId: query.warehouseId } : {}),
      ...(query.from || query.to ? { createdAt: { ...(query.from ? { gte: toDate(query.from)! } : {}), ...(query.to ? { lt: new Date(toDate(query.to)!.getTime() + 86_400_000) } : {}) } } : {}),
      ...(query.q ? { OR: [{ number: { contains: query.q, mode: "insensitive" } }, { justification: { contains: query.q, mode: "insensitive" } }, { items: { some: { product: { name: { contains: query.q, mode: "insensitive" } } } } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.purchaseRequest.findMany({ where, select: requestSelect, orderBy: { createdAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.purchaseRequest.count({ where }),
    ]);
    const names = await userLabels(prisma, rows.flatMap((r) => [r.requestedById, r.approvedById]));
    return { data: rows.map((r) => shape(r, names)), total };
  }

  async get(actor: RequestActor, id: string) {
    return this.shaped(prisma, await this.load(prisma, actor.companyId, id));
  }

  private async itemsData(db: DbClient, companyId: string, items: CreatePurchaseRequestInput["items"]) {
    await productsOf(db, companyId, items.map((i) => i.productId));
    return items.map((i) => ({ productId: i.productId, quantity: quantity.normalize(i.quantity), estimatedUnitPrice: money.normalize(i.estimatedUnitPrice), notes: i.notes ?? null }));
  }

  async create(actor: RequestActor, input: CreatePurchaseRequestInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      if (input.warehouseId) await warehouseOf(tx, actor.companyId, input.warehouseId);
      const items = await this.itemsData(tx, actor.companyId, input.items);
      const number = await nextDocumentNumber(tx, actor.companyId, "PURCHASE_REQUEST");
      const created = await tx.purchaseRequest.create({
        data: {
          companyId: actor.companyId, warehouseId: input.warehouseId ?? null, number, status: "DRAFT", priority: input.priority, neededBy: toDate(input.neededBy), justification: input.justification ?? null, notes: input.notes ?? null,
          requestedById: actor.id, items: { create: items },
        },
        select: requestSelect,
      });
      const shaped = await this.shaped(tx, created);
      await recordAudit(tx, auditor, { action: "CREATE", module: "procurement", entityType: "purchase_request", entityId: created.id, summary: `Demande d'achat ${number} créée (${items.length} ligne(s), estimation ${shaped.estimatedTotal})`, after: { number, priority: input.priority, items } });
      return shaped;
    });
  }

  async update(actor: RequestActor, id: string, input: UpdatePurchaseRequestInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.companyId, id);
      if (row.status !== "DRAFT") throw new BusinessRuleError(`La demande ${row.number} n'est plus un brouillon`, "BUSINESS_RULE", { messageKey: "errors.notDraft" });
      if (input.warehouseId) await warehouseOf(tx, actor.companyId, input.warehouseId);
      const items = input.items ? await this.itemsData(tx, actor.companyId, input.items) : null;
      const updated = await tx.purchaseRequest.update({
        where: { id },
        data: {
          ...(input.warehouseId !== undefined ? { warehouseId: input.warehouseId } : {}),
          ...(input.priority !== undefined ? { priority: input.priority } : {}),
          ...(input.neededBy !== undefined ? { neededBy: toDate(input.neededBy) } : {}),
          ...(input.justification !== undefined ? { justification: input.justification } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
          ...(items ? { items: { deleteMany: {}, create: items } } : {}),
        },
        select: requestSelect,
      });
      await recordAudit(tx, auditor, { action: "UPDATE", module: "procurement", entityType: "purchase_request", entityId: id, summary: `Demande d'achat ${row.number} modifiée`, before: { items: row.items.length }, after: { ...input, items: items?.length ?? row.items.length } });
      return this.shaped(tx, updated);
    });
  }

  async submit(actor: RequestActor, id: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.companyId, id);
      if (row.status !== "DRAFT") throw new BusinessRuleError(`La demande ${row.number} est ${row.status}`, "BUSINESS_RULE", { messageKey: "errors.invalidStatus", messageParams: { status: row.status } });
      if (row.items.length === 0) throw new BusinessRuleError("Une demande sans ligne ne peut pas être soumise", "BUSINESS_RULE", { messageKey: "errors.noLines" });
      const updated = await tx.purchaseRequest.update({ where: { id }, data: { status: "SUBMITTED", submittedAt: new Date() }, select: requestSelect });
      const shaped = await this.shaped(tx, updated);
      await recordAudit(tx, auditor, { action: "STATUS_CHANGE", module: "procurement", entityType: "purchase_request", entityId: id, summary: `Demande d'achat ${row.number} soumise pour approbation`, before: { status: "DRAFT" }, after: { status: "SUBMITTED" } });
      await this.notifications.notify(tx, {
        companyId: actor.companyId, permission: "purchase_requests.approve", type: "APPROVAL_PENDING", severity: "warning",
        title: `Demande d'achat ${row.number} à approuver`, body: `${actor.fullName} — ${row.items.length} ligne(s), estimation ${shaped.estimatedTotal}`,
        link: `/approvisionnement/demandes?id=${id}`, entityType: "purchase_request", entityId: id, dedupKey: `APPROVAL_PENDING:purchase_request:${id}`,
      });
      return shaped;
    });
  }

  async approve(actor: RequestActor, id: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.companyId, id);
      if (row.status !== "SUBMITTED") throw new BusinessRuleError(`La demande ${row.number} est ${row.status}`, "BUSINESS_RULE", { messageKey: "errors.invalidStatus", messageParams: { status: row.status } });
      if (row.requestedById === actor.id && !actor.security.isSuperAdmin) throw new BusinessRuleError("Le demandeur ne peut pas approuver sa propre demande", "BUSINESS_RULE", { messageKey: "errors.selfApproval" });
      const updated = await tx.purchaseRequest.update({ where: { id }, data: { status: "APPROVED", approvedById: actor.id, approvedAt: new Date() }, select: requestSelect });
      await recordAudit(tx, auditor, { action: "APPROVE", module: "procurement", entityType: "purchase_request", entityId: id, summary: `Demande d'achat ${row.number} approuvée`, before: { status: row.status }, after: { status: "APPROVED", approvedById: actor.id } });
      if (row.requestedById) {
        await this.notifications.notify(tx, { companyId: actor.companyId, userIds: [row.requestedById], type: "PURCHASE_ORDER", title: `Demande d'achat ${row.number} approuvée`, link: `/approvisionnement/demandes?id=${id}`, entityType: "purchase_request", entityId: id });
      }
      return this.shaped(tx, updated);
    });
  }

  async reject(actor: RequestActor, id: string, reason: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.companyId, id);
      if (row.status !== "SUBMITTED") throw new BusinessRuleError(`La demande ${row.number} est ${row.status}`, "BUSINESS_RULE", { messageKey: "errors.invalidStatus", messageParams: { status: row.status } });
      const updated = await tx.purchaseRequest.update({ where: { id }, data: { status: "REJECTED", rejectedReason: reason }, select: requestSelect });
      await recordAudit(tx, auditor, { action: "REJECT", module: "procurement", entityType: "purchase_request", entityId: id, summary: `Demande d'achat ${row.number} rejetée : ${reason}`, before: { status: row.status }, after: { status: "REJECTED", reason } });
      if (row.requestedById) {
        await this.notifications.notify(tx, { companyId: actor.companyId, userIds: [row.requestedById], type: "PURCHASE_ORDER", severity: "warning", title: `Demande d'achat ${row.number} rejetée`, body: reason, link: `/approvisionnement/demandes?id=${id}`, entityType: "purchase_request", entityId: id });
      }
      return this.shaped(tx, updated);
    });
  }

  async cancel(actor: RequestActor, id: string, reason: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.companyId, id);
      if (!["DRAFT", "SUBMITTED", "APPROVED", "QUOTED"].includes(row.status)) throw new BusinessRuleError(`La demande ${row.number} est ${row.status}`, "BUSINESS_RULE", { messageKey: "errors.invalidStatus", messageParams: { status: row.status } });
      if (row.orders.some((o) => o.status !== "CANCELLED")) throw new BusinessRuleError("Une commande est déjà issue de cette demande", "BUSINESS_RULE", { messageKey: "errors.requestHasOrders" });
      const updated = await tx.purchaseRequest.update({ where: { id }, data: { status: "CANCELLED", cancelledAt: new Date(), rejectedReason: reason }, select: requestSelect });
      await recordAudit(tx, auditor, { action: "CANCEL", module: "procurement", entityType: "purchase_request", entityId: id, summary: `Demande d'achat ${row.number} annulée : ${reason}`, before: { status: row.status }, after: { status: "CANCELLED", reason } });
      return this.shaped(tx, updated);
    });
  }

  async remove(actor: RequestActor, id: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await this.load(tx, actor.companyId, id);
      if (row.status !== "DRAFT") throw new BusinessRuleError(`Seul un brouillon peut être supprimé`, "BUSINESS_RULE", { messageKey: "errors.notDraft" });
      await tx.purchaseRequest.delete({ where: { id } });
      await recordAudit(tx, auditor, { action: "DELETE", module: "procurement", entityType: "purchase_request", entityId: id, summary: `Demande d'achat ${row.number} (brouillon) supprimée`, before: { number: row.number } });
    });
  }
}
