import type { TFunction } from "i18next";
import { ApiError } from "./api";

/**
 * Transforme toute valeur levée en message à montrer, dans la langue de
 * l'utilisateur. L'API joint une clé stable partout où une règle a un sens
 * exact ; le client la traduit et retombe sur le texte du serveur sinon.
 */
export function apiErrorMessage(error: unknown, t: TFunction): string {
  if (!(error instanceof ApiError)) return t("errors.networkBody");
  if (error.code === "NETWORK_ERROR") return t("errors.networkBody");
  if (error.messageKey) {
    const translated = t(error.messageKey, { defaultValue: "", ...(error.messageParams ?? {}) });
    if (translated) return translated;
  }
  if (error.code === "VALIDATION_ERROR" && error.details?.length) {
    return `${t("errors.validation")} : ${error.details.map((d) => d.message).join(" · ")}`;
  }
  return error.message;
}
