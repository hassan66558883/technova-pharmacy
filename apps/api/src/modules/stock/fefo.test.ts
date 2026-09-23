import { describe, expect, it } from "vitest";
import { allocateFefoLines, daysUntil, sortFefo, type FefoCandidate } from "./fefo.js";

const line = (over: Partial<FefoCandidate> & { batchId: string }): FefoCandidate => ({
  batchNumber: over.batchId,
  expiresAt: "2027-01-01",
  receivedAt: "2026-01-01T00:00:00.000Z",
  quantityOnHand: "100.000",
  quantityReserved: "0.000",
  unitCost: "100.00",
  locationId: null,
  ...over,
});

describe("FEFO — tri et allocation", () => {
  it("sert d'abord le lot qui expire en premier, puis le plus ancien reçu", () => {
    const sorted = sortFefo([
      line({ batchId: "C", expiresAt: "2027-06-01" }),
      line({ batchId: "B", expiresAt: "2027-03-01", receivedAt: "2026-02-01T00:00:00.000Z" }),
      line({ batchId: "A", expiresAt: "2027-03-01", receivedAt: "2026-01-15T00:00:00.000Z" }),
      line({ batchId: "N", expiresAt: null }),
    ]);
    expect(sorted.map((l) => l.batchId)).toEqual(["A", "B", "C", "N"]);
  });

  it("enchaîne sur le lot suivant et rend le manque", () => {
    const result = allocateFefoLines(
      [line({ batchId: "L1", expiresAt: "2027-06-01", quantityOnHand: "100.000" }), line({ batchId: "L2", expiresAt: "2027-03-01", quantityOnHand: "50.000" })],
      "120",
    );
    expect(result.allocations.map((a) => [a.batchId, a.quantity])).toEqual([
      ["L2", "50.000"],
      ["L1", "70.000"],
    ]);
    expect(result.shortfall).toBe("0.000");

    const short = allocateFefoLines([line({ batchId: "L2", quantityOnHand: "50.000" })], "80");
    expect(short.allocations).toHaveLength(1);
    expect(short.shortfall).toBe("30.000");
  });

  it("ne compte que le disponible : la réservation est déduite, une ligne vide est sautée", () => {
    const result = allocateFefoLines(
      [line({ batchId: "L1", expiresAt: "2027-01-01", quantityOnHand: "10.000", quantityReserved: "10.000" }), line({ batchId: "L2", expiresAt: "2027-02-01", quantityOnHand: "30.000", quantityReserved: "5.000" })],
      "20",
    );
    expect(result.allocations).toEqual([{ batchId: "L2", batchNumber: "L2", expiresAt: "2027-02-01", quantity: "20.000", unitCost: "100.00", locationId: null }]);
  });

  it("compte les jours restants en jours entiers, négatifs après la date", () => {
    const today = new Date("2026-09-16T10:00:00.000Z");
    expect(daysUntil(new Date("2026-09-16T00:00:00.000Z"), today)).toBe(0);
    expect(daysUntil(new Date("2026-10-16T00:00:00.000Z"), today)).toBe(30);
    expect(daysUntil(new Date("2026-09-15T00:00:00.000Z"), today)).toBe(-1);
  });
});
