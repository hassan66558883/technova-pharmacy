import ExcelJS from "exceljs";
import { ValidationError } from "../../core/errors.js";

/**
 * Lecture d'un fichier importé : CSV (point-virgule ou virgule, UTF-8 avec ou
 * sans BOM) ou XLSX (première feuille).
 *
 * Le résultat est volontairement pauvre — des chaînes, rien d'autre. Toute
 * interprétation (nombre, date, oui/non) appartient au mappage de colonnes, qui
 * sait ce que la colonne veut dire. Une cellule Excel typée date ressort en
 * AAAA-MM-JJ parce que c'est le format que les schémas zod attendent.
 */

export interface SheetData {
  /** Les en-têtes, telles qu'écrites dans le fichier. */
  headers: string[];
  /** Une ligne = un tableau aligné sur `headers`, complété de chaînes vides. */
  rows: string[][];
}

const BOM = "﻿";

/** Le séparateur du CSV : celui qui découpe le plus de colonnes sur la ligne d'en-tête. */
function detectDelimiter(headerLine: string): string {
  const semicolons = (headerLine.match(/;/g) ?? []).length;
  const commas = (headerLine.match(/,/g) ?? []).length;
  const tabs = (headerLine.match(/\t/g) ?? []).length;
  if (tabs > semicolons && tabs > commas) return "\t";
  return commas > semicolons ? "," : ";";
}

/** Analyseur CSV conforme RFC 4180 : guillemets, guillemets doublés, sauts de ligne dans un champ. */
export function parseCsv(text: string): string[][] {
  const clean = text.startsWith(BOM) ? text.slice(1) : text;
  const firstBreak = clean.search(/\r?\n/);
  const delimiter = detectDelimiter(firstBreak === -1 ? clean : clean.slice(0, firstBreak));

  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i]!;
    if (quoted) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i += 1;
        } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') {
      quoted = true;
      continue;
    }
    if (ch === delimiter) {
      row.push(field);
      field = "";
      continue;
    }
    if (ch === "\r") continue;
    if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      continue;
    }
    field += ch;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** Une cellule exceljs ramenée à une chaîne : les dates en AAAA-MM-JJ, les formules par leur résultat. */
function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "object") {
    const rich = value as { text?: string; result?: unknown; richText?: Array<{ text: string }>; hyperlink?: string; error?: string };
    if (rich.error) return "";
    if (Array.isArray(rich.richText)) return rich.richText.map((part) => part.text).join("");
    if (rich.result !== undefined) return cellText(rich.result as ExcelJS.CellValue);
    if (typeof rich.text === "string") return rich.text;
    return "";
  }
  if (typeof value === "boolean") return value ? "Oui" : "Non";
  return String(value);
}

async function readXlsx(buffer: Buffer): Promise<string[][]> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  const sheet = workbook.worksheets[0];
  if (!sheet) throw new ValidationError("Le classeur ne contient aucune feuille", [{ path: "body.file", message: "Classeur vide" }]);
  const rows: string[][] = [];
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const values: string[] = [];
    // `row.values` est décalé d'un cran (index 0 inutilisé) : on lit par colonne.
    const count = Math.max(row.cellCount, sheet.columnCount);
    for (let column = 1; column <= count; column += 1) values.push(cellText(row.getCell(column).value).trim());
    rows.push(values);
  });
  return rows;
}

/**
 * Lit le fichier et en tire en-têtes et lignes. Les lignes entièrement vides
 * sont écartées : un tableur en laisse toujours quelques-unes en bas.
 */
export async function readSheet(buffer: Buffer, mime: string, maxRows: number): Promise<SheetData> {
  const raw = mime === "text/csv" ? parseCsv(buffer.toString("utf8")) : await readXlsx(buffer);
  const nonEmpty = raw.filter((row) => row.some((cell) => cell.trim() !== ""));
  const headerRow = nonEmpty[0];
  if (!headerRow) throw new ValidationError("Le fichier est vide", [{ path: "body.file", message: "Aucune ligne à lire" }]);

  const headers = headerRow.map((cell) => cell.trim());
  const body = nonEmpty.slice(1);
  if (body.length > maxRows) {
    throw new ValidationError(`Le fichier dépasse ${maxRows} lignes`, [{ path: "body.file", message: `Maximum ${maxRows} lignes de données` }]);
  }
  const rows = body.map((row) => {
    const padded = [...row.map((cell) => cell.trim())];
    while (padded.length < headers.length) padded.push("");
    return padded;
  });
  return { headers, rows };
}

/**
 * La forme d'une en-tête pour la comparer : minuscules, sans accents, sans
 * ponctuation. « Prix d'achat », « prix dachat » et « purchasePrice » tombent
 * ainsi sur la même clé.
 */
export function normalizeHeader(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}
