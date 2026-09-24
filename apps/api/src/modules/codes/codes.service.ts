import { Injectable } from "@nestjs/common";
import QRCode from "qrcode";
import type { RequestActor } from "../../core/context.js";
import { prisma } from "../../core/db.js";
import { NotFoundError } from "../../core/errors.js";

/**
 * Codes-barres et QR des étiquettes internes.
 *
 * Le contenu d'un QR interne n'est pas une URL : c'est un identifiant que le
 * scanner de l'application reconnaît — `technova:product:<code>` pour un
 * produit, `technova:batch:<id>` pour un lot.
 */

export const PRODUCT_QR_PREFIX = "technova:product:";
export const BATCH_QR_PREFIX = "technova:batch:";

const svg = (payload: string): Promise<string> => QRCode.toString(payload, { type: "svg", errorCorrectionLevel: "M", margin: 1 });

@Injectable()
export class CodesService {
  async productQr(actor: RequestActor, id: string): Promise<string> {
    const product = await prisma.product.findFirst({ where: { id, tenantId: actor.tenantId, deletedAt: null }, select: { code: true } });
    if (!product) throw new NotFoundError("Produit");
    return svg(`${PRODUCT_QR_PREFIX}${product.code}`);
  }

  async batchQr(actor: RequestActor, id: string): Promise<string> {
    const batch = await prisma.inventoryBatch.findFirst({ where: { id, tenantId: actor.tenantId }, select: { id: true } });
    if (!batch) throw new NotFoundError("Lot");
    return svg(`${BATCH_QR_PREFIX}${batch.id}`);
  }
}
