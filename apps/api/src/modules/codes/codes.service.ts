import { Injectable } from "@nestjs/common";
import QRCode from "qrcode";
import type { RequestActor } from "../../core/context.js";
import { prisma } from "../../core/db.js";
import { NotFoundError } from "../../core/errors.js";
import { productVerificationUrl } from "../catalogue/catalogue.service.js";

/**
 * Codes-barres et QR (§43).
 *
 * Le contenu d'un QR interne n'est pas une URL : c'est un identifiant que le
 * scanner de l'application reconnaît — `medpharma:product:<code>` pour un
 * produit, `medpharma:batch:<id>` pour un lot. Un QR de livraison, lui, porte
 * une URL publique de vérification : il est destiné au client final, pas à nous
 * (voir `DeliveriesService.verificationUrl`).
 */

export const PRODUCT_QR_PREFIX = "medpharma:product:";
export const BATCH_QR_PREFIX = "medpharma:batch:";

const svg = (payload: string): Promise<string> => QRCode.toString(payload, { type: "svg", errorCorrectionLevel: "M", margin: 1 });

@Injectable()
export class CodesService {
  async productQr(actor: RequestActor, id: string): Promise<string> {
    const product = await prisma.product.findFirst({ where: { id, companyId: actor.companyId, deletedAt: null }, select: { code: true } });
    if (!product) throw new NotFoundError("Produit");
    return svg(`${PRODUCT_QR_PREFIX}${product.code}`);
  }

  /** Le QR d'enregistrement : une URL publique de vérification, destinée à qui tient le produit en main. */
  async productRegistrationQr(actor: RequestActor, id: string): Promise<string> {
    const product = await prisma.product.findFirst({ where: { id, companyId: actor.companyId, deletedAt: null }, select: { qrToken: true } });
    if (!product) throw new NotFoundError("Produit");
    return svg(productVerificationUrl(product.qrToken));
  }

  async batchQr(actor: RequestActor, id: string): Promise<string> {
    const batch = await prisma.inventoryBatch.findFirst({ where: { id, companyId: actor.companyId }, select: { id: true } });
    if (!batch) throw new NotFoundError("Lot");
    return svg(`${BATCH_QR_PREFIX}${batch.id}`);
  }
}
