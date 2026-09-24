import { ALL_PERMISSIONS, WILDCARD_PERMISSION } from "./permissions.js";

/**
 * Les rôles livrés avec chaque pharmacie. Ils sont semés comme des lignes
 * ordinaires : l'administrateur de la pharmacie peut modifier leurs permissions
 * (si son plan inclut les permissions avancées), en ajouter, en retirer.
 * TENANT_ADMIN est la seule exception — il détient le joker et ne peut être ni
 * supprimé ni modifié.
 *
 * PLATFORM ADMIN n'est pas ici : c'est un compte TECHNOTCHAD, dans une autre
 * table, avec son propre espace (constants/platform.ts).
 */
export const ROLE_CODES = ["TENANT_ADMIN", "MANAGER", "PHARMACIST", "CASHIER", "STOREKEEPER", "ACCOUNTANT"] as const;

export type RoleCode = (typeof ROLE_CODES)[number];

export const TENANT_ADMIN_ROLE: RoleCode = "TENANT_ADMIN";

export interface RoleSeed {
  code: RoleCode;
  name: string;
  nameEn: string;
  description: string;
  permissions: string[];
  isSystem: boolean;
}

const only = (...prefixes: string[]) =>
  ALL_PERMISSIONS.filter((key) => prefixes.some((prefix) => key === prefix || key.startsWith(`${prefix}.`)));

const viewOf = (...modules: string[]) => modules.map((m) => `${m}.view`);

/** Le gérant : toute l'activité, sans la sécurité (utilisateurs, rôles, agences, clés d'API). */
const manager = ALL_PERMISSIONS.filter(
  (key) => !key.startsWith("users.") && !key.startsWith("roles.") && !key.startsWith("api_keys.") && !key.startsWith("branches."),
).concat(["users.view", "roles.view", "branches.view"]);

const pharmacist = [
  "dashboard.view",
  ...only("pos", "prescriptions", "customer_returns", "customers").filter((key) => key !== "pos.manage"),
  "sales.view", "sales.print", "sales.cancel",
  ...viewOf("products", "categories", "brands", "manufacturers", "stock", "batches", "expiry", "suppliers", "purchase_orders", "goods_receipts", "receivables"),
  "products.create", "products.update",
  "batches.update", "batches.block", "batches.release",
  "expiry.update", "expiry.export",
  "stock.adjust", "stock.transfer", "stock.print",
  "inventory.view", "inventory.create", "inventory.update",
  "goods_receipts.create", "goods_receipts.receive",
  "purchase_returns.view", "purchase_returns.create",
  "payments.view", "payments.create",
  "reports.view", "reports.print",
  "notifications.view",
  "support.view", "support.create",
];

const cashier = [
  "dashboard.view",
  "pos.view", "pos.sell", "pos.open", "pos.close",
  "sales.view", "sales.print",
  "prescriptions.view",
  "customers.view", "customers.create",
  "customer_returns.view", "customer_returns.create",
  "products.view", "stock.view",
  "notifications.view",
];

const storekeeper = [
  "dashboard.view",
  "warehouses.view", "locations.view",
  "stock.view", "stock.adjust", "stock.transfer", "stock.print", "stock.export",
  "batches.view", "batches.update", "expiry.view", "expiry.export",
  "inventory.view", "inventory.create", "inventory.update", "inventory.print",
  "goods_receipts.view", "goods_receipts.create", "goods_receipts.receive", "goods_receipts.print",
  "purchase_orders.view",
  "purchase_returns.view", "purchase_returns.create",
  "products.view", "products.update", "categories.view", "suppliers.view",
  "notifications.view",
];

const accountant = [
  "dashboard.view",
  ...only("payables", "receivables", "payments", "expenses", "cash", "bank"),
  "sales.view", "sales.export", "sales.print",
  ...viewOf("customers", "suppliers", "purchase_orders", "goods_receipts", "customer_returns", "purchase_returns", "stock"),
  "reports.view", "reports.export", "reports.print",
  "audit.view",
  "notifications.view",
];

export const ROLE_SEEDS: RoleSeed[] = [
  { code: "TENANT_ADMIN", name: "Administrateur de la pharmacie", nameEn: "Pharmacy administrator", description: "Propriétaire ou administrateur : accès complet à sa pharmacie, y compris la sécurité.", permissions: [WILDCARD_PERMISSION], isSystem: true },
  { code: "MANAGER", name: "Gérant", nameEn: "Manager", description: "Pilotage de l'activité et approbations, sans la gestion des accès.", permissions: manager, isSystem: true },
  { code: "PHARMACIST", name: "Pharmacien", nameEn: "Pharmacist", description: "Comptoir, ordonnances, retours, lots et expiration.", permissions: pharmacist, isSystem: true },
  { code: "CASHIER", name: "Caissier", nameEn: "Cashier", description: "Ventes au comptoir, encaissements et sessions de caisse.", permissions: cashier, isSystem: true },
  { code: "STOREKEEPER", name: "Magasinier", nameEn: "Storekeeper", description: "Réceptions, mouvements, transferts et inventaires.", permissions: storekeeper, isSystem: true },
  { code: "ACCOUNTANT", name: "Comptable", nameEn: "Accountant", description: "Paiements, dépenses, créances, dettes et rapports financiers.", permissions: accountant, isSystem: true },
];
