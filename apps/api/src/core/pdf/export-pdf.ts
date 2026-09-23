import type { RequestActor } from "../context.js";
import { prisma } from "../db.js";
import { PDF_CONTENT_TYPE, renderTablePdf, type PdfTableInput } from "./table-pdf.js";

/**
 * Le PDF d'un export de liste : raison sociale de la société en tête, nom de
 * l'utilisateur qui l'a édité, fichier `<stem>.pdf`.
 */
export async function exportTablePdf(actor: RequestActor, stem: string, input: Omit<PdfTableInput, "companyName" | "generatedBy">): Promise<{ fileName: string; contentType: string; buffer: Buffer }> {
  const company = await prisma.company.findUnique({ where: { id: actor.companyId }, select: { name: true, legalName: true } });
  const buffer = await renderTablePdf({ ...input, companyName: company?.legalName || company?.name || null, generatedBy: actor.fullName });
  return { fileName: `${stem}.pdf`, contentType: PDF_CONTENT_TYPE, buffer };
}
