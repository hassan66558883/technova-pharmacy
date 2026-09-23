import { describe, expect, it } from "vitest";
import { CODE128_PATTERNS, QUIET_ZONE, code128BValues, code128Svg, encodeCode128B } from "./barcode";

describe("Code 128 B", () => {
  it("a une table de 107 symboles de 11 modules, plus l'arrêt à 13", () => {
    expect(CODE128_PATTERNS).toHaveLength(107);
    const sum = (pattern: string) => [...pattern].reduce((total, digit) => total + Number(digit), 0);
    CODE128_PATTERNS.slice(0, 106).forEach((pattern, index) => {
      expect(pattern, `symbole ${index}`).toHaveLength(6);
      expect(sum(pattern), `symbole ${index}`).toBe(11);
    });
    expect(CODE128_PATTERNS[106]).toHaveLength(7);
    expect(sum(CODE128_PATTERNS[106]!)).toBe(13);
    expect(new Set(CODE128_PATTERNS).size).toBe(107);
  });

  it("calcule le caractère de contrôle de « WH-PRINCIPAL-A-01-01 »", () => {
    const values = code128BValues("WH-PRINCIPAL-A-01-01");
    expect(values[0]).toBe(104);
    expect(values.at(-1)).toBe(106);
    const data = values.slice(1, -2);
    const expected = (104 + data.reduce((total, value, index) => total + value * (index + 1), 0)) % 103;
    expect(values.at(-2)).toBe(expected);
    // Valeur connue : "A" seul → (104 + 33) mod 103 = 34.
    expect(code128BValues("A").at(-2)).toBe(34);
  });

  it("produit des barres bordées d'une marge silencieuse et un SVG", () => {
    const encoded = encodeCode128B("A-01-01");
    expect(encoded.bars[0]?.x).toBe(QUIET_ZONE);
    // start + 7 caractères + contrôle = 9 symboles de 11, arrêt de 13, deux marges.
    expect(encoded.width).toBe(QUIET_ZONE * 2 + 9 * 11 + 13);
    const svg = code128Svg("A-01-01", { height: 40, moduleWidth: 2 });
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain(`height="40"`);
    expect(() => encodeCode128B("")).toThrow();
    expect(() => encodeCode128B("é")).toThrow();
  });
});
