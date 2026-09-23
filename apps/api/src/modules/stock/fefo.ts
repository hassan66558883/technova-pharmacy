import { money, quantity } from "@medpharma/shared";

/**
 * FEFO — First Expired, First Out (§11). Logique pure, sans base : reçoit les
 * lignes de stock candidates et rend l'allocation lot par lot.
 *
 * Le service ne lui passe que des lignes vendables : lot RELEASED, expiration
 * au-delà de la durée de vie minimale. Ici on ne fait que trier et découper.
 */

export interface FefoCandidate {
  batchId: string | null;
  batchNumber: string | null;
  /** AAAA-MM-JJ ; null pour une ligne sans lot (produit non loté). */
  expiresAt: string | null;
  receivedAt: string | null;
  quantityOnHand: string;
  quantityReserved: string;
  unitCost: string;
  locationId: string | null;
}

export interface FefoAllocation {
  batchId: string | null;
  batchNumber: string | null;
  expiresAt: string | null;
  quantity: string;
  unitCost: string;
  locationId: string | null;
}

export interface FefoResult {
  allocations: FefoAllocation[];
  /** Quantité qu'aucun lot n'a pu couvrir ("0.000" quand tout est servi). */
  shortfall: string;
}

/** Les lots qui expirent en premier d'abord ; à date égale, le plus ancien reçu ; les lignes sans lot en dernier. */
export function sortFefo<T extends FefoCandidate>(candidates: T[]): T[] {
  return [...candidates].sort((a, b) => {
    if (a.expiresAt === null && b.expiresAt !== null) return 1;
    if (a.expiresAt !== null && b.expiresAt === null) return -1;
    if (a.expiresAt !== null && b.expiresAt !== null && a.expiresAt !== b.expiresAt) return a.expiresAt < b.expiresAt ? -1 : 1;
    const ra = a.receivedAt ?? "";
    const rb = b.receivedAt ?? "";
    if (ra !== rb) return ra < rb ? -1 : 1;
    return 0;
  });
}

export function availableOf(line: { quantityOnHand: string; quantityReserved: string }): string {
  return quantity.subtract(line.quantityOnHand, line.quantityReserved);
}

export function allocateFefoLines(candidates: FefoCandidate[], requested: string): FefoResult {
  let remaining = quantity.normalize(requested);
  const allocations: FefoAllocation[] = [];
  for (const line of sortFefo(candidates)) {
    if (!quantity.isPositive(remaining)) break;
    const available = availableOf(line);
    if (!quantity.isPositive(available)) continue;
    const take = quantity.min(available, remaining);
    allocations.push({
      batchId: line.batchId,
      batchNumber: line.batchNumber,
      expiresAt: line.expiresAt,
      quantity: take,
      unitCost: money.normalize(line.unitCost),
      locationId: line.locationId,
    });
    remaining = quantity.subtract(remaining, take);
  }
  return { allocations, shortfall: quantity.isPositive(remaining) ? remaining : quantity.zero };
}

/** AAAA-MM-JJ d'une date (en UTC, comme une colonne `date`). */
export function isoDate(value: Date): string {
  return value.toISOString().slice(0, 10);
}

/** Minuit UTC d'aujourd'hui décalé de `days` jours. */
export function dayOffset(days: number, from = new Date()): Date {
  return new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate() + days));
}

/** Jours entiers entre aujourd'hui (UTC) et une date d'expiration ; négatif si dépassée. */
export function daysUntil(expiresAt: Date, from = new Date()): number {
  const today = dayOffset(0, from).getTime();
  const target = Date.UTC(expiresAt.getUTCFullYear(), expiresAt.getUTCMonth(), expiresAt.getUTCDate());
  return Math.round((target - today) / 86_400_000);
}
