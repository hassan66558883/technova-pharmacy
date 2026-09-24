/** Formes renvoyées par l'API du comptoir (`/caisse`, `/ventes`). */

export interface RefLite {
  id: string;
  code: string;
  name: string;
}

export interface CashRegisterRow {
  id: string;
  code: string;
  name: string;
  status: "ACTIVE" | "INACTIVE";
  branch: RefLite;
  warehouse: RefLite;
  cashAccount: RefLite | null;
  openSession: { id: string; number: string; openedAt: string; openedBy: { id: string; fullName: string } } | null;
  createdAt: string;
}

export interface SessionTotals {
  salesCount: number;
  cancelledCount: number;
  salesTotal: string;
  creditTotal: string;
  cashIn: string;
  expectedCash: string;
  payments: Array<{ paymentMethodId: string; code: string; name: string; kind: string; count: number; amount: string }>;
}

export interface PosSessionRow {
  id: string;
  number: string;
  status: "OPEN" | "CLOSED";
  register: RefLite;
  branch: RefLite;
  openedBy: { id: string; fullName: string };
  openedAt: string;
  openingFloat: string;
  closedAt: string | null;
  expectedCash: string;
  countedCash: string | null;
  cashDifference: string | null;
  closingNotes: string | null;
  totals: SessionTotals;
}

export interface PosProduct {
  id: string;
  code: string;
  name: string;
  genericName: string | null;
  barcode: string | null;
  form: string | null;
  dosage: string | null;
  unit: string | null;
  salePrice: string;
  maxDiscountPercent: string;
  taxRatePercent: string;
  pricesIncludeTax: boolean;
  requiresPrescription: boolean;
  isControlled: boolean;
  available: string;
  nearestExpiry: string | null;
}

export interface PaymentMethodLite {
  id: string;
  code: string;
  name: string;
  kind: string;
  requiresReference: boolean;
  availableAtPos: boolean;
  status: string;
}

export interface SaleItem {
  id: string;
  productId: string;
  productCode: string;
  productName: string;
  unit: string | null;
  quantity: string;
  unitPrice: string;
  discountPercent: string;
  discountAmount: string;
  taxRatePercent: string;
  taxAmount: string;
  lineTotal: string;
  unitCost: string;
  returnedQuantity: string;
  prescriptionItemId: string | null;
  batches: Array<{ id: string; batchId: string; batchNumber: string; expiresAt: string; quantity: string; returnedQuantity: string }>;
}

export interface Sale {
  id: string;
  number: string;
  invoiceNumber: string | null;
  invoicedAt: string | null;
  status: "COMPLETED" | "CANCELLED";
  paymentStatus: "PAID" | "PARTIALLY_PAID" | "UNPAID";
  soldAt: string;
  branch: RefLite & { address: string | null; phone: string | null };
  warehouse: RefLite;
  register: RefLite | null;
  session: { id: string; number: string; status: string } | null;
  customer: (RefLite & { phone: string | null }) | null;
  walkInName: string | null;
  prescription: { id: string; number: string; patientName: string; doctorName: string } | null;
  soldBy: { id: string; fullName: string };
  subtotal: string;
  discountTotal: string;
  taxTotal: string;
  total: string;
  costTotal: string;
  amountPaid: string;
  returnedAmount: string;
  balance: string;
  amountTendered: string;
  changeGiven: string;
  dueDate: string | null;
  notes: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  items: SaleItem[];
  payments: Array<{ id: string; amount: string; reference: string | null; receivedAt: string; method: { id: string; code: string; name: string; kind: string } }>;
}

export interface SaleDocument {
  company: {
    name: string;
    legalName: string | null;
    currency: string;
    logoUrl: string | null;
    address: string | null;
    city: string | null;
    country: string | null;
    phone: string | null;
    email: string | null;
    taxNumber: string | null;
    registrationNumber: string | null;
    licenseNumber: string | null;
    receiptHeader: string | null;
    receiptFooter: string | null;
    invoiceHeader: string | null;
    invoiceFooter: string | null;
  };
  settings: { taxLabel: string; pricesIncludeTax: boolean };
  sale: Sale;
}

export interface PrescriptionItemRow {
  id: string;
  productId: string | null;
  productCode: string | null;
  productName: string | null;
  salePrice: string | null;
  medicationName: string;
  dosage: string | null;
  frequency: string | null;
  durationDays: number | null;
  quantityPrescribed: string;
  quantityDispensed: string;
  quantityRemaining: string;
  instructions: string | null;
}

export interface PrescriptionRow {
  id: string;
  number: string;
  status: "OPEN" | "PARTIALLY_DISPENSED" | "DISPENSED" | "CANCELLED";
  expired: boolean;
  dispensable: boolean;
  branch: RefLite;
  customer: (RefLite & { phone: string | null; allergies: string | null }) | null;
  patientName: string;
  patientPhone: string | null;
  patientBirthDate: string | null;
  doctorName: string;
  doctorLicenseNumber: string | null;
  doctorPhone: string | null;
  facility: string | null;
  prescribedAt: string;
  validUntil: string | null;
  notes: string | null;
  createdAt: string;
  items: PrescriptionItemRow[];
  sales: Array<{ id: string; number: string; soldAt: string; status: string; total: string }>;
}

export interface CustomerReturnRow {
  id: string;
  number: string;
  status: "REQUESTED" | "APPROVED" | "REJECTED" | "CANCELLED";
  reason: string;
  notes: string | null;
  totalValue: string;
  refundAmount: string;
  refundMethod: { id: string; code: string; name: string; kind: string } | null;
  rejectedReason: string | null;
  approvedAt: string | null;
  createdAt: string;
  branch: RefLite;
  warehouse: RefLite;
  customer: RefLite | null;
  sale: { id: string; number: string; soldAt: string; status: string; total: string; balance: string; amountPaid: string; returnedAmount: string };
  items: Array<{
    id: string;
    productName: string;
    productCode: string;
    batchNumber: string;
    expiresAt: string;
    quantity: string;
    unitPrice: string;
    lineTotal: string;
    condition: "RESALABLE" | "DAMAGED" | "EXPIRED";
    reason: string | null;
  }>;
}

export interface ReturnableSale {
  id: string;
  number: string;
  status: string;
  soldAt: string;
  customer: RefLite | null;
  walkInName: string | null;
  total: string;
  balance: string;
  amountPaid: string;
  returnedAmount: string;
  lines: Array<{
    saleItemBatchId: string;
    productId: string;
    productCode: string;
    productName: string;
    batchNumber: string;
    expiresAt: string;
    sold: string;
    returned: string;
    pending: string;
    returnable: string;
    unitPrice: string;
  }>;
}
