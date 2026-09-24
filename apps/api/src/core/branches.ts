import type { RequestActor } from "./context.js";
import type { DbClient } from "./db.js";
import { ForbiddenError, NotFoundError } from "./errors.js";

/**
 * Accès par agence, à l'intérieur d'une pharmacie.
 *
 * La RLS isole les pharmacies entre elles ; ces fonctions isolent les agences
 * d'une même pharmacie. Un utilisateur « toutes agences » (administrateur,
 * direction) voit la vue consolidée ; les autres ne voient que leurs agences.
 */

export function canAccessBranch(actor: RequestActor, branchId: string | null | undefined): boolean {
  if (!branchId) return actor.branchIds === null;
  return actor.branchIds === null || actor.branchIds.includes(branchId);
}

export function assertBranchAccess(actor: RequestActor, branchId: string | null | undefined): void {
  if (branchId && !canAccessBranch(actor, branchId)) {
    throw new ForbiddenError("Vous n'avez pas accès à cette agence");
  }
}

/**
 * Le filtre Prisma sur `branchId` d'une liste : l'agence demandée (si elle est
 * permise), sinon toutes les agences accessibles.
 */
export function branchWhere(actor: RequestActor, requested?: string | null): { branchId?: string | { in: string[] } } {
  if (requested) {
    assertBranchAccess(actor, requested);
    return { branchId: requested };
  }
  return actor.branchIds === null ? {} : { branchId: { in: actor.branchIds } };
}

/** Le même filtre pour une table rattachée à un entrepôt (stock, achats…). */
export function warehouseBranchWhere(actor: RequestActor, requestedBranch?: string | null): { warehouse?: { branchId: string | { in: string[] } } } {
  const where = branchWhere(actor, requestedBranch);
  return where.branchId ? { warehouse: { branchId: where.branchId } } : {};
}

/** Charge un entrepôt et vérifie que l'utilisateur a accès à son agence. */
export async function assertWarehouseAccess(db: DbClient, actor: RequestActor, warehouseId: string): Promise<{ id: string; branchId: string }> {
  const warehouse = await db.warehouse.findFirst({ where: { id: warehouseId, tenantId: actor.tenantId, deletedAt: null }, select: { id: true, branchId: true } });
  if (!warehouse) throw new NotFoundError("Entrepôt");
  assertBranchAccess(actor, warehouse.branchId);
  return warehouse;
}
