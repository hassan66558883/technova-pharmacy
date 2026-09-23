import { describe, expect, it } from "vitest";
import { formatDocumentNumber } from "./numbering.js";

describe("numérotation des documents", () => {
  it("formate MED-FAC-2026-000001", () => {
    expect(formatDocumentNumber("MED", "FAC", 2026, 1)).toBe("MED-FAC-2026-000001");
    expect(formatDocumentNumber("MED", "BL", 2026, 123456)).toBe("MED-BL-2026-123456");
    expect(formatDocumentNumber("MED", "DEV", 2026, 1234567)).toBe("MED-DEV-2026-1234567");
  });
});
