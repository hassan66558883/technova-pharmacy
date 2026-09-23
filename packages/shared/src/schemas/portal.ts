import { z } from "zod";
import { dateRangeSchema, paginationSchema, positiveQuantitySchema, uuidSchema } from "./common.js";

/**
 * Portail client (§10, §27).
 *
 * Un compte du portail est un utilisateur ordinaire au rôle CUSTOMER_USER,
 * rattaché à un client. Aucune route du portail n'accepte d'identifiant de
 * client : le périmètre vient de l'acteur, jamais de la requête — un compte ne
 * peut donc pas demander les commandes d'un autre.
 */

export const portalCatalogueSchema = paginationSchema.extend({
  categoryId: uuidSchema.optional(),
});
export type PortalCatalogueQuery = z.infer<typeof portalCatalogueSchema>;

export const portalOrderLineSchema = z.object({
  productId: uuidSchema,
  quantity: positiveQuantitySchema,
  notes: z.string().trim().max(500).nullable().optional(),
});
export type PortalOrderLineInput = z.infer<typeof portalOrderLineSchema>;

/**
 * Une commande du portail ne porte ni entrepôt, ni prix, ni mode de paiement :
 * le serveur prend l'entrepôt principal, la tarification du client et son
 * autorisation de crédit. Le client ne fixe pas ses propres prix.
 */
export const createPortalOrderSchema = z.object({
  deliveryAddressId: uuidSchema.nullable().optional(),
  requestedDeliveryAt: z.iso.date({ message: "Date invalide (AAAA-MM-JJ)" }).nullable().optional(),
  customerReference: z.string().trim().max(80).nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
  items: z.array(portalOrderLineSchema).min(1, "Au moins une ligne est requise").max(200),
});
export type CreatePortalOrderInput = z.infer<typeof createPortalOrderSchema>;

export const portalListSchema = paginationSchema.merge(dateRangeSchema);
export type PortalListQuery = z.infer<typeof portalListSchema>;

export const portalStatementSchema = dateRangeSchema;
export type PortalStatementQuery = z.infer<typeof portalStatementSchema>;

export const PORTAL_DOCUMENT_KINDS = ["quotation", "order", "delivery", "invoice", "credit-note"] as const;
export type PortalDocumentKind = (typeof PORTAL_DOCUMENT_KINDS)[number];

export const portalDocumentsSchema = z.object({
  kind: z.enum(PORTAL_DOCUMENT_KINDS).optional(),
  ...dateRangeSchema.shape,
});
export type PortalDocumentsQuery = z.infer<typeof portalDocumentsSchema>;
