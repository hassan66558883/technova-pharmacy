import { Injectable } from "@nestjs/common";
import { DEFAULT_WAREHOUSE_ZONES, type CreateBranchInput, type UpdateBranchInput, type UpdateCompanyInput } from "@technova/shared";
import { diffFields, recordAudit, type AuditActor } from "../../core/audit.js";
import { assertBranchAccess } from "../../core/branches.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient } from "../../core/db.js";
import { BusinessRuleError, NotFoundError } from "../../core/errors.js";
import { assertWithinLimit } from "../../core/license.js";
import type { Prisma } from "../../generated/prisma/client.js";

const companySelect = {
  id: true, name: true, legalName: true, slug: true, status: true, currency: true, timezone: true, locale: true, logoUrl: true,
  address: true, city: true, country: true, phone: true, email: true, website: true, taxNumber: true,
  registrationNumber: true, licenseNumber: true, receiptHeader: true, receiptFooter: true, invoiceHeader: true, invoiceFooter: true,
  onboardedAt: true, createdAt: true, updatedAt: true,
} as const;

const branchSelect = {
  id: true, code: true, name: true, address: true, city: true, phone: true, email: true, businessHours: true,
  isMain: true, status: true, createdAt: true, updatedAt: true,
  _count: { select: { warehouses: { where: { deletedAt: null } }, users: { where: { deletedAt: null } }, cashRegisters: true } },
} as const;

type BranchRow = Prisma.BranchGetPayload<{ select: typeof branchSelect }>;

function flattenBranch({ _count, ...branch }: BranchRow) {
  return { ...branch, warehouseCount: _count.warehouses, userCount: _count.users, registerCount: _count.cashRegisters };
}

/** Fiche de la pharmacie (son identité sur les tickets et factures) et ses agences. */
@Injectable()
export class CompanyService {
  async get(actor: RequestActor) {
    const company = await prisma.tenant.findUnique({ where: { id: actor.tenantId }, select: companySelect });
    if (!company) throw new NotFoundError("Pharmacie");
    return company;
  }

  async update(actor: RequestActor, input: UpdateCompanyInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await tx.tenant.findUniqueOrThrow({ where: { id: actor.tenantId }, select: companySelect });
      const after = await tx.tenant.update({ where: { id: actor.tenantId }, data: input, select: companySelect });
      await recordAudit(tx, auditor, {
        action: "UPDATE",
        module: "company",
        entityType: "tenant",
        entityId: actor.tenantId,
        summary: "Fiche de la pharmacie modifiée",
        ...diffFields(before as Record<string, unknown>, after as Record<string, unknown>),
      });
      return after;
    });
  }

  async setLogo(actor: RequestActor, logoUrl: string | null, auditor: AuditActor) {
    return transaction(async (tx) => {
      const after = await tx.tenant.update({ where: { id: actor.tenantId }, data: { logoUrl }, select: companySelect });
      await recordAudit(tx, auditor, { action: "UPDATE", module: "company", entityType: "tenant", entityId: actor.tenantId, summary: logoUrl ? "Logo mis à jour" : "Logo retiré" });
      return after;
    });
  }

  /** Les agences visibles par l'utilisateur (toutes pour un accès pharmacie entière). */
  async listBranches(actor: RequestActor, status?: string) {
    const rows = await prisma.branch.findMany({
      where: {
        tenantId: actor.tenantId,
        deletedAt: null,
        ...(status ? { status } : {}),
        ...(actor.branchIds === null ? {} : { id: { in: actor.branchIds } }),
      },
      select: branchSelect,
      orderBy: [{ isMain: "desc" }, { name: "asc" }],
    });
    return rows.map(flattenBranch);
  }

  async getBranch(actor: RequestActor, id: string) {
    assertBranchAccess(actor, id);
    return this.loadBranch(prisma, actor.tenantId, id);
  }

  private async loadBranch(db: DbClient, tenantId: string, id: string) {
    const branch = await db.branch.findFirst({ where: { id, tenantId, deletedAt: null }, select: branchSelect });
    if (!branch) throw new NotFoundError("Agence");
    return flattenBranch(branch);
  }

  /**
   * Crée une agence. Au-delà de la première, il faut la fonctionnalité
   * multi-agences et une place dans la limite de la licence. Chaque agence reçoit
   * son entrepôt principal, son tiroir-caisse et sa caisse : elle peut vendre dès
   * sa création.
   */
  async createBranch(actor: RequestActor, input: CreateBranchInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const existing = await tx.branch.count({ where: { tenantId: actor.tenantId, deletedAt: null } });
      if (existing >= 1 && !actor.features.includes("MULTI_BRANCH")) {
        throw new BusinessRuleError("Votre abonnement ne comprend qu'une seule agence", "FEATURE_NOT_IN_PLAN", {
          messageKey: "errors.featureNotInPlan",
          messageParams: { feature: "MULTI_BRANCH" },
        });
      }
      await assertWithinLimit(tx, actor.tenantId, "branches");
      const isMain = input.isMain || existing === 0;
      if (isMain) await tx.branch.updateMany({ where: { tenantId: actor.tenantId, isMain: true }, data: { isMain: false } });
      const { businessHours, ...rest } = input;
      const branch = await tx.branch.create({
        data: { tenantId: actor.tenantId, ...rest, isMain, ...(businessHours ? { businessHours: businessHours as Prisma.InputJsonValue } : {}) },
        select: { id: true, code: true, name: true },
      });
      await provisionBranch(tx, actor.tenantId, branch);
      await recordAudit(tx, auditor, {
        action: "CREATE",
        module: "branches",
        entityType: "branch",
        entityId: branch.id,
        summary: `Agence créée : ${branch.name} (${branch.code}), avec son dépôt et sa caisse`,
        after: input,
      });
      return this.loadBranch(tx, actor.tenantId, branch.id);
    });
  }

  async updateBranch(actor: RequestActor, id: string, input: UpdateBranchInput, auditor: AuditActor) {
    assertBranchAccess(actor, id);
    return transaction(async (tx) => {
      const before = await this.loadBranch(tx, actor.tenantId, id);
      if (input.status === "INACTIVE" && before.isMain) {
        throw new BusinessRuleError("L'agence principale ne peut pas être désactivée", "BUSINESS_RULE", { messageKey: "errors.mainBranchRequired" });
      }
      if (input.isMain === false && before.isMain) {
        throw new BusinessRuleError("Désignez une autre agence principale plutôt que de retirer celle-ci", "BUSINESS_RULE", { messageKey: "errors.mainBranchRequired" });
      }
      if (input.isMain) await tx.branch.updateMany({ where: { tenantId: actor.tenantId, isMain: true, NOT: { id } }, data: { isMain: false } });
      const { businessHours, ...rest } = input;
      await tx.branch.update({
        where: { id },
        data: {
          ...rest,
          ...(businessHours !== undefined ? { businessHours: businessHours === null ? ({} as Prisma.InputJsonValue) : (businessHours as Prisma.InputJsonValue) } : {}),
        },
      });
      const after = await this.loadBranch(tx, actor.tenantId, id);
      await recordAudit(tx, auditor, {
        action: "UPDATE",
        module: "branches",
        entityType: "branch",
        entityId: id,
        summary: `Agence modifiée : ${after.name}`,
        ...diffFields(before as Record<string, unknown>, after as Record<string, unknown>),
      });
      return after;
    });
  }
}

/**
 * Ce qu'une agence reçoit à sa création : un entrepôt principal, un tiroir-caisse
 * et une caisse. Partagé avec l'assistant d'ouverture.
 */
export async function provisionBranch(
  tx: DbClient,
  tenantId: string,
  branch: { id: string; code: string; name: string },
  options: { checkLimits?: boolean } = {},
): Promise<{ warehouseId: string; cashAccountId: string; registerId: string }> {
  // Le premier entrepôt d'une pharmacie qu'on provisionne n'a pas encore de licence à consulter.
  if (options.checkLimits !== false) await assertWithinLimit(tx, tenantId, "warehouses");
  const warehouse = await tx.warehouse.create({
    data: {
      tenantId, branchId: branch.id, code: `${branch.code}-DEP`, name: `Dépôt ${branch.name}`, isMain: true,
      zones: { create: DEFAULT_WAREHOUSE_ZONES.map((zone) => ({ tenantId, code: zone.code, name: zone.name, zoneType: zone.zoneType, tempMin: zone.tempMin ?? null, tempMax: zone.tempMax ?? null })) },
    },
    select: { id: true },
  });
  const cash = await tx.cashAccount.create({
    data: { tenantId, branchId: branch.id, code: `${branch.code}-CAISSE`, name: `Tiroir-caisse ${branch.name}` },
    select: { id: true },
  });
  const register = await tx.cashRegister.create({
    data: { tenantId, branchId: branch.id, warehouseId: warehouse.id, cashAccountId: cash.id, code: `${branch.code}-C1`, name: "Caisse 1" },
    select: { id: true },
  });
  return { warehouseId: warehouse.id, cashAccountId: cash.id, registerId: register.id };
}
