/**
 * La plateforme TECHNOVA : fonctionnalités activables, plans de départ, rôles
 * des comptes TECHNOTCHAD, règles de licence.
 *
 * TECHNOTCHAD est la société ; TECHNOVA est sa marque et sa plateforme ;
 * TECHNOVA PHARMACY est le produit revendu aux pharmacies.
 */

export const PRODUCT_NAME = "TECHNOVA PHARMACY";
export const BRAND_NAME = "TECHNOVA";
export const COMPANY_NAME = "TECHNOTCHAD";
export const TAGLINE = "Solutions intelligentes. Transformation réelle.";

// --- Fonctionnalités --------------------------------------------------------

export const FEATURE_CATEGORIES = ["CORE", "SALES", "STOCK", "PURCHASING", "FINANCE", "REPORTING", "ADVANCED"] as const;
export type FeatureCategory = (typeof FEATURE_CATEGORIES)[number];

export interface FeatureDefinition {
  code: string;
  name: string;
  nameAr: string;
  description: string;
  category: FeatureCategory;
  /** Plan le plus bas qui l'inclut dans l'offre de départ (modifiable ensuite). */
  minPlan: "BASIC" | "PROFESSIONAL" | "ENTERPRISE";
}

/**
 * Le catalogue des fonctionnalités. La table `features` en est la copie éditable
 * (nom, description, statut) ; l'appartenance aux plans se règle dans
 * l'administration TECHNOVA, jamais dans le code.
 */
export const FEATURE_CATALOGUE: readonly FeatureDefinition[] = [
  { code: "PRODUCTS", name: "Produits", nameAr: "المنتجات", description: "Catalogue de produits, catégories, fabricants.", category: "CORE", minPlan: "BASIC" },
  { code: "STOCK", name: "Stock", nameAr: "المخزون", description: "Lots, FEFO, mouvements, ajustements, inventaires.", category: "STOCK", minPlan: "BASIC" },
  { code: "POS", name: "Point de vente", nameAr: "نقطة البيع", description: "Caisse, sessions, tickets, factures.", category: "SALES", minPlan: "BASIC" },
  { code: "RETURNS", name: "Retours", nameAr: "المرتجعات", description: "Retours clients et retours fournisseurs.", category: "SALES", minPlan: "BASIC" },
  { code: "PURCHASES", name: "Achats", nameAr: "المشتريات", description: "Fournisseurs, bons de commande, réceptions, factures fournisseurs.", category: "PURCHASING", minPlan: "BASIC" },
  { code: "BASIC_REPORTS", name: "Rapports de base", nameAr: "التقارير الأساسية", description: "Ventes, stock, expiration.", category: "REPORTING", minPlan: "BASIC" },
  { code: "CUSTOMERS", name: "Clients", nameAr: "العملاء", description: "Clients enregistrés, entreprises, institutions.", category: "SALES", minPlan: "PROFESSIONAL" },
  { code: "CUSTOMER_CREDIT", name: "Ventes à crédit", nameAr: "البيع بالآجل", description: "Crédit client, créances, encaissements différés.", category: "FINANCE", minPlan: "PROFESSIONAL" },
  { code: "PRESCRIPTIONS", name: "Ordonnances", nameAr: "الوصفات الطبية", description: "Enregistrement des ordonnances et suivi des délivrances.", category: "SALES", minPlan: "PROFESSIONAL" },
  { code: "EXPIRY_MANAGEMENT", name: "Gestion de l'expiration", nameAr: "إدارة انتهاء الصلاحية", description: "Tableau des expirations et alertes.", category: "STOCK", minPlan: "PROFESSIONAL" },
  { code: "ADVANCED_STOCK", name: "Stock avancé", nameAr: "المخزون المتقدم", description: "Plusieurs entrepôts, emplacements, transferts.", category: "STOCK", minPlan: "PROFESSIONAL" },
  { code: "EXPENSES", name: "Dépenses", nameAr: "المصاريف", description: "Dépenses, caisses et banques.", category: "FINANCE", minPlan: "PROFESSIONAL" },
  { code: "ADVANCED_REPORTS", name: "Rapports avancés", nameAr: "التقارير المتقدمة", description: "Marges, fournisseurs, clients, paiements, exports.", category: "REPORTING", minPlan: "PROFESSIONAL" },
  { code: "MULTI_BRANCH", name: "Multi-agences", nameAr: "الفروع المتعددة", description: "Plusieurs agences et transferts entre agences.", category: "ADVANCED", minPlan: "PROFESSIONAL" },
  { code: "AUDIT_LOG", name: "Journal d'audit", nameAr: "سجل التدقيق", description: "Consultation du journal d'audit.", category: "ADVANCED", minPlan: "PROFESSIONAL" },
  { code: "DATA_IMPORT", name: "Importation de données", nameAr: "استيراد البيانات", description: "Import Excel du catalogue, des clients et des fournisseurs.", category: "ADVANCED", minPlan: "PROFESSIONAL" },
  { code: "CONSOLIDATED_REPORTS", name: "Rapports consolidés", nameAr: "التقارير الموحدة", description: "Vue et rapports toutes agences confondues.", category: "REPORTING", minPlan: "ENTERPRISE" },
  { code: "ADVANCED_PERMISSIONS", name: "Permissions avancées", nameAr: "الصلاحيات المتقدمة", description: "Rôles personnalisés et permissions fines.", category: "ADVANCED", minPlan: "ENTERPRISE" },
  { code: "API", name: "API et intégrations", nameAr: "الواجهة البرمجية والتكاملات", description: "Clés d'API pour les intégrations externes.", category: "ADVANCED", minPlan: "ENTERPRISE" },
  { code: "EXTERNAL_ALERTS", name: "Alertes courriel et SMS", nameAr: "تنبيهات البريد والرسائل القصيرة", description: "Envoi des alertes par courriel et SMS.", category: "ADVANCED", minPlan: "ENTERPRISE" },
];

export const FEATURE_CODES = FEATURE_CATALOGUE.map((f) => f.code);
export type FeatureCode = (typeof FEATURE_CATALOGUE)[number]["code"];

// --- Plans de départ --------------------------------------------------------

export interface PlanSeed {
  code: string;
  name: string;
  description: string;
  priceMonthly: string;
  priceQuarterly: string;
  priceAnnual: string;
  trialDays: number;
  maxUsers: number | null;
  maxBranches: number | null;
  maxWarehouses: number | null;
  maxProducts: number | null;
  sortOrder: number;
}

/**
 * Les trois plans semés à l'installation. Ce sont des DONNÉES de départ : prix,
 * limites et fonctionnalités se modifient ensuite dans l'administration TECHNOVA.
 */
export const PLAN_SEEDS: readonly PlanSeed[] = [
  { code: "BASIC", name: "Basic", description: "Une officine : comptoir, produits, stock, rapports de base.", priceMonthly: "25000.00", priceQuarterly: "70000.00", priceAnnual: "250000.00", trialDays: 14, maxUsers: 3, maxBranches: 1, maxWarehouses: 1, maxProducts: 3000, sortOrder: 1 },
  { code: "PROFESSIONAL", name: "Professional", description: "Plusieurs utilisateurs, clients, ordonnances, expiration, rapports avancés.", priceMonthly: "60000.00", priceQuarterly: "170000.00", priceAnnual: "600000.00", trialDays: 14, maxUsers: 15, maxBranches: 3, maxWarehouses: 6, maxProducts: 20000, sortOrder: 2 },
  { code: "ENTERPRISE", name: "Enterprise", description: "Réseau d'agences, permissions avancées, consolidé, API.", priceMonthly: "150000.00", priceQuarterly: "420000.00", priceAnnual: "1500000.00", trialDays: 30, maxUsers: null, maxBranches: null, maxWarehouses: null, maxProducts: null, sortOrder: 3 },
];

const PLAN_RANK = { BASIC: 1, PROFESSIONAL: 2, ENTERPRISE: 3 } as const;

/** Fonctionnalités de départ d'un plan semé. */
export function seedFeaturesForPlan(planCode: string): string[] {
  const rank = PLAN_RANK[planCode as keyof typeof PLAN_RANK];
  if (!rank) return [];
  return FEATURE_CATALOGUE.filter((f) => PLAN_RANK[f.minPlan] <= rank).map((f) => f.code);
}

// --- Abonnements et licences ------------------------------------------------

export const TENANT_STATUSES = ["ONBOARDING", "ACTIVE", "SUSPENDED", "CANCELLED"] as const;
export type TenantStatus = (typeof TENANT_STATUSES)[number];

export const SUBSCRIPTION_STATUSES = ["TRIAL", "ACTIVE", "PAST_DUE", "SUSPENDED", "EXPIRED", "CANCELLED"] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];
export const LIVE_SUBSCRIPTION_STATUSES: readonly SubscriptionStatus[] = ["TRIAL", "ACTIVE", "PAST_DUE", "SUSPENDED"];

export const BILLING_CYCLES = ["MONTHLY", "QUARTERLY", "ANNUAL"] as const;
export type BillingCycle = (typeof BILLING_CYCLES)[number];
export const BILLING_CYCLE_MONTHS: Record<BillingCycle, number> = { MONTHLY: 1, QUARTERLY: 3, ANNUAL: 12 };

export const LICENSE_STATUSES = ["TRIAL", "ACTIVE", "SUSPENDED", "EXPIRED", "CANCELLED"] as const;
export type LicenseStatus = (typeof LICENSE_STATUSES)[number];

export const SUBSCRIPTION_PAYMENT_METHODS = ["CASH", "BANK_TRANSFER", "MOBILE_MONEY", "CARD", "CHEQUE", "OTHER"] as const;

/**
 * Ce qu'une licence permet, à un instant donné :
 *   · FULL      — tout ce que le plan permet ;
 *   · READ_ONLY — licence expirée depuis moins de `graceDays` : on consulte, on
 *                 exporte, on n'écrit plus (aucune vente, aucun mouvement) ;
 *   · BLOCKED   — suspendue, annulée, ou expirée au-delà de la grâce.
 */
export type LicenseAccess = "FULL" | "READ_ONLY" | "BLOCKED";

export function licenseAccess(
  license: { status: string; expiresAt: Date | string; graceDays: number } | null,
  now: Date = new Date(),
): LicenseAccess {
  if (!license) return "BLOCKED";
  if (license.status === "SUSPENDED" || license.status === "CANCELLED") return "BLOCKED";
  const expiresAt = new Date(license.expiresAt);
  if (expiresAt.getTime() >= now.getTime()) return license.status === "EXPIRED" ? "READ_ONLY" : "FULL";
  const graceEnd = expiresAt.getTime() + license.graceDays * 86_400_000;
  return now.getTime() <= graceEnd ? "READ_ONLY" : "BLOCKED";
}

/** Les fonctionnalités effectives : celles du plan, plus les ajouts, moins les retraits. */
export function effectiveFeatures(planFeatures: readonly string[], extra: readonly string[], disabled: readonly string[]): string[] {
  const set = new Set([...planFeatures, ...extra]);
  for (const code of disabled) set.delete(code);
  return [...set].sort();
}

// --- Comptes TECHNOTCHAD ----------------------------------------------------

export const PLATFORM_ROLES = ["PLATFORM_OWNER", "PLATFORM_ADMIN", "SUPPORT", "BILLING"] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

export const PLATFORM_PERMISSIONS = [
  "tenants.view",
  "tenants.manage",
  "plans.manage",
  "features.manage",
  "subscriptions.view",
  "subscriptions.manage",
  "licenses.view",
  "licenses.manage",
  "announcements.manage",
  "support.view",
  "support.manage",
  "platform_users.manage",
  "backups.view",
  "backups.manage",
  "audit.view",
  "settings.manage",
  "monitoring.view",
] as const;
export type PlatformPermission = (typeof PLATFORM_PERMISSIONS)[number];

export const PLATFORM_ROLE_PERMISSIONS: Record<PlatformRole, readonly PlatformPermission[]> = {
  PLATFORM_OWNER: PLATFORM_PERMISSIONS,
  PLATFORM_ADMIN: PLATFORM_PERMISSIONS.filter((p) => p !== "platform_users.manage" && p !== "settings.manage"),
  SUPPORT: ["tenants.view", "subscriptions.view", "licenses.view", "support.view", "support.manage", "monitoring.view"],
  BILLING: ["tenants.view", "subscriptions.view", "subscriptions.manage", "licenses.view", "monitoring.view"],
};

export const ANNOUNCEMENT_STATUSES = ["DRAFT", "PUBLISHED", "ARCHIVED"] as const;
export const SUPPORT_TICKET_STATUSES = ["OPEN", "IN_PROGRESS", "WAITING_CUSTOMER", "RESOLVED", "CLOSED"] as const;
export const SUPPORT_TICKET_PRIORITIES = ["LOW", "NORMAL", "HIGH", "URGENT"] as const;
export const SUPPORT_TICKET_CATEGORIES = ["TECHNICAL", "BILLING", "TRAINING", "FEATURE_REQUEST", "OTHER"] as const;

/** Numérotation de la plateforme : SUB-2026-000001, LIC-…, SPY-…, TKT-… */
export const PLATFORM_DOCUMENT_TYPES = {
  SUBSCRIPTION: "SUB",
  SUBSCRIPTION_PAYMENT: "SPY",
  LICENSE: "LIC",
  SUPPORT_TICKET: "TKT",
} as const;
export type PlatformDocumentType = keyof typeof PLATFORM_DOCUMENT_TYPES;

/** Paramètres de la plateforme (valeurs par défaut ; surchargés dans platform_settings). */
export const PLATFORM_SETTING_DEFAULTS = {
  "support.email": "support@technotchad.com",
  "support.phone": "",
  "support.whatsapp": "",
  "support.hours": "Lun–Ven 08:00–18:00",
  "trial.defaultPlan": "PROFESSIONAL",
  /** Inscription libre d'une pharmacie en essai depuis la page publique. Fermée par défaut. */
  "signup.enabled": false,
  "license.defaultGraceDays": 7,
  "license.expiryWarningDays": 15,
} as const;
export type PlatformSettingKey = keyof typeof PLATFORM_SETTING_DEFAULTS;
