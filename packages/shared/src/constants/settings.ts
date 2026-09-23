/**
 * Le registre des paramètres (§31 système).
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

export const SETTING_CATEGORIES = [
  "general",
  "sales",
  "stock",
  "procurement",
  "finance",
  "notifications",
  "security",
] as const;
export type SettingCategory = (typeof SETTING_CATEGORIES)[number];

export const SETTING_DEFINITIONS: readonly SettingDefinition[] = [
  // --- Général ---------------------------------------------------------------
  { key: "general.dateFormat", category: "general", type: "enum", default: "dd/MM/yyyy", options: ["dd/MM/yyyy", "yyyy-MM-dd"], description: "Format des dates sur les documents imprimés" },
  { key: "general.documentFooter", category: "general", type: "text", default: "", description: "Mention imprimée au pied de chaque document" },
  { key: "general.companyCode", category: "general", type: "string", default: "MED", description: "Code société en tête des numéros de documents (MED-FAC-2026-000001)", sensitive: true },

  // --- Ventes ----------------------------------------------------------------
  { key: "sales.taxEnabled", category: "sales", type: "boolean", default: true, description: "Appliquer la taxe sur les ventes" },
  { key: "sales.defaultTaxRate", category: "sales", type: "money", default: "19.25", description: "Taux de taxe par défaut (%) pour un produit sans taux propre" },
  { key: "sales.taxLabel", category: "sales", type: "string", default: "TVA", description: "Nom de la taxe sur les factures" },
  { key: "sales.quotationValidityDays", category: "sales", type: "number", default: 30, min: 1, max: 365, description: "Validité d'un devis en jours" },
  { key: "sales.defaultPaymentTermDays", category: "sales", type: "number", default: 30, min: 0, max: 365, description: "Échéance par défaut d'une facture à crédit (jours)" },
  { key: "sales.creditControlEnabled", category: "sales", type: "boolean", default: true, description: "Bloquer une commande à crédit qui dépasse la limite du client", sensitive: true },
  { key: "sales.allowPartialDelivery", category: "sales", type: "boolean", default: true, description: "Autoriser les livraisons partielles et les reliquats" },
  { key: "sales.maxDiscountPercent", category: "sales", type: "number", default: 20, min: 0, max: 100, description: "Remise maximale (%) sans approbation du responsable commercial" },

  // --- Stock -----------------------------------------------------------------
  { key: "stock.allowNegative", category: "stock", type: "boolean", default: false, description: "Autoriser un stock négatif (déconseillé)", sensitive: true },
  { key: "stock.expiryWarningDays", category: "stock", type: "number", default: 90, min: 1, max: 730, description: "Jours avant expiration qui déclenchent une alerte" },
  { key: "stock.minSellableShelfLifeDays", category: "stock", type: "number", default: 30, min: 0, max: 730, description: "Durée de vie restante minimale (jours) pour qu'un lot soit vendable" },
  { key: "stock.returnsToQuarantine", category: "stock", type: "boolean", default: true, description: "Un retour client entre toujours en quarantaine", sensitive: true },
  { key: "stock.receiptsToQuarantine", category: "stock", type: "boolean", default: true, description: "Une réception entre en quarantaine jusqu'au contrôle qualité", sensitive: true },
  { key: "stock.slowMovingDays", category: "stock", type: "number", default: 90, min: 7, max: 730, description: "Jours sans sortie pour qualifier un produit à rotation lente" },
  { key: "stock.adjustmentApprovalThreshold", category: "stock", type: "money", default: "100000.00", description: "Valeur au-delà de laquelle un ajustement exige l'approbation du responsable entrepôt" },

  // --- Approvisionnement -----------------------------------------------------
  { key: "procurement.orderApprovalThreshold", category: "procurement", type: "money", default: "1000000.00", description: "Montant au-delà duquel un bon de commande exige l'approbation de la finance" },
  { key: "procurement.requireQuotationComparison", category: "procurement", type: "boolean", default: false, description: "Exiger au moins deux devis fournisseurs avant un bon de commande" },
  { key: "procurement.defaultLandedCostMethod", category: "procurement", type: "enum", default: "VALUE", options: ["VALUE", "QUANTITY", "WEIGHT"], description: "Méthode de répartition des frais d'importation" },

  // --- Finance ---------------------------------------------------------------
  { key: "finance.allowAdvancePayment", category: "finance", type: "boolean", default: true, description: "Enregistrer une avance non liée à une facture", sensitive: true },
  { key: "finance.paymentApprovalThreshold", category: "finance", type: "money", default: "500000.00", description: "Montant d'un paiement sortant exigeant l'autorisation du responsable finance" },
  { key: "finance.fiscalYearStartMonth", category: "finance", type: "number", default: 1, min: 1, max: 12, description: "Mois de début de l'exercice comptable", sensitive: true },
  { key: "finance.overdueGraceDays", category: "finance", type: "number", default: 0, min: 0, max: 90, description: "Jours de tolérance avant qu'une facture soit marquée échue" },

  // --- Notifications ---------------------------------------------------------
  { key: "notifications.lowStockEnabled", category: "notifications", type: "boolean", default: true, description: "Alerter sur les stocks faibles" },
  { key: "notifications.expiryEnabled", category: "notifications", type: "boolean", default: true, description: "Alerter sur les expirations" },
  { key: "notifications.unpaidInvoiceEnabled", category: "notifications", type: "boolean", default: true, description: "Alerter sur les factures impayées" },
  { key: "notifications.regulatoryExpiryDays", category: "notifications", type: "number", default: 60, min: 1, max: 365, description: "Jours avant l'expiration d'un document réglementaire qui déclenchent une alerte" },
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
