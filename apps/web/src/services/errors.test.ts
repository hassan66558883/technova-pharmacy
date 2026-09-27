import { describe, expect, it } from "vitest";
import i18n from "@/i18n";
import { ApiError } from "./api";
import { apiErrorMessage } from "./errors";

describe("messages d'erreur de l'API", () => {
  const t = i18n.getFixedT("fr");

  it("traduit le code de statut inséré dans le message", () => {
    const error = new ApiError("BUSINESS_RULE", "Le paiement PAY-1 est CONFIRMED", 422, { messageKey: "errors.invalidPaymentStatus", messageParams: { status: "CONFIRMED" } });
    const message = apiErrorMessage(error, t);
    expect(message).not.toContain("CONFIRMED");
    expect(message).toContain(t("status.CONFIRMED"));
  });

  it("affiche le franc CFA « FCFA », jamais « XAF »", () => {
    const error = new ApiError("BUSINESS_RULE", "Transfert impossible", 422, { messageKey: "errors.transferCurrencyMismatch", messageParams: { from: "XAF", to: "EUR" } });
    const message = apiErrorMessage(error, t);
    expect(message).toContain("FCFA");
    expect(message).toContain("EUR");
    expect(message).not.toContain("XAF");
  });

  it("retombe sur le texte du serveur sans clé connue", () => {
    expect(apiErrorMessage(new ApiError("INTERNAL_ERROR", "Erreur interne", 500), t)).toBe("Erreur interne");
  });
});
