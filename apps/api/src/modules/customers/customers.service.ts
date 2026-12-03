import { Injectable } from "@nestjs/common";
import type {
  CreateCustomerContactInput,
  CreateCustomerInput,
  ExportCustomersQuery,
  ListCustomersQuery,
  SetCustomerStatusInput,
  UpdateCustomerContactInput,
  UpdateCustomerInput,
} from "@technova/shared";
import { money } from "@technova/shared";
import ExcelJS from "exceljs";
import { diffFields, recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient } from "../../core/db.js";
import { BusinessRuleError, NotFoundError } from "../../core/errors.js";
import { nextDocumentNumber } from "../../core/numbering.js";
import { hasAnyPermission } from "../../core/permissions.js";
import { exportTablePdf } from "../../core/pdf/export-pdf.js";

/**
 * Clients de la pharmacie : particuliers (patients), entreprises et
 * institutions. Le client de passage n'a pas de fiche.
 *
 * Protection des données personnelles : la date de naissance, les allergies et
 * le numéro d'assuré ne sortent que pour un acteur qui soigne ou gère la fiche
 * (`prescriptions.dispense` ou `customers.update`) ; un caissier — qui lit les
 * ordonnances pour encaisser, sans les délivrer — voit le nom, le
 * téléphone et l'état du crédit, ce qu'il lui faut au comptoir. Ces champs ne
 * figurent dans aucun export.
 */

const customerSelect = {
  id: true, code: true, name: true, customerType: true, contactName: true, phone: true, email: true, address: true, city: true,
  birthDate: true, gender: true, taxNumber: true, insuranceNumber: true, allergies: true,
  allowCredit: true, creditLimit: true, paymentTermDays: true, discountPercent: true,
  notes: true, status: true, createdAt: true, updatedAt: true,
} as const;

const contactSelect = { id: true, customerId: true, name: true, role: true, phone: true, email: true, isPrimary: true, createdAt: true, updatedAt: true } as const;

type CustomerRow = {
  birthDate: Date | null;
  creditLimit: { toString(): string };
  discountPercent: { toString(): string };
  allergies: string | null;
  insuranceNumber: string | null;
};

const dateOnly = (value: Date | null): string | null => (value ? value.toISOString().slice(0, 10) : null);

/** Qui peut lire les données médicales et d'assurance d'un client. */
export function seesSensitive(actor: RequestActor): boolean {
  return hasAnyPermission(actor.security, ["prescriptions.dispense", "customers.update"]);
}

function shapeCustomer<T extends CustomerRow>(row: T, sensitive: boolean) {
  const shaped = {
    ...row,
    birthDate: dateOnly(row.birthDate),
    creditLimit: money.normalize(row.creditLimit.toString()),
    discountPercent: Number(row.discountPercent.toString()).toFixed(2),
  };
  if (sensitive) return shaped;
  return { ...shaped, birthDate: null, allergies: null, insuranceNumber: null, sensitiveHidden: true as const };
}

const labelOf = (c: { code: string; name: string }) => `${c.name} (${c.code})`;

/**
 * Crédit d'un client : ce qu'il doit (soldes des ventes à crédit), la part
 * échue, et ce qui lui reste (`creditLimit − balance`, négatif possible pour
 * que le comptoir voie le dépassement).
 */
export async function computeCustomerBalance(db: DbClient, tenantId: string, customerId: string) {
  const customer = await db.customer.findFirst({ where: { id: customerId, tenantId }, select: { creditLimit: true, allowCredit: true } });
  if (!customer) throw new NotFoundError("Client");
  const today = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()));
  // Séquentiel : appelé aussi dans la transaction d'une vente.
  const open = await db.sale.aggregate({ where: { tenantId, customerId, status: "COMPLETED", balance: { gt: 0 } }, _sum: { balance: true }, _count: true });
  const overdue = await db.sale.aggregate({ where: { tenantId, customerId, status: "COMPLETED", balance: { gt: 0 }, dueDate: { lt: today } }, _sum: { balance: true } });
  const creditLimit = money.normalize(customer.creditLimit.toString());
  const balance = money.normalize(String(open._sum.balance ?? "0"));
  return {
    creditLimit,
    balance,
    overdue: money.normalize(String(overdue._sum.balance ?? "0")),
    openSales: open._count,
    available: money.subtract(creditLimit, balance),
    allowCredit: customer.allowCredit,
  };
}

@Injectable()
export class CustomersService {
  private async find(db: DbClient, actor: RequestActor, id: string) {
    const customer = await db.customer.findFirst({ where: { id, tenantId: actor.tenantId, deletedAt: null }, select: customerSelect });
    if (!customer) throw new NotFoundError("Client");
    return customer;
  }

  private listWhere(actor: RequestActor, query: Omit<ListCustomersQuery, "page" | "pageSize">) {
    return {
      tenantId: actor.tenantId,
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.customerType ? { customerType: query.customerType } : {}),
      ...(query.city ? { city: { equals: query.city, mode: "insensitive" as const } } : {}),
      ...(query.withBalance === "true" ? { sales: { some: { status: "COMPLETED", balance: { gt: 0 } } } } : {}),
      ...(query.q
        ? {
            OR: [
              { name: { contains: query.q, mode: "insensitive" as const } },
              { code: { contains: query.q, mode: "insensitive" as const } },
              { contactName: { contains: query.q, mode: "insensitive" as const } },
              { phone: { contains: query.q } },
              { insuranceNumber: { contains: query.q, mode: "insensitive" as const } },
            ],
          }
        : {}),
    };
  }

  async list(actor: RequestActor, query: ListCustomersQuery) {
    const where = this.listWhere(actor, query);
    const [rows, total] = await Promise.all([
      prisma.customer.findMany({ where, select: customerSelect, orderBy: { name: "asc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.customer.count({ where }),
    ]);
    const sensitive = seesSensitive(actor);
    return { data: rows.map((r) => shapeCustomer(r, sensitive)), total };
  }

  async get(actor: RequestActor, id: string) {
    return shapeCustomer(await this.find(prisma, actor, id), seesSensitive(actor));
  }

  async create(actor: RequestActor, input: CreateCustomerInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      if (input.allowCredit && !actor.features.includes("CUSTOMER_CREDIT")) {
        throw new BusinessRuleError("La vente à crédit n'est pas incluse dans votre abonnement", "FEATURE_NOT_IN_PLAN", { messageKey: "errors.featureNotInPlan", messageParams: { feature: "CUSTOMER_CREDIT" } });
      }
      const code = await nextDocumentNumber(tx, actor.tenantId, "CUSTOMER");
      const created = await tx.customer.create({
        data: {
          tenantId: actor.tenantId,
          code,
          name: input.name,
          customerType: input.customerType,
          contactName: input.contactName ?? null,
          phone: input.phone ?? null,
          email: input.email ?? null,
          address: input.address ?? null,
          city: input.city ?? null,
          birthDate: input.birthDate ? new Date(`${input.birthDate}T00:00:00.000Z`) : null,
          gender: input.gender ?? null,
          taxNumber: input.taxNumber ?? null,
          insuranceNumber: input.insuranceNumber ?? null,
          allergies: input.allergies ?? null,
          allowCredit: input.allowCredit,
          creditLimit: input.creditLimit,
          paymentTermDays: input.paymentTermDays,
          discountPercent: input.discountPercent,
          notes: input.notes ?? null,
          status: input.status,
          createdById: actor.id,
        },
        select: customerSelect,
      });
      await recordAudit(tx, auditor, {
        action: "CREATE",
        module: "customers",
        entityType: "customer",
        entityId: created.id,
        summary: `Client créé : ${labelOf(created)}`,
        // Le journal garde l'identité et les conditions, pas les données médicales.
        after: { code: created.code, name: created.name, customerType: created.customerType, allowCredit: created.allowCredit, creditLimit: String(created.creditLimit) },
      });
      return shapeCustomer(created, seesSensitive(actor));
    });
  }

  async update(actor: RequestActor, id: string, input: UpdateCustomerInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await this.find(tx, actor, id);
      if (input.allowCredit && !before.allowCredit && !actor.features.includes("CUSTOMER_CREDIT")) {
        throw new BusinessRuleError("La vente à crédit n'est pas incluse dans votre abonnement", "FEATURE_NOT_IN_PLAN", { messageKey: "errors.featureNotInPlan", messageParams: { feature: "CUSTOMER_CREDIT" } });
      }
      const set = <K extends keyof UpdateCustomerInput>(key: K) => (input[key] !== undefined ? { [key]: input[key] ?? null } : {});
      const after = await tx.customer.update({
        where: { id },
        data: {
          ...set("name"), ...set("customerType"), ...set("contactName"), ...set("phone"), ...set("email"), ...set("address"), ...set("city"),
          ...set("gender"), ...set("taxNumber"), ...set("insuranceNumber"), ...set("allergies"),
          ...(input.birthDate !== undefined ? { birthDate: input.birthDate ? new Date(`${input.birthDate}T00:00:00.000Z`) : null } : {}),
          ...set("allowCredit"), ...set("creditLimit"), ...set("paymentTermDays"), ...set("discountPercent"), ...set("notes"),
          updatedById: actor.id,
        },
        select: customerSelect,
      });
      const flat = (c: typeof before) => {
        const { createdAt: _c, updatedAt: _u, allergies: _a, insuranceNumber: _i, birthDate: _b, ...rest } = shapeCustomer(c, true);
        return rest as Record<string, unknown>;
      };
      const medicalChanged = ["allergies", "insuranceNumber", "birthDate"].some((k) => input[k as keyof UpdateCustomerInput] !== undefined);
      await recordAudit(tx, auditor, {
        action: "UPDATE",
        module: "customers",
        entityType: "customer",
        entityId: id,
        summary: `Client modifié : ${labelOf(after)}${medicalChanged ? " (données médicales mises à jour)" : ""}`,
        ...diffFields(flat(before), flat(after)),
      });
      return shapeCustomer(after, seesSensitive(actor));
    });
  }

  /** Changement de statut ; bloquer ou débloquer exige un motif. */
  async setStatus(actor: RequestActor, id: string, input: SetCustomerStatusInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await this.find(tx, actor, id);
      if (before.status === input.status) {
        throw new BusinessRuleError("Le client est déjà dans ce statut", "BUSINESS_RULE", { messageKey: "customers.errors.sameStatus" });
      }
      const reason = input.reason?.trim();
      if ((input.status === "BLOCKED" || before.status === "BLOCKED") && !reason) {
        throw new BusinessRuleError("Un motif est requis pour bloquer ou débloquer un client", "BUSINESS_RULE", { messageKey: "customers.errors.reasonRequired" });
      }
      const after = await tx.customer.update({ where: { id }, data: { status: input.status, updatedById: actor.id }, select: customerSelect });
      await recordAudit(tx, auditor, {
        action: "STATUS_CHANGE",
        module: "customers",
        entityType: "customer",
        entityId: id,
        summary: `Client ${labelOf(after)} : ${before.status} → ${input.status}${reason ? ` (${reason})` : ""}`,
        before: { status: before.status },
        after: { status: after.status, reason: reason ?? null },
      });
      return shapeCustomer(after, seesSensitive(actor));
    });
  }

  async remove(actor: RequestActor, id: string, auditor: AuditActor): Promise<void> {
    await transaction(async (tx) => {
      const customer = await this.find(tx, actor, id);
      const owes = await tx.sale.count({ where: { tenantId: actor.tenantId, customerId: id, status: "COMPLETED", balance: { gt: 0 } } });
      if (owes > 0) throw new BusinessRuleError("Ce client doit encore de l'argent : soldez ses ventes à crédit avant de l'archiver", "BUSINESS_RULE", { messageKey: "customers.errors.hasBalance" });
      await tx.customer.update({ where: { id }, data: { deletedAt: new Date(), status: "INACTIVE", updatedById: actor.id } });
      await recordAudit(tx, auditor, { action: "DELETE", module: "customers", entityType: "customer", entityId: id, summary: `Client archivé : ${labelOf(customer)}` });
    });
  }

  async balance(actor: RequestActor, id: string) {
    await this.find(prisma, actor, id);
    return computeCustomerBalance(prisma, actor.tenantId, id);
  }

  /** Historique d'achat : ventes, retours, règlements et (si permis) ordonnances. */
  async history(actor: RequestActor, id: string) {
    await this.find(prisma, actor, id);
    const dec = (v: { toString(): string }) => money.normalize(v.toString());
    const day = (v: Date) => v.toISOString().slice(0, 10);
    const branchScope = actor.branchIds === null ? {} : { branchId: { in: actor.branchIds } };
    const [sales, returns, payments, prescriptions] = await Promise.all([
      prisma.sale.findMany({
        where: { tenantId: actor.tenantId, customerId: id, ...branchScope },
        orderBy: { soldAt: "desc" },
        take: 100,
        select: { id: true, number: true, invoiceNumber: true, status: true, paymentStatus: true, soldAt: true, total: true, balance: true, returnedAmount: true, branch: { select: { name: true } }, _count: { select: { items: true } } },
      }),
      prisma.customerReturn.findMany({ where: { tenantId: actor.tenantId, customerId: id, ...branchScope }, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, number: true, status: true, createdAt: true, totalValue: true, refundAmount: true, reason: true } }),
      prisma.payment.findMany({ where: { tenantId: actor.tenantId, customerId: id }, orderBy: { paidAt: "desc" }, take: 50, select: { id: true, number: true, receiptNumber: true, status: true, paidAt: true, amount: true, paymentMethod: { select: { name: true } } } }),
      hasAnyPermission(actor.security, ["prescriptions.view"])
        ? prisma.prescription.findMany({ where: { tenantId: actor.tenantId, customerId: id, ...branchScope }, orderBy: { prescribedAt: "desc" }, take: 50, select: { id: true, number: true, status: true, prescribedAt: true, doctorName: true, _count: { select: { items: true } } } })
        : Promise.resolve([]),
    ]);
    return {
      sales: sales.map((s) => ({
        id: s.id, number: s.number, invoiceNumber: s.invoiceNumber, status: s.status, paymentStatus: s.paymentStatus, date: day(s.soldAt),
        total: dec(s.total), balance: dec(s.balance), returnedAmount: dec(s.returnedAmount), branchName: s.branch.name, lines: s._count.items,
      })),
      returns: returns.map((r) => ({ id: r.id, number: r.number, status: r.status, date: day(r.createdAt), totalValue: dec(r.totalValue), refundAmount: dec(r.refundAmount), reason: r.reason })),
      payments: payments.map((p) => ({ id: p.id, number: p.number, receiptNumber: p.receiptNumber, status: p.status, date: day(p.paidAt), amount: dec(p.amount), method: p.paymentMethod.name })),
      prescriptions: prescriptions.map((p) => ({ id: p.id, number: p.number, status: p.status, date: day(p.prescribedAt), doctorName: p.doctorName, lines: p._count.items })),
    };
  }

  // --- Export ---------------------------------------------------------------

  async export(actor: RequestActor, query: ExportCustomersQuery, auditor: AuditActor): Promise<{ fileName: string; contentType: string; body: Buffer }> {
    const rows = await prisma.customer.findMany({ where: this.listWhere(actor, query), select: customerSelect, orderBy: { name: "asc" }, take: 10_000 });
    // Jamais de données médicales dans un fichier qui quitte l'application.
    const columns = [
      ["code", "Code"], ["name", "Nom"], ["customerType", "Type"], ["contactName", "Contact"], ["phone", "Téléphone"], ["email", "Courriel"],
      ["address", "Adresse"], ["city", "Ville"], ["taxNumber", "NIF"], ["allowCredit", "Vente à crédit"], ["creditLimit", "Limite de crédit"],
      ["paymentTermDays", "Échéance (jours)"], ["discountPercent", "Remise (%)"], ["status", "Statut"],
    ] as const;
    const records = rows.map((r) => shapeCustomer(r, false)).map((c) => ({ ...c, allowCredit: c.allowCredit ? "Oui" : "Non", paymentTermDays: String(c.paymentTermDays) }));
    const cell = (r: (typeof records)[number], key: (typeof columns)[number][0]): string => String(r[key] ?? "");

    const stamp = new Date().toISOString().slice(0, 10);
    let body: Buffer;
    let contentType: string;
    let fileName: string;
    if (query.format === "pdf") {
      const file = await exportTablePdf(actor, `clients-${stamp}`, {
        title: "Liste des clients",
        meta: query.q ? [`Recherche : ${query.q}`] : [],
        columns: [
          { header: "Code", width: 12 }, { header: "Nom", width: 26 }, { header: "Type", width: 12, type: "code" }, { header: "Contact", width: 16 },
          { header: "Téléphone", width: 13 }, { header: "Ville", width: 12 }, { header: "Crédit", width: 7 }, { header: "Limite de crédit", width: 13, type: "money" },
          { header: "Échéance (j)", width: 8, type: "number" }, { header: "Statut", width: 9, type: "code" },
        ],
        rows: records.map((r) => [r.code, r.name, r.customerType, r.contactName, r.phone, r.city, r.allowCredit, r.creditLimit, r.paymentTermDays, r.status]),
      });
      body = file.buffer;
      contentType = file.contentType;
      fileName = file.fileName;
    } else if (query.format === "csv") {
      const escape = (v: string) => (/[";\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
      const lines = [columns.map(([, label]) => escape(label)).join(";"), ...records.map((r) => columns.map(([key]) => escape(cell(r, key))).join(";"))];
      body = Buffer.from(`\uFEFF${lines.join("\r\n")}`, "utf8");
      contentType = "text/csv; charset=utf-8";
      fileName = `clients-${stamp}.csv`;
    } else {
      const workbook = new ExcelJS.Workbook();
      workbook.creator = "TECHNOVA PHARMACY";
      const sheet = workbook.addWorksheet("Clients");
      sheet.columns = columns.map(([key, header]) => ({ key, header, width: Math.max(12, header.length + 4) }));
      sheet.getRow(1).font = { bold: true };
      for (const r of records) sheet.addRow(Object.fromEntries(columns.map(([key]) => [key, cell(r, key)])));
      body = Buffer.from(await workbook.xlsx.writeBuffer());
      contentType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
      fileName = `clients-${stamp}.xlsx`;
    }
    await transaction((tx) => recordAudit(tx, auditor, { action: "EXPORT", module: "customers", entityType: "customer", summary: `Export ${query.format.toUpperCase()} de ${rows.length} client(s)` }));
    return { fileName, contentType, body };
  }

  // --- Contacts (entreprises et institutions) -------------------------------

  async listContacts(actor: RequestActor, customerId: string) {
    await this.find(prisma, actor, customerId);
    return prisma.customerContact.findMany({ where: { customerId }, select: contactSelect, orderBy: [{ isPrimary: "desc" }, { name: "asc" }] });
  }

  async createContact(actor: RequestActor, customerId: string, input: CreateCustomerContactInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const customer = await this.find(tx, actor, customerId);
      if (input.isPrimary) await tx.customerContact.updateMany({ where: { customerId, isPrimary: true }, data: { isPrimary: false } });
      const contact = await tx.customerContact.create({
        data: { customerId, name: input.name, role: input.role ?? null, phone: input.phone ?? null, email: input.email ?? null, isPrimary: input.isPrimary },
        select: contactSelect,
      });
      await recordAudit(tx, auditor, { action: "CREATE", module: "customers", entityType: "customer_contact", entityId: contact.id, summary: `Contact ajouté à ${labelOf(customer)} : ${contact.name}`, after: contact });
      return contact;
    });
  }

  async updateContact(actor: RequestActor, customerId: string, contactId: string, input: UpdateCustomerContactInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const customer = await this.find(tx, actor, customerId);
      const before = await tx.customerContact.findFirst({ where: { id: contactId, customerId }, select: contactSelect });
      if (!before) throw new NotFoundError("Contact");
      if (input.isPrimary) await tx.customerContact.updateMany({ where: { customerId, isPrimary: true, NOT: { id: contactId } }, data: { isPrimary: false } });
      const after = await tx.customerContact.update({
        where: { id: contactId },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.role !== undefined ? { role: input.role ?? null } : {}),
          ...(input.phone !== undefined ? { phone: input.phone ?? null } : {}),
          ...(input.email !== undefined ? { email: input.email ?? null } : {}),
          ...(input.isPrimary !== undefined ? { isPrimary: input.isPrimary } : {}),
        },
        select: contactSelect,
      });
      await recordAudit(tx, auditor, { action: "UPDATE", module: "customers", entityType: "customer_contact", entityId: contactId, summary: `Contact modifié pour ${labelOf(customer)} : ${after.name}`, ...diffFields(before, after) });
      return after;
    });
  }

  async removeContact(actor: RequestActor, customerId: string, contactId: string, auditor: AuditActor): Promise<void> {
    await transaction(async (tx) => {
      const customer = await this.find(tx, actor, customerId);
      const contact = await tx.customerContact.findFirst({ where: { id: contactId, customerId }, select: contactSelect });
      if (!contact) throw new NotFoundError("Contact");
      await tx.customerContact.delete({ where: { id: contactId } });
      await recordAudit(tx, auditor, { action: "DELETE", module: "customers", entityType: "customer_contact", entityId: contactId, summary: `Contact supprimé de ${labelOf(customer)} : ${contact.name}`, before: contact });
    });
  }
}
