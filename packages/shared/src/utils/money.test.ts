import { describe, expect, it } from "vitest";
import { formatMoney, money, quantity } from "./money.js";

describe("arithmétique monétaire", () => {
  it("additionne sans erreur de flottant", () => {
    expect(money.add("0.10", "0.20")).toBe("0.30");
    expect(money.add("12500", "0.5", "0.005")).toBe("12500.51");
  });
  it("multiplie prix × quantité fractionnaire en arrondissant à la moitié supérieure", () => {
    expect(money.multiply("1250.00", "3")).toBe("3750.00");
    expect(money.multiply("10.00", "0.333")).toBe("3.33");
    expect(money.multiply("0.01", "0.5")).toBe("0.01");
  });
  it("calcule un pourcentage", () => {
    expect(money.percentage("1000.00", "19.25")).toBe("192.50");
    expect(money.percentage("999.99", "10")).toBe("100.00");
  });
  it("convertit avec un taux à 6 décimales", () => {
    expect(money.convert("100.00", "655.957")).toBe("65595.70");
    expect(money.convert("1.00", "0.001524")).toBe("0.00");
  });
  it("répartit un montant sans perdre un centime", () => {
    const parts = money.allocate("100.00", ["1", "1", "1"]);
    expect(parts).toEqual(["33.33", "33.33", "33.34"]);
    expect(money.sum(parts)).toBe("100.00");
    expect(money.allocate("50.00", ["0", "0"])).toEqual(["0.00", "0.00"]);
  });
  it("compare et normalise", () => {
    expect(money.compare("10", "10.00")).toBe(0);
    expect(money.greaterThan("10.01", "10")).toBe(true);
    expect(money.normalize(12.5)).toBe("12.50");
    expect(money.isNegative("-0.01")).toBe(true);
  });
  it("gère les quantités à 3 décimales", () => {
    expect(quantity.add("1.5", "0.25")).toBe("1.750");
    expect(quantity.subtract("1", "0.001")).toBe("0.999");
  });
  it("formate en FCFA sans décimales", () => {
    expect(formatMoney("12500.00")).toContain("FCFA");
    expect(formatMoney("12500.00")).not.toContain(",00");
    expect(formatMoney("12.50", { currency: "EUR" })).toContain("12,50");
  });
});
