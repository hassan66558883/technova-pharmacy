import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CODE_LABELS_FR } from "./labels.js";
import { formatPdfCell, renderTablePdf } from "./table-pdf.js";

const pageCount = (pdf: Buffer) => (pdf.toString("latin1").match(/\/Type \/Page\b/g) ?? []).length;

describe("PDF tabulaire des exports", () => {
  it("écrit les cellules à la française", () => {
    expect(formatPdfCell("1250000.5", "money")).toBe("1 250 000,50");
    expect(formatPdfCell("12.500", "quantity")).toBe("12,5");
    expect(formatPdfCell(7.25, "percent")).toBe("7,25 %");
    expect(formatPdfCell("2026-09-23", "date")).toBe("23/09/2026");
    expect(formatPdfCell("ACTIVE", "code")).toBe("Actif");
    expect(formatPdfCell("CODE_INCONNU", "code")).toBe("CODE_INCONNU");
    expect(formatPdfCell(true)).toBe("Oui");
    expect(formatPdfCell(null, "money")).toBe("");
    // Une valeur illisible reste telle quelle plutôt que de devenir « NaN ».
    expect(formatPdfCell("n/a", "money")).toBe("n/a");
  });

  it("pagine un long tableau et numérote chaque page", async () => {
    const rows = Array.from({ length: 180 }, (_, i) => [`P-${i}`, `Produit numéro ${i}`, String(i * 1000), "ACTIVE"]);
    const pdf = await renderTablePdf({
      title: "Essai",
      meta: ["Période : du 01/09/2026 au 23/09/2026"],
      columns: [{ header: "Code" }, { header: "Nom", width: 30 }, { header: "Montant", type: "money" }, { header: "Statut", type: "code" }],
      rows,
      totals: ["TOTAL", null, "16110000", null],
      companyName: "Société d'essai",
    });
    expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(pageCount(pdf)).toBeGreaterThan(3);
  });

  it("produit un document même sans ligne", async () => {
    const pdf = await renderTablePdf({ title: "Vide", columns: [{ header: "Code" }], rows: [] });
    expect(pageCount(pdf)).toBe(1);
  });

  it("garde les libellés alignés sur les traductions françaises du client", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const locale = (name: string) => JSON.parse(readFileSync(path.resolve(here, "../../../../web/src/locales/fr", `${name}.json`), "utf8"));
    const sources: Array<Record<string, unknown>> = [
      locale("core").status,
      locale("catalogue").catalogue.types,
      locale("customers").customers.types,
      locale("stock").stock.movementTypes,
    ];
    const expected: Record<string, string> = {};
    for (const source of sources) for (const [code, label] of Object.entries(source)) if (typeof label === "string" && !(code in expected)) expected[code] = label;
    expect(CODE_LABELS_FR).toEqual(expected);
  });
});
