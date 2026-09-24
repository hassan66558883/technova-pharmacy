/**
 * Le registre des paramètres d'une pharmacie.
 *
 * Chaque valeur configurable est déclarée ici une fois : son type, sa valeur
 * par défaut, sa catégorie. L'API valide les écritures contre cette liste, le
 * client rend le formulaire à partir d'elle, et la base ne conserve que les
 * surcharges — une clé inconnue est refusée, jamais stockée en silence.
 */

export type SettingType = "string" | "text" | "number" | "boolean" | "money" | "enum";

export interface SettingDefinition {
  key: string;
  category: SettingCategory;
  type: SettingType;
  default: unknown;
  options?: readonly string[];
  min?: number;
  max?: number;
  /** Description française ; traduite côté client par clé. */
  description: string;
  /** Paramètres à ne pas changer à la légère une fois des transactions enregistrées. */
  sensitive?: boolean;
}

export const SETTING_CATEGORIES = ["general", "pos", "stock", "procurement", "finance", "notifications", "security"] as const;
export type SettingCategory = (typeof SETTING_CATEGORIES)[number];

export const SETTING_DEFINITIONS: readonly SettingDefinition[] = [
  // --- Général ---------------------------------------------------------------
  { key: "general.dateFormat", category: "general", type: "enum", default: "dd/MM/yyyy", options: ["dd/MM/yyyy", "yyyy-MM-dd", "MM/dd/yyyy"], description: "Format des dates sur les documents imprimés" },

  // --- Comptoir --------------------------------------------------------------
  { key: "pos.taxEnabled", category: "pos", type: "boolean", default: true, description: "Appliquer la taxe sur les ventes" },
  { key: "pos.defaultTaxRate", category: "pos", type: "money", default: "0.00", description: "Taux de taxe par défaut (%) pour un produit sans taux propre" },
  { key: "pos.taxLabel", category: "pos", type: "string", default: "TVA", description: "Nom de la taxe sur les tickets et factures" },
  { key: "pos.pricesIncludeTax", category: "pos", type: "boolean", default: true, description: "Les prix de vente affichés incluent déjà la taxe", sensitive: true },
  { key: "pos.requireSession", category: "pos", type: "boolean", default: true, description: "Exiger une session de caisse ouverte pour vendre" },
  { key: "pos.maxDiscountPercent", category: "pos", type: "number", default: 10, min: 0, max: 100, description: "Remise maximale (%) au comptoir sans la permission d'accorder une remise" },
  { key: "pos.allowCreditSales", category: "pos", type: "boolean", default: true, description: "Autoriser la vente à crédit aux clients qui y sont habilités" },
  { key: "pos.cancelWindowHours", category: "pos", type: "number", default: 24, min: 0, max: 720, description: "Délai (heures) pendant lequel une vente peut être annulée" },
  { key: "pos.receiptNumberPrefix", category: "pos", type: "string", default: "TCK", description: "Préfixe affiché des tickets (la séquence reste propre à la pharmacie)", sensitive: true },
  { key: "pos.invoiceNumberPrefix", category: "pos", type: "string", default: "FAC", description: "Préfixe affiché des factures", sensitive: true },
  { key: "pos.roundingStep", category: "pos", type: "money", default: "0.00", description: "Arrondi du total à payer en espèces (0 = pas d'arrondi)" },

  // --- Stock -----------------------------------------------------------------
  { key: "stock.allowNegative", category: "stock", type: "boolean", default: false, description: "Autoriser un stock négatif (déconseillé)", sensitive: true },
  { key: "stock.expiryWarningDays", category: "stock", type: "number", default: 90, min: 1, max: 730, description: "Horizon d'alerte d'expiration (jours)" },
  { key: "stock.expiryBands", category: "stock", type: "string", default: "30,60,90", description: "Tranches du tableau des expirations (jours, séparés par des virgules)" },
  { key: "stock.minSellableShelfLifeDays", category: "stock", type: "number", default: 0, min: 0, max: 730, description: "Durée de vie restante minimale (jours) pour qu'un lot soit vendable" },
  { key: "stock.lowStockThreshold", category: "stock", type: "number", default: 5, min: 0, max: 100000, description: "Seuil de stock faible par défaut pour un produit sans stock minimum" },
  { key: "stock.returnsToQuarantine", category: "stock", type: "boolean", default: false, description: "Un retour client revendable passe d'abord en quarantaine", sensitive: true },
  { key: "stock.receiptsToQuarantine", category: "stock", type: "boolean", default: false, description: "Une réception entre en quarantaine jusqu'au contrôle", sensitive: true },
  { key: "stock.slowMovingDays", category: "stock", type: "number", default: 90, min: 7, max: 730, description: "Jours sans sortie pour qualifier un produit à rotation lente" },
  { key: "stock.adjustmentApprovalThreshold", category: "stock", type: "money", default: "50000.00", description: "Valeur au-delà de laquelle un ajustement exige une approbation" },

  // --- Achats ----------------------------------------------------------------
  { key: "procurement.orderApprovalThreshold", category: "procurement", type: "money", default: "500000.00", description: "Montant au-delà duquel un bon de commande exige une approbation" },

  // --- Finance ---------------------------------------------------------------
  { key: "finance.allowAdvancePayment", category: "finance", type: "boolean", default: true, description: "Enregistrer une avance non liée à une vente", sensitive: true },
  { key: "finance.paymentApprovalThreshold", category: "finance", type: "money", default: "500000.00", description: "Montant d'un paiement sortant exigeant une autorisation" },
  { key: "finance.overdueGraceDays", category: "finance", type: "number", default: 0, min: 0, max: 90, description: "Jours de tolérance avant qu'une créance soit marquée échue" },

  // --- Notifications ---------------------------------------------------------
  { key: "notifications.lowStockEnabled", category: "notifications", type: "boolean", default: true, description: "Alerter sur les stocks faibles et les ruptures" },
  { key: "notifications.expiryEnabled", category: "notifications", type: "boolean", default: true, description: "Alerter sur les expirations" },
  { key: "notifications.purchasePendingEnabled", category: "notifications", type: "boolean", default: true, description: "Alerter sur les bons de commande en attente" },
  { key: "notifications.paymentPendingEnabled", category: "notifications", type: "boolean", default: true, description: "Alerter sur les créances et dettes échues" },
  { key: "notifications.emailEnabled", category: "notifications", type: "boolean", default: false, description: "Envoyer aussi les alertes par courriel" },
  { key: "notifications.smsEnabled", category: "notifications", type: "boolean", default: false, description: "Envoyer aussi les alertes par SMS" },

  // --- Sécurité --------------------------------------------------------------
  { key: "security.sessionIdleMinutes", category: "security", type: "number", default: 30, min: 5, max: 480, description: "Déconnecter un poste après cette durée d'inactivité" },
  { key: "security.mfaRequiredForAdmins", category: "security", type: "boolean", default: false, description: "Exiger l'authentification à deux facteurs pour les administrateurs", sensitive: true },
] as const;

export const SETTING_KEYS = SETTING_DEFINITIONS.map((s) => s.key);

export function findSetting(key: string): SettingDefinition | undefined {
  return SETTING_DEFINITIONS.find((definition) => definition.key === key);
}

export function settingsByCategory(): Array<{ category: SettingCategory; settings: SettingDefinition[] }> {
  return SETTING_CATEGORIES.map((category) => ({
    category,
    settings: SETTING_DEFINITIONS.filter((definition) => definition.category === category),
  })).filter((group) => group.settings.length > 0);
}

/** Les tranches d'expiration configurées (« 30,60,90 » → [30, 60, 90]), triées et valides. */
export function parseExpiryBands(value: unknown): number[] {
  const bands = String(value ?? "30,60,90")
    .split(",")
    .map((part) => Number(part.trim()))
    .filter((n) => Number.isInteger(n) && n > 0 && n <= 730);
  const unique = [...new Set(bands)].sort((a, b) => a - b);
  return unique.length > 0 ? unique : [30, 60, 90];
}
