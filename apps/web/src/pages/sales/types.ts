/** Types des réponses de l'API ventes, tels que le client web les consomme. */

export interface PartyRef {
  id: string;
  code: string;
  name: string;
  legalName?: string | null;
  customerType?: string;
  address?: string | null;
  city?: string | null;
  country?: string | null;
  phone?: string | null;
  email?: string | null;
  taxNumber?: string | null;
  paymentTermDays?: number;
  status?: string;
}

export interface SalesLineRow {
  id: string;
  productId: string;
  productCode: string;
  productName: string;
  productNameAr?: string | null;
  unitSymbol: string | null;
  quantity: string;
  unitPrice: string;
  discountPercent: string;
  taxRatePercent: string;
  lineTotal: string;
  notes: string | null;
}

export interface DocumentTotals {
  subtotal: string;
  discountTotal: string;
  taxTotal: string;
  total: string;
}

export interface QuotationRow extends DocumentTotals {
  id: string;
  number: string;
  status: string;
  quoteDate: string;
  validUntil: string | null;
  currency: string;
  notes: string | null;
  terms: string | null;
  convertedOrderId: string | null;
  sentAt: string | null;
  salesRepId: string | null;
  salesRep: { id: string; fullName: string } | null;
  customer: PartyRef;
  createdAt: string;
  items: SalesLineRow[];
}

export interface AllocationRow {
  id: string;
  batchId: string;
  batchNumber: string;
  expiresAt: string;
  locationId: string | null;
  locationCode: string | null;
  quantity: string;
  deliveredQuantity: string;
  unitCost: string;
  status: string;
}

export interface OrderLineRow extends SalesLineRow {
  reservedQuantity: string;
  deliveredQuantity: string;
  invoicedQuantity: string;
  promotionCode: string | null;
  allocations: AllocationRow[];
}

export interface SalesOrderRow extends DocumentTotals {
  id: string;
  number: string;
  status: string;
  orderDate: string;
  requestedDeliveryAt: string | null;
  paymentMode: string;
  customerReference: string | null;
  currency: string;
  notes: string | null;
  creditCheckStatus: string;
  creditApprovedById: string | null;
  creditApprovedAt: string | null;
  creditNote: string | null;
  confirmedAt: string | null;
  reservedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  createdById: string | null;
  salesRepId: string | null;
  salesRep: { id: string; fullName: string } | null;
  quotation: { id: string; number: string } | null;
  customer: PartyRef & { allowCredit: boolean; creditLimit: string };
  warehouse: { id: string; code: string; name: string };
  deliveryAddress: { id: string; label: string; address: string; city: string | null } | null;
  deliveries: Array<{ id: string; number: string; status: string }>;
  invoices: Array<{ id: string; number: string; status: string; total: string }>;
  createdAt: string;
  items: OrderLineRow[];
}

export interface InvoiceLineRow {
  id: string;
  productId: string | null;
  productCode: string | null;
  productName: string | null;
  productNameAr?: string | null;
  unitSymbol: string | null;
  batchId: string | null;
  batchNumber: string | null;
  batchExpiresAt: string | null;
  description: string;
  quantity: string;
  unitPrice: string;
  discountPercent: string;
  taxRatePercent: string;
  lineTotal: string;
  unitCost: string;
}

export interface InvoiceRow extends DocumentTotals {
  id: string;
  number: string;
  status: string;
  issueDate: string;
  dueDate: string;
  daysOverdue: number;
  paymentMode: string;
  currency: string;
  amountPaid: string;
  creditApplied: string;
  balance: string;
  costOfGoods: string;
  notes: string | null;
  issuedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  salesOrderId: string | null;
  salesOrder: { id: string; number: string; customerReference: string | null } | null;
  deliveryId: string | null;
  delivery: { id: string; number: string } | null;
  salesRepId: string | null;
  customer: PartyRef;
  createdAt: string;
  items: InvoiceLineRow[];
  creditNotes: Array<{ id: string; number: string; status: string; total: string; amountApplied: string }>;
  payments: Array<{ id: string; amount: string; paymentNumber: string; paidAt: string }>;
}

export interface CreditNoteRow {
  id: string;
  number: string;
  status: string;
  issueDate: string;
  currency: string;
  total: string;
  amountApplied: string;
  remaining: string;
  reason: string;
  notes: string | null;
  issuedAt: string | null;
  invoiceId: string | null;
  invoice: { id: string; number: string; status: string; balance: string; total: string } | null;
  salesReturnId: string | null;
  salesReturn: { id: string; number: string } | null;
  customer: PartyRef;
  createdAt: string;
  items: Array<{ id: string; productId: string | null; productCode: string | null; productName: string | null; description: string; quantity: string; unitPrice: string; lineTotal: string }>;
}

export interface SalesReturnItemRow {
  id: string;
  productId: string;
  productCode: string;
  productName: string;
  unitSymbol: string | null;
  batchId: string | null;
  batchNumber: string | null;
  batchExpiresAt: string | null;
  returnBatchId: string | null;
  returnBatchNumber: string | null;
  returnBatchStatus: string | null;
  quantity: string;
  unitPrice: string;
  lineValue: string;
  condition: string;
  qcResult: string;
  notes: string | null;
}

export interface SalesReturnRow {
  id: string;
  number: string;
  status: string;
  reason: string;
  notes: string | null;
  totalValue: string;
  approvedAt: string | null;
  rejectedReason: string | null;
  receivedAt: string | null;
  qcAt: string | null;
  qcNotes: string | null;
  customer: PartyRef;
  warehouse: { id: string; code: string; name: string };
  invoice: { id: string; number: string } | null;
  salesOrder: { id: string; number: string } | null;
  delivery: { id: string; number: string } | null;
  creditNotes: Array<{ id: string; number: string; status: string; total: string }>;
  createdAt: string;
  items: SalesReturnItemRow[];
}

export interface PriceListRow {
  id: string;
  code: string;
  name: string;
  currency: string;
  status: string;
  customerCount: number;
  createdAt: string;
  items: Array<{ id: string; productId: string; productCode: string; productName: string; salePrice: string; unitPrice: string; minQuantity: string }>;
}

export interface PromotionRow {
  id: string;
  code: string;
  name: string;
  discountType: string;
  value: string;
  customerType: string | null;
  minQuantity: string;
  startsAt: string;
  endsAt: string;
  status: string;
  product: { id: string; code: string; name: string } | null;
  category: { id: string; code: string; name: string } | null;
}

export interface PriceQuote {
  unitPrice: string;
  priceSource: "PRICE_LIST" | "PRODUCT";
  priceList: { id: string; code: string; name: string; minQuantity: string } | null;
  discountPercent: string;
  discountSource: "PROMOTION" | "CUSTOMER" | "NONE";
  promotion: { id: string; code: string; name: string } | null;
  taxRatePercent: string;
  taxSource: "PRODUCT" | "DEFAULT" | "NONE";
}

export interface CompanyHeader {
  name: string;
  legalName: string | null;
  code: string;
  currency: string;
  logoUrl: string | null;
  address: string | null;
  city: string | null;
  country: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  taxNumber: string | null;
  registrationNumber: string | null;
  licenseNumber: string | null;
}

export interface DocumentSettings {
  taxLabel?: string;
  documentFooter: string;
}
