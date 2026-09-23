import { Injectable } from "@nestjs/common";
import type {
  CreateSupplierInput,
  ExportSuppliersQuery,
  ListSuppliersQuery,
  SetSupplierStatusInput,
  SupplierContactInput,
  SupplierDocumentInput,
  UpdateSupplierContactInput,
  UpdateSupplierInput,
} from "@medpharma/shared";
import ExcelJS from "exceljs";
import { diffFields, recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient } from "../../core/db.js";
import { exportTablePdf } from "../../core/pdf/export-pdf.js";
import { BusinessRuleError, NotFoundError } from "../../core/errors.js";
import { nextDocumentNumber } from "../../core/numbering.js";

/**
 * Fournisseurs (§13) : la fiche, ses contacts, ses documents et son historique.
 *
 * Trois règles vivent ici : un seul contact principal par fournisseur, un
 * document dont la date d'expiration est passée est signalé `expired`, et un
 * fournisseur bloqué ne redevient actif qu'avec un motif consigné dans l'audit.
 */

const supplierSelect = {
  id: true, code: true, name: true, legalName: true, country: true, city: true, address: true,
  contactName: true, phone: true, email: true, website: true, taxNumber: true, registrationNumber: true,
  paymentTermDays: true, currency: true, bankName: true, bankAccount: true, bankIban: true, bankSwift: true,
  contractReference: true, contractStart: true, contractEnd: true, rating: true, notes: true, status: true,
  createdAt: true, updatedAt: true,
} as const;

const contactSelect = { id: true, supplierId: true, name: true, role: true, phone: true, email: true, isPrimary: true, createdAt: true, updatedAt: true } as const;

const documentSelect = {
  id: true, supplierId: true, type: true, title: true, fileUrl: true, reference: true, issuedAt: true, expiresAt: true, notes: true, createdAt: true, updatedAt: true,
} as const;

const EXPIRING_SOON_DAYS = 30;

/** Une colonne `@db.Date` sort en AAAA-MM-JJ, jamais en horodatage. */
function dateOnly(value: Date | null | undefined): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}

function toDate(value: string | null | undefined): Date | null | undefined {
  if (value === undefined) return undefined;
  return value === null ? null : new Date(`${value}T00:00:00.000Z`);
}

function todayUtc(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

type SupplierRow = { contractStart: Date | null; contractEnd: Date | null } & Record<string, unknown>;
function shapeSupplier<T extends SupplierRow>(row: T) {
  return { ...row, contractStart: dateOnly(row.contractStart), contractEnd: dateOnly(row.contractEnd) };
}

type DocumentRow = { issuedAt: Date | null; expiresAt: Date | null } & Record<string, unknown>;
function shapeDocument<T extends DocumentRow>(row: T) {
  const today = todayUtc();
  const soon = new Date(today.getTime() + EXPIRING_SOON_DAYS * 86_400_000);
  const expired = row.expiresAt !== null && row.expiresAt < today;
  const expiringSoon = !expired && row.expiresAt !== null && row.expiresAt <= soon;
  return { ...row, issuedAt: dateOnly(row.issuedAt), expiresAt: dateOnly(row.expiresAt), expired, expiringSoon };
}

function supplierData<T extends Partial<CreateSupplierInput>>(input: T) {
  const { contractStart, contractEnd, ...rest } = input;
  return {
    ...rest,
    ...(contractStart !== undefined ? { contractStart: toDate(contractStart) } : {}),
    ...(contractEnd !== undefined ? { contractEnd: toDate(contractEnd) } : {}),
  };
}

@Injectable()
export class SuppliersService {
  private where(actor: RequestActor, query: Partial<ListSuppliersQuery>) {
    return {
      companyId: actor.companyId,
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.country ? { country: { equals: query.country, mode: "insensitive" as const } } : {}),
      ...(query.currency ? { currency: query.currency } : {}),
      ...(query.q
        ? {
            OR: [
              { name: { contains: query.q, mode: "insensitive" as const } },
              { legalName: { contains: query.q, mode: "insensitive" as const } },
              { code: { contains: query.q, mode: "insensitive" as const } },
              { contactName: { contains: query.q, mode: "insensitive" as const } },
              { email: { contains: query.q, mode: "insensitive" as const } },
              { phone: { contains: query.q } },
            ],
          }
        : {}),
    };
  }

  private async find(db: DbClient, actor: RequestActor, id: string) {
    const supplier = await db.supplier.findFirst({ where: { id, companyId: actor.companyId, deletedAt: null }, select: supplierSelect });
    if (!supplier) throw new NotFoundError("Fournisseur");
    return supplier;
  }

  async list(actor: RequestActor, query: ListSuppliersQuery) {
    const where = this.where(actor, query);
    const [rows, total] = await Promise.all([
      prisma.supplier.findMany({ where, select: supplierSelect, orderBy: { name: "asc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.supplier.count({ where }),
    ]);
    return { data: rows.map(shapeSupplier), total };
  }

  async get(actor: RequestActor, id: string) {
    const supplier = await prisma.supplier.findFirst({
      where: { id, companyId: actor.companyId, deletedAt: null },
      select: { ...supplierSelect, contacts: { select: contactSelect, orderBy: [{ isPrimary: "desc" }, { name: "asc" }] }, documents: { select: documentSelect, orderBy: [{ expiresAt: "asc" }, { title: "asc" }] } },
    });
    if (!supplier) throw new NotFoundError("Fournisseur");
    const { contacts, documents, ...rest } = supplier;
    return { ...shapeSupplier(rest), contacts, documents: documents.map(shapeDocument) };
  }

  async create(actor: RequestActor, input: CreateSupplierInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const code = await nextDocumentNumber(tx, actor.companyId, "SUPPLIER");
      const created = await tx.supplier.create({
        data: { companyId: actor.companyId, code, ...supplierData(input), createdById: actor.id },
        select: supplierSelect,
      });
      const shaped = shapeSupplier(created);
      await recordAudit(tx, auditor, {
        action: "CREATE",
        module: "suppliers",
        entityType: "supplier",
        entityId: created.id,
        summary: `Fournisseur créé : ${created.name} (${created.code})`,
        after: shaped,
      });
      return shaped;
    });
  }

  async update(actor: RequestActor, id: string, input: UpdateSupplierInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = shapeSupplier(await this.find(tx, actor, id));
      const updated = await tx.supplier.update({ where: { id }, data: { ...supplierData(input), updatedById: actor.id }, select: supplierSelect });
      const after = shapeSupplier(updated);
      await recordAudit(tx, auditor, {
        action: "UPDATE",
        module: "suppliers",
        entityType: "supplier",
        entityId: id,
        summary: `Fournisseur modifié : ${after.name} (${after.code})`,
        ...diffFields(before as Record<string, unknown>, after as Record<string, unknown>),
      });
      return after;
    });
  }

  async setStatus(actor: RequestActor, id: string, input: SetSupplierStatusInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await this.find(tx, actor, id);
      // Lever un blocage est une décision, pas un clic : elle se justifie.
      if (before.status === "BLOCKED" && input.status === "ACTIVE" && !input.reason) {
        throw new BusinessRuleError("Un motif est requis pour réactiver un fournisseur bloqué", "BUSINESS_RULE", { messageKey: "suppliers.errors.unblockReasonRequired" });
      }
      const after = await tx.supplier.update({ where: { id }, data: { status: input.status, updatedById: actor.id }, select: supplierSelect });
      await recordAudit(tx, auditor, {
        action: "STATUS_CHANGE",
        module: "suppliers",
        entityType: "supplier",
        entityId: id,
        summary: `Statut ${before.status} → ${input.status}${input.reason ? ` (${input.reason})` : ""}`,
        before: { status: before.status },
        after: { status: after.status, reason: input.reason ?? null },
      });
      return shapeSupplier(after);
    });
  }

  async remove(actor: RequestActor, id: string, auditor: AuditActor): Promise<void> {
    await transaction(async (tx) => {
      const supplier = await this.find(tx, actor, id);
      await tx.supplier.update({ where: { id }, data: { deletedAt: new Date(), status: "INACTIVE", updatedById: actor.id } });
      await recordAudit(tx, auditor, { action: "DELETE", module: "suppliers", entityType: "supplier", entityId: id, summary: `Fournisseur archivé : ${supplier.name} (${supplier.code})` });
    });
  }

  // --- Contacts ---------------------------------------------------------------

  async listContacts(actor: RequestActor, id: string) {
    await this.find(prisma, actor, id);
    return prisma.supplierContact.findMany({ where: { supplierId: id }, select: contactSelect, orderBy: [{ isPrimary: "desc" }, { name: "asc" }] });
  }

  async createContact(actor: RequestActor, id: string, input: SupplierContactInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const supplier = await this.find(tx, actor, id);
      if (input.isPrimary) await tx.supplierContact.updateMany({ where: { supplierId: id, isPrimary: true }, data: { isPrimary: false } });
      const contact = await tx.supplierContact.create({ data: { supplierId: id, ...input }, select: contactSelect });
      await recordAudit(tx, auditor, {
        action: "CREATE",
        module: "suppliers",
        entityType: "supplier_contact",
        entityId: contact.id,
        summary: `Contact ajouté pour ${supplier.name} : ${contact.name}`,
        after: contact,
      });
      return contact;
    });
  }

  async updateContact(actor: RequestActor, id: string, contactId: string, input: UpdateSupplierContactInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const supplier = await this.find(tx, actor, id);
      const before = await tx.supplierContact.findFirst({ where: { id: contactId, supplierId: id }, select: contactSelect });
      if (!before) throw new NotFoundError("Contact");
      if (input.isPrimary) await tx.supplierContact.updateMany({ where: { supplierId: id, isPrimary: true, NOT: { id: contactId } }, data: { isPrimary: false } });
      const after = await tx.supplierContact.update({ where: { id: contactId }, data: input, select: contactSelect });
      await recordAudit(tx, auditor, {
        action: "UPDATE",
        module: "suppliers",
        entityType: "supplier_contact",
        entityId: contactId,
        summary: `Contact modifié pour ${supplier.name} : ${after.name}`,
        ...diffFields(before, after),
      });
      return after;
    });
  }

  async removeContact(actor: RequestActor, id: string, contactId: string, auditor: AuditActor): Promise<void> {
    await transaction(async (tx) => {
      const supplier = await this.find(tx, actor, id);
      const contact = await tx.supplierContact.findFirst({ where: { id: contactId, supplierId: id }, select: contactSelect });
      if (!contact) throw new NotFoundError("Contact");
      await tx.supplierContact.delete({ where: { id: contactId } });
      await recordAudit(tx, auditor, {
        action: "DELETE",
        module: "suppliers",
        entityType: "supplier_contact",
        entityId: contactId,
        summary: `Contact supprimé pour ${supplier.name} : ${contact.name}`,
        before: contact,
      });
    });
  }

  // --- Documents --------------------------------------------------------------

  async listDocuments(actor: RequestActor, id: string) {
    await this.find(prisma, actor, id);
    const rows = await prisma.supplierDocument.findMany({ where: { supplierId: id }, select: documentSelect, orderBy: [{ expiresAt: "asc" }, { title: "asc" }] });
    return rows.map(shapeDocument);
  }

  async createDocument(actor: RequestActor, id: string, input: SupplierDocumentInput, fileUrl: string | null, auditor: AuditActor) {
    return transaction(async (tx) => {
      const supplier = await this.find(tx, actor, id);
      const document = await tx.supplierDocument.create({
        data: { supplierId: id, type: input.type, title: input.title, reference: input.reference ?? null, notes: input.notes ?? null, issuedAt: toDate(input.issuedAt) ?? null, expiresAt: toDate(input.expiresAt) ?? null, fileUrl, createdById: actor.id },
        select: documentSelect,
      });
      const shaped = shapeDocument(document);
      await recordAudit(tx, auditor, {
        action: "CREATE",
        module: "suppliers",
        entityType: "supplier_document",
        entityId: document.id,
        summary: `Document ajouté pour ${supplier.name} : ${document.title}`,
        after: shaped,
      });
      return shaped;
    });
  }

  async removeDocument(actor: RequestActor, id: string, documentId: string, auditor: AuditActor): Promise<void> {
    await transaction(async (tx) => {
      const supplier = await this.find(tx, actor, id);
      const document = await tx.supplierDocument.findFirst({ where: { id: documentId, supplierId: id }, select: documentSelect });
      if (!document) throw new NotFoundError("Document");
      await tx.supplierDocument.delete({ where: { id: documentId } });
      await recordAudit(tx, auditor, {
        action: "DELETE",
        module: "suppliers",
        entityType: "supplier_document",
        entityId: documentId,
        summary: `Document supprimé pour ${supplier.name} : ${document.title}`,
        before: shapeDocument(document),
      });
    });
  }

  // --- Historique -------------------------------------------------------------

  /**
   * Les achats (bons de commande, réceptions) et les paiements fournisseur
   * seront branchés respectivement par la phase 4 (approvisionnement) et la
   * phase 7 (finance). Les clés existent déjà pour que le client n'ait pas à
   * changer de forme : seules les listes se rempliront.
   */
  async history(actor: RequestActor, id: string) {
    await this.find(prisma, actor, id);
    const batches = await prisma.inventoryBatch.findMany({
      where: { supplierId: id, companyId: actor.companyId },
      select: {
        id: true, batchNumber: true, expiresAt: true, receivedAt: true, status: true, receivedQuantity: true, unitCost: true,
        product: { select: { id: true, code: true, name: true } },
      },
      orderBy: { receivedAt: "desc" },
      take: 200,
    });
    const orders = await prisma.purchaseOrder.findMany({
      where: { supplierId: id, companyId: actor.companyId },
      select: { id: true, number: true, orderDate: true, status: true, total: true, totalBase: true, currency: true, expectedAt: true },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
    return {
      purchases: orders.map((o) => ({ id: o.id, number: o.number, date: dateOnly(o.orderDate), expectedAt: dateOnly(o.expectedAt), status: o.status, total: o.total.toString(), totalBase: o.totalBase.toString(), currency: o.currency })),
      payments: [] as never[],
      batches: batches.map((b) => ({
        ...b,
        expiresAt: dateOnly(b.expiresAt),
        receivedQuantity: b.receivedQuantity.toString(),
        unitCost: b.unitCost.toString(),
      })),
    };
  }

  // --- Export -----------------------------------------------------------------

  async export(actor: RequestActor, query: ExportSuppliersQuery, auditor: AuditActor): Promise<{ buffer: Buffer; fileName: string; contentType: string }> {
    const rows = await prisma.supplier.findMany({ where: this.where(actor, query), select: supplierSelect, orderBy: { name: "asc" }, take: 10_000 });
    const columns = [
      { header: "Code", key: "code", width: 22 },
      { header: "Nom", key: "name", width: 32 },
      { header: "Raison sociale", key: "legalName", width: 32 },
      { header: "Pays", key: "country", width: 16 },
      { header: "Ville", key: "city", width: 16 },
      { header: "Contact", key: "contactName", width: 24 },
      { header: "Téléphone", key: "phone", width: 18 },
      { header: "Courriel", key: "email", width: 28 },
      { header: "Délai de paiement (jours)", key: "paymentTermDays", width: 14 },
      { header: "Devise", key: "currency", width: 8 },
      { header: "Note", key: "rating", width: 6 },
      { header: "Contrat", key: "contractReference", width: 18 },
      { header: "Début contrat", key: "contractStart", width: 12 },
      { header: "Fin contrat", key: "contractEnd", width: 12 },
      { header: "Statut", key: "status", width: 10 },
    ] as const;
    const data = rows.map(shapeSupplier);

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Fournisseurs");
    sheet.columns = columns.map((c) => ({ ...c }));
    sheet.getRow(1).font = { bold: true };
    for (const row of data) sheet.addRow(Object.fromEntries(columns.map((c) => [c.key, row[c.key] ?? ""])));

    const stamp = new Date().toISOString().slice(0, 10);
    const file =
      query.format === "pdf"
        ? await exportTablePdf(actor, `fournisseurs-${stamp}`, {
            title: "Liste des fournisseurs",
            meta: query.q ? [`Recherche : ${query.q}`] : [],
            columns: [
              { header: "Code", width: 11 }, { header: "Nom", width: 22 }, { header: "Pays", width: 10 }, { header: "Ville", width: 10 },
              { header: "Contact", width: 14 }, { header: "Téléphone", width: 12 }, { header: "Courriel", width: 18 }, { header: "Délai (j)", width: 7, type: "number" },
              { header: "Devise", width: 6 }, { header: "Fin contrat", width: 9, type: "date" }, { header: "Statut", width: 8, type: "code" },
            ],
            rows: data.map((r) => [r.code, r.name, r.country, r.city, r.contactName, r.phone, r.email, r.paymentTermDays, r.currency, r.contractEnd, r.status]),
          })
        : query.format === "csv"
        ? { buffer: Buffer.from(await workbook.csv.writeBuffer({ formatterOptions: { delimiter: ";" } })), fileName: `fournisseurs-${stamp}.csv`, contentType: "text/csv; charset=utf-8" }
        : { buffer: Buffer.from(await workbook.xlsx.writeBuffer()), fileName: `fournisseurs-${stamp}.xlsx`, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };

    await transaction((tx) =>
      recordAudit(tx, auditor, { action: "EXPORT", module: "suppliers", entityType: "supplier", summary: `Export ${query.format.toUpperCase()} de ${data.length} fournisseur(s)` }),
    );
    return file;
  }
}
