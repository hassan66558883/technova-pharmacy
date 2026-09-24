import { Injectable } from "@nestjs/common";
import { quantity, type CreatePrescriptionInput, type ListPrescriptionsQuery, type PrescriptionItemInput, type UpdatePrescriptionInput } from "@technova/shared";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import { assertBranchAccess, branchWhere } from "../../core/branches.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient, type TxClient } from "../../core/db.js";
import { BusinessRuleError, NotFoundError, ValidationError } from "../../core/errors.js";
import { nextDocumentNumber } from "../../core/numbering.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { dayOffset, isoDate } from "../stock/fefo.js";

/**
 * Ordonnances (§14) : le patient, le prescripteur, les lignes prescrites. La
 * délivrance se fait au comptoir, ligne par ligne, dans la quantité restante ;
 * la base refuse de délivrer plus que prescrit. Une ordonnance dont une ligne a
 * été délivrée ne se modifie plus : elle se lit, elle se clôt, elle s'annule.
 */

const prescriptionSelect = {
  id: true, number: true, status: true, patientName: true, patientPhone: true, patientBirthDate: true, doctorName: true, doctorLicenseNumber: true, doctorPhone: true, facility: true,
  prescribedAt: true, validUntil: true, notes: true, branchId: true, createdAt: true, updatedAt: true,
  branch: { select: { id: true, code: true, name: true } },
  customer: { select: { id: true, code: true, name: true, phone: true, allergies: true } },
  items: {
    select: {
      id: true, productId: true, medicationName: true, dosage: true, frequency: true, durationDays: true, quantityPrescribed: true, quantityDispensed: true, instructions: true,
      product: { select: { code: true, name: true, salePrice: true, requiresPrescription: true, status: true } },
    },
    orderBy: { id: "asc" },
  },
  sales: { select: { id: true, number: true, soldAt: true, status: true, total: true }, orderBy: { soldAt: "desc" } },
} satisfies Prisma.PrescriptionSelect;

type PrescriptionRow = Prisma.PrescriptionGetPayload<{ select: typeof prescriptionSelect }>;

const q = (v: Prisma.Decimal | string) => quantity.normalize(String(v));

function shape(row: PrescriptionRow) {
  const today = dayOffset(0);
  const expired = Boolean(row.validUntil && row.validUntil < today);
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    expired,
    dispensable: (row.status === "OPEN" || row.status === "PARTIALLY_DISPENSED") && !expired,
    branch: row.branch,
    customer: row.customer,
    patientName: row.patientName,
    patientPhone: row.patientPhone,
    patientBirthDate: row.patientBirthDate ? isoDate(row.patientBirthDate) : null,
    doctorName: row.doctorName,
    doctorLicenseNumber: row.doctorLicenseNumber,
    doctorPhone: row.doctorPhone,
    facility: row.facility,
    prescribedAt: isoDate(row.prescribedAt),
    validUntil: row.validUntil ? isoDate(row.validUntil) : null,
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
    items: row.items.map((i) => ({
      id: i.id,
      productId: i.productId,
      productCode: i.product?.code ?? null,
      productName: i.product?.name ?? null,
      salePrice: i.product ? String(i.product.salePrice) : null,
      medicationName: i.medicationName,
      dosage: i.dosage,
      frequency: i.frequency,
      durationDays: i.durationDays,
      quantityPrescribed: q(i.quantityPrescribed),
      quantityDispensed: q(i.quantityDispensed),
      quantityRemaining: quantity.subtract(q(i.quantityPrescribed), q(i.quantityDispensed)),
      instructions: i.instructions,
    })),
    sales: row.sales.map((s) => ({ id: s.id, number: s.number, soldAt: s.soldAt.toISOString(), status: s.status, total: String(s.total) })),
  };
}

export type PrescriptionView = ReturnType<typeof shape>;

const dateOnly = (value: string) => new Date(`${value}T00:00:00.000Z`);

@Injectable()
export class PrescriptionsService {
  private assertFeature(actor: RequestActor) {
    if (!actor.features.includes("PRESCRIPTIONS")) {
      throw new BusinessRuleError("Les ordonnances ne sont pas incluses dans votre abonnement", "FEATURE_NOT_IN_PLAN", { messageKey: "errors.featureNotInPlan", messageParams: { feature: "PRESCRIPTIONS" } });
    }
  }

  async list(actor: RequestActor, query: ListPrescriptionsQuery) {
    const today = dayOffset(0);
    const where: Prisma.PrescriptionWhereInput = {
      tenantId: actor.tenantId,
      ...branchWhere(actor, query.branchId),
      ...(query.customerId ? { customerId: query.customerId } : {}),
      ...(query.dispensable
        ? { status: { in: ["OPEN", "PARTIALLY_DISPENSED"] }, OR: [{ validUntil: null }, { validUntil: { gte: today } }] }
        : query.status
          ? { status: query.status }
          : {}),
      ...(query.from || query.to ? { prescribedAt: { ...(query.from ? { gte: dateOnly(query.from) } : {}), ...(query.to ? { lte: dateOnly(query.to) } : {}) } } : {}),
      ...(query.q
        ? {
            AND: [
              {
                OR: [
                  { number: { contains: query.q, mode: "insensitive" } },
                  { patientName: { contains: query.q, mode: "insensitive" } },
                  { patientPhone: { contains: query.q } },
                  { doctorName: { contains: query.q, mode: "insensitive" } },
                  { customer: { name: { contains: query.q, mode: "insensitive" } } },
                ],
              },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.prescription.findMany({ where, select: prescriptionSelect, orderBy: { createdAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.prescription.count({ where }),
    ]);
    return { data: rows.map(shape), total };
  }

  private async load(db: DbClient, actor: RequestActor, id: string) {
    const row = await db.prescription.findFirst({ where: { id, tenantId: actor.tenantId }, select: prescriptionSelect });
    if (!row) throw new NotFoundError("Ordonnance");
    assertBranchAccess(actor, row.branchId);
    return row;
  }

  async get(actor: RequestActor, id: string) {
    return shape(await this.load(prisma, actor, id));
  }

  /** Les lignes telles qu'elles s'écrivent : produit vérifié, libellé repris du catalogue s'il manque. */
  private async itemsData(tx: TxClient, tenantId: string, items: PrescriptionItemInput[]) {
    const productIds = [...new Set(items.map((i) => i.productId).filter((id): id is string => Boolean(id)))];
    const products = productIds.length ? await tx.product.findMany({ where: { id: { in: productIds }, tenantId, deletedAt: null }, select: { id: true, name: true } }) : [];
    return items.map((item, index) => {
      const product = item.productId ? products.find((p) => p.id === item.productId) : null;
      if (item.productId && !product) throw new ValidationError("Produit introuvable", [{ path: `body.items.${index}.productId`, message: "Produit introuvable" }]);
      return {
        tenantId,
        productId: product?.id ?? null,
        medicationName: item.medicationName ?? product!.name,
        dosage: item.dosage ?? null,
        frequency: item.frequency ?? null,
        durationDays: item.durationDays ?? null,
        quantityPrescribed: quantity.normalize(item.quantityPrescribed),
        instructions: item.instructions ?? null,
      };
    });
  }

  private async patientOf(tx: TxClient, tenantId: string, input: { customerId?: string | null; patientName?: string; patientPhone?: string | null }) {
    if (!input.customerId) return { customerId: null, patientName: input.patientName!, patientPhone: input.patientPhone ?? null };
    const customer = await tx.customer.findFirst({ where: { id: input.customerId, tenantId, deletedAt: null }, select: { id: true, name: true, phone: true } });
    if (!customer) throw new NotFoundError("Client");
    return { customerId: customer.id, patientName: input.patientName ?? customer.name, patientPhone: input.patientPhone ?? customer.phone ?? null };
  }

  async create(actor: RequestActor, input: CreatePrescriptionInput, auditor: AuditActor) {
    this.assertFeature(actor);
    const branchId = input.branchId ?? actor.branchId;
    if (!branchId) throw new ValidationError("Choisissez l'agence de l'ordonnance", [{ path: "body.branchId", message: "Agence requise" }]);
    assertBranchAccess(actor, branchId);
    return transaction(async (tx) => {
      const patient = await this.patientOf(tx, actor.tenantId, input);
      const items = await this.itemsData(tx, actor.tenantId, input.items);
      const number = await nextDocumentNumber(tx, actor.tenantId, "PRESCRIPTION");
      const created = await tx.prescription.create({
        data: {
          tenantId: actor.tenantId,
          branchId,
          ...patient,
          number,
          patientBirthDate: input.patientBirthDate ? dateOnly(input.patientBirthDate) : null,
          doctorName: input.doctorName,
          doctorLicenseNumber: input.doctorLicenseNumber ?? null,
          doctorPhone: input.doctorPhone ?? null,
          facility: input.facility ?? null,
          prescribedAt: dateOnly(input.prescribedAt),
          validUntil: input.validUntil ? dateOnly(input.validUntil) : null,
          notes: input.notes ?? null,
          recordedById: actor.id,
          items: { create: items },
        },
        select: { id: true },
      });
      await recordAudit(tx, auditor, {
        action: "CREATE", module: "prescriptions", entityType: "prescription", entityId: created.id,
        summary: `Ordonnance ${number} enregistrée (${patient.patientName}, Dr ${input.doctorName})`,
        after: { lines: items.length, customerId: patient.customerId },
      });
      return shape(await this.load(tx, actor, created.id));
    });
  }

  async update(actor: RequestActor, id: string, input: UpdatePrescriptionInput, auditor: AuditActor) {
    this.assertFeature(actor);
    return transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM prescriptions WHERE id = ${id}::uuid FOR UPDATE`;
      const before = await this.load(tx, actor, id);
      if (before.status !== "OPEN" || before.items.some((i) => quantity.isPositive(q(i.quantityDispensed)))) {
        throw new BusinessRuleError(`L'ordonnance ${before.number} a déjà été délivrée : elle ne se modifie plus`, "IMMUTABLE_RECORD", { messageKey: "errors.prescriptionLocked", messageParams: { prescription: before.number } });
      }
      const patient = await this.patientOf(tx, actor.tenantId, input);
      const items = await this.itemsData(tx, actor.tenantId, input.items);
      await tx.prescriptionItem.deleteMany({ where: { prescriptionId: id } });
      await tx.prescription.update({
        where: { id },
        data: {
          ...patient,
          patientBirthDate: input.patientBirthDate ? dateOnly(input.patientBirthDate) : null,
          doctorName: input.doctorName,
          doctorLicenseNumber: input.doctorLicenseNumber ?? null,
          doctorPhone: input.doctorPhone ?? null,
          facility: input.facility ?? null,
          prescribedAt: dateOnly(input.prescribedAt),
          validUntil: input.validUntil ? dateOnly(input.validUntil) : null,
          notes: input.notes ?? null,
          items: { create: items },
        },
      });
      await recordAudit(tx, auditor, {
        action: "UPDATE", module: "prescriptions", entityType: "prescription", entityId: id, summary: `Ordonnance ${before.number} modifiée`,
        before: { doctorName: before.doctorName, patientName: before.patientName, lines: before.items.length },
        after: { doctorName: input.doctorName, patientName: patient.patientName, lines: items.length },
      });
      return shape(await this.load(tx, actor, id));
    });
  }

  /** Annule ce qui n'a pas été délivré. Les délivrances déjà faites restent attachées à leurs ventes. */
  async cancel(actor: RequestActor, id: string, reason: string, auditor: AuditActor) {
    this.assertFeature(actor);
    return transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM prescriptions WHERE id = ${id}::uuid FOR UPDATE`;
      const before = await this.load(tx, actor, id);
      if (before.status === "CANCELLED" || before.status === "DISPENSED") {
        throw new BusinessRuleError(`L'ordonnance ${before.number} est ${before.status === "CANCELLED" ? "déjà annulée" : "entièrement délivrée"}`, "BUSINESS_RULE", {
          messageKey: "errors.prescriptionNotCancellable",
          messageParams: { prescription: before.number },
        });
      }
      const stamp = `[${new Date().toISOString().slice(0, 10)}] Annulée : ${reason}`;
      await tx.prescription.update({ where: { id }, data: { status: "CANCELLED", notes: before.notes ? `${before.notes}\n${stamp}` : stamp } });
      await recordAudit(tx, auditor, { action: "CANCEL", module: "prescriptions", entityType: "prescription", entityId: id, summary: `Ordonnance ${before.number} annulée : ${reason}`, before: { status: before.status }, after: { status: "CANCELLED", reason } });
      return shape(await this.load(tx, actor, id));
    });
  }
}
