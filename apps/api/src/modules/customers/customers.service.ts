import { Injectable } from "@nestjs/common";
import type {
  CreateCustomerAddressInput,
  CreateCustomerContactInput,
  CreateCustomerInput,
  CreateCustomerPortalUserInput,
  ExportCustomersQuery,
  ListCustomersQuery,
  SetCustomerStatusInput,
  UpdateCustomerAddressInput,
  UpdateCustomerContactInput,
  UpdateCustomerInput,
} from "@medpharma/shared";
import { money } from "@medpharma/shared";
import ExcelJS from "exceljs";
import { diffFields, recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient } from "../../core/db.js";
import { exportTablePdf } from "../../core/pdf/export-pdf.js";
import { BusinessRuleError, ForbiddenError, NotFoundError } from "../../core/errors.js";
import { nextDocumentNumber } from "../../core/numbering.js";
import { hashPassword } from "../../core/password.js";
import { hasPermission } from "../../core/permissions.js";
import { customerExposure } from "../sales/sales-overview.js";

/**
 * Clients (§18).
 *
 * Un client porte ses conditions commerciales (limite de crédit, échéance,
 * remise, vente à crédit) et son commercial. Un commercial ne voit que son
 * portefeuille ; un responsable commercial (`sales_reps.manage`) et le super
 * administrateur voient tout. Le déblocage d'un client et la création d'un
 * compte portail exigent `customers.approve`.
 */

const customerSelect = {
  id: true,
  code: true,
  name: true,
  legalName: true,
  customerType: true,
  contactName: true,
  phone: true,
  email: true,
  address: true,
  city: true,
  country: true,
  taxNumber: true,
  registrationNumber: true,
  licenseNumber: true,
  licenseExpiresAt: true,
  creditLimit: true,
  paymentTermDays: true,
  discountPercent: true,
  currency: true,
  allowCredit: true,
  salesRepId: true,
  salesRep: { select: { id: true, fullName: true, email: true } },
  notes: true,
  status: true,
  createdAt: true,
  updatedAt: true,
} as const;

const contactSelect = { id: true, customerId: true, name: true, role: true, phone: true, email: true, isPrimary: true, createdAt: true, updatedAt: true } as const;

const addressSelect = {
  id: true, customerId: true, label: true, address: true, city: true, country: true, phone: true, contactName: true,
  latitude: true, longitude: true, isDefault: true, createdAt: true, updatedAt: true,
} as const;

const portalUserSelect = {
  id: true, fullName: true, email: true, phone: true, status: true, language: true, customerId: true, mustChangePassword: true, lastLoginAt: true, createdAt: true,
  roles: { select: { role: { select: { id: true, code: true, name: true } } } },
} as const;

type CustomerRow = {
  licenseExpiresAt: Date | null;
  creditLimit: { toString(): string };
  discountPercent: { toString(): string };
};

const dateOnly = (value: Date | null): string | null => (value ? value.toISOString().slice(0, 10) : null);

function shapeCustomer<T extends CustomerRow>(row: T) {
  return {
    ...row,
    licenseExpiresAt: dateOnly(row.licenseExpiresAt),
    creditLimit: money.add(row.creditLimit.toString()),
    discountPercent: Number(row.discountPercent.toString()).toFixed(2),
  };
}

function shapeAddress<T extends { latitude: { toString(): string } | null; longitude: { toString(): string } | null }>(row: T) {
  return { ...row, latitude: row.latitude?.toString() ?? null, longitude: row.longitude?.toString() ?? null };
}

function shapePortalUser<T extends { roles: Array<{ role: unknown }> }>(user: T) {
  const { roles, ...rest } = user;
  return { ...rest, roles: roles.map((r) => r.role) };
}

/** Le résumé d'audit d'un client : code et nom, lisibles dans le journal. */
const labelOf = (c: { code: string; name: string }) => `${c.name} (${c.code})`;

/**
 * Solde d'un client (§18, §19).
 *
 * `balance` = Σ solde des factures ISSUED / PARTIALLY_PAID / OVERDUE (les
 * paiements et avoirs imputés ont déjà réduit ce solde), `overdue` = la part
 * portée par les factures OVERDUE, `openOrders` = les commandes à crédit
 * confirmées non encore facturées. `available = creditLimit − balance −
 * openOrders`, renvoyé tel quel (négatif possible) pour que le contrôle
 * crédit voie le dépassement.
 */
export async function computeCustomerBalance(db: DbClient, customerId: string) {
  const customer = await db.customer.findFirst({ where: { id: customerId }, select: { creditLimit: true, currency: true, allowCredit: true } });
  if (!customer) throw new NotFoundError("Client");
  const creditLimit = money.add(customer.creditLimit.toString());
  const exposure = await customerExposure(db, customerId);
  const balance = exposure.unpaid;
  const overdue = exposure.overdue;
  const openOrders = exposure.openCreditOrders;
  return { creditLimit, balance, overdue, openOrders, available: money.subtract(money.subtract(creditLimit, balance), openOrders), currency: customer.currency, allowCredit: customer.allowCredit };
}

@Injectable()
export class CustomersService {
  /**
   * Le périmètre visible par l'acteur. Un commercial (rôle SALES_REP) ne voit
   * que les clients qui lui sont affectés, sauf s'il gère l'équipe
   * (`sales_reps.manage`) ou s'il est super administrateur.
   */
  private restrictedTo(actor: RequestActor): string | null {
    if (actor.security.isSuperAdmin || hasPermission(actor.security, "sales_reps.manage")) return null;
    return actor.security.roles.some((r) => r.code === "SALES_REP") ? actor.id : null;
  }

  private scope(actor: RequestActor) {
    const repId = this.restrictedTo(actor);
    return { companyId: actor.companyId, deletedAt: null, ...(repId ? { salesRepId: repId } : {}) };
  }

  private async find(db: DbClient, actor: RequestActor, id: string) {
    const customer = await db.customer.findFirst({ where: { id, ...this.scope(actor) }, select: customerSelect });
    if (!customer) throw new NotFoundError("Client");
    return customer;
  }

  /** Vérifie l'affectation d'un commercial : il doit exister dans la société, et un commercial ne s'affecte que lui-même. */
  private async resolveSalesRep(db: DbClient, actor: RequestActor, salesRepId: string | null | undefined): Promise<string | null | undefined> {
    const restricted = this.restrictedTo(actor);
    if (restricted) {
      if (salesRepId && salesRepId !== restricted) throw new ForbiddenError("Un commercial ne peut affecter un client qu'à lui-même");
      return restricted;
    }
    if (!salesRepId) return salesRepId;
    const rep = await db.user.findFirst({ where: { id: salesRepId, companyId: actor.companyId, deletedAt: null }, select: { id: true } });
    if (!rep) throw new NotFoundError("Commercial");
    return salesRepId;
  }

  private listWhere(actor: RequestActor, query: Omit<ListCustomersQuery, "page" | "pageSize">) {
    return {
      ...this.scope(actor),
      ...(query.status ? { status: query.status } : {}),
      ...(query.customerType ? { customerType: query.customerType } : {}),
      ...(query.city ? { city: { equals: query.city, mode: "insensitive" as const } } : {}),
      ...(query.salesRepId ? { salesRepId: query.salesRepId } : {}),
      ...(query.q
        ? {
            OR: [
              { name: { contains: query.q, mode: "insensitive" as const } },
              { legalName: { contains: query.q, mode: "insensitive" as const } },
              { code: { contains: query.q, mode: "insensitive" as const } },
              { contactName: { contains: query.q, mode: "insensitive" as const } },
              { phone: { contains: query.q } },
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
    return { data: rows.map(shapeCustomer), total };
  }

  async get(actor: RequestActor, id: string) {
    return shapeCustomer(await this.find(prisma, actor, id));
  }

  async create(actor: RequestActor, input: CreateCustomerInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const salesRepId = await this.resolveSalesRep(tx, actor, input.salesRepId);
      const code = await nextDocumentNumber(tx, actor.companyId, "CUSTOMER");
      const created = await tx.customer.create({
        data: {
          companyId: actor.companyId,
          code,
          name: input.name,
          legalName: input.legalName ?? null,
          customerType: input.customerType,
          contactName: input.contactName ?? null,
          phone: input.phone ?? null,
          email: input.email ?? null,
          address: input.address ?? null,
          city: input.city ?? null,
          country: input.country ?? null,
          taxNumber: input.taxNumber ?? null,
          registrationNumber: input.registrationNumber ?? null,
          licenseNumber: input.licenseNumber ?? null,
          licenseExpiresAt: input.licenseExpiresAt ? new Date(input.licenseExpiresAt) : null,
          creditLimit: input.creditLimit,
          paymentTermDays: input.paymentTermDays,
          discountPercent: input.discountPercent,
          currency: input.currency,
          allowCredit: input.allowCredit,
          salesRepId: salesRepId ?? null,
          notes: input.notes ?? null,
          status: input.status,
          createdById: actor.id,
        },
        select: customerSelect,
      });
      const shaped = shapeCustomer(created);
      await recordAudit(tx, auditor, {
        action: "CREATE",
        module: "customers",
        entityType: "customer",
        entityId: created.id,
        summary: `Client créé : ${labelOf(created)}`,
        after: { ...shaped, salesRep: undefined },
      });
      return shaped;
    });
  }

  async update(actor: RequestActor, id: string, input: UpdateCustomerInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await this.find(tx, actor, id);
      const salesRepId = input.salesRepId !== undefined ? await this.resolveSalesRep(tx, actor, input.salesRepId) : undefined;
      const set = <K extends keyof UpdateCustomerInput>(key: K) => (input[key] !== undefined ? { [key]: input[key] ?? null } : {});
      const after = await tx.customer.update({
        where: { id },
        data: {
          ...set("name"), ...set("legalName"), ...set("customerType"), ...set("contactName"), ...set("phone"), ...set("email"),
          ...set("address"), ...set("city"), ...set("country"), ...set("taxNumber"), ...set("registrationNumber"), ...set("licenseNumber"),
          ...(input.licenseExpiresAt !== undefined ? { licenseExpiresAt: input.licenseExpiresAt ? new Date(input.licenseExpiresAt) : null } : {}),
          ...set("creditLimit"), ...set("paymentTermDays"), ...set("discountPercent"), ...set("currency"), ...set("allowCredit"), ...set("notes"),
          ...(salesRepId !== undefined ? { salesRepId: salesRepId ?? null } : {}),
          updatedById: actor.id,
        },
        select: customerSelect,
      });
      const flat = (c: typeof before) => {
        const { salesRep: _rep, createdAt: _c, updatedAt: _u, ...rest } = shapeCustomer(c);
        return rest as Record<string, unknown>;
      };
      await recordAudit(tx, auditor, {
        action: "UPDATE",
        module: "customers",
        entityType: "customer",
        entityId: id,
        summary: `Client modifié : ${labelOf(after)}`,
        ...diffFields(flat(before), flat(after)),
      });
      return shapeCustomer(after);
    });
  }

  /**
   * Changement de statut. Bloquer un client exige un motif ; le débloquer
   * exige un motif et `customers.approve` — un blocage est une décision de
   * crédit, sa levée aussi.
   */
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
      if (before.status === "BLOCKED" && !hasPermission(actor.security, "customers.approve")) {
        throw new ForbiddenError("Le déblocage d'un client exige la permission d'approbation");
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
      return shapeCustomer(after);
    });
  }

  async remove(actor: RequestActor, id: string, auditor: AuditActor): Promise<void> {
    await transaction(async (tx) => {
      const customer = await this.find(tx, actor, id);
      await tx.customer.update({ where: { id }, data: { deletedAt: new Date(), status: "INACTIVE", updatedById: actor.id } });
      await recordAudit(tx, auditor, { action: "DELETE", module: "customers", entityType: "customer", entityId: id, summary: `Client archivé : ${labelOf(customer)}` });
    });
  }

  async balance(actor: RequestActor, id: string) {
    await this.find(prisma, actor, id);
    return computeCustomerBalance(prisma, id);
  }

  /**
   * Historique commercial et financier : commandes, factures, avoirs et
   * retours (module ventes). Les paiements arriveront avec le module finance ;
   * d'ici là la liste est vide.
   */
  async history(actor: RequestActor, id: string) {
    await this.find(prisma, actor, id);
    const dec = (v: { toString(): string }) => money.normalize(v.toString());
    const day = (v: Date) => v.toISOString().slice(0, 10);
    const [orders, invoices, creditNotes, returns] = await Promise.all([
      prisma.salesOrder.findMany({ where: { customerId: id }, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, number: true, status: true, orderDate: true, paymentMode: true, total: true, warehouse: { select: { name: true } } } }),
      prisma.invoice.findMany({ where: { customerId: id }, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, number: true, status: true, issueDate: true, dueDate: true, paymentMode: true, total: true, balance: true } }),
      prisma.creditNote.findMany({ where: { customerId: id }, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, number: true, status: true, issueDate: true, total: true, amountApplied: true, reason: true } }),
      prisma.salesReturn.findMany({ where: { customerId: id }, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, number: true, status: true, createdAt: true, totalValue: true, reason: true } }),
    ]);
    return {
      orders: orders.map((o) => ({ id: o.id, number: o.number, status: o.status, date: day(o.orderDate), paymentMode: o.paymentMode, total: dec(o.total), warehouseName: o.warehouse.name })),
      invoices: invoices.map((i) => ({ id: i.id, number: i.number, status: i.status, issueDate: day(i.issueDate), dueDate: day(i.dueDate), paymentMode: i.paymentMode, total: dec(i.total), balance: dec(i.balance) })),
      creditNotes: creditNotes.map((c) => ({ id: c.id, number: c.number, status: c.status, issueDate: day(c.issueDate), total: dec(c.total), amountApplied: dec(c.amountApplied), reason: c.reason })),
      returns: returns.map((r) => ({ id: r.id, number: r.number, status: r.status, date: day(r.createdAt), totalValue: dec(r.totalValue), reason: r.reason })),
      payments: [] as unknown[],
    };
  }

  // --- Export ---------------------------------------------------------------

  async export(actor: RequestActor, query: ExportCustomersQuery, auditor: AuditActor): Promise<{ fileName: string; contentType: string; body: Buffer }> {
    const rows = await prisma.customer.findMany({ where: this.listWhere(actor, query), select: customerSelect, orderBy: { name: "asc" }, take: 10_000 });
    const columns = [
      ["code", "Code"], ["name", "Nom"], ["legalName", "Raison sociale"], ["customerType", "Type"], ["contactName", "Contact"],
      ["phone", "Téléphone"], ["email", "Courriel"], ["address", "Adresse"], ["city", "Ville"], ["country", "Pays"],
      ["taxNumber", "NIF"], ["registrationNumber", "RCCM"], ["licenseNumber", "Autorisation"], ["licenseExpiresAt", "Expiration autorisation"],
      ["creditLimit", "Limite de crédit"], ["paymentTermDays", "Échéance (jours)"], ["discountPercent", "Remise (%)"], ["currency", "Devise"],
      ["allowCredit", "Vente à crédit"], ["salesRep", "Commercial"], ["status", "Statut"],
    ] as const;
    const records = rows.map(shapeCustomer).map((c) => ({
      ...c,
      allowCredit: c.allowCredit ? "Oui" : "Non",
      salesRep: c.salesRep?.fullName ?? "",
      paymentTermDays: String(c.paymentTermDays),
    }));
    const cell = (r: (typeof records)[number], key: (typeof columns)[number][0]): string => String(r[key] ?? "");

    const stamp = new Date().toISOString().slice(0, 10);
    let body: Buffer;
    let contentType: string;
    let fileName: string;
    if (query.format === "pdf") {
      // Le PDF se lit : les colonnes d'identification et de crédit, pas les 21 du tableur.
      const file = await exportTablePdf(actor, `clients-${stamp}`, {
        title: "Liste des clients",
        meta: query.q ? [`Recherche : ${query.q}`] : [],
        columns: [
          { header: "Code", width: 11 }, { header: "Nom", width: 24 }, { header: "Type", width: 12, type: "code" }, { header: "Contact", width: 15 },
          { header: "Téléphone", width: 12 }, { header: "Ville", width: 11 }, { header: "Limite de crédit", width: 12, type: "money" },
          { header: "Échéance (j)", width: 8, type: "number" }, { header: "Commercial", width: 14 }, { header: "Statut", width: 9, type: "code" },
        ],
        rows: records.map((r) => [r.code, r.name, r.customerType, r.contactName, r.phone, r.city, r.creditLimit, r.paymentTermDays, r.salesRep, r.status]),
      });
      body = file.buffer;
      contentType = file.contentType;
      fileName = file.fileName;
    } else if (query.format === "csv") {
      const escape = (v: string) => (/[";\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
      const lines = [columns.map(([, label]) => escape(label)).join(";"), ...records.map((r) => columns.map(([key]) => escape(cell(r, key))).join(";"))];
      body = Buffer.from(`﻿${lines.join("\r\n")}`, "utf8");
      contentType = "text/csv; charset=utf-8";
      fileName = `clients-${stamp}.csv`;
    } else {
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet("Clients");
      sheet.columns = columns.map(([key, header]) => ({ key, header, width: Math.max(12, header.length + 4) }));
      sheet.getRow(1).font = { bold: true };
      for (const r of records) sheet.addRow(Object.fromEntries(columns.map(([key]) => [key, cell(r, key)])));
      body = Buffer.from(await workbook.xlsx.writeBuffer());
      contentType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
      fileName = `clients-${stamp}.xlsx`;
    }
    await transaction((tx) =>
      recordAudit(tx, auditor, { action: "EXPORT", module: "customers", entityType: "customer", summary: `Export ${query.format.toUpperCase()} de ${rows.length} client(s)` }),
    );
    return { fileName, contentType, body };
  }

  // --- Contacts -------------------------------------------------------------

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
      await recordAudit(tx, auditor, {
        action: "CREATE", module: "customers", entityType: "customer_contact", entityId: contact.id,
        summary: `Contact ajouté à ${labelOf(customer)} : ${contact.name}`, after: contact,
      });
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
      await recordAudit(tx, auditor, {
        action: "UPDATE", module: "customers", entityType: "customer_contact", entityId: contactId,
        summary: `Contact modifié pour ${labelOf(customer)} : ${after.name}`, ...diffFields(before, after),
      });
      return after;
    });
  }

  async removeContact(actor: RequestActor, customerId: string, contactId: string, auditor: AuditActor): Promise<void> {
    await transaction(async (tx) => {
      const customer = await this.find(tx, actor, customerId);
      const contact = await tx.customerContact.findFirst({ where: { id: contactId, customerId }, select: contactSelect });
      if (!contact) throw new NotFoundError("Contact");
      await tx.customerContact.delete({ where: { id: contactId } });
      await recordAudit(tx, auditor, {
        action: "DELETE", module: "customers", entityType: "customer_contact", entityId: contactId,
        summary: `Contact supprimé de ${labelOf(customer)} : ${contact.name}`, before: contact,
      });
    });
  }

  // --- Adresses de livraison ------------------------------------------------

  async listAddresses(actor: RequestActor, customerId: string) {
    await this.find(prisma, actor, customerId);
    const rows = await prisma.customerAddress.findMany({ where: { customerId }, select: addressSelect, orderBy: [{ isDefault: "desc" }, { label: "asc" }] });
    return rows.map(shapeAddress);
  }

  /** Une seule adresse par défaut : en poser une retire le drapeau des autres ; la première est par défaut d'office. */
  async createAddress(actor: RequestActor, customerId: string, input: CreateCustomerAddressInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const customer = await this.find(tx, actor, customerId);
      const existing = await tx.customerAddress.count({ where: { customerId } });
      const isDefault = existing === 0 ? true : input.isDefault;
      if (isDefault) await tx.customerAddress.updateMany({ where: { customerId, isDefault: true }, data: { isDefault: false } });
      const address = await tx.customerAddress.create({
        data: {
          customerId, label: input.label, address: input.address, city: input.city ?? null, country: input.country ?? null,
          phone: input.phone ?? null, contactName: input.contactName ?? null, latitude: input.latitude ?? null, longitude: input.longitude ?? null, isDefault,
        },
        select: addressSelect,
      });
      const shaped = shapeAddress(address);
      await recordAudit(tx, auditor, {
        action: "CREATE", module: "customers", entityType: "customer_address", entityId: address.id,
        summary: `Adresse ajoutée à ${labelOf(customer)} : ${address.label}`, after: shaped,
      });
      return shaped;
    });
  }

  async updateAddress(actor: RequestActor, customerId: string, addressId: string, input: UpdateCustomerAddressInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const customer = await this.find(tx, actor, customerId);
      const before = await tx.customerAddress.findFirst({ where: { id: addressId, customerId }, select: addressSelect });
      if (!before) throw new NotFoundError("Adresse");
      if (input.isDefault) await tx.customerAddress.updateMany({ where: { customerId, isDefault: true, NOT: { id: addressId } }, data: { isDefault: false } });
      const after = await tx.customerAddress.update({
        where: { id: addressId },
        data: {
          ...(input.label !== undefined ? { label: input.label } : {}),
          ...(input.address !== undefined ? { address: input.address } : {}),
          ...(input.city !== undefined ? { city: input.city ?? null } : {}),
          ...(input.country !== undefined ? { country: input.country ?? null } : {}),
          ...(input.phone !== undefined ? { phone: input.phone ?? null } : {}),
          ...(input.contactName !== undefined ? { contactName: input.contactName ?? null } : {}),
          ...(input.latitude !== undefined ? { latitude: input.latitude ?? null } : {}),
          ...(input.longitude !== undefined ? { longitude: input.longitude ?? null } : {}),
          ...(input.isDefault !== undefined ? { isDefault: input.isDefault } : {}),
        },
        select: addressSelect,
      });
      const shaped = shapeAddress(after);
      await recordAudit(tx, auditor, {
        action: "UPDATE", module: "customers", entityType: "customer_address", entityId: addressId,
        summary: `Adresse modifiée pour ${labelOf(customer)} : ${after.label}`, ...diffFields(shapeAddress(before), shaped),
      });
      return shaped;
    });
  }

  async removeAddress(actor: RequestActor, customerId: string, addressId: string, auditor: AuditActor): Promise<void> {
    await transaction(async (tx) => {
      const customer = await this.find(tx, actor, customerId);
      const address = await tx.customerAddress.findFirst({ where: { id: addressId, customerId }, select: addressSelect });
      if (!address) throw new NotFoundError("Adresse");
      await tx.customerAddress.delete({ where: { id: addressId } });
      await recordAudit(tx, auditor, {
        action: "DELETE", module: "customers", entityType: "customer_address", entityId: addressId,
        summary: `Adresse supprimée de ${labelOf(customer)} : ${address.label}`, before: shapeAddress(address),
      });
    });
  }

  // --- Portail client -------------------------------------------------------

  async listPortalUsers(actor: RequestActor, customerId: string) {
    await this.find(prisma, actor, customerId);
    const users = await prisma.user.findMany({ where: { customerId, companyId: actor.companyId, deletedAt: null }, select: portalUserSelect, orderBy: { fullName: "asc" } });
    return users.map(shapePortalUser);
  }

  /**
   * Crée le compte du portail : un utilisateur au rôle CUSTOMER_USER, rattaché
   * au client, avec un mot de passe temporaire à changer à la première
   * connexion. Il n'hérite d'aucune permission interne — le rôle est semé
   * avec le strict nécessaire au portail.
   */
  async createPortalUser(actor: RequestActor, customerId: string, input: CreateCustomerPortalUserInput, auditor: AuditActor) {
    const passwordHash = await hashPassword(input.password);
    return transaction(async (tx) => {
      const customer = await this.find(tx, actor, customerId);
      const role = await tx.role.findFirst({ where: { companyId: actor.companyId, code: "CUSTOMER_USER" }, select: { id: true } });
      if (!role) throw new BusinessRuleError("Le rôle « Utilisateur Client » n'existe pas dans cette société", "BUSINESS_RULE", { messageKey: "customers.errors.portalRoleMissing" });
      const user = await tx.user.create({
        data: {
          companyId: actor.companyId,
          customerId,
          fullName: input.fullName,
          email: input.email,
          phone: input.phone ?? null,
          passwordHash,
          language: input.language,
          status: "ACTIVE",
          mustChangePassword: true,
          createdById: actor.id,
          roles: { create: { roleId: role.id, assignedById: actor.id } },
        },
        select: portalUserSelect,
      });
      const shaped = shapePortalUser(user);
      await recordAudit(tx, auditor, {
        action: "CREATE", module: "customers", entityType: "user", entityId: user.id,
        summary: `Compte portail créé pour ${labelOf(customer)} : ${user.fullName} <${user.email}>`,
        after: { fullName: user.fullName, email: user.email, customerId, roles: ["CUSTOMER_USER"] },
      });
      return shaped;
    });
  }
}
