import { Injectable } from "@nestjs/common";
import type { ReportColumn, ReportColumnType, ReportPayload, ReportRow } from "@technova/shared";
import ExcelJS from "exceljs";
import { PDF_CONTENT_TYPE, renderTablePdf, type PdfCellType } from "../../core/pdf/table-pdf.js";

/**
 * L'exportateur générique des rapports (§34).
 *
 * Un rapport est un tableau de colonnes typées ; l'exportateur n'a pas besoin
 * d'en savoir plus. Le CSV part avec sa marque d'ordre des octets et son
 * point-virgule — c'est ce qu'un Excel français ouvre sans tout mettre dans la
 * première colonne ; le XLSX porte les en-têtes en gras, une feuille nommée et
 * des largeurs qui laissent lire les libellés ; le PDF est la version à lire et
 * à imprimer, montants au format français et codes en toutes lettres.
 */

const DEFAULT_WIDTH: Record<ReportColumnType, number> = {
  text: 26,
  number: 12,
  quantity: 14,
  money: 16,
  percent: 12,
  date: 14,
  status: 18,
};

/**
 * Les codes propres aux rapports, écrits en toutes lettres dans le fichier.
 * Les statuts du domaine (RELEASED, SALE, RECEIVED…) restent des codes, comme
 * dans les autres exports du système.
 */
const CELL_LABELS: Record<string, string> = {
  OK: "Normal",
  LOW: "Faible",
  OUT: "Rupture",
  EXPIRED: "Expiré",
  D30: "Expire sous 30 jours",
  D60: "Expire dans 31 à 60 jours",
  D90: "Expire dans 61 à 90 jours",
};

/** Excel refuse `[]:*?/\` dans un nom de feuille et le tronque à 31 caractères. */
function sheetName(title: string): string {
  const cleaned = title.replace(/[[\]:*?/\\]/g, " ").trim();
  return (cleaned.slice(0, 31) || "Rapport").trim();
}

function frDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return d && m && y ? `${d}/${m}/${y}` : iso;
}

function fileStem(slug: string): string {
  return slug.replace(/\//g, "-");
}

function csvCell(value: string | number | null): string {
  if (value === null || value === undefined) return "";
  const text = String(value);
  return /[";\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Ce que la cellule porte : un nombre reste un nombre dans le classeur. */
function cellValue(column: ReportColumn, row: ReportRow): string | number | null {
  const raw = row[column.key];
  if (raw === null || raw === undefined || raw === "") return null;
  if (column.type === "money" || column.type === "number" || column.type === "quantity" || column.type === "percent") {
    const asNumber = Number(raw);
    return Number.isFinite(asNumber) ? asNumber : String(raw);
  }
  if (column.type === "status") return CELL_LABELS[String(raw)] ?? String(raw);
  return typeof raw === "number" ? raw : String(raw);
}

const NUMBER_FORMAT: Partial<Record<ReportColumnType, string>> = {
  money: "#,##0.00",
  quantity: "#,##0.000",
  number: "#,##0",
  percent: "#,##0.00",
};

export interface ReportFile {
  fileName: string;
  contentType: string;
  buffer: Buffer;
}

@Injectable()
export class ReportExportService {
  async build(report: ReportPayload, format: "csv" | "xlsx" | "pdf", stamp: { companyName?: string | null; generatedBy?: string | null } = {}): Promise<ReportFile> {
    const stem = `${fileStem(report.slug)}-${report.period.from}_${report.period.to}`;
    if (format === "pdf") return this.pdf(report, stem, stamp);
    return format === "xlsx" ? this.xlsx(report, stem) : this.csv(report, stem);
  }

  private async pdf(report: ReportPayload, stem: string, stamp: { companyName?: string | null; generatedBy?: string | null }): Promise<ReportFile> {
    const pdfType = (type: ReportColumnType): PdfCellType => (type === "status" ? "code" : type);
    const buffer = await renderTablePdf({
      title: report.title,
      meta: [
        `Période : du ${frDate(report.period.from)} au ${frDate(report.period.to)}`,
        ...(report.appliedFilters.length > 0 ? [`Filtres : ${report.appliedFilters.map((f) => f.label).join(" · ")}`] : []),
        `Devise : ${report.currency}`,
      ],
      columns: report.columns.map((c) => ({ header: c.label, width: c.width ?? DEFAULT_WIDTH[c.type], type: pdfType(c.type) })),
      rows: report.rows.map((row) => report.columns.map((c) => (c.type === "status" ? (CELL_LABELS[String(row[c.key])] ?? row[c.key]) : row[c.key]))),
      totals: report.totals ? report.columns.map((c, index) => (index === 0 ? "TOTAL" : c.total ? (report.totals as ReportRow)[c.key] : null)) : null,
      companyName: stamp.companyName,
      generatedBy: stamp.generatedBy,
    });
    return { fileName: `${stem}.pdf`, contentType: PDF_CONTENT_TYPE, buffer };
  }

  private async xlsx(report: ReportPayload, stem: string): Promise<ReportFile> {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = "TECHNOVA PHARMACY";
    workbook.created = new Date();
    const sheet = workbook.addWorksheet(sheetName(report.title));

    sheet.addRow([report.title]).font = { bold: true, size: 14 };
    sheet.addRow([`Période : du ${report.period.from} au ${report.period.to}`]);
    if (report.appliedFilters.length > 0) sheet.addRow([`Filtres : ${report.appliedFilters.map((f) => f.label).join(" · ")}`]);
    sheet.addRow([`Devise : ${report.currency}`]);
    sheet.addRow([]);

    const headerRow = sheet.addRow(report.columns.map((c) => c.label));
    headerRow.font = { bold: true };
    headerRow.alignment = { vertical: "middle", wrapText: true };
    const headerIndex = headerRow.number;

    for (const row of report.rows) sheet.addRow(report.columns.map((c) => cellValue(c, row)));
    if (report.totals) {
      const totals = sheet.addRow(report.columns.map((c, index) => (index === 0 ? "TOTAL" : c.total ? cellValue(c, report.totals as ReportRow) : null)));
      totals.font = { bold: true };
    }

    report.columns.forEach((column, index) => {
      const sheetColumn = sheet.getColumn(index + 1);
      sheetColumn.width = column.width ?? DEFAULT_WIDTH[column.type];
      const format = NUMBER_FORMAT[column.type];
      if (format) sheetColumn.numFmt = format;
      if (column.type !== "text" && column.type !== "status") sheetColumn.alignment = { horizontal: "right" };
    });
    // Les en-têtes restent visibles quand on descend dans un rapport de mille lignes.
    sheet.views = [{ state: "frozen", ySplit: headerIndex }];

    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    return { fileName: `${stem}.xlsx`, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer };
  }

  private csv(report: ReportPayload, stem: string): ReportFile {
    const lines: string[] = [
      csvCell(report.title),
      csvCell(`Période : du ${report.period.from} au ${report.period.to}`),
      ...(report.appliedFilters.length > 0 ? [csvCell(`Filtres : ${report.appliedFilters.map((f) => f.label).join(" · ")}`)] : []),
      csvCell(`Devise : ${report.currency}`),
      "",
      report.columns.map((c) => csvCell(c.label)).join(";"),
    ];
    for (const row of report.rows) lines.push(report.columns.map((c) => csvCell(cellValue(c, row))).join(";"));
    if (report.totals) {
      const totals = report.totals;
      lines.push(report.columns.map((c, index) => (index === 0 ? "TOTAL" : c.total ? csvCell(cellValue(c, totals)) : "")).join(";"));
    }
    // U+FEFF : sans cette marque, Excel lit l'UTF-8 comme du latin-1 et « Quantité » devient « QuantitÃ© ».
    return { fileName: `${stem}.csv`, contentType: "text/csv; charset=utf-8", buffer: Buffer.from(`\uFEFF${lines.join("\r\n")}\r\n`, "utf8") };
  }
}
