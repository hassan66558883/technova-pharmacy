import { describe, expect, it } from "vitest";
import { z } from "zod";
import { booleanQuery, moneySchema, partialUpdate, quantitySchema } from "./common.js";

describe("schémas communs", () => {
  it("partialUpdate retire les valeurs par défaut : absent veut dire « ne pas toucher »", () => {
    const create = z.object({ name: z.string().min(1), type: z.enum(["A", "B"]).default("A"), flag: z.boolean().default(false) });
    const update = partialUpdate(create);
    expect(update.parse({ name: "x" })).toEqual({ name: "x" });
    expect(update.parse({ type: "B" })).toEqual({ type: "B" });
    expect(update.safeParse({ type: "C" }).success).toBe(false);
    // Le schéma de création garde ses défauts.
    expect(create.parse({ name: "x" })).toEqual({ name: "x", type: "A", flag: false });
  });

  it("booleanQuery lit le mot, pas la vérité JavaScript", () => {
    expect(booleanQuery(true).parse("false")).toBe(false);
    expect(booleanQuery(false).parse("1")).toBe(true);
    expect(booleanQuery(false).parse(undefined)).toBe(false);
  });

  it("montants et quantités décimaux", () => {
    expect(moneySchema.safeParse("12500.50").success).toBe(true);
    expect(moneySchema.safeParse("12.505").success).toBe(false);
    expect(quantitySchema.safeParse("1.250").success).toBe(true);
    expect(quantitySchema.safeParse("-1").success).toBe(false);
  });
});
