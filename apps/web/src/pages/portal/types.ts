/** Les contrats que l'API du portail renvoie. Aucun coût, aucun lot : ce que le client a le droit de voir. */

export interface PortalBalance {
  creditLimit: string;
  balance: string;
  overdue: string;
  openOrders: string;
  available: string;
  currency: string;
  allowCredit: boolean;
}

export interface PortalAddress {
  id: string;
  label: string;
  address: string;
  city: string | null;
  phone: string | null;
  contactName: string | null;
  isDefault: boolean;
}

export interface PortalMe {
  customer: {
    id: string;
    code: string;
    name: string;
    legalName: string | null;
    customerType: string;
    contactName: string | null;
    phone: string | null;
    email: string | null;
    address: string | null;
    city: string | null;
    country: string | null;
    taxNumber: string | null;
    currency: string;
    allowCredit: boolean;
    paymentTermDays: number;
    discountPercent: string;
    creditLimit: string;
    status: string;
    salesRep: { id: string; fullName: string; email: string; phone: string | null } | null;
    addresses: PortalAddress[];
  };
  balance: PortalBalance;
  counters: { pendingOrders: number; openDeliveries: number; overdueInvoices: number };
}

export interface PortalProduct {
  id: string;
  code: string;
  name: string;
  nameAr: string | null;
  genericName: string | null;
  form: string | null;
  dosage: string | null;
  packaging: string | null;
  imageUrl: string | null;
  category: { id: string; name: string; nameAr: string | null } | null;
  brand: { name: string } | null;
  unit: { symbol: string | null } | null;
  unitPrice: string;
  discountPercent: string;
  taxRatePercent: string;
  available: boolean;
  currency: string;
}

export interface PortalOrderItem {
  id: string;
  productId: string;
  productCode: string;
  productName: string;
  productNameAr: string | null;
  unitSymbol: string | null;
  quantity: string;
  deliveredQuantity: string;
  unitPrice: string;
  discountPercent: string;
  taxRatePercent: string;
  lineTotal: string;
  notes: string | null;
}

export interface PortalOrder {
  id: string;
  number: string;
  status: string;
  orderDate: string;
  requestedDeliveryAt: string | null;
  paymentMode: string;
  customerReference: string | null;
  currency: string;
  subtotal: string;
  discountTotal: string;
  taxTotal: string;
  total: string;
  notes: string | null;
  createdAt: string;
  deliveryAddress: { label: string; address: string; city: string | null; phone: string | null; contactName: string | null } | null;
  items: PortalOrderItem[];
  deliveries: Array<{ id: string; number: string; status: string; plannedAt: string | null; deliveredAt: string | null }>;
  invoices: Array<{ id: string; number: string; status: string; total: string; balance: string }>;
}

export interface PortalDelivery {
  id: string;
  number: string;
  status: string;
  plannedAt: string | null;
  shippedAt: string | null;
  deliveredAt: string | null;
  packages: number | null;
  notes: string | null;
  failedReason: string | null;
  address: { label?: string | null; address?: string | null; city?: string | null; country?: string | null; phone?: string | null; contactName?: string | null } | null;
  qrToken: string;
  driver: { name: string; phone: string | null } | null;
  salesOrder: { id: string; number: string } | null;
  proof: { recipientName: string | null; at: string | null; comment: string | null; signatureUrl: string | null; photoUrl: string | null };
  items: Array<{ id: string; productCode: string; productName: string; productNameAr: string | null; unitSymbol: string | null; quantity: string; deliveredQuantity: string }>;
  createdAt: string;
}

export interface PortalInvoice {
  id: string;
  number: string;
  status: string;
  issueDate: string;
  dueDate: string;
  paymentMode: string;
  currency: string;
  subtotal: string;
  discountTotal: string;
  taxTotal: string;
  total: string;
  amountPaid: string;
  creditApplied: string;
  balance: string;
  notes: string | null;
  salesOrder: { id: string; number: string } | null;
}

export interface PortalStatement {
  customer: { id: string; code: string; name: string; currency: string };
  period: { from: string | null; to: string | null };
  invoices: Array<{ id: string; number: string; status: string; issueDate: string; dueDate: string; total: string; amountPaid: string; creditApplied: string; balance: string; currency: string }>;
  creditNotes: Array<{ id: string; number: string; status: string; issueDate: string; total: string; amountApplied: string; reason: string; currency: string }>;
  payments: Array<{ id: string; number: string; paidAt: string; amount: string; currency: string; reference: string | null; method: string }>;
  totals: { invoiced: string; credited: string; paid: string; balance: string; overdue: string; available: string; creditLimit: string };
}

export interface PortalDocument {
  kind: "quotation" | "order" | "delivery" | "invoice" | "credit-note";
  id: string;
  number: string;
  status: string;
  date: string;
  total: string | null;
  currency: string;
}

/** Le nom du produit dans la langue lue, quand il existe. */
export function productLabel(product: { name: string; nameAr?: string | null }, language: string): string {
  return language === "ar" && product.nameAr ? product.nameAr : product.name;
}

/** Les lignes d'une adresse de livraison, vides retirées. */
export function addressLines(address: PortalDelivery["address"]): string[] {
  if (!address) return [];
  return [address.label, address.address, [address.city, address.country].filter(Boolean).join(", "), address.phone].filter((line): line is string => Boolean(line && line.trim()));
}
