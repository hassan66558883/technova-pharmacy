import type { ImportType } from "@medpharma/shared";
import ExcelJS from "exceljs";
import { IMPORT_COLUMNS, IMPORT_LABELS } from "./columns.js";

/**
 * Le modèle d'importation (§45) : une feuille de données avec les en-têtes
 * françaises et une ligne d'exemple, une feuille « Instructions » qui dit ce qui
 * est obligatoire, ce qui est accepté, et — c'est là qu'elle gagne son nom — les
 * codes de référence qui existent réellement dans cette société. Un utilisateur
 * ne doit pas deviner qu'une catégorie s'appelle ANTALG.
 */

export interface ReferenceGroup {
  title: string;
  /** Les codes disponibles, avec leur libellé. */
  entries: Array<{ code: string; name: string }>;
}

const HEADER_FILL: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF03652B" } };
const REQUIRED_FILL: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF055324" } };

export async function buildTemplate(type: ImportType, references: ReferenceGroup[]): Promise<Buffer> {
  const columns = IMPORT_COLUMNS[type];
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Afrique Pharma ERP";
  workbook.created = new Date();

  const sheet = workbook.addWorksheet(IMPORT_LABELS[type]);
  sheet.columns = columns.map((column) => ({ header: column.header, key: column.key, width: column.width ?? 18 }));
  const header = sheet.getRow(1);
  header.font = { bold: true, color: { argb: "FFFFFFFF" } };
  header.alignment = { vertical: "middle", horizontal: "left" };
  header.height = 22;
  columns.forEach((column, index) => {
    header.getCell(index + 1).fill = column.required ? REQUIRED_FILL : HEADER_FILL;
  });
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  sheet.addRow(Object.fromEntries(columns.map((column) => [column.key, column.example ?? ""])));

  const guide = workbook.addWorksheet("Instructions");
  guide.columns = [
    { header: "Colonne", key: "header", width: 30 },
    { header: "Obligatoire", key: "required", width: 14 },
    { header: "Valeurs acceptées", key: "hint", width: 80 },
  ];
  const guideHeader = guide.getRow(1);
  guideHeader.font = { bold: true, color: { argb: "FFFFFFFF" } };
  guideHeader.height = 22;
  for (let index = 1; index <= 3; index += 1) guideHeader.getCell(index).fill = HEADER_FILL;
  guide.views = [{ state: "frozen", ySplit: 1 }];

  guide.addRow({ header: `Modèle « ${IMPORT_LABELS[type]} »`, required: "", hint: "Remplissez une ligne par enregistrement sous la ligne d'en-tête, puis supprimez la ligne d'exemple." });
  guide.addRow({ header: "", required: "", hint: "Les en-têtes peuvent être écrites sans accents ni majuscules ; les colonnes inconnues sont ignorées. Fichier CSV (point-virgule ou virgule) ou XLSX." });
  guide.addRow({});
  for (const column of columns) {
    guide.addRow({ header: column.header, required: column.required ? "Oui" : "Non", hint: column.hint ?? "Texte libre." });
  }
  guide.getColumn("hint").alignment = { wrapText: true, vertical: "top" };

  for (const group of references) {
    guide.addRow({});
    const title = guide.addRow({ header: group.title, required: "", hint: group.entries.length === 0 ? "Aucun enregistrement : créez-le d'abord dans l'application." : "" });
    title.font = { bold: true };
    for (const entry of group.entries) guide.addRow({ header: entry.code, required: "", hint: entry.name });
  }

  return Buffer.from(await workbook.xlsx.writeBuffer());
}
