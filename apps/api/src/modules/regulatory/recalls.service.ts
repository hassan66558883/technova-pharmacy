import { Injectable } from "@nestjs/common";
import { money, quantity, type CloseRecallInput, type CreateRecallInput, type ListRecallsQuery, type RecordRecoveryInput } from "@medpharma/shared";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient, type TxClient } from "../../core/db.js";
import { BusinessRuleError, NotFoundError } from "../../core/errors.js";
import { nextDocumentNumber } from "../../core/numbering.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { SettingsService } from "../settings/settings.service.js";
import { isoDate } from "../stock/fefo.js";
import { StockService } from "../stock/stock.service.js";

/**
 * Rappels de produits (§26).
 *
 * L'ouverture d'un rappel est une seule transaction : chaque lot bascule en
 * RECALLED par le service de stock (donc motivé, tracé, et hors de portée des
 * ventes), la quantité encore en main est relevée, et les clients qui ont déjà
 * reçu ces lots sont retrouvés dans les livraisons et les factures. Un rappel
 * qui ne trouverait pas ses clients ne servirait à rien.
 */

const recallSelect = {
  id: true, number: true, status: true, severity: true, initiatedBy: true, reason: true, reference: true,
  actions: true, notes: true, openedAt: true, closedAt: true, closedById: true, createdById: true, createdAt: true,
  product: { select: { id: true, code: true, name: true, unit: { select: { symbol: true } } } },
  items: {
    select: {
      id: true, batchId: true, quantityInStock: true, quantitySold: true, quantityRecovered: true, customersNotified: true, notes: true,
      batch: { select: { batchNumber: true, expiresAt: true, status: true } },
    },
  },
} satisfies Prisma.ProductRecallSelect;

type RecallRow = Prisma.ProductRecallGetPayload<{ select: typeof recallSelect }>;

const q = (value: Prisma.Decimal | string): string => quantity.normalize(String(value));

/** Le taux de récupération en pourcentage à deux décimales, sans flottant traître. */
function recoveryRate(recovered: string, target: string): string {
  if (!quantity.isPositive(target)) return "0.00";
  return money.normalize(money.divide(money.multiply(money.normalize(recovered), "100"), money.normalize(target)));
}

function totalsOf(row: RecallRow) {
  let inStock = quantity.zero;
  let sold = quantity.zero;
  let recovered = quantity.zero;
  let notified = 0;
  for (const item of row.items) {
    inStock = quantity.add(inStock, q(item.quantityInStock));
    sold = quantity.add(sold, q(item.quantitySold));
    recovered = quantity.add(recovered, q(item.quantityRecovered));
    notified += item.customersNotified;
  }
  const affected = quantity.add(inStock, sold);
  return { quantityInStock: inStock, quantitySold: sold, quantityRecovered: recovered, quantityAffected: affected, customersNotified: notified, recoveryRate: recoveryRate(recovered, affected) };
}

function shape(row: RecallRow) {
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    severity: row.severity,
    initiatedBy: row.initiatedBy,
    reason: row.reason,
    reference: row.reference,
    actions: row.actions,
    notes: row.notes,
    openedAt: row.openedAt.toISOString(),
    closedAt: row.closedAt?.toISOString() ?? null,
    closedById: row.closedById,
    createdById: row.createdById,
    product: row.product,
    totals: totalsOf(row),
    items: row.items.map((item) => ({
      id: item.id,
      batchId: item.batchId,
      batchNumber: item.batch.batchNumber,
      batchStatus: item.batch.status,
      expiresAt: isoDate(item.batch.expiresAt),
      quantityInStock: q(item.quantityInStock),
      quantitySold: q(item.quantitySold),
      quantityRecovered: q(item.quantityRecovered),
      customersNotified: item.customersNotified,
      notes: item.notes,
    })),
  };
}

export interface AffectedCustomerRow {
  customerId: string;
  customerCode: string;
  customerName: string;
  batchId: string;
  batchNumber: string;
  quantity: string;
  documentNumber: string | null;
  documentDate: string | null;
  source: "DELIVERY" | "INVOICE";
}

@Injectable()
export class RecallsService {
  constructor(
    private readonly stock: StockService,
    private readonly notifications: NotificationsService,
    private readonly settings: SettingsService,
  ) {}

  private async load(db: DbClient, companyId: string, id: string): Promise<RecallRow> {
    const row = await db.productRecall.findFirst({ where: { id, companyId }, select: recallSelect });
    if (!row) throw new NotFoundError("Rappel de produit");
    return row;
  }

  // ---------------------------------------------------------------------------
  // Clients concernés
  // ---------------------------------------------------------------------------

  /**
   * Qui a reçu ces lots. Les livraisons font foi ; une facture sans livraison
   * (vente au comptoir) compte aussi. Pour un même couple (lot, client) la
   * quantité retenue est la plus grande des deux sources, jamais leur somme :
   * une livraison facturée serait comptée deux fois.
   */
  private async affectedCustomers(db: DbClient, companyId: string, batchIds: string[]): Promise<AffectedCustomerRow[]> {
    if (batchIds.length === 0) return [];
    const rows = await db.$queryRaw<
      Array<{ customer_id: string; customer_code: string; customer_name: string; batch_id: string; batch_number: string; quantity: string; document_number: string | null; document_date: Date | null; source: string }>
    >`
      SELECT c.id AS customer_id, c.code AS customer_code, c.name AS customer_name,
             di.batch_id, b.batch_number,
             SUM(CASE WHEN di.delivered_quantity > 0 THEN di.delivered_quantity ELSE di.quantity END)::text AS quantity,
             MIN(d.number) AS document_number, MAX(COALESCE(d.delivered_at, d.shipped_at, d.created_at)) AS document_date,
             'DELIVERY' AS source
      FROM delivery_items di
      JOIN deliveries d ON d.id = di.delivery_id
      JOIN customers c ON c.id = d.customer_id
      JOIN inventory_batches b ON b.id = di.batch_id
      WHERE d.company_id = ${companyId}::uuid
        AND di.batch_id = ANY(${batchIds}::uuid[])
        AND d.status IN ('SHIPPED', 'IN_TRANSIT', 'DELIVERED', 'PARTIALLY_DELIVERED')
      GROUP BY c.id, c.code, c.name, di.batch_id, b.batch_number

      UNION ALL

      SELECT c.id, c.code, c.name,
             ii.batch_id, b.batch_number,
             SUM(ii.quantity)::text,
             MIN(i.number), MAX(i.issued_at),
             'INVOICE'
      FROM invoice_items ii
      JOIN invoices i ON i.id = ii.invoice_id
      JOIN customers c ON c.id = i.customer_id
      JOIN inventory_batches b ON b.id = ii.batch_id
      WHERE i.company_id = ${companyId}::uuid
        AND ii.batch_id = ANY(${batchIds}::uuid[])
        AND i.status <> 'CANCELLED'
      GROUP BY c.id, c.code, c.name, ii.batch_id, b.batch_number
      ORDER BY 3, 5
    `;

    const best = new Map<string, AffectedCustomerRow>();
    for (const row of rows) {
      const key = `${row.batch_id}:${row.customer_id}`;
      const candidate: AffectedCustomerRow = {
        customerId: row.customer_id,
        customerCode: row.customer_code,
        customerName: row.customer_name,
        batchId: row.batch_id,
        batchNumber: row.batch_number,
        quantity: q(row.quantity),
        documentNumber: row.document_number,
        documentDate: row.document_date ? row.document_date.toISOString() : null,
        source: row.source === "INVOICE" ? "INVOICE" : "DELIVERY",
      };
      const existing = best.get(key);
      if (!existing || quantity.compare(candidate.quantity, existing.quantity) > 0) best.set(key, candidate);
    }
    return [...best.values()].sort((a, b) => a.customerName.localeCompare(b.customerName) || a.batchNumber.localeCompare(b.batchNumber));
  }

  async customers(actor: RequestActor, id: string): Promise<AffectedCustomerRow[]> {
    const recall = await this.load(prisma, actor.companyId, id);
    return this.affectedCustomers(prisma, actor.companyId, recall.items.map((i) => i.batchId));
  }

  // ---------------------------------------------------------------------------
  // Lecture
  // ---------------------------------------------------------------------------

  async list(actor: RequestActor, query: ListRecallsQuery) {
    const where: Prisma.ProductRecallWhereInput = {
      companyId: actor.companyId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.productId ? { productId: query.productId } : {}),
      ...(query.severity ? { severity: query.severity } : {}),
      ...(query.q
        ? {
            OR: [
              { number: { contains: query.q, mode: "insensitive" as const } },
              { reason: { contains: query.q, mode: "insensitive" as const } },
              { reference: { contains: query.q, mode: "insensitive" as const } },
              { product: { name: { contains: query.q, mode: "insensitive" as const } } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.productRecall.findMany({ where, select: recallSelect, orderBy: { openedAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.productRecall.count({ where }),
    ]);
    return { data: rows.map(shape), total };
  }

  async get(actor: RequestActor, id: string) {
    return shape(await this.load(prisma, actor.companyId, id));
  }

  // ---------------------------------------------------------------------------
  // Ouverture
  // ---------------------------------------------------------------------------

  async open(actor: RequestActor, input: CreateRecallInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const product = await tx.product.findFirst({ where: { id: input.productId, companyId: actor.companyId, deletedAt: null }, select: { id: true, code: true, name: true } });
      if (!product) throw new NotFoundError("Produit");

      const batchIds = [...new Set(input.batchIds)];
      const batches = await tx.inventoryBatch.findMany({
        where: { id: { in: batchIds }, companyId: actor.companyId },
        select: { id: true, batchNumber: true, productId: true, status: true },
      });
      if (batches.length !== batchIds.length) throw new NotFoundError("Lot");
      const foreign = batches.find((b) => b.productId !== product.id);
      if (foreign) {
        throw new BusinessRuleError(`Le lot ${foreign.batchNumber} n'appartient pas à ${product.code}`, "BUSINESS_RULE", { messageKey: "errors.batchProductMismatch" });
      }

      const number = await nextDocumentNumber(tx, actor.companyId, "RECALL");
      const recallReason = `Rappel ${number} : ${input.reason}`;

      const created = await tx.productRecall.create({
        data: {
          companyId: actor.companyId,
          productId: product.id,
          number,
          status: "OPEN",
          severity: input.severity,
          initiatedBy: input.initiatedBy,
          reason: input.reason,
          reference: input.reference ?? null,
          actions: input.actions ?? null,
          notes: input.notes ?? null,
          createdById: actor.id,
        },
        select: { id: true },
      });

      const affected = await this.affectedCustomers(tx, actor.companyId, batchIds);
      const soldByBatch = new Map<string, string>();
      const customersByBatch = new Map<string, Set<string>>();
      for (const row of affected) {
        soldByBatch.set(row.batchId, quantity.add(soldByBatch.get(row.batchId) ?? quantity.zero, row.quantity));
        const set = customersByBatch.get(row.batchId) ?? new Set<string>();
        set.add(row.customerId);
        customersByBatch.set(row.batchId, set);
      }

      for (const batch of batches) {
        const levels = await tx.stockLevel.findMany({ where: { batchId: batch.id, companyId: actor.companyId }, select: { quantityOnHand: true } });
        const inStock = levels.reduce((sum, level) => quantity.add(sum, q(level.quantityOnHand)), quantity.zero);
        // Un lot déjà rappelé garde son motif d'origine : la machine à états ne
        // permet pas RECALLED → RECALLED, et le rebasculer n'apporterait rien.
        if (batch.status !== "RECALLED") {
          await this.stock.setBatchStatus(
            tx,
            { companyId: actor.companyId, userId: actor.id, security: actor.security },
            batch.id,
            "RECALLED",
            { reason: recallReason },
            auditor,
          );
        }
        await tx.productRecallItem.create({
          data: {
            recallId: created.id,
            batchId: batch.id,
            quantityInStock: inStock,
            quantitySold: soldByBatch.get(batch.id) ?? quantity.zero,
            quantityRecovered: quantity.zero,
            customersNotified: 0,
          },
        });
      }

      const row = await this.load(tx, actor.companyId, created.id);
      const totals = totalsOf(row);
      const customerCount = new Set(affected.map((a) => a.customerId)).size;

      await recordAudit(tx, auditor, {
        action: "CREATE",
        module: "regulatory",
        entityType: "product_recall",
        entityId: created.id,
        summary: `Rappel ${number} ouvert sur ${product.code} (${input.severity}) : ${batches.length} lot(s), ${totals.quantityInStock} en stock, ${totals.quantitySold} vendu(s), ${customerCount} client(s) concerné(s)`,
        after: { number, severity: input.severity, initiatedBy: input.initiatedBy, reason: input.reason, batches: batches.map((b) => b.batchNumber), totals, customerCount },
      });

      const title = `Rappel ${number} — ${product.name}`;
      const body = `${batches.length} lot(s) rappelé(s) : ${batches.map((b) => b.batchNumber).join(", ")}. Motif : ${input.reason}. ${customerCount} client(s) concerné(s).`;
      for (const permission of ["regulatory.view", "sales_reps.manage"]) {
        await this.notifications.notify(tx, {
          companyId: actor.companyId,
          permission,
          type: "SYSTEM",
          severity: "critical",
          title,
          body,
          link: `/reglementation/rappels?id=${created.id}`,
          entityType: "product_recall",
          entityId: created.id,
          dedupKey: `RECALL:${created.id}:${permission}`,
        });
      }

      return shape(row);
    });
  }

  // ---------------------------------------------------------------------------
  // Récupération et clôture
  // ---------------------------------------------------------------------------

  async recordRecovery(actor: RequestActor, id: string, input: RecordRecoveryInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await this.load(tx, actor.companyId, id);
      if (before.status === "CLOSED") throw new BusinessRuleError(`Le rappel ${before.number} est clôturé`, "BUSINESS_RULE", { messageKey: "errors.recallClosed" });

      for (const line of input.items) {
        const item = before.items.find((i) => i.batchId === line.batchId);
        if (!item) throw new BusinessRuleError("Ce lot ne fait pas partie du rappel", "BUSINESS_RULE", { messageKey: "errors.recallBatchUnknown" });
        const recovered = quantity.normalize(line.quantityRecovered);
        const affected = quantity.add(q(item.quantityInStock), q(item.quantitySold));
        if (quantity.compare(recovered, affected) > 0) {
          throw new BusinessRuleError(
            `La quantité récupérée du lot ${item.batch.batchNumber} dépasse la quantité rappelée`,
            "BUSINESS_RULE",
            { messageKey: "errors.recoveryExceedsRecalled" },
          );
        }
        await tx.productRecallItem.update({
          where: { id: item.id },
          data: {
            quantityRecovered: recovered,
            ...(line.customersNotified !== undefined ? { customersNotified: line.customersNotified } : {}),
            ...(line.notes !== undefined ? { notes: line.notes } : {}),
          },
        });
      }

      const updated = await tx.productRecall.update({
        where: { id },
        data: { status: before.status === "OPEN" ? "IN_PROGRESS" : before.status, ...(input.notes !== undefined ? { notes: input.notes } : {}) },
        select: recallSelect,
      });
      const totals = totalsOf(updated);
      await recordAudit(tx, auditor, {
        action: "UPDATE",
        module: "regulatory",
        entityType: "product_recall",
        entityId: id,
        summary: `Rappel ${before.number} : récupération enregistrée — ${totals.quantityRecovered} sur ${totals.quantityAffected} (${totals.recoveryRate} %), ${totals.customersNotified} client(s) informé(s)`,
        before: { totals: totalsOf(before) },
        after: { totals },
      });
      return shape(updated);
    });
  }

  async close(actor: RequestActor, id: string, input: CloseRecallInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await this.load(tx, actor.companyId, id);
      if (before.status === "CLOSED") throw new BusinessRuleError(`Le rappel ${before.number} est déjà clôturé`, "BUSINESS_RULE", { messageKey: "errors.recallClosed" });
      const updated = await tx.productRecall.update({
        where: { id },
        data: {
          status: "CLOSED",
          closedAt: new Date(),
          closedById: actor.id,
          ...(input.actions !== undefined ? { actions: input.actions } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
        },
        select: recallSelect,
      });
      const totals = totalsOf(updated);
      await recordAudit(tx, auditor, {
        action: "APPROVE",
        module: "regulatory",
        entityType: "product_recall",
        entityId: id,
        summary: `Rappel ${before.number} clôturé : ${totals.quantityRecovered} récupéré(s) sur ${totals.quantityAffected} (${totals.recoveryRate} %)`,
        before: { status: before.status },
        after: { status: "CLOSED", totals },
      });
      return shape(updated);
    });
  }

  // ---------------------------------------------------------------------------
  // Rapport imprimable
  // ---------------------------------------------------------------------------

  async report(actor: RequestActor, id: string, auditor: AuditActor) {
    const recall = await this.load(prisma, actor.companyId, id);
    const [customers, company, footer] = await Promise.all([
      this.affectedCustomers(prisma, actor.companyId, recall.items.map((i) => i.batchId)),
      prisma.company.findUnique({
        where: { id: actor.companyId },
        select: { name: true, legalName: true, address: true, city: true, country: true, phone: true, email: true, taxNumber: true, registrationNumber: true, logoUrl: true },
      }),
      this.settings.get<string>(prisma, actor.companyId, "general.documentFooter"),
    ]);
    await transaction((tx) =>
      recordAudit(tx, auditor, {
        action: "PRINT",
        module: "regulatory",
        entityType: "product_recall",
        entityId: id,
        summary: `Rapport de rappel ${recall.number} imprimé`,
      }),
    );
    return {
      recall: shape(recall),
      customers,
      customerCount: new Set(customers.map((c) => c.customerId)).size,
      company,
      footer,
      printedAt: new Date().toISOString(),
      printedBy: actor.fullName,
    };
  }
}
