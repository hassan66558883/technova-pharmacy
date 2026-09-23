import { z } from "zod";
import { findSetting } from "../constants/settings.js";

/** Une écriture de paramètre : la valeur est validée contre le registre. */
export const updateSettingsSchema = z.object({
  values: z.record(z.string().min(3).max(80), z.unknown()),
});
export type UpdateSettingsInput = z.infer<typeof updateSettingsSchema>;

/**
 * Valide une valeur contre la définition d'un paramètre. Renvoie la valeur
 * normalisée ou un message d'erreur.
 */
export function validateSettingValue(key: string, value: unknown): { ok: true; value: unknown } | { ok: false; message: string } {
  const def = findSetting(key);
  if (!def) return { ok: false, message: "Paramètre inconnu" };
  switch (def.type) {
    case "boolean":
      return typeof value === "boolean" ? { ok: true, value } : { ok: false, message: "Booléen attendu" };
    case "number": {
      const n = typeof value === "number" ? value : Number(value);
      if (!Number.isFinite(n)) return { ok: false, message: "Nombre attendu" };
      if (def.min != null && n < def.min) return { ok: false, message: `Minimum ${def.min}` };
      if (def.max != null && n > def.max) return { ok: false, message: `Maximum ${def.max}` };
      return { ok: true, value: n };
    }
    case "money": {
      const s = String(value).trim();
      if (!/^-?\d{1,14}(\.\d{1,2})?$/.test(s)) return { ok: false, message: "Montant décimal attendu" };
      return { ok: true, value: s };
    }
    case "enum":
      return def.options?.includes(String(value))
        ? { ok: true, value: String(value) }
        : { ok: false, message: `Valeurs possibles : ${def.options?.join(", ")}` };
    case "string":
      return typeof value === "string" && value.length <= 200
        ? { ok: true, value }
        : { ok: false, message: "Texte court attendu" };
    case "text":
      return typeof value === "string" && value.length <= 5000
        ? { ok: true, value }
        : { ok: false, message: "Texte attendu" };
    default:
      return { ok: false, message: "Type inconnu" };
  }
}
