/** Types des réponses de l'API approvisionnement, partagés par les pages du module. */

export interface ProductRef {
  id: string;
  code: string;
  name: string;
  unitSymbol: string | null;
}

export interface Ref {
  id: string;
  code?: string;
  name?: string;
  number?: string;
  status?: string;
}

export interface PurchaseRequestItemRow {
  id: string;
  productId: string;
  product: ProductRef;
  quantity: string;
  estimatedUnitPrice: string;
  estimatedTotal: string;
  notes: string | null;
}

export interface PurchaseRequestRow {
  id: string;
  number: string;
  status: string;
  priority: string;
  neededBy: string | null;
  justification: string | null;
  notes: string | null;
  warehouse: { id: string; code: string; name: string } | null;
  requestedById: string | null;
  requestedByName: string | null;
  submittedAt: string | null;
  approvedByName: string | null;
  approvedAt: string | null;
  rejectedReason: string | null;
  createdAt: string;
  estimatedTotal: string;
  items: PurchaseRequestItemRow[];
  quotations: Array<{ id: string; number: string; status: string; supplier: { id: string; name: string } }>;
  orders: Array<{ id: string; number: string; status: string }>;
}

export interface QuotationItemRow {
  id: string;
  productId: string;
  product: ProductRef;
  quantity: string;
  unitPrice: string;
  unitPriceBase: string;
  lineTotal: string;
  lineTotalBase: string;
  notes: string | null;
}

export interface QuotationRow {
  id: string;
  number: string;
  status: string;
  currency: string;
  exchangeRate: string;
  baseCurrency: string;
  sentAt: string | null;
  receivedAt: string | null;
  validUntil: string | null;
  totalAmount: string;
  totalBase: string;
  leadTimeDays: number | null;
  documentUrl: string | null;
  notes: string | null;
  createdByName: string | null;
  createdAt: string;
  supplier: { id: string; code: string; name: string; currency: string };
  purchaseRequest: { id: string; number: string; status: string } | null;
  orders: Array<{ id: string; number: string; status: string }>;
  items: QuotationItemRow[];
}

export interface ComparisonOffer {
  quotationId: string;
  unitPrice: string | null;
  unitPriceBase: string | null;
  lineTotalBase: string | null;
  cheapest: boolean;
}

export interface Comparison {
  purchaseRequest: { id: string; number: string; status: string };
  baseCurrency: string;
  receivedCount: number;
  quotations: Array<{ id: string; number: string; status: string; supplier: { id: string; name: string }; currency: string; exchangeRate: string; leadTimeDays: number | null; validUntil: string | null; totalBase: string; cheapestTotal: boolean }>;
  rows: Array<{ productId: string; product: ProductRef; quantity: string; offers: ComparisonOffer[] }>;
}

export interface PurchaseOrderItemRow {
  id: string;
  productId: string;
  product: ProductRef;
  quantity: string;
  receivedQuantity: string;
  remainingQuantity: string;
  unitPrice: string;
  discountPercent: string;
  taxRatePercent: string;
  discount: string;
  tax: string;
  lineTotal: string;
  unitCostBase: string;
  notes: string | null;
}

export interface PurchaseOrderRow {
  id: string;
  number: string;
  status: string;
  orderDate: string | null;
  expectedAt: string | null;
  supplierReference: string | null;
  isImport: boolean;
  paymentTermDays: number;
  currency: string;
  exchangeRate: string;
  baseCurrency: string;
  subtotal: string;
  discountTotal: string;
  taxTotal: string;
  total: string;
  totalBase: string;
  notes: string | null;
  createdByName: string | null;
  approvedByName: string | null;
  approvedAt: string | null;
  financeApprovedByName: string | null;
  financeApprovedAt: string | null;
  sentAt: string | null;
  closedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  createdAt: string;
  supplier: { id: string; code: string; name: string; currency: string; paymentTermDays: number; address: string | null; city: string | null; country: string | null; phone: string | null; email: string | null; contactName: string | null };
  warehouse: { id: string; code: string; name: string; address: string | null };
  purchaseRequest: { id: string; number: string } | null;
  supplierQuotation: { id: string; number: string } | null;
  receipts: Array<{ id: string; number: string; status: string; receivedAt: string | null }>;
  shipments: Array<{ id: string; number: string; status: string }>;
  items: PurchaseOrderItemRow[];
}

export interface PurchaseOrderDocument {
  order: PurchaseOrderRow;
  company: { name: string; legalName: string | null; address: string | null; city: string | null; country: string | null; phone: string | null; email: string | null; taxNumber: string | null; registrationNumber: string | null; logoUrl: string | null; currency: string } | null;
  footer: string;
  printedAt: string;
  printedBy: string;
}

export interface GoodsReceiptItemRow {
  id: string;
  productId: string;
  product: ProductRef;
  purchaseOrderItemId: string | null;
  batchId: string | null;
  batchStatus: string | null;
  locationId: string | null;
  locationCode: string | null;
  batchNumber: string;
  expiresAt: string | null;
  manufacturedAt: string | null;
  quantityExpected: string;
  quantityReceived: string;
  quantityAccepted: string;
  quantityRejected: string;
  unitCost: string;
  lineValue: string;
  qcResult: string;
  rejectReason: string | null;
  notes: string | null;
}

export interface GoodsReceiptRow {
  id: string;
  number: string;
  status: string;
  receivedAt: string | null;
  receivedByName: string | null;
  deliveryNoteRef: string | null;
  invoiceRef: string | null;
  qcStatus: string;
  qcByName: string | null;
  qcAt: string | null;
  qcNotes: string | null;
  totalValue: string;
  notes: string | null;
  createdAt: string;
  supplier: { id: string; code: string; name: string; currency: string };
  warehouse: { id: string; code: string; name: string };
  purchaseOrder: { id: string; number: string; status: string; currency: string; exchangeRate: string } | null;
  importShipment: { id: string; number: string; status: string } | null;
  supplierInvoices: Array<{ id: string; number: string; status: string; total: string; currency: string; dueDate: string | null }>;
  items: GoodsReceiptItemRow[];
}

export interface ImportItemRow {
  id: string;
  productId: string;
  product: ProductRef;
  quantity: string;
  unitPrice: string;
  unitPriceBase: string;
  lineValue: string;
  lineValueBase: string;
  weightKg: string | null;
  allocatedCost: string;
  landedUnitCost: string;
  landedTotal: string;
}

export interface LandedCostRow {
  id: string;
  costType: string;
  description: string | null;
  currency: string;
  exchangeRate: string;
  amountOriginal: string;
  amount: string;
  invoiceRef: string | null;
  supplierName: string | null;
  createdAt: string;
}

export interface ImportDocumentRow {
  id: string;
  type: string;
  title: string;
  reference: string | null;
  fileUrl: string | null;
  notes: string | null;
  createdAt: string;
}

export interface ImportShipmentRow {
  id: string;
  number: string;
  status: string;
  proformaInvoiceRef: string | null;
  commercialInvoiceRef: string | null;
  packingListRef: string | null;
  billOfLadingRef: string | null;
  containerNumber: string | null;
  transportMode: string;
  departurePort: string | null;
  arrivalPort: string | null;
  shippedAt: string | null;
  arrivedAt: string | null;
  clearedAt: string | null;
  receivedAt: string | null;
  currency: string;
  exchangeRate: string;
  baseCurrency: string;
  goodsValue: string;
  goodsValueBase: string;
  freightCost: string;
  insuranceCost: string;
  customsDuty: string;
  clearanceCost: string;
  transportCost: string;
  otherCosts: string;
  totalCosts: string;
  totalLandedCost: string;
  allocationMethod: string;
  costsAllocated: boolean;
  notes: string | null;
  createdByName: string | null;
  createdAt: string;
  supplier: { id: string; code: string; name: string; currency: string };
  purchaseOrder: { id: string; number: string; status: string; warehouseId: string } | null;
  receipts: Array<{ id: string; number: string; status: string }>;
  items: ImportItemRow[];
  landedCosts: LandedCostRow[];
  documents: ImportDocumentRow[];
}

export interface LandedCostDetail {
  shipment: { id: string; number: string; status: string; currency: string; exchangeRate: string; baseCurrency: string; costsAllocated: boolean };
  allocationMethod: string;
  weightBasis: string;
  weightMissing: boolean;
  goodsValue: string;
  goodsValueBase: string;
  costs: Array<{ id: string; costType: string; description: string | null; currency: string; exchangeRate: string; amountOriginal: string; amount: string }>;
  totalCosts: string;
  totalLandedCost: string;
  allocatedSum: string;
  lines: Array<{ itemId: string; product: ProductRef; quantity: string; unitPrice: string; lineValue: string; lineValueBase: string; weight: string; allocatedCost: string; landedTotal: string; landedUnitCost: string }>;
}

export interface PurchaseReturnRow {
  id: string;
  number: string;
  status: string;
  reason: string;
  notes: string | null;
  totalValue: string;
  creditNoteRef: string | null;
  requestedByName: string | null;
  approvedByName: string | null;
  approvedAt: string | null;
  shippedAt: string | null;
  rejectedReason: string | null;
  createdAt: string;
  supplier: { id: string; code: string; name: string };
  warehouse: { id: string; code: string; name: string };
  goodsReceipt: { id: string; number: string } | null;
  items: Array<{ id: string; productId: string; product: ProductRef; batchId: string | null; batchNumber: string | null; batchExpiresAt: string | null; batchStatus: string | null; quantity: string; unitCost: string; value: string; reason: string | null }>;
}

export interface ExchangeRates {
  baseCurrency: string;
  currencies: string[];
  current: Record<string, string | null>;
  rates: Array<{ id: string; currency: string; rate: string; validFrom: string | null; source: string | null; createdByName: string | null; createdAt: string }>;
}
