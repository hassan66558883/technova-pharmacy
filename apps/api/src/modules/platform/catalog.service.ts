import { Injectable } from "@nestjs/common";
import type { CreatePlanInput, UpdateFeatureInput, UpdatePlanInput } from "@technova/shared";
import { diffFields, recordAudit, type AuditActor } from "../../core/audit.js";
import { prisma, transaction, type DbClient } from "../../core/db.js";
import { BusinessRuleError, NotFoundError, ValidationError } from "../../core/errors.js";
import { invalidateEntitlements } from "../../core/license.js";
import type { Prisma } from "../../generated/prisma/client.js";

/**
 * Le catalogue commercial de TECHNOVA : fonctionnalités et plans. Les prix et
 * les limites sont des données que TECHNOTCHAD modifie ici ; aucun n'est écrit
 * dans le code. Modifier un plan touche toutes les pharmacies qui y sont — le
 * cache des droits est vidé.
 */

const planSelect = {
  id: true, code: true, name: true, description: true, currency: true, priceMonthly: true, priceQuarterly: true, priceAnnual: true,
  trialDays: true, maxUsers: true, maxBranches: true, maxWarehouses: true, maxProducts: true, isPublic: true, sortOrder: true, status: true,
  createdAt: true, updatedAt: true,
  features: { select: { feature: { select: { id: true, code: true, name: true } } } },
  _count: { select: { licenses: true } },
} satisfies Prisma.PlanSelect;

type PlanRow = Prisma.PlanGetPayload<{ select: typeof planSelect }>;

const price = (value: Prisma.Decimal | null) => (value === null ? null : value.toFixed(2));

function shapePlan(row: PlanRow) {
  const { features, _count, ...rest } = row;
  return {
    ...rest,
    priceMonthly: price(row.priceMonthly),
    priceQuarterly: price(row.priceQuarterly),
    priceAnnual: price(row.priceAnnual),
    featureCodes: features.map((f) => f.feature.code).sort(),
    tenantCount: _count.licenses,
  };
}

@Injectable()
export class PlatformCatalogService {
  // --- Fonctionnalités ------------------------------------------------------

  async features() {
    const rows = await prisma.feature.findMany({ orderBy: [{ category: "asc" }, { sortOrder: "asc" }, { code: "asc" }], include: { plans: { select: { plan: { select: { code: true } } } } } });
    return rows.map(({ plans, ...f }) => ({ ...f, planCodes: plans.map((p) => p.plan.code).sort() }));
  }

  async updateFeature(id: string, input: UpdateFeatureInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await tx.feature.findUnique({ where: { id } });
      if (!before) throw new NotFoundError("Fonctionnalité");
      const after = await tx.feature.update({ where: { id }, data: input });
      invalidateEntitlements();
      await recordAudit(tx, auditor, { action: "CONFIG_CHANGE", module: "platform", entityType: "feature", entityId: id, summary: `Fonctionnalité ${after.code} modifiée`, ...diffFields(before as unknown as Record<string, unknown>, after as unknown as Record<string, unknown>) });
      return after;
    });
  }

  // --- Plans ----------------------------------------------------------------

  async plans() {
    const rows = await prisma.plan.findMany({ select: planSelect, orderBy: [{ sortOrder: "asc" }, { code: "asc" }] });
    return rows.map(shapePlan);
  }

  async plan(id: string) {
    const row = await prisma.plan.findUnique({ where: { id }, select: planSelect });
    if (!row) throw new NotFoundError("Plan");
    return shapePlan(row);
  }

  private async featureIds(db: DbClient, codes: string[]): Promise<string[]> {
    const unique = [...new Set(codes)];
    const rows = await db.feature.findMany({ where: { code: { in: unique } }, select: { id: true, code: true } });
    if (rows.length !== unique.length) {
      const known = new Set(rows.map((r) => r.code));
      throw new ValidationError("Fonctionnalités inconnues", unique.filter((c) => !known.has(c)).map((c) => ({ path: "body.featureCodes", message: `Inconnue : ${c}` })));
    }
    return rows.map((r) => r.id);
  }

  async createPlan(input: CreatePlanInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      if (await tx.plan.findUnique({ where: { code: input.code }, select: { id: true } })) {
        throw new BusinessRuleError(`Le code ${input.code} est déjà pris`, "DUPLICATE", { messageKey: "errors.duplicate" });
      }
      const ids = await this.featureIds(tx, input.featureCodes);
      const { featureCodes, ...data } = input;
      const created = await tx.plan.create({ data: { ...data, features: { create: ids.map((featureId) => ({ featureId })) } }, select: planSelect });
      await recordAudit(tx, auditor, { action: "CREATE", module: "platform", entityType: "plan", entityId: created.id, summary: `Plan créé : ${created.name} (${created.code})`, after: { ...data, featureCodes } });
      return shapePlan(created);
    });
  }

  async updatePlan(id: string, input: UpdatePlanInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await tx.plan.findUnique({ where: { id }, select: planSelect });
      if (!before) throw new NotFoundError("Plan");
      const { featureCodes, ...data } = input;
      const ids = featureCodes ? await this.featureIds(tx, featureCodes) : null;
      // Un plan passé INACTIVE n'est plus proposé ; ses abonnés actuels le gardent.
      const after = await tx.plan.update({
        where: { id },
        data: { ...data, ...(ids ? { features: { deleteMany: {}, create: ids.map((featureId) => ({ featureId })) } } : {}) },
        select: planSelect,
      });
      invalidateEntitlements();
      const flat = (p: PlanRow) => {
        const { createdAt: _c, updatedAt: _u, tenantCount: _n, ...rest } = shapePlan(p);
        return rest as Record<string, unknown>;
      };
      await recordAudit(tx, auditor, { action: "CONFIG_CHANGE", module: "platform", entityType: "plan", entityId: id, summary: `Plan modifié : ${after.name} (${after.code}) — ${before._count.licenses} pharmacie(s) concernée(s)`, ...diffFields(flat(before), flat(after)) });
      return shapePlan(after);
    });
  }
}
