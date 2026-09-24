import { describe, expect, it } from "vitest";
import { formatDocumentNumber } from "./numbering.js";

describe("numérotation des documents", () => {
  it("formate TCK-2026-000001, sans code de pharmacie devant", () => {
    expect(formatDocumentNumber("TCK", 2026, 1)).toBe("TCK-2026-000001");
    expect(formatDocumentNumber("FAC", 2026, 123456)).toBe("FAC-2026-123456");
    expect(formatDocumentNumber("RET", 2026, 1234567)).toBe("RET-2026-1234567");
  });
});
