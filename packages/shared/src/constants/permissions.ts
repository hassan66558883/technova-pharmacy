/**
 * Le catalogue des permissions d'une pharmacie.
 *
 * Une permission est une chaîne `module.action`. Elle est semée dans la table
 * `permissions` et accordée aux rôles, que l'administrateur de la pharmacie
 * modifie à l'exécution — le code ne dit jamais « le rôle X peut faire Y », il
 * demande seulement « cet acteur détient-il la permission Z ».
 *
 * Les permissions de la plateforme TECHNOVA ne sont pas ici : les comptes
 * TECHNOTCHAD ont leurs propres rôles (constants/platform.ts).
 */

export const PERMISSION_ACTIONS = [
  "view",
  "create",
  "update",
  "delete",
  "approve",
  "reject",
  "cancel",
  "export",
  "print",
  // Actions métier supplémentaires
  "adjust",
  "transfer",
  "receive",
  "release",
  "block",
  "sell",
  "discount",
  "credit",
  "open",
  "close",
  "dispense",
  "manage",
] as const;
export type PermissionAction = (typeof PERMISSION_ACTIONS)[number];

export interface PermissionDefinition {
  /** `module.action` — la valeur stockée et vérifiée. */
  key: string;
  module: string;
  action: PermissionAction;
  /** Libellé français ; le client traduit par clé (fr/ar). */
  label: string;
}

const ACTION_LABELS: Record<PermissionAction, string> = {
  view: "Voir",
  create: "Créer",
  update: "Modifier",
  delete: "Supprimer",
  approve: "Approuver",
  reject: "Rejeter",
  cancel: "Annuler",
  export: "Exporter",
  print: "Imprimer",
  adjust: "Ajuster",
  transfer: "Transférer",
  receive: "Réceptionner",
  release: "Libérer",
  block: "Bloquer",
  sell: "Vendre",
  discount: "Accorder une remise",
  credit: "Vendre à crédit",
  open: "Ouvrir",
  close: "Clôturer",
  dispense: "Délivrer",
  manage: "Gérer",
};

const CRUD: PermissionAction[] = ["view", "create", "update", "delete"];
const CRUD_X: PermissionAction[] = [...CRUD, "export", "print"];
const FLOW: PermissionAction[] = [...CRUD_X, "approve", "reject", "cancel"];

const define = (module: string, label: string, actions: PermissionAction[]): PermissionDefinition[] =>
  actions.map((action) => ({
    key: `${module}.${action}`,
    module,
    action,
    label: `${ACTION_LABELS[action]} — ${label}`,
  }));

/** Les modules, dans l'ordre de la navigation. Le client en tire l'éditeur de rôles. */
export const PERMISSION_MODULES = [
  "dashboard",
  "pos",
  "sales",
  "prescriptions",
  "customer_returns",
  "customers",
  "products",
  "categories",
  "brands",
  "manufacturers",
  "stock",
  "batches",
  "expiry",
  "inventory",
  "warehouses",
  "locations",
  "suppliers",
  "purchase_orders",
  "goods_receipts",
  "purchase_returns",
  "payables",
  "receivables",
  "payments",
  "expenses",
  "cash",
  "bank",
  "reports",
  "notifications",
  "branches",
  "users",
  "roles",
  "audit",
  "settings",
  "company",
  "api_keys",
  "support",
  "data_import",
] as const;
export type PermissionModule = (typeof PERMISSION_MODULES)[number];

export const PERMISSION_CATALOGUE: PermissionDefinition[] = [
  ...define("dashboard", "Tableau de bord", ["view"]),

  ...define("pos", "Point de vente", ["view", "sell", "discount", "credit", "open", "close", "manage"]),
  ...define("sales", "Ventes", ["view", "export", "print", "cancel", "approve"]),
  ...define("prescriptions", "Ordonnances", [...CRUD_X, "dispense", "cancel"]),
  ...define("customer_returns", "Retours clients", ["view", "create", "approve", "reject", "cancel", "export", "print"]),
  ...define("customers", "Clients", CRUD_X),

  ...define("products", "Produits", CRUD_X),
  ...define("categories", "Catégories", CRUD),
  ...define("brands", "Marques", CRUD),
  ...define("manufacturers", "Fabricants", CRUD),

  ...define("stock", "Stock", ["view", "export", "print", "adjust", "transfer", "approve"]),
  ...define("batches", "Lots", ["view", "update", "release", "block", "export"]),
  ...define("expiry", "Expiration", ["view", "export", "update"]),
  ...define("inventory", "Inventaires", ["view", "create", "update", "approve", "cancel", "export", "print"]),
  ...define("warehouses", "Entrepôts", CRUD),
  ...define("locations", "Emplacements", CRUD),

  ...define("suppliers", "Fournisseurs", CRUD_X),
  ...define("purchase_orders", "Bons de commande", FLOW),
  ...define("goods_receipts", "Réceptions", [...CRUD_X, "receive", "cancel"]),
  ...define("purchase_returns", "Retours fournisseurs", FLOW),

  ...define("payables", "Dettes fournisseurs", ["view", "export", "print", "create", "cancel", "approve"]),
  ...define("receivables", "Créances clients", ["view", "export", "print"]),
  ...define("payments", "Paiements", [...CRUD_X, "approve", "cancel"]),
  ...define("expenses", "Dépenses", FLOW),
  ...define("cash", "Caisse", ["view", "create", "update", "export", "approve"]),
  ...define("bank", "Banque", ["view", "create", "update", "export", "approve"]),

  ...define("reports", "Rapports", ["view", "export", "print"]),
  ...define("notifications", "Notifications", ["view", "manage"]),

  ...define("branches", "Agences", [...CRUD, "manage"]),
  ...define("users", "Utilisateurs", [...CRUD, "manage"]),
  ...define("roles", "Rôles", CRUD),
  ...define("audit", "Journal d'audit", ["view", "export"]),
  ...define("settings", "Paramètres", ["view", "update"]),
  ...define("company", "Fiche de la pharmacie", ["view", "update"]),
  ...define("api_keys", "Clés d'API", ["view", "create", "delete"]),
  ...define("support", "Support TECHNOVA", ["view", "create"]),
  ...define("data_import", "Importation de données", ["view", "create"]),
];

export const ALL_PERMISSIONS: string[] = PERMISSION_CATALOGUE.map((p) => p.key);

/** Le joker de l'administrateur de la pharmacie : toute permission, présente et future. */
export const WILDCARD_PERMISSION = "*";

export function permissionsForModule(module: string): PermissionDefinition[] {
  return PERMISSION_CATALOGUE.filter((p) => p.module === module);
}

export function permissionsByModule(): Array<{ module: string; permissions: PermissionDefinition[] }> {
  return PERMISSION_MODULES.map((module) => ({ module, permissions: permissionsForModule(module) })).filter(
    (group) => group.permissions.length > 0,
  );
}
