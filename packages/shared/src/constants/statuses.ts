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

/** Statuts qualité d'un lot (§10). */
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

/** Seul un lot libéré et non expiré peut être vendu (§10, §36). */
export const SELLABLE_BATCH_STATUSES: readonly BatchStatus[] = ["RELEASED"];

/** Types de transactions du journal de stock (§17). */
export const STOCK_TRANSACTION_TYPES = [
  "PURCHASE_RECEIPT",
  "SALE",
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

export const WAREHOUSE_ZONE_TYPES = [
  "STANDARD",
  "COLD",
  "QUARANTINE",
  "DAMAGED",
  "EXPIRED",
  "RECEIVING",
  "SHIPPING",
] as const;
export type WarehouseZoneType = (typeof WAREHOUSE_ZONE_TYPES)[number];

export const PURCHASE_REQUEST_STATUSES = ["DRAFT", "SUBMITTED", "APPROVED", "REJECTED", "QUOTED", "ORDERED", "CANCELLED"] as const;
export const SUPPLIER_QUOTATION_STATUSES = ["DRAFT", "SENT", "RECEIVED", "SELECTED", "REJECTED", "EXPIRED", "CANCELLED"] as const;
export const PURCHASE_ORDER_STATUSES = ["DRAFT", "PENDING_APPROVAL", "APPROVED", "SENT", "PARTIALLY_RECEIVED", "RECEIVED", "CLOSED", "CANCELLED"] as const;
export const GOODS_RECEIPT_STATUSES = ["DRAFT", "RECEIVED", "IN_QUALITY_CONTROL", "COMPLETED", "CANCELLED"] as const;
export const IMPORT_SHIPMENT_STATUSES = ["DRAFT", "ORDERED", "SHIPPED", "AT_PORT", "CUSTOMS", "CLEARED", "RECEIVED", "CLOSED", "CANCELLED"] as const;

export const SALES_QUOTATION_STATUSES = ["DRAFT", "SENT", "ACCEPTED", "REJECTED", "EXPIRED", "CONVERTED", "CANCELLED"] as const;
export const SALES_ORDER_STATUSES = [
  "DRAFT",
  "PENDING_CREDIT",
  "CONFIRMED",
  "RESERVED",
  "PICKING",
  "PARTIALLY_DELIVERED",
  "DELIVERED",
  "INVOICED",
  "CLOSED",
  "CANCELLED",
] as const;
export const DELIVERY_STATUSES = [
  "PREPARING",
  "READY",
  "SHIPPED",
  "IN_TRANSIT",
  "DELIVERED",
  "PARTIALLY_DELIVERED",
  "FAILED",
  "RETURNED",
  "CANCELLED",
] as const;
export const INVOICE_STATUSES = ["DRAFT", "ISSUED", "PARTIALLY_PAID", "PAID", "OVERDUE", "CANCELLED"] as const;
export const CREDIT_NOTE_STATUSES = ["DRAFT", "ISSUED", "APPLIED", "CANCELLED"] as const;
export const RETURN_STATUSES = ["REQUESTED", "APPROVED", "REJECTED", "RECEIVED", "QUARANTINE", "QUALITY_CONTROL", "RELEASED", "BLOCKED", "CLOSED", "CANCELLED"] as const;
export const PAYMENT_STATUSES = ["DRAFT", "PENDING_APPROVAL", "CONFIRMED", "CANCELLED"] as const;
export const PAYMENT_DIRECTIONS = ["IN", "OUT"] as const;
export const EXPENSE_STATUSES = ["DRAFT", "SUBMITTED", "APPROVED", "REJECTED", "PAID", "CANCELLED"] as const;
export const JOURNAL_ENTRY_STATUSES = ["DRAFT", "POSTED", "REVERSED"] as const;
export const APPROVAL_STATUSES = ["PENDING", "APPROVED", "REJECTED", "CANCELLED"] as const;
export const REGULATORY_STATUSES = ["VALID", "EXPIRING", "EXPIRED", "PENDING", "SUSPENDED", "REVOKED"] as const;
export const RECALL_STATUSES = ["OPEN", "IN_PROGRESS", "CLOSED"] as const;
export const NOTIFICATION_CHANNELS = ["INTERNAL", "EMAIL", "SMS", "WHATSAPP"] as const;
export const INVENTORY_COUNT_STATUSES = ["DRAFT", "IN_PROGRESS", "PENDING_APPROVAL", "APPROVED", "CANCELLED"] as const;
export const TRANSFER_STATUSES = ["DRAFT", "PENDING_APPROVAL", "APPROVED", "IN_TRANSIT", "RECEIVED", "CANCELLED"] as const;

export const CUSTOMER_TYPES = [
  "PHARMACY",
  "HOSPITAL",
  "CLINIC",
  "MEDICAL_CENTER",
  "NGO",
  "GOVERNMENT",
  "WHOLESALER",
  "DISTRIBUTOR",
  "INSTITUTION",
  "OTHER",
] as const;
export type CustomerType = (typeof CUSTOMER_TYPES)[number];

export const PRODUCT_TYPES = ["MEDICINE", "CONSUMABLE", "DEVICE", "EQUIPMENT", "REAGENT", "COSMETIC", "OTHER"] as const;
export const STORAGE_CONDITIONS = ["AMBIENT", "COOL", "REFRIGERATED", "FROZEN", "CONTROLLED"] as const;

/** Modes de paiement : architecture configurable, les fournisseurs ne sont pas codés en dur (§24). */
export const PAYMENT_METHOD_KINDS = ["CASH", "BANK_TRANSFER", "CHEQUE", "MOBILE_MONEY", "CARD", "OTHER"] as const;
export type PaymentMethodKind = (typeof PAYMENT_METHOD_KINDS)[number];

/**
 * Préfixes de numérotation (§35). Le numéro final est
 * `<code société>-<préfixe>-<année>-<séquence>` : MED-FAC-2026-000001.
 */
export const DOCUMENT_TYPES = {
  SALES_QUOTATION: "DEV",
  PURCHASE_ORDER: "BCF",
  SALES_ORDER: "CMD",
  INVOICE: "FAC",
  DELIVERY: "BL",
  GOODS_RECEIPT: "REG",
  SALES_RETURN: "RET",
  PURCHASE_RETURN: "RTF",
  PAYMENT: "PAY",
  RECEIPT: "REC",
  CREDIT_NOTE: "AV",
  PURCHASE_REQUEST: "DA",
  SUPPLIER_QUOTATION: "DP",
  IMPORT_SHIPMENT: "IMP",
  TRANSFER: "TRF",
  ADJUSTMENT: "AJU",
  INVENTORY_COUNT: "INV",
  EXPENSE: "DEP",
  SUPPLIER_INVOICE: "FRF",
  JOURNAL_ENTRY: "ECR",
  CUSTOMER: "CLI",
  SUPPLIER: "FRN",
  PRODUCT: "PRD",
  BATCH: "LOT",
  RECALL: "RAP",
  VISIT: "VIS",
  APPROVAL: "APP",
} as const;
export type DocumentType = keyof typeof DOCUMENT_TYPES;

/** Actions du journal d'audit (§30). */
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
  "CREATE",
  "UPDATE",
  "DELETE",
  "APPROVE",
  "REJECT",
  "CANCEL",
  "PAYMENT",
  "STOCK_ADJUST",
  "STOCK_MOVE",
  "STATUS_CHANGE",
  "EXPORT",
  "PRINT",
  "CONFIG_CHANGE",
  "BACKUP",
  "IMPORT",
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];
