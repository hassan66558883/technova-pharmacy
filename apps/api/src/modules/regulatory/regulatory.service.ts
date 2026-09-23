import { Injectable } from "@nestjs/common";
import {
  REGULATORY_DOC_TYPES,
  type CreateRegulatoryDocumentInput,
  type ListRegulatoryDocumentsQuery,
  type RegulatoryDocType,
  type RegulatoryEntityType,
  type UpdateRegulatoryDocumentInput,
} from "@medpharma/shared";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient, type TxClient } from "../../core/db.js";
import { BusinessRuleError, NotFoundError } from "../../core/errors.js";
import { logger } from "../../core/logger.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { SettingsService } from "../settings/settings.service.js";
import { dayOffset, daysUntil, isoDate } from "../stock/fefo.js";

/**
 * Documents réglementaires (§26).
 *
 * Un document n'est pas qu'une pièce jointe : l'enregistrement d'un produit
 * porte le statut réglementaire du produit lui-même. Une autorisation valide
 * le fait `REGISTERED` ; la passe quotidienne qui la fait expirer le fait
 * `EXPIRED`, et une suspension `SUSPENDED`. Le produit suit toujours son
 * document, jamais l'inverse.
 */

const documentSelect = {
  id: true, docType: true, title: true, reference: true, entityType: true, entityId: true, entityLabel: true,
  issuedBy: true, issuedAt: true, expiresAt: true, status: true, fileUrl: true, notes: true, ownerId: true,
  createdById: true, createdAt: true, updatedAt: true,
} satisfies Prisma.RegulatoryDocumentSelect;

type DocumentRow = Prisma.RegulatoryDocumentGetPayload<{ select: typeof documentSelect }>;

/** Les statuts qui comptent comme « en règle » pour la conformité. */
export const EFFECTIVE_REGULATORY_STATUSES = ["VALID", "EXPIRING"] as const;

/** Les statuts que la passe quotidienne peut faire évoluer. */
const REFRESHABLE_STATUSES = ["VALID", "EXPIRING", "PENDING"] as const;

function dateOnly(value: Date | null): string | null {
  return value ? isoDate(value) : null;
}

function toDate(value: string | null | undefined): Date | null | undefined {
  if (value === undefined) return undefined;
  return value === null ? null : new Date(`${value}T00:00:00.000Z`);
}

export function shapeDocument(row: DocumentRow) {
  return {
    ...row,
    issuedAt: dateOnly(row.issuedAt),
    expiresAt: dateOnly(row.expiresAt),
    daysLeft: row.expiresAt ? daysUntil(row.expiresAt) : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Le statut réglementaire que porte un produit selon celui de son enregistrement. */
function productStatusFor(documentStatus: string): string | null {
  switch (documentStatus) {
    case "VALID":
    case "EXPIRING":
      return "REGISTERED";
    case "EXPIRED":
      return "EXPIRED";
    case "SUSPENDED":
    case "REVOKED":
      return "SUSPENDED";
    case "PENDING":
      return "PENDING";
    default:
      return null;
  }
}

@Injectable()
export class RegulatoryService {
  constructor(
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
  ) {}

  // ---------------------------------------------------------------------------
  // Lecture
  // ---------------------------------------------------------------------------

  private async load(db: DbClient, companyId: string, id: string): Promise<DocumentRow> {
    const row = await db.regulatoryDocument.findFirst({ where: { id, companyId }, select: documentSelect });
    if (!row) throw new NotFoundError("Document réglementaire");
    return row;
  }

  async list(actor: RequestActor, query: ListRegulatoryDocumentsQuery) {
    const where: Prisma.RegulatoryDocumentWhereInput = {
      companyId: actor.companyId,
      ...(query.docType ? { docType: query.docType } : {}),
      ...(query.entityType ? { entityType: query.entityType } : {}),
      ...(query.entityId ? { entityId: query.entityId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.expiringWithinDays !== undefined
        ? { expiresAt: { gte: dayOffset(0), lte: dayOffset(query.expiringWithinDays) } }
        : {}),
      ...(query.expiredOnly ? { expiresAt: { lt: dayOffset(0) } } : {}),
      ...(query.q
        ? {
            OR: [
              { title: { contains: query.q, mode: "insensitive" as const } },
              { reference: { contains: query.q, mode: "insensitive" as const } },
              { entityLabel: { contains: query.q, mode: "insensitive" as const } },
              { issuedBy: { contains: query.q, mode: "insensitive" as const } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.regulatoryDocument.findMany({
        where,
        select: documentSelect,
        orderBy: [{ expiresAt: "asc" }, { createdAt: "desc" }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      prisma.regulatoryDocument.count({ where }),
    ]);
    return { data: rows.map(shapeDocument), total };
  }

  async get(actor: RequestActor, id: string) {
    return shapeDocument(await this.load(prisma, actor.companyId, id));
  }

  async byEntity(actor: RequestActor, entityType: RegulatoryEntityType, entityId: string) {
    const rows = await prisma.regulatoryDocument.findMany({
      where: { companyId: actor.companyId, entityType, entityId },
      select: documentSelect,
      orderBy: [{ expiresAt: "asc" }, { createdAt: "desc" }],
    });
    return rows.map(shapeDocument);
  }

  // ---------------------------------------------------------------------------
  // Écriture
  // ---------------------------------------------------------------------------

  /** Vérifie que l'entité visée existe vraiment et renvoie son libellé lisible. */
  private async resolveEntity(tx: TxClient, companyId: string, entityType: RegulatoryEntityType, entityId: string | null | undefined): Promise<string | null> {
    if (entityType === "COMPANY") return null;
    if (!entityId) {
      throw new BusinessRuleError(`Un document ${entityType} doit désigner une entité`, "BUSINESS_RULE", { messageKey: "errors.regulatoryEntityRequired" });
    }
    const found = await (async () => {
      switch (entityType) {
        case "PRODUCT":
          return tx.product.findFirst({ where: { id: entityId, companyId, deletedAt: null }, select: { name: true } });
        case "SUPPLIER":
          return tx.supplier.findFirst({ where: { id: entityId, companyId, deletedAt: null }, select: { name: true } });
        case "MANUFACTURER":
          return tx.manufacturer.findFirst({ where: { id: entityId, companyId, deletedAt: null }, select: { name: true } });
        case "CUSTOMER":
          return tx.customer.findFirst({ where: { id: entityId, companyId, deletedAt: null }, select: { name: true } });
        case "IMPORT":
          return tx.importShipment.findFirst({ where: { id: entityId, companyId }, select: { number: true } }).then((r) => (r ? { name: r.number } : null));
        case "BATCH":
          return tx.inventoryBatch.findFirst({ where: { id: entityId, companyId }, select: { batchNumber: true } }).then((r) => (r ? { name: r.batchNumber } : null));
        default:
          return null;
      }
    })();
    if (!found) throw new NotFoundError("Entité du document");
    return found.name;
  }

  /**
   * Aligne le produit sur son enregistrement. Seul un `PRODUCT_REGISTRATION`
   * lié à un produit compte ; le numéro d'enregistrement suit la référence.
   */
  private async syncProductRegistration(tx: TxClient, companyId: string, document: DocumentRow, auditor: AuditActor): Promise<void> {
    if (document.docType !== "PRODUCT_REGISTRATION" || document.entityType !== "PRODUCT" || !document.entityId) return;
    const regulatoryStatus = productStatusFor(document.status);
    if (!regulatoryStatus) return;
    const product = await tx.product.findFirst({
      where: { id: document.entityId, companyId },
      select: { id: true, code: true, name: true, regulatoryStatus: true, registrationNumber: true },
    });
    if (!product) return;
    const registrationNumber = document.reference ?? product.registrationNumber;
    if (product.regulatoryStatus === regulatoryStatus && product.registrationNumber === registrationNumber) return;
    await tx.product.update({ where: { id: product.id }, data: { regulatoryStatus, registrationNumber } });
    await recordAudit(tx, auditor, {
      action: "STATUS_CHANGE",
      module: "regulatory",
      entityType: "product",
      entityId: product.id,
      summary: `Statut réglementaire de ${product.code} : ${product.regulatoryStatus} → ${regulatoryStatus} (document ${document.title})`,
      before: { regulatoryStatus: product.regulatoryStatus, registrationNumber: product.registrationNumber },
      after: { regulatoryStatus, registrationNumber },
    });
  }

  async create(actor: RequestActor, input: CreateRegulatoryDocumentInput, fileUrl: string | null, auditor: AuditActor) {
    return transaction(async (tx) => {
      const entityLabel = input.entityLabel ?? (await this.resolveEntity(tx, actor.companyId, input.entityType, input.entityId));
      const created = await tx.regulatoryDocument.create({
        data: {
          companyId: actor.companyId,
          docType: input.docType,
          title: input.title,
          reference: input.reference ?? null,
          entityType: input.entityType,
          entityId: input.entityId ?? null,
          entityLabel,
          issuedBy: input.issuedBy ?? null,
          issuedAt: toDate(input.issuedAt) ?? null,
          expiresAt: toDate(input.expiresAt) ?? null,
          status: input.status,
          fileUrl,
          notes: input.notes ?? null,
          ownerId: input.ownerId ?? null,
          createdById: actor.id,
        },
        select: documentSelect,
      });
      await recordAudit(tx, auditor, {
        action: "CREATE",
        module: "regulatory",
        entityType: "regulatory_document",
        entityId: created.id,
        summary: `Document réglementaire ${created.docType} « ${created.title} » ajouté (${created.status})`,
        after: shapeDocument(created),
      });
      await this.syncProductRegistration(tx, actor.companyId, created, auditor);
      return shapeDocument(created);
    });
  }

  async update(actor: RequestActor, id: string, input: UpdateRegulatoryDocumentInput, fileUrl: string | null, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await this.load(tx, actor.companyId, id);
      const entityType = (input.entityType ?? before.entityType) as RegulatoryEntityType;
      const entityId = input.entityId !== undefined ? input.entityId : before.entityId;
      const entityLabel =
        input.entityLabel !== undefined
          ? input.entityLabel
          : input.entityType !== undefined || input.entityId !== undefined
            ? await this.resolveEntity(tx, actor.companyId, entityType, entityId)
            : before.entityLabel;
      const updated = await tx.regulatoryDocument.update({
        where: { id },
        data: {
          ...(input.docType !== undefined ? { docType: input.docType } : {}),
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.reference !== undefined ? { reference: input.reference } : {}),
          ...(input.entityType !== undefined ? { entityType: input.entityType } : {}),
          ...(input.entityId !== undefined ? { entityId: input.entityId } : {}),
          entityLabel,
          ...(input.issuedBy !== undefined ? { issuedBy: input.issuedBy } : {}),
          ...(input.issuedAt !== undefined ? { issuedAt: toDate(input.issuedAt) ?? null } : {}),
          ...(input.expiresAt !== undefined ? { expiresAt: toDate(input.expiresAt) ?? null } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
          ...(input.ownerId !== undefined ? { ownerId: input.ownerId } : {}),
          ...(fileUrl ? { fileUrl } : {}),
        },
        select: documentSelect,
      });
      await recordAudit(tx, auditor, {
        action: "UPDATE",
        module: "regulatory",
        entityType: "regulatory_document",
        entityId: id,
        summary: `Document réglementaire « ${updated.title} » modifié (${before.status} → ${updated.status})`,
        before: shapeDocument(before),
        after: shapeDocument(updated),
      });
      await this.syncProductRegistration(tx, actor.companyId, updated, auditor);
      return shapeDocument(updated);
    });
  }

  async remove(actor: RequestActor, id: string, auditor: AuditActor): Promise<void> {
    await transaction(async (tx) => {
      const before = await this.load(tx, actor.companyId, id);
      await tx.regulatoryDocument.delete({ where: { id } });
      await recordAudit(tx, auditor, {
        action: "DELETE",
        module: "regulatory",
        entityType: "regulatory_document",
        entityId: id,
        summary: `Document réglementaire « ${before.title} » supprimé`,
        before: shapeDocument(before),
      });
    });
  }

  // ---------------------------------------------------------------------------
  // Tableau de bord
  // ---------------------------------------------------------------------------

  async dashboard(actor: RequestActor, days?: number) {
    const horizonDays = days ?? (await this.settings.getNumber(prisma, actor.companyId, "notifications.regulatoryExpiryDays"));
    const today = dayOffset(0);
    const horizon = dayOffset(horizonDays);
    const companyId = actor.companyId;

    const [rows, unregistered] = await Promise.all([
      prisma.regulatoryDocument.findMany({
        where: { companyId },
        select: { docType: true, status: true, expiresAt: true },
      }),
      // « Non enregistré » se lit comme sur la page de conformité : aucun
      // enregistrement produit en cours de validité. Le statut porté par le
      // produit en découle, il ne le remplace pas.
      prisma.$queryRaw<Array<{ id: string; code: string; name: string; regulatory_status: string; registration_number: string | null }>>`
        SELECT p.id, p.code, p.name, p.regulatory_status, p.registration_number
        FROM products p
        WHERE p.company_id = ${companyId}::uuid AND p.deleted_at IS NULL AND p.status = 'ACTIVE'
          AND NOT EXISTS (
            SELECT 1 FROM regulatory_documents rd
            WHERE rd.company_id = p.company_id AND rd.doc_type = 'PRODUCT_REGISTRATION'
              AND rd.entity_type = 'PRODUCT' AND rd.entity_id = p.id AND rd.status IN ('VALID', 'EXPIRING')
          )
        ORDER BY p.name ASC
        LIMIT 200
      `,
    ]);

    const counters = { total: rows.length, valid: 0, expiring: 0, expired: 0, pending: 0, suspended: 0, revoked: 0 };
    const byType: Record<string, { docType: string; total: number; valid: number; expiring: number; expired: number }> = {};
    for (const docType of REGULATORY_DOC_TYPES) byType[docType] = { docType, total: 0, valid: 0, expiring: 0, expired: 0 };

    for (const row of rows) {
      const bucket = byType[row.docType] ?? (byType[row.docType] = { docType: row.docType, total: 0, valid: 0, expiring: 0, expired: 0 });
      bucket.total += 1;
      const expired = row.status === "EXPIRED" || (row.expiresAt !== null && row.expiresAt < today);
      const expiring = !expired && row.expiresAt !== null && row.expiresAt <= horizon;
      if (expired) {
        counters.expired += 1;
        bucket.expired += 1;
      } else if (row.status === "PENDING") counters.pending += 1;
      else if (row.status === "SUSPENDED") counters.suspended += 1;
      else if (row.status === "REVOKED") counters.revoked += 1;
      else if (expiring || row.status === "EXPIRING") {
        counters.expiring += 1;
        bucket.expiring += 1;
      } else {
        counters.valid += 1;
        bucket.valid += 1;
      }
    }

    return {
      generatedAt: new Date().toISOString(),
      horizonDays,
      counters,
      byType: Object.values(byType).filter((b) => b.total > 0),
      unregisteredProducts: unregistered.map((row) => ({
        id: row.id,
        code: row.code,
        name: row.name,
        regulatoryStatus: row.regulatory_status,
        registrationNumber: row.registration_number,
      })),
      unregisteredCount: unregistered.length,
    };
  }

  // ---------------------------------------------------------------------------
  // Passe quotidienne (§26, §32)
  // ---------------------------------------------------------------------------

  /**
   * Bascule les documents en EXPIRING puis EXPIRED, aligne les produits
   * concernés, et alerte les détenteurs de `regulatory.view` — une alerte par
   * (document, jour), donc relancer la passe n'inonde personne.
   */
  async runPass(companyId: string, auditor: AuditActor) {
    const days = await this.settings.getNumber(prisma, companyId, "notifications.regulatoryExpiryDays");
    const today = dayOffset(0);
    const horizon = dayOffset(days);
    const day = isoDate(today);
    const result = { expired: 0, expiring: 0, notifications: 0 };

    const candidates = await prisma.regulatoryDocument.findMany({
      where: { companyId, status: { in: [...REFRESHABLE_STATUSES] }, expiresAt: { not: null, lte: horizon } },
      select: documentSelect,
    });

    for (const document of candidates) {
      const target = document.expiresAt !== null && document.expiresAt < today ? "EXPIRED" : "EXPIRING";
      if (document.status === target) continue;
      // Un document encore « en attente » n'est pas « expirant » : il n'a pas commencé.
      if (target === "EXPIRING" && document.status === "PENDING") continue;
      try {
        await transaction(async (tx) => {
          const updated = await tx.regulatoryDocument.update({ where: { id: document.id }, data: { status: target }, select: documentSelect });
          await recordAudit(tx, auditor, {
            action: "STATUS_CHANGE",
            module: "regulatory",
            entityType: "regulatory_document",
            entityId: document.id,
            summary: `Document « ${document.title} » : ${document.status} → ${target} (expiration le ${dateOnly(document.expiresAt)})`,
            before: { status: document.status },
            after: { status: target },
          });
          await this.syncProductRegistration(tx, companyId, updated, auditor);
        });
        if (target === "EXPIRED") result.expired += 1;
        else result.expiring += 1;
      } catch (error) {
        logger.error({ err: error, documentId: document.id }, "mise à jour d'un document réglementaire échouée");
      }
    }

    // Les alertes portent sur l'état après bascule : tout ce qui est expiré ou proche.
    const alertable = await prisma.regulatoryDocument.findMany({
      where: { companyId, status: { in: ["EXPIRING", "EXPIRED"] }, expiresAt: { not: null, lte: horizon } },
      select: documentSelect,
    });
    for (const document of alertable) {
      const left = document.expiresAt ? daysUntil(document.expiresAt) : 0;
      const expired = document.status === "EXPIRED";
      const created = await this.notifications.notify(prisma, {
        companyId,
        permission: "regulatory.view",
        type: "REGULATORY_EXPIRING",
        severity: expired ? "critical" : "warning",
        title: expired
          ? `Document réglementaire expiré : ${document.title}`
          : `Document réglementaire « ${document.title} » expire dans ${left} jour(s)`,
        body: `${document.docType}${document.entityLabel ? ` — ${document.entityLabel}` : ""} — expiration le ${dateOnly(document.expiresAt)}`,
        link: `/reglementation?id=${document.id}`,
        entityType: "regulatory_document",
        entityId: document.id,
        dedupKey: `REGULATORY_EXPIRING:${document.id}:${day}`,
      });
      result.notifications += created;
    }

    return result;
  }

  /** La passe déclenchée à la main par `POST /reglementation/documents/rafraichir`. */
  async refresh(actor: RequestActor, auditor: AuditActor) {
    const result = await this.runPass(actor.companyId, auditor);
    await transaction((tx) =>
      recordAudit(tx, auditor, {
        action: "CONFIG_CHANGE",
        module: "regulatory",
        entityType: "regulatory_document",
        summary: `Passe réglementaire manuelle : ${result.expired} expiré(s), ${result.expiring} expirant(s), ${result.notifications} alerte(s)`,
        after: result,
      }),
    );
    return result;
  }

  // ---------------------------------------------------------------------------
  // Conformité (§26)
  // ---------------------------------------------------------------------------

  /**
   * Un produit est conforme quand son enregistrement est en cours de validité,
   * que son fabricant a un certificat valide et que chaque fournisseur qui l'a
   * livré détient une licence valide. Les raisons sont des codes : le client
   * les traduit.
   */
  async compliance(actor: RequestActor, query: { page: number; pageSize: number; q?: string; nonCompliantOnly: boolean }) {
    const companyId = actor.companyId;
    const products = await prisma.product.findMany({
      where: {
        companyId,
        deletedAt: null,
        status: "ACTIVE",
        ...(query.q
          ? { OR: [{ name: { contains: query.q, mode: "insensitive" as const } }, { code: { contains: query.q, mode: "insensitive" as const } }] }
          : {}),
      },
      select: {
        id: true, code: true, name: true, regulatoryStatus: true, registrationNumber: true,
        manufacturerId: true, manufacturer: { select: { id: true, name: true } },
      },
      orderBy: { name: "asc" },
    });
    if (products.length === 0) return { data: [], total: 0 };

    const productIds = products.map((p) => p.id);
    const manufacturerIds = [...new Set(products.map((p) => p.manufacturerId).filter((id): id is string => id !== null))];

    const [registrations, manufacturerDocs, supplierRows] = await Promise.all([
      prisma.regulatoryDocument.findMany({
        where: { companyId, docType: "PRODUCT_REGISTRATION", entityType: "PRODUCT", entityId: { in: productIds } },
        select: { entityId: true, status: true, reference: true, expiresAt: true, title: true },
        orderBy: { expiresAt: "desc" },
      }),
      manufacturerIds.length === 0
        ? Promise.resolve([])
        : prisma.regulatoryDocument.findMany({
            where: {
              companyId,
              entityType: "MANUFACTURER",
              entityId: { in: manufacturerIds },
              docType: { in: ["CERTIFICATE", "QUALITY_CERT", "MANUFACTURER_DOC"] },
              status: { in: [...EFFECTIVE_REGULATORY_STATUSES] },
            },
            select: { entityId: true },
          }),
      prisma.$queryRaw<Array<{ product_id: string; supplier_id: string; supplier_name: string; licensed: boolean }>>`
        SELECT DISTINCT b.product_id, s.id AS supplier_id, s.name AS supplier_name,
               EXISTS (
                 SELECT 1 FROM regulatory_documents rd
                 WHERE rd.company_id = ${companyId}::uuid AND rd.entity_type = 'SUPPLIER' AND rd.entity_id = s.id
                   AND rd.doc_type IN ('LICENSE', 'AUTHORIZATION') AND rd.status IN ('VALID', 'EXPIRING')
               ) AS licensed
        FROM inventory_batches b
        JOIN suppliers s ON s.id = b.supplier_id
        WHERE b.company_id = ${companyId}::uuid AND b.supplier_id IS NOT NULL AND b.product_id = ANY(${productIds}::uuid[])
      `,
    ]);

    const registrationByProduct = new Map<string, (typeof registrations)[number]>();
    for (const row of registrations) {
      if (!row.entityId) continue;
      const existing = registrationByProduct.get(row.entityId);
      // Le document le plus favorable fait foi : une autorisation valide prime sur une révoquée.
      if (!existing || (EFFECTIVE_REGULATORY_STATUSES as readonly string[]).includes(row.status)) registrationByProduct.set(row.entityId, existing && (EFFECTIVE_REGULATORY_STATUSES as readonly string[]).includes(existing.status) ? existing : row);
    }
    const certifiedManufacturers = new Set(manufacturerDocs.map((d) => d.entityId));
    const suppliersByProduct = new Map<string, Array<{ id: string; name: string; licensed: boolean }>>();
    for (const row of supplierRows) {
      const list = suppliersByProduct.get(row.product_id) ?? [];
      list.push({ id: row.supplier_id, name: row.supplier_name, licensed: row.licensed });
      suppliersByProduct.set(row.product_id, list);
    }

    const all = products.map((product) => {
      const registration = registrationByProduct.get(product.id) ?? null;
      const suppliers = suppliersByProduct.get(product.id) ?? [];
      const unlicensed = suppliers.filter((s) => !s.licensed);
      const reasons: string[] = [];

      if (!registration) reasons.push("REGISTRATION_MISSING");
      else if (registration.status === "EXPIRED") reasons.push("REGISTRATION_EXPIRED");
      else if (registration.status === "SUSPENDED" || registration.status === "REVOKED" || registration.status === "PENDING") reasons.push("REGISTRATION_SUSPENDED");

      if (product.manufacturerId && !certifiedManufacturers.has(product.manufacturerId)) reasons.push("MANUFACTURER_CERTIFICATE_MISSING");
      if (unlicensed.length > 0) reasons.push("SUPPLIER_LICENSE_MISSING");

      return {
        productId: product.id,
        productCode: product.code,
        productName: product.name,
        regulatoryStatus: product.regulatoryStatus,
        registrationNumber: registration?.reference ?? product.registrationNumber,
        registrationStatus: registration?.status ?? null,
        registrationExpiresAt: registration?.expiresAt ? isoDate(registration.expiresAt) : null,
        manufacturer: product.manufacturer,
        manufacturerCertified: product.manufacturerId ? certifiedManufacturers.has(product.manufacturerId) : null,
        suppliers,
        unlicensedSuppliers: unlicensed.map((s) => s.name),
        compliant: reasons.length === 0,
        reasons,
      };
    });

    const filtered = query.nonCompliantOnly ? all.filter((row) => !row.compliant) : all;
    const start = (query.page - 1) * query.pageSize;
    return {
      data: filtered.slice(start, start + query.pageSize),
      total: filtered.length,
      compliantCount: all.filter((row) => row.compliant).length,
      nonCompliantCount: all.filter((row) => !row.compliant).length,
    };
  }
}

export type { RegulatoryDocType };
