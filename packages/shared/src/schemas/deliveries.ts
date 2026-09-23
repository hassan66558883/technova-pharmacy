import { z } from "zod";
import { DELIVERY_STATUSES } from "../constants/statuses.js";
import { booleanQuery, dateOnlySchema, dateRangeSchema, paginationSchema, phoneSchema, positiveQuantitySchema, quantitySchema, uuidSchema, partialUpdate } from "./common.js";

/**
 * Livraisons et logistique (§21, §42, §43) : chauffeurs, véhicules, bons de
 * livraison depuis une commande réservée, préparation, expédition, preuve de
 * livraison, échec et retour, vérification publique par QR.
 */

export const DRIVER_STATUSES = ["ACTIVE", "INACTIVE"] as const;
export type DriverStatus = (typeof DRIVER_STATUSES)[number];

export const VEHICLE_STATUSES = ["ACTIVE", "INACTIVE", "MAINTENANCE"] as const;
export type VehicleStatus = (typeof VEHICLE_STATUSES)[number];

/** Une livraison encore ouverte : ni livrée, ni échouée, ni retournée, ni annulée. */
export const OPEN_DELIVERY_STATUSES = ["PREPARING", "READY", "SHIPPED", "IN_TRANSIT"] as const;

/** Sous 30 jours, un permis, une assurance ou une visite technique déclenche une alerte. */
export const FLEET_EXPIRY_ALERT_DAYS = 30;

const reasonText = z.string().trim().min(3, "Un motif d'au moins 3 caractères est requis").max(500);
const optionalNotes = z.string().trim().max(2000).nullable().optional();
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const capacitySchema = z
  .string()
  .trim()
  .regex(/^\d{1,10}(\.\d{1,2})?$/, "Capacité décimale avec au plus 2 décimales")
  .nullable()
  .optional();
const coordinateSchema = z
  .string()
  .trim()
  .regex(/^-?\d{1,3}(\.\d{1,6})?$/, "Coordonnée invalide")
  .nullable()
  .optional();

// --- Chauffeurs ----------------------------------------------------------------------

export const createDriverSchema = z.object({
  name: z.string().trim().min(2, "Nom requis").max(120),
  phone: phoneSchema.nullable().optional(),
  licenseNumber: optionalText(60),
  licenseExpiresAt: dateOnlySchema.nullable().optional(),
  /** Compte utilisateur au rôle DRIVER ; permet la vue « ma tournée ». */
  userId: uuidSchema.nullable().optional(),
  status: z.enum(DRIVER_STATUSES).default("ACTIVE"),
  notes: optionalNotes,
});
export type CreateDriverInput = z.infer<typeof createDriverSchema>;

export const updateDriverSchema = partialUpdate(createDriverSchema);
export type UpdateDriverInput = z.infer<typeof updateDriverSchema>;

export const listDriversSchema = paginationSchema.extend({
  status: z.enum(DRIVER_STATUSES).optional(),
});
export type ListDriversQuery = z.infer<typeof listDriversSchema>;

// --- Véhicules -----------------------------------------------------------------------

export const createVehicleSchema = z.object({
  plateNumber: z.string().trim().min(2, "Immatriculation requise").max(20),
  model: optionalText(80),
  capacityKg: capacitySchema,
  refrigerated: z.boolean().default(false),
  insuranceExpiresAt: dateOnlySchema.nullable().optional(),
  inspectionExpiresAt: dateOnlySchema.nullable().optional(),
  status: z.enum(VEHICLE_STATUSES).default("ACTIVE"),
  notes: optionalNotes,
});
export type CreateVehicleInput = z.infer<typeof createVehicleSchema>;

export const updateVehicleSchema = partialUpdate(createVehicleSchema);
export type UpdateVehicleInput = z.infer<typeof updateVehicleSchema>;

export const listVehiclesSchema = paginationSchema.extend({
  status: z.enum(VEHICLE_STATUSES).optional(),
  refrigerated: booleanQuery(false),
});
export type ListVehiclesQuery = z.infer<typeof listVehiclesSchema>;

// --- Bons de livraison --------------------------------------------------------------

export const listDeliveriesSchema = paginationSchema.merge(dateRangeSchema).extend({
  status: z.enum(DELIVERY_STATUSES).optional(),
  driverId: uuidSchema.optional(),
  customerId: uuidSchema.optional(),
  warehouseId: uuidSchema.optional(),
  salesOrderId: uuidSchema.optional(),
});
export type ListDeliveriesQuery = z.infer<typeof listDeliveriesSchema>;

export const orderIdParamSchema = z.object({ orderId: uuidSchema });
export const qrTokenParamSchema = z.object({ qrToken: uuidSchema });

/**
 * Création depuis une commande réservée. Sans `items`, toutes les allocations
 * RESERVED non encore livrées partent ; avec, une sous-quantité par allocation
 * (livraison partielle : le reste demeure réservé, §19).
 */
export const createDeliveryFromOrderSchema = z.object({
  deliveryAddressId: uuidSchema.nullable().optional(),
  plannedAt: dateOnlySchema.nullable().optional(),
  notes: optionalNotes,
  items: z.array(z.object({ allocationId: uuidSchema, quantity: positiveQuantitySchema })).max(500).optional(),
});
export type CreateDeliveryFromOrderInput = z.infer<typeof createDeliveryFromOrderSchema>;

export const assignDeliverySchema = z.object({
  driverId: uuidSchema.nullable().optional(),
  vehicleId: uuidSchema.nullable().optional(),
  routeName: optionalText(120),
  routeOrder: z.coerce.number().int().min(0).max(9999).nullable().optional(),
  plannedAt: dateOnlySchema.nullable().optional(),
});
export type AssignDeliveryInput = z.infer<typeof assignDeliverySchema>;

/** Liste de préparation validée : lignes absentes = préparées en totalité. */
export const prepareDeliverySchema = z.object({
  packages: z.coerce.number().int().min(1).max(999).nullable().optional(),
  items: z.array(z.object({ itemId: uuidSchema, pickedQuantity: quantitySchema })).max(500).default([]),
});
export type PrepareDeliveryInput = z.infer<typeof prepareDeliverySchema>;

const deliveredItemSchema = z.object({ itemId: uuidSchema, deliveredQuantity: quantitySchema });

/**
 * Preuve de livraison. Arrive en multipart (signature et photo en fichiers) :
 * `items` peut donc être une chaîne JSON, décodée avant validation.
 */
export const deliverDeliverySchema = z.object({
  podRecipientName: z.string().trim().min(2, "Nom du réceptionnaire requis").max(120),
  podComment: optionalText(1000),
  podLatitude: coordinateSchema,
  podLongitude: coordinateSchema,
  items: z.preprocess(
    (value) => {
      if (typeof value !== "string") return value ?? [];
      try {
        return JSON.parse(value) as unknown;
      } catch {
        return value;
      }
    },
    z.array(deliveredItemSchema).max(500).default([]),
  ),
});
export type DeliverDeliveryInput = z.infer<typeof deliverDeliverySchema>;

/** Échec : motivé ; par défaut la marchandise revient en stock et la réservation est recréée. */
export const failDeliverySchema = z.object({
  reason: reasonText,
  restock: z.boolean().default(true),
});
export type FailDeliveryInput = z.infer<typeof failDeliverySchema>;

export const returnDeliverySchema = z.object({
  reason: reasonText,
  restock: z.boolean().default(true),
});
export type ReturnDeliveryInput = z.infer<typeof returnDeliverySchema>;

export const cancelDeliverySchema = z.object({ reason: reasonText });
export type CancelDeliveryInput = z.infer<typeof cancelDeliverySchema>;

export const driverRouteSchema = z.object({
  driverId: uuidSchema.optional(),
  date: dateOnlySchema.optional(),
});
export type DriverRouteQuery = z.infer<typeof driverRouteSchema>;
