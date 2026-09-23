/**
 * Le catalogue des permissions (§28).
 *
 * Une permission est une chaîne `module.action`. Elle est semée dans la table
 * `permissions` et accordée aux rôles, que les administrateurs modifient à
 * l'exécution — le code ne dit jamais « le rôle X peut faire Y », il demande
 * seulement « cet acteur détient-il la permission Z ».
 *
 * Les neuf actions du cahier des charges : voir, créer, modifier, supprimer,
 * approuver, rejeter, annuler, exporter, imprimer. Quelques modules ajoutent une
 * action métier qui n'entre dans aucune des neuf (libérer un lot, ajuster un
 * stock) ; elles sont déclarées ici, jamais inventées ailleurs.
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
  "post",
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
  post: "Comptabiliser",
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
  "products",
  "categories",
  "brands",
  "manufacturers",
  "suppliers",
  "customers",
  "purchase_requests",
  "supplier_quotations",
  "purchase_orders",
  "goods_receipts",
  "quality",
  "imports",
  "warehouses",
  "locations",
  "stock",
  "batches",
  "expiry",
  "sales_quotations",
  "sales_orders",
  "sales_reps",
  "deliveries",
  "sales_returns",
  "purchase_returns",
  "receivables",
  "payables",
  "payments",
  "expenses",
  "cash",
  "bank",
  "accounting",
  "regulatory",
  "documents",
  "notifications",
  "reports",
  "approvals",
  "users",
  "roles",
  "audit",
  "settings",
  "company",
  "backups",
  "data_import",
] as const;
export type PermissionModule = (typeof PERMISSION_MODULES)[number];

export const PERMISSION_CATALOGUE: PermissionDefinition[] = [
  ...define("dashboard", "Tableau de bord", ["view"]),

  ...define("products", "Produits", CRUD_X),
  ...define("categories", "Catégories", CRUD),
  ...define("brands", "Marques", CRUD),
  ...define("manufacturers", "Fabricants", CRUD),
  ...define("suppliers", "Fournisseurs", CRUD_X),
  ...define("customers", "Clients", [...CRUD_X, "approve"]),

  ...define("purchase_requests", "Demandes d'achat", FLOW),
  ...define("supplier_quotations", "Demandes de prix", FLOW),
  ...define("purchase_orders", "Bons de commande", FLOW),
  ...define("goods_receipts", "Réceptions", [...CRUD_X, "receive", "cancel"]),
  ...define("quality", "Contrôle qualité", ["view", "release", "block", "update"]),
  ...define("imports", "Importations", [...CRUD_X, "post"]),

  ...define("warehouses", "Entrepôts", CRUD),
  ...define("locations", "Emplacements", CRUD),
  ...define("stock", "Stock", ["view", "export", "print", "adjust", "transfer", "approve"]),
  ...define("batches", "Lots", ["view", "update", "release", "block", "export"]),
  ...define("expiry", "Expiration", ["view", "export", "update"]),

  ...define("sales_quotations", "Devis", FLOW),
  ...define("sales_orders", "Commandes clients", [...FLOW, "release"]),
  ...define("sales_reps", "Représentants commerciaux", [...CRUD, "manage"]),
  ...define("deliveries", "Livraisons", [...CRUD_X, "cancel"]),
  ...define("sales_returns", "Retours clients", [...FLOW, "receive", "release", "block"]),
  ...define("purchase_returns", "Retours fournisseurs", FLOW),

  ...define("receivables", "Créances clients", ["view", "export", "print", "create", "cancel", "approve"]),
  ...define("payables", "Dettes fournisseurs", ["view", "export", "print", "create", "cancel", "approve"]),
  ...define("payments", "Paiements", [...CRUD_X, "approve", "cancel"]),
  ...define("expenses", "Dépenses", FLOW),
  ...define("cash", "Caisse", ["view", "create", "update", "export", "approve"]),
  ...define("bank", "Banque", ["view", "create", "update", "export", "approve"]),
  ...define("accounting", "Comptabilité", ["view", "create", "update", "export", "print", "post"]),

  ...define("regulatory", "Réglementation", [...CRUD_X, "approve"]),
  ...define("documents", "Documents", ["view", "create", "delete", "print"]),
  ...define("notifications", "Notifications", ["view", "manage"]),
  ...define("reports", "Rapports", ["view", "export", "print"]),
  ...define("approvals", "Workflows d'approbation", ["view", "approve", "reject", "manage"]),

  ...define("users", "Utilisateurs", [...CRUD, "manage"]),
  ...define("roles", "Rôles", CRUD),
  ...define("audit", "Journal d'audit", ["view", "export"]),
  ...define("settings", "Paramètres", ["view", "update"]),
  ...define("company", "Société et agences", ["view", "update", "manage"]),
  ...define("backups", "Sauvegardes", ["view", "create"]),
  ...define("data_import", "Importation de données", ["view", "create"]),
];

export const ALL_PERMISSIONS: string[] = PERMISSION_CATALOGUE.map((p) => p.key);

/** Le joker du super administrateur : toute permission, présente et future. */
export const WILDCARD_PERMISSION = "*";

export function permissionsForModule(module: string): PermissionDefinition[] {
  return PERMISSION_CATALOGUE.filter((p) => p.module === module);
}

export function permissionsByModule(): Array<{ module: string; permissions: PermissionDefinition[] }> {
  return PERMISSION_MODULES.map((module) => ({ module, permissions: permissionsForModule(module) })).filter(
    (group) => group.permissions.length > 0,
  );
}
