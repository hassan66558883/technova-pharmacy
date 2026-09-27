import { CURRENCIES } from "@technova/shared";
import type { TFunction } from "i18next";
import { currencyLabel } from "@/utils/format";
import { ApiError } from "./api";

/** Paramètres qui peuvent porter un code de statut (« CONFIRMED ») ou de devise (« XAF »). */
const CODE_PARAMS = new Set(["status", "from", "to", "currency", "base", "account", "payment", "document"]);
const CURRENCY_CODES: ReadonlySet<string> = new Set(CURRENCIES);

/** Le client traduit les codes avant de les insérer : « le paiement est Confirmé », « en FCFA ». */
function translateParams(params: Record<string, unknown>, t: TFunction): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(params).map(([key, value]) => {
      if (!CODE_PARAMS.has(key) || typeof value !== "string") return [key, value];
      if (CURRENCY_CODES.has(value)) return [key, currencyLabel(value)];
      if (/^[A-Z][A-Z_]+$/.test(value)) return [key, t(`status.${value}`, { defaultValue: value })];
      return [key, value];
    }),
  );
}

/**
 * Transforme toute valeur levée en message à montrer, dans la langue de
 * l'utilisateur. L'API joint une clé stable partout où une règle a un sens
 * exact ; le client la traduit et retombe sur le texte du serveur sinon.
 */
export function apiErrorMessage(error: unknown, t: TFunction): string {
  if (!(error instanceof ApiError)) return t("errors.networkBody");
  if (error.code === "NETWORK_ERROR") return t("errors.networkBody");
  if (error.messageKey) {
    const translated = t(error.messageKey, { defaultValue: "", ...translateParams(error.messageParams ?? {}, t) });
    if (translated) return translated;
  }
  if (error.code === "VALIDATION_ERROR" && error.details?.length) {
    return `${t("errors.validation")} : ${error.details.map((d) => d.message).join(" · ")}`;
  }
  return error.message;
}
