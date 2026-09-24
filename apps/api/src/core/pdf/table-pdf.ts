import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import PDFDocument from "pdfkit";
import { CODE_LABELS_FR } from "./labels.js";

/**
 * Le PDF tabulaire commun à tous les exports (rapports, listes, écritures).
 *
 * Un export PDF se lit et s'imprime : A4 paysage, en-tête TECHNOVA PHARMACY sur la
 * première page, en-tête de colonnes répété sur chaque page, montants au format
 * français, codes du domaine écrits en toutes lettres, pied de page numéroté
 * « Page n / N ». Le contenu reste en français, comme les exports CSV et XLSX.
 */

export type PdfCellType = "text" | "number" | "quantity" | "money" | "percent" | "date" | "datetime" | "code";

export interface PdfColumn {
  header: string;
  /** Poids relatif dans la largeur disponible. */
  width?: number;
  type?: PdfCellType;
}

export type PdfCell = string | number | boolean | null | undefined;

export interface PdfTableInput {
  title: string;
  /** Lignes d'information sous le titre : période, filtres, devise… */
  meta?: string[];
  columns: PdfColumn[];
  rows: PdfCell[][];
  /** Ligne de totaux, alignée sur les colonnes (première cellule : libellé). */
  totals?: PdfCell[] | null;
  companyName?: string | null;
  generatedBy?: string | null;
}

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
// src/core/pdf et dist/core/pdf sont tous deux à trois niveaux de la racine du paquet.
const MARK = path.resolve(here, "..", "..", "..", "assets", "brand-mark.png");
const FONT_REGULAR = require.resolve("@fontsource/noto-sans/files/noto-sans-latin-400-normal.woff");
const FONT_BOLD = require.resolve("@fontsource/noto-sans/files/noto-sans-latin-700-normal.woff");

const BRAND = "#007f31";
const INK = "#11221a";
const MUTED = "#4f6458";
const LINE = "#dde6e0";
const ZEBRA = "#f4f7f5";

const PAGE_MARGIN = 30;
const CELL_PAD_X = 4;
const CELL_PAD_Y = 3.5;
const MAX_CELL_LINES = 3;

/** Intl produit des espaces fines insécables : on les rend en espaces simples, lisibles partout. */
function plainSpaces(text: string): string {
  return text.replace(/[\u202f\u00a0]/g, " ");
}

const nf = (min: number, max: number) => new Intl.NumberFormat("fr-FR", { minimumFractionDigits: min, maximumFractionDigits: max });
const MONEY = nf(2, 2);
const QUANTITY = nf(0, 3);
const NUMBER = nf(0, 2);

/** Une cellule telle qu'elle s'imprime. Exporté pour les tests. */
export function formatPdfCell(value: PdfCell, type: PdfCellType = "text"): string {
  if (value === null || value === undefined || value === "") return "";
  if (typeof value === "boolean") return value ? "Oui" : "Non";
  if (type === "money" || type === "quantity" || type === "number" || type === "percent") {
    const n = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(n)) return String(value);
    const text = type === "money" ? MONEY.format(n) : type === "quantity" ? QUANTITY.format(n) : NUMBER.format(n);
    return plainSpaces(type === "percent" ? `${text} %` : text);
  }
  const text = String(value);
  if (type === "date" && /^\d{4}-\d{2}-\d{2}/.test(text)) {
    const [y, m, d] = text.slice(0, 10).split("-");
    return `${d}/${m}/${y}`;
  }
  if (type === "datetime") {
    const date = new Date(text);
    if (!Number.isNaN(date.getTime())) {
      return plainSpaces(new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "short", timeZone: "Africa/Ndjamena" }).format(date));
    }
  }
  if (type === "code") return CODE_LABELS_FR[text] ?? text;
  return text;
}

function alignOf(type: PdfCellType | undefined): "left" | "right" {
  return type === "money" || type === "quantity" || type === "number" || type === "percent" ? "right" : "left";
}

export function renderTablePdf(input: PdfTableInput): Promise<Buffer> {
  const doc = new PDFDocument({
    size: "A4",
    layout: "landscape",
    margins: { top: PAGE_MARGIN, bottom: PAGE_MARGIN + 14, left: PAGE_MARGIN, right: PAGE_MARGIN },
    bufferPages: true,
    info: { Title: input.title, Author: input.companyName ?? "TECHNOVA PHARMACY", Creator: "TECHNOVA PHARMACY" },
  });
  doc.registerFont("body", FONT_REGULAR);
  doc.registerFont("bold", FONT_BOLD);

  const chunks: Buffer[] = [];
  doc.on("data", (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const left = PAGE_MARGIN;
  const usable = doc.page.width - PAGE_MARGIN * 2;
  const bottomLimit = () => doc.page.height - doc.page.margins.bottom;

  // Plus il y a de colonnes, plus le corps est petit : 8 pt jusqu'à 10 colonnes, 6,5 pt au-delà de 14.
  const count = input.columns.length;
  const fontSize = count <= 10 ? 8 : count <= 14 ? 7.2 : 6.5;
  const weights = input.columns.map((c) => c.width ?? 14);
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const widths = weights.map((w) => (w / totalWeight) * usable);
  const xs = widths.map((_, i) => left + widths.slice(0, i).reduce((a, b) => a + b, 0));

  // --- En-tête de la première page -------------------------------------------
  const top = doc.page.margins.top;
  const hasMark = existsSync(MARK);
  if (hasMark) doc.image(MARK, left, top, { width: 40, height: 40 });
  const brandX = hasMark ? left + 50 : left;
  doc.font("bold").fontSize(13).fillColor(BRAND).text(input.companyName || "TECHNOVA PHARMACY", brandX, top + 4, { width: usable / 2, lineBreak: false });
  doc.font("body").fontSize(8).fillColor(MUTED).text("Distribution de produits pharmaceutiques", brandX, top + 22, { width: usable / 2, lineBreak: false });
  const stamp = plainSpaces(new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeStyle: "short", timeZone: "Africa/Ndjamena" }).format(new Date()));
  doc.font("body").fontSize(8).fillColor(MUTED).text(`Édité le ${stamp}`, left + usable / 2, top + 6, { width: usable / 2, align: "right" });
  if (input.generatedBy) doc.text(`Par ${input.generatedBy}`, left + usable / 2, top + 18, { width: usable / 2, align: "right" });

  doc.moveTo(left, top + 48).lineTo(left + usable, top + 48).lineWidth(1.2).strokeColor(BRAND).stroke();
  doc.font("bold").fontSize(15).fillColor(INK).text(input.title, left, top + 58, { width: usable });
  doc.font("body").fontSize(8.5).fillColor(MUTED);
  for (const line of input.meta ?? []) doc.text(line, left, doc.y + 1, { width: usable });
  doc.font("body").fontSize(8.5).fillColor(MUTED).text(`${input.rows.length} ligne(s)`, left, doc.y + 1, { width: usable });
  let y = doc.y + 8;

  // --- Tableau -----------------------------------------------------------------
  const rowHeight = (cells: string[], font: "body" | "bold") => {
    doc.font(font).fontSize(fontSize);
    const lineHeight = doc.currentLineHeight(true);
    let lines = 1;
    cells.forEach((text, i) => {
      if (!text) return;
      const h = doc.heightOfString(text, { width: (widths[i] ?? 0) - CELL_PAD_X * 2 });
      lines = Math.max(lines, Math.min(MAX_CELL_LINES, Math.round(h / lineHeight)));
    });
    return lines * lineHeight + CELL_PAD_Y * 2;
  };

  const drawCells = (cells: string[], rowY: number, height: number, font: "body" | "bold", colour: string) => {
    doc.font(font).fontSize(fontSize).fillColor(colour);
    cells.forEach((text, i) => {
      if (!text) return;
      doc.text(text, (xs[i] ?? left) + CELL_PAD_X, rowY + CELL_PAD_Y, {
        width: (widths[i] ?? 0) - CELL_PAD_X * 2,
        height: height - CELL_PAD_Y * 2,
        align: alignOf(input.columns[i]?.type),
        ellipsis: true,
      });
    });
  };

  const headers = input.columns.map((c) => c.header);
  const drawHeader = () => {
    const h = rowHeight(headers, "bold");
    doc.rect(left, y, usable, h).fill(BRAND);
    drawCells(headers, y, h, "bold", "#ffffff");
    y += h;
  };

  drawHeader();
  if (input.rows.length === 0) {
    doc.font("body").fontSize(9).fillColor(MUTED).text("Aucune donnée pour ces critères.", left, y + 10, { width: usable, align: "center" });
  }

  input.rows.forEach((row, index) => {
    const cells = input.columns.map((c, i) => formatPdfCell(row[i], c.type));
    const h = rowHeight(cells, "body");
    if (y + h > bottomLimit()) {
      doc.addPage();
      y = doc.page.margins.top;
      drawHeader();
    }
    if (index % 2 === 1) doc.rect(left, y, usable, h).fill(ZEBRA);
    drawCells(cells, y, h, "body", INK);
    doc.moveTo(left, y + h).lineTo(left + usable, y + h).lineWidth(0.4).strokeColor(LINE).stroke();
    y += h;
  });

  if (input.totals && input.rows.length > 0) {
    const cells = input.columns.map((c, i) => (i === 0 ? String(input.totals?.[0] ?? "TOTAL") : formatPdfCell(input.totals?.[i], c.type)));
    const h = rowHeight(cells, "bold");
    if (y + h > bottomLimit()) {
      doc.addPage();
      y = doc.page.margins.top;
      drawHeader();
    }
    doc.rect(left, y, usable, h).fill("#eafaf0");
    doc.moveTo(left, y).lineTo(left + usable, y).lineWidth(1).strokeColor(BRAND).stroke();
    drawCells(cells, y, h, "bold", INK);
    y += h;
  }

  // --- Pied de page sur chaque page ----------------------------------------------
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const footY = doc.page.height - PAGE_MARGIN - 4;
    // Écrire sous la marge basse : on la lève le temps du pied pour que pdfkit n'ajoute pas de page.
    const bottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc.moveTo(left, footY - 4).lineTo(left + usable, footY - 4).lineWidth(0.4).strokeColor(LINE).stroke();
    doc.font("body").fontSize(7.5).fillColor(MUTED);
    doc.text(`TECHNOVA PHARMACY — ${input.title}`, left, footY, { width: usable * 0.7, lineBreak: false, ellipsis: true });
    doc.text(`Page ${i - range.start + 1} / ${range.count}`, left + usable * 0.7, footY, { width: usable * 0.3, align: "right", lineBreak: false });
    doc.page.margins.bottom = bottom;
  }

  doc.end();
  return done;
}

export const PDF_CONTENT_TYPE = "application/pdf";
