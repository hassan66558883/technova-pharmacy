import { Injectable } from "@nestjs/common";
import type { CreateBranchInput, UpdateBranchInput, UpdateCompanyInput } from "@medpharma/shared";
import { diffFields, recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction } from "../../core/db.js";
import { BusinessRuleError, NotFoundError } from "../../core/errors.js";

const companySelect = {
  id: true, name: true, legalName: true, slug: true, code: true, currency: true, timezone: true, logoUrl: true,
  address: true, city: true, country: true, phone: true, email: true, website: true, taxNumber: true,
  registrationNumber: true, licenseNumber: true, createdAt: true, updatedAt: true,
} as const;

const branchSelect = {
  id: true, code: true, name: true, address: true, city: true, phone: true, email: true, isMain: true, status: true, createdAt: true, updatedAt: true,
} as const;

@Injectable()
export class CompanyService {
  async get(actor: RequestActor) {
    const company = await prisma.company.findUnique({ where: { id: actor.companyId }, select: companySelect });
    if (!company) throw new NotFoundError("Société");
    return company;
  }

  async update(actor: RequestActor, input: UpdateCompanyInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await tx.company.findUniqueOrThrow({ where: { id: actor.companyId }, select: companySelect });
      const after = await tx.company.update({ where: { id: actor.companyId }, data: input, select: companySelect });
      await recordAudit(tx, auditor, {
        action: "UPDATE",
        module: "company",
        entityType: "company",
        entityId: actor.companyId,
        summary: "Profil de la société modifié",
        ...diffFields(before as Record<string, unknown>, after as Record<string, unknown>),
      });
      return after;
    });
  }

  async setLogo(actor: RequestActor, logoUrl: string | null, auditor: AuditActor) {
    return transaction(async (tx) => {
      const after = await tx.company.update({ where: { id: actor.companyId }, data: { logoUrl }, select: companySelect });
      await recordAudit(tx, auditor, { action: "UPDATE", module: "company", entityType: "company", entityId: actor.companyId, summary: logoUrl ? "Logo mis à jour" : "Logo retiré" });
      return after;
    });
  }

  async listBranches(actor: RequestActor, status?: string) {
    return prisma.branch.findMany({
      where: { companyId: actor.companyId, deletedAt: null, ...(status ? { status } : {}) },
      select: branchSelect,
      orderBy: [{ isMain: "desc" }, { name: "asc" }],
    });
  }

  async createBranch(actor: RequestActor, input: CreateBranchInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      if (input.isMain) await tx.branch.updateMany({ where: { companyId: actor.companyId, isMain: true }, data: { isMain: false } });
      const branch = await tx.branch.create({ data: { companyId: actor.companyId, ...input }, select: branchSelect });
      await recordAudit(tx, auditor, { action: "CREATE", module: "company", entityType: "branch", entityId: branch.id, summary: `Agence créée : ${branch.name} (${branch.code})`, after: branch });
      return branch;
    });
  }

  async updateBranch(actor: RequestActor, id: string, input: UpdateBranchInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await tx.branch.findFirst({ where: { id, companyId: actor.companyId, deletedAt: null }, select: branchSelect });
      if (!before) throw new NotFoundError("Agence");
      if (input.isMain) await tx.branch.updateMany({ where: { companyId: actor.companyId, isMain: true, NOT: { id } }, data: { isMain: false } });
      if (input.status === "INACTIVE" && before.isMain) {
        throw new BusinessRuleError("L'agence principale ne peut pas être désactivée", "BUSINESS_RULE", { messageKey: "errors.mainBranchRequired" });
      }
      const after = await tx.branch.update({ where: { id }, data: input, select: branchSelect });
      await recordAudit(tx, auditor, { action: "UPDATE", module: "company", entityType: "branch", entityId: id, summary: `Agence modifiée : ${after.name}`, ...diffFields(before, after) });
      return after;
    });
  }
}
