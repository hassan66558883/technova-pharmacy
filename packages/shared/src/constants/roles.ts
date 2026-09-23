import { ALL_PERMISSIONS, WILDCARD_PERMISSION } from "./permissions.js";

/**
 * Les treize rôles livrés avec le système (§27). Ils sont semés comme des
 * lignes ordinaires : un administrateur peut modifier leurs permissions, en
 * ajouter, en retirer. SUPER_ADMIN est la seule exception — il détient le joker
 * et ne peut être ni supprimé ni modifié.
 */
export const ROLE_CODES = [
  "SUPER_ADMIN",
  "GENERAL_MANAGER",
  "FINANCE_MANAGER",
  "ACCOUNTANT",
  "SALES_MANAGER",
  "SALES_REP",
  "PROCUREMENT_MANAGER",
  "WAREHOUSE_MANAGER",
  "STOREKEEPER",
  "LOGISTICS_MANAGER",
  "DRIVER",
  "COMPLIANCE_MANAGER",
  "CUSTOMER_USER",
] as const;

export type RoleCode = (typeof ROLE_CODES)[number];

export const SUPER_ADMIN_ROLE: RoleCode = "SUPER_ADMIN";

export interface RoleSeed {
  code: RoleCode;
  name: string;
  nameAr: string;
  description: string;
  permissions: string[];
  isSystem: boolean;
}

const only = (...prefixes: string[]) =>
  ALL_PERMISSIONS.filter((key) => prefixes.some((prefix) => key === prefix || key.startsWith(`${prefix}.`)));

const viewOf = (...modules: string[]) => modules.map((m) => `${m}.view`);

const generalManager = ALL_PERMISSIONS.filter(
  (key) => !key.startsWith("users.") && !key.startsWith("roles.") && !key.startsWith("backups."),
).concat(["users.view", "roles.view", "backups.view"]);

const financeManager = [
  "dashboard.view",
  ...only("receivables", "payables", "payments", "expenses", "cash", "bank", "accounting"),
  ...viewOf("customers", "suppliers", "sales_orders", "purchase_orders", "deliveries", "sales_returns", "purchase_returns", "imports", "stock"),
  "customers.approve",
  "sales_orders.approve",
  "purchase_orders.approve",
  "approvals.view", "approvals.approve", "approvals.reject",
  "reports.view", "reports.export", "reports.print",
  "audit.view",
  "notifications.view",
  "documents.view", "documents.print",
];

const accountant = [
  "dashboard.view",
  ...only("receivables", "payables").filter((k) => !k.endsWith(".approve") && !k.endsWith(".cancel")),
  "payments.view", "payments.create", "payments.update", "payments.export", "payments.print",
  "expenses.view", "expenses.create", "expenses.update", "expenses.export", "expenses.print",
  "cash.view", "cash.create", "cash.update", "cash.export",
  "bank.view", "bank.create", "bank.update", "bank.export",
  "accounting.view", "accounting.create", "accounting.update", "accounting.export", "accounting.print", "accounting.post",
  ...viewOf("customers", "suppliers", "sales_orders", "purchase_orders", "imports"),
  "reports.view", "reports.export", "reports.print",
  "notifications.view",
  "documents.view", "documents.print",
];

const salesManager = [
  "dashboard.view",
  ...only("customers", "sales_quotations", "sales_orders", "sales_reps", "sales_returns"),
  ...viewOf("products", "categories", "brands", "stock", "batches", "expiry", "deliveries", "receivables", "payments"),
  "payments.create",
  "deliveries.create",
  "approvals.view", "approvals.approve", "approvals.reject",
  "reports.view", "reports.export", "reports.print",
  "notifications.view",
  "documents.view", "documents.create", "documents.print",
];

const salesRep = [
  "dashboard.view",
  "customers.view", "customers.create", "customers.update",
  "sales_quotations.view", "sales_quotations.create", "sales_quotations.update", "sales_quotations.print",
  "sales_orders.view", "sales_orders.create", "sales_orders.update", "sales_orders.print",
  "sales_returns.view", "sales_returns.create",
  // Son espace : visites, prospects ; les objectifs et commissions restent au responsable (`manage`).
  "sales_reps.view", "sales_reps.create", "sales_reps.update",
  ...viewOf("products", "categories", "brands", "stock", "deliveries", "receivables"),
  "payments.view", "payments.create",
  "notifications.view",
  "documents.view", "documents.print",
];

const procurementManager = [
  "dashboard.view",
  ...only("suppliers", "purchase_requests", "supplier_quotations", "purchase_orders", "imports", "purchase_returns"),
  "goods_receipts.view", "goods_receipts.create", "goods_receipts.receive", "goods_receipts.print",
  ...viewOf("products", "categories", "brands", "manufacturers", "stock", "batches", "expiry", "payables", "quality", "regulatory"),
  "products.create", "products.update",
  "approvals.view", "approvals.approve", "approvals.reject",
  "reports.view", "reports.export", "reports.print",
  "notifications.view",
  "documents.view", "documents.create", "documents.print",
];

const warehouseManager = [
  "dashboard.view",
  ...only("warehouses", "locations", "stock", "batches", "expiry", "goods_receipts", "quality"),
  "products.view", "products.update", "categories.view", "brands.view", "manufacturers.view",
  "deliveries.view", "deliveries.create", "deliveries.update", "deliveries.print",
  "sales_orders.view", "sales_orders.release",
  "purchase_orders.view",
  "sales_returns.view", "sales_returns.receive", "sales_returns.release", "sales_returns.block",
  "purchase_returns.view", "purchase_returns.create",
  "approvals.view", "approvals.approve", "approvals.reject",
  "reports.view", "reports.export", "reports.print",
  "notifications.view",
  "documents.view", "documents.print",
];

const storekeeper = [
  "dashboard.view",
  "warehouses.view", "locations.view",
  "stock.view", "stock.adjust", "stock.transfer", "stock.print",
  "batches.view", "batches.update", "expiry.view",
  "goods_receipts.view", "goods_receipts.create", "goods_receipts.receive", "goods_receipts.print",
  "quality.view",
  "products.view", "categories.view",
  "deliveries.view", "deliveries.update", "deliveries.print",
  "sales_orders.view",
  "sales_returns.view", "sales_returns.receive",
  "notifications.view",
  "documents.view", "documents.print",
];

const logisticsManager = [
  "dashboard.view",
  ...only("deliveries"),
  "sales_orders.view", "customers.view", "products.view", "stock.view", "warehouses.view",
  "sales_returns.view", "sales_returns.create",
  "reports.view", "reports.export", "reports.print",
  "notifications.view",
  "documents.view", "documents.print",
];

const driver = [
  "deliveries.view", "deliveries.update", "deliveries.print",
  "customers.view",
  "notifications.view",
];

const complianceManager = [
  "dashboard.view",
  ...only("regulatory", "quality", "documents"),
  "batches.view", "batches.block", "batches.release",
  "products.view", "products.update", "manufacturers.view", "suppliers.view", "imports.view",
  "expiry.view", "expiry.export",
  "stock.view",
  "reports.view", "reports.export", "reports.print",
  "audit.view",
  "notifications.view",
];

const customerUser = [
  "sales_orders.view", "sales_orders.create",
  "sales_quotations.view",
  "deliveries.view",
  "receivables.view", "receivables.print",
  "products.view",
  "documents.view", "documents.print",
  "notifications.view",
];

export const ROLE_SEEDS: RoleSeed[] = [
  { code: "SUPER_ADMIN", name: "Super Administrateur", nameAr: "المشرف العام", description: "Accès complet, y compris la sécurité et les sauvegardes.", permissions: [WILDCARD_PERMISSION], isSystem: true },
  { code: "GENERAL_MANAGER", name: "Directeur Général", nameAr: "المدير العام", description: "Pilotage de toute l'activité et approbations finales.", permissions: generalManager, isSystem: true },
  { code: "FINANCE_MANAGER", name: "Responsable Finance", nameAr: "مسؤول المالية", description: "Créances, dettes, trésorerie, autorisations de paiement.", permissions: financeManager, isSystem: true },
  { code: "ACCOUNTANT", name: "Comptable", nameAr: "محاسب", description: "Saisie des paiements, dépenses et écritures.", permissions: accountant, isSystem: true },
  { code: "SALES_MANAGER", name: "Responsable Commercial", nameAr: "مسؤول المبيعات", description: "Équipe commerciale, devis, commandes, validation crédit.", permissions: salesManager, isSystem: true },
  { code: "SALES_REP", name: "Commercial", nameAr: "مندوب مبيعات", description: "Clients, visites, devis et commandes de son portefeuille.", permissions: salesRep, isSystem: true },
  { code: "PROCUREMENT_MANAGER", name: "Responsable Approvisionnement", nameAr: "مسؤول المشتريات", description: "Fournisseurs, demandes d'achat, bons de commande, importations.", permissions: procurementManager, isSystem: true },
  { code: "WAREHOUSE_MANAGER", name: "Responsable Entrepôt", nameAr: "مسؤول المستودع", description: "Entrepôts, lots, contrôle qualité, transferts et inventaires.", permissions: warehouseManager, isSystem: true },
  { code: "STOREKEEPER", name: "Magasinier", nameAr: "أمين المخزن", description: "Réception, rangement, préparation, mouvements de stock.", permissions: storekeeper, isSystem: true },
  { code: "LOGISTICS_MANAGER", name: "Responsable Logistique", nameAr: "مسؤول اللوجستيك", description: "Livraisons, chauffeurs, véhicules, itinéraires.", permissions: logisticsManager, isSystem: true },
  { code: "DRIVER", name: "Chauffeur", nameAr: "سائق", description: "Livraisons qui lui sont affectées et preuves de livraison.", permissions: driver, isSystem: true },
  { code: "COMPLIANCE_MANAGER", name: "Responsable Conformité", nameAr: "مسؤول الامتثال", description: "Enregistrements, licences, certificats, rappels de produits.", permissions: complianceManager, isSystem: true },
  { code: "CUSTOMER_USER", name: "Utilisateur Client", nameAr: "مستخدم عميل", description: "Portail client : commandes, livraisons et relevés.", permissions: customerUser, isSystem: true },
];
