import { describe, expect, it } from "vitest";
import { priceLine } from "./sales.service.js";

describe("prix d'une ligne de vente", () => {
  it("sans taxe : brut moins remise", () => {
    expect(priceLine({ unitPrice: "1000.00", quantity: "3", discountPercent: "10.00", taxRatePercent: "0.00", pricesIncludeTax: true })).toEqual({
      gross: "3000.00", discountAmount: "300.00", taxAmount: "0.00", lineTotal: "2700.00",
    });
  });

  it("prix TTC : la taxe est extraite du net, le total ne bouge pas", () => {
    const line = priceLine({ unitPrice: "1180.00", quantity: "1", discountPercent: "0.00", taxRatePercent: "18.00", pricesIncludeTax: true });
    expect(line.lineTotal).toBe("1180.00");
    expect(line.taxAmount).toBe("180.00");
  });

  it("prix HT : la taxe s'ajoute au net remisé", () => {
    const line = priceLine({ unitPrice: "1000.00", quantity: "2", discountPercent: "5.00", taxRatePercent: "18.00", pricesIncludeTax: false });
    expect(line.discountAmount).toBe("100.00");
    expect(line.taxAmount).toBe("342.00");
    expect(line.lineTotal).toBe("2242.00");
  });

  it("quantités fractionnaires arrondies au centime", () => {
    const line = priceLine({ unitPrice: "333.33", quantity: "0.5", discountPercent: "0.00", taxRatePercent: "0.00", pricesIncludeTax: true });
    expect(line.lineTotal).toBe("166.67");
  });
});
