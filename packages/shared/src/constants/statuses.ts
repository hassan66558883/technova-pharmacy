/**
 * Vocabulaires de statuts. Source unique de vérité : le schéma Prisma les
 * reflète en contraintes CHECK, l'API valide contre eux, le client rend les
 * badges à partir d'eux.
 */

export const LANGUAGES = ["fr", "ar"] as const;
export type Language = (typeof LANGUAGES)[number];

export const USER_STATUSES = ["ACTIVE", "INACTIVE", "LOCKED"] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const ENTITY_STATUSES = ["ACTIVE", "INACTIVE"] as const;

/** Statuts qualité d'un lot. */
export const BATCH_STATUSES = [
  "RECEIVED",
  "QUARANTINE",
  "QUALITY_CONTROL",
  "RELEASED",
  "BLOCKED",
  "EXPIRED",
  "RECALLED",
  "DESTROYED",
] as const;
export type BatchStatus = (typeof BATCH_STATUSES)[number];

/** Seul un lot libéré et non expiré peut être vendu. */
export const SELLABLE_BATCH_STATUSES: readonly BatchStatus[] = ["RELEASED"];

/** Types de transactions du journal de stock. */
export const STOCK_TRANSACTION_TYPES = [
  "PURCHASE_RECEIPT",
  "SALE",
  "SALE_CANCELLATION",
  "CUSTOMER_RETURN",
  "SUPPLIER_RETURN",
  "TRANSFER_OUT",
  "TRANSFER_IN",
  "ADJUSTMENT",
  "DAMAGE",
  "EXPIRY",
  "RECALL",
  "INVENTORY_COUNT",
  "OPENING_STOCK",
  "RESERVATION",
  "RESERVATION_RELEASE",
  "DESTRUCTION",
] as const;
export type StockTransactionType = (typeof STOCK_TRANSACTION_TYPES)[number];

export const WAREHOUSE_ZONE_TYPES = ["STANDARD", "COLD", "QUARANTINE", "DAMAGED", "EXPIRED", "RECEIVING", "SHIPPING"] as const;
export type WarehouseZoneType = (typeof WAREHOUSE_ZONE_TYPES)[number];

export const PURCHASE_ORDER_STATUSES = ["DRAFT", "PENDING_APPROVAL", "APPROVED", "SENT", "PARTIALLY_RECEIVED", "RECEIVED", "CLOSED", "CANCELLED"] as const;
export const GOODS_RECEIPT_STATUSES = ["DRAFT", "RECEIVED", "IN_QUALITY_CONTROL", "COMPLETED", "CANCELLED"] as const;
export const PURCHASE_RETURN_STATUSES = ["REQUESTED", "APPROVED", "REJECTED", "RECEIVED", "CLOSED", "CANCELLED"] as const;
export const SUPPLIER_INVOICE_STATUSES = ["DRAFT", "ISSUED", "PARTIALLY_PAID", "PAID", "OVERDUE", "CANCELLED"] as const;

export const SALE_STATUSES = ["COMPLETED", "CANCELLED"] as const;
export const SALE_PAYMENT_STATUSES = ["PAID", "PARTIALLY_PAID", "UNPAID"] as const;
export const POS_SESSION_STATUSES = ["OPEN", "CLOSED"] as const;
export const PRESCRIPTION_STATUSES = ["OPEN", "PARTIALLY_DISPENSED", "DISPENSED", "CANCELLED"] as const;
export const CUSTOMER_RETURN_STATUSES = ["REQUESTED", "APPROVED", "REJECTED", "CANCELLED"] as const;
export const RETURN_CONDITIONS = ["RESALABLE", "DAMAGED", "EXPIRED"] as const;
export type ReturnCondition = (typeof RETURN_CONDITIONS)[number];

export const PAYMENT_STATUSES = ["DRAFT", "PENDING_APPROVAL", "CONFIRMED", "CANCELLED"] as const;
export const PAYMENT_DIRECTIONS = ["IN", "OUT"] as const;
export const EXPENSE_STATUSES = ["DRAFT", "SUBMITTED", "APPROVED", "REJECTED", "PAID", "CANCELLED"] as const;
export const NOTIFICATION_CHANNELS = ["INTERNAL", "EMAIL", "SMS"] as const;
export const INVENTORY_COUNT_STATUSES = ["DRAFT", "IN_PROGRESS", "PENDING_APPROVAL", "APPROVED", "CANCELLED"] as const;
export const INVENTORY_COUNT_SCOPES = ["FULL", "PARTIAL"] as const;
export const TRANSFER_STATUSES = ["DRAFT", "PENDING_APPROVAL", "APPROVED", "IN_TRANSIT", "RECEIVED", "CANCELLED"] as const;

/** Clients : le client de passage n'a pas de fiche. */
export const CUSTOMER_TYPES = ["INDIVIDUAL", "CORPORATE", "INSTITUTION"] as const;
export type CustomerType = (typeof CUSTOMER_TYPES)[number];

/** Familles de produits d'une pharmacie. */
export const PRODUCT_TYPES = ["RX_MEDICINE", "OTC_MEDICINE", "MEDICAL_SUPPLY", "COSMETIC", "BABY", "OTHER"] as const;
export type ProductType = (typeof PRODUCT_TYPES)[number];
export const STORAGE_CONDITIONS = ["AMBIENT", "COOL", "REFRIGERATED", "FROZEN", "CONTROLLED"] as const;

/** Modes de paiement : architecture configurable, les fournisseurs ne sont pas codés en dur. */
export const PAYMENT_METHOD_KINDS = ["CASH", "CARD", "MOBILE_MONEY", "BANK_TRANSFER", "CHEQUE", "INSURANCE", "OTHER"] as const;
export type PaymentMethodKind = (typeof PAYMENT_METHOD_KINDS)[number];

/** Catégories de dépenses livrées avec chaque pharmacie. */
export const DEFAULT_EXPENSE_CATEGORIES = [
  { code: "RENT", name: "Loyer" },
  { code: "ELECTRICITY", name: "Électricité" },
  { code: "INTERNET", name: "Internet" },
  { code: "SALARIES", name: "Salaires" },
  { code: "TRANSPORT", name: "Transport" },
  { code: "MAINTENANCE", name: "Maintenance" },
  { code: "OTHER", name: "Autres" },
] as const;

/**
 * Préfixes de numérotation. Le numéro final est `<préfixe>-<année>-<séquence>` :
 * TCK-2026-000001. Chaque pharmacie a ses propres séquences.
 */
export const DOCUMENT_TYPES = {
  SALE: "TCK",
  INVOICE: "FAC",
  POS_SESSION: "SES",
  PRESCRIPTION: "ORD",
  CUSTOMER_RETURN: "RET",
  PURCHASE_ORDER: "BCF",
  GOODS_RECEIPT: "REC",
  PURCHASE_RETURN: "RTF",
  SUPPLIER_INVOICE: "FRF",
  PAYMENT: "PAY",
  RECEIPT: "RCU",
  TRANSFER: "TRF",
  ADJUSTMENT: "AJU",
  INVENTORY_COUNT: "INV",
  EXPENSE: "DEP",
  CUSTOMER: "CLI",
  SUPPLIER: "FRN",
  PRODUCT: "PRD",
  BATCH: "LOT",
} as const;
export type DocumentType = keyof typeof DOCUMENT_TYPES;

/** Actions du journal d'audit. */
export const AUDIT_ACTIONS = [
  "LOGIN",
  "LOGIN_FAILED",
  "LOGOUT",
  "ACCOUNT_LOCKED",
  "PASSWORD_CHANGED",
  "PASSWORD_RESET",
  "MFA_ENABLED",
  "MFA_DISABLED",
  "MFA_FAILED",
  "TOKEN_REUSE_DETECTED",
  "PERMISSION_DENIED",
  "LICENSE_DENIED",
  "CREATE",
  "UPDATE",
  "DELETE",
  "APPROVE",
  "REJECT",
  "CANCEL",
  "SALE",
  "PAYMENT",
  "REFUND",
  "PRICE_CHANGE",
  "STOCK_ADJUST",
  "STOCK_MOVE",
  "STATUS_CHANGE",
  "EXPORT",
  "PRINT",
  "CONFIG_CHANGE",
  "BACKUP",
  "IMPORT",
  "IMPERSONATE",
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];
