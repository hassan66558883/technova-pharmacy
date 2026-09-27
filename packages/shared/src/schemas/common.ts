import { z } from "zod";

/** Primitives partagées par les schémas de tous les modules. */

export const uuidSchema = z.uuid({ message: "Identifiant invalide" });

export const idParamSchema = z.object({ id: uuidSchema });

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
  sort: z.string().max(64).optional(),
  order: z.enum(["asc", "desc"]).default("desc"),
  q: z.string().trim().max(120).optional(),
});
export type PaginationQuery = z.infer<typeof paginationSchema>;

export const dateRangeSchema = z.object({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});

/** Montant décimal tel que stocké : jusqu'à 14 chiffres entiers et 2 décimales. */
export const moneySchema = z
  .string()
  .trim()
  .regex(/^-?\d{1,14}(\.\d{1,2})?$/, "Montant décimal avec au plus 2 décimales");

export const positiveMoneySchema = moneySchema.refine((v) => Number(v) > 0, "Le montant doit être positif");
export const nonNegativeMoneySchema = moneySchema.refine((v) => Number(v) >= 0, "Le montant ne peut pas être négatif");

/** Quantité décimale : jusqu'à 3 décimales. */
export const quantitySchema = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,3})?$/, "Quantité décimale avec au plus 3 décimales");

export const positiveQuantitySchema = quantitySchema.refine((v) => Number(v) > 0, "La quantité doit être positive");

/** Pourcentage 0–100 avec 2 décimales. */
export const percentSchema = z
  .string()
  .trim()
  .regex(/^\d{1,3}(\.\d{1,2})?$/, "Pourcentage invalide")
  .refine((v) => Number(v) <= 100, "Le pourcentage ne peut pas dépasser 100");

/** Taux de change à 6 décimales. */
export const rateSchema = z
  .string()
  .trim()
  .regex(/^\d{1,10}(\.\d{1,6})?$/, "Taux invalide")
  .refine((v) => Number(v) > 0, "Le taux doit être positif");

export const phoneSchema = z
  .string()
  .trim()
  .min(6, "Numéro de téléphone trop court")
  .max(24)
  .regex(/^[+0-9 ()-]+$/, "Le numéro contient des caractères invalides");

export const passwordSchema = z
  .string()
  .min(10, "Le mot de passe doit contenir au moins 10 caractères")
  .max(128)
  .regex(/[a-z]/, "Le mot de passe doit contenir une minuscule")
  .regex(/[A-Z]/, "Le mot de passe doit contenir une majuscule")
  .regex(/[0-9]/, "Le mot de passe doit contenir un chiffre");

export const emailSchema = z.email({ message: "Adresse courriel invalide" }).trim().toLowerCase();

export const codeSchema = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .regex(/^[A-Za-z0-9._\-/]+$/, "Le code ne peut contenir que lettres, chiffres, points, tirets");

export const dateOnlySchema = z.iso.date({ message: "Date invalide (AAAA-MM-JJ)" });

/**
 * Un booléen qui arrive dans une chaîne de requête. PAS z.coerce.boolean() :
 * la chaîne "false" serait convertie en true.
 */
export const booleanQuery = (fallback: boolean) =>
  z
    .union([z.boolean(), z.string()])
    .default(fallback)
    .transform((value) =>
      typeof value === "boolean" ? value : ["true", "1", "yes", "on"].includes(value.toLowerCase()),
    );

export const languageSchema = z.enum(["fr", "ar"]);

/**
 * Le schéma de modification dérivé d'un schéma de création.
 *
 * PAS `schema.partial()` : en zod 4, `.partial()` conserve les `.default()`,
 * et un PATCH sans le champ remettrait la valeur par défaut à la place de la
 * valeur existante (un client repasserait « pharmacie », une agence perdrait
 * son statut principal). Les valeurs par défaut sont retirées, puis chaque
 * champ devient optionnel : absent veut dire « ne pas toucher ».
 */
export function partialUpdate<T extends z.ZodRawShape>(schema: z.ZodObject<T>) {
  const shape: Record<string, z.ZodType> = {};
  for (const [key, field] of Object.entries(schema.shape)) {
    const inner = field instanceof z.ZodDefault ? (field.def.innerType as z.ZodType) : (field as z.ZodType);
    shape[key] = inner.optional();
  }
  return z.object(shape as { [K in keyof T]: z.ZodOptional<T[K] extends z.ZodDefault<infer U> ? (U extends z.ZodType ? U : z.ZodType) : T[K]> });
}
