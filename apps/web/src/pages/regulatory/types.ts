/** Les réponses de l'API réglementation, partagées par les pages du module. */

export interface RegulatoryDocumentRow {
  id: string;
  docType: string;
  title: string;
  reference: string | null;
  entityType: string;
  entityId: string | null;
  entityLabel: string | null;
  issuedBy: string | null;
  issuedAt: string | null;
  expiresAt: string | null;
  daysLeft: number | null;
  status: string;
  fileUrl: string | null;
  notes: string | null;
  ownerId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RegulatoryDashboard {
  generatedAt: string;
  horizonDays: number;
  counters: { total: number; valid: number; expiring: number; expired: number; pending: number; suspended: number; revoked: number };
  byType: Array<{ docType: string; total: number; valid: number; expiring: number; expired: number }>;
  unregisteredProducts: Array<{ id: string; code: string; name: string; regulatoryStatus: string; registrationNumber: string | null }>;
  unregisteredCount: number;
}

export interface RecallItem {
  id: string;
  batchId: string;
  batchNumber: string;
  batchStatus: string;
  expiresAt: string;
  quantityInStock: string;
  quantitySold: string;
  quantityRecovered: string;
  customersNotified: number;
  notes: string | null;
}

export interface RecallTotals {
  quantityInStock: string;
  quantitySold: string;
  quantityRecovered: string;
  quantityAffected: string;
  customersNotified: number;
  recoveryRate: string;
}

export interface RecallRow {
  id: string;
  number: string;
  status: string;
  severity: string;
  initiatedBy: string;
  reason: string;
  reference: string | null;
  actions: string | null;
  notes: string | null;
  openedAt: string;
  closedAt: string | null;
  product: { id: string; code: string; name: string; unit: { symbol: string } | null };
  totals: RecallTotals;
  items: RecallItem[];
}

export interface AffectedCustomer {
  customerId: string;
  customerCode: string;
  customerName: string;
  batchId: string;
  batchNumber: string;
  quantity: string;
  documentNumber: string | null;
  documentDate: string | null;
  source: "DELIVERY" | "INVOICE";
}

export interface RecallReport {
  recall: RecallRow;
  customers: AffectedCustomer[];
  customerCount: number;
  company: {
    name: string;
    legalName: string | null;
    address: string | null;
    city: string | null;
    country: string | null;
    phone: string | null;
    email: string | null;
    taxNumber: string | null;
    registrationNumber: string | null;
    logoUrl: string | null;
  } | null;
  footer: string | null;
  printedAt: string;
  printedBy: string;
}

export interface ComplianceRow {
  productId: string;
  productCode: string;
  productName: string;
  regulatoryStatus: string;
  registrationNumber: string | null;
  registrationStatus: string | null;
  registrationExpiresAt: string | null;
  manufacturer: { id: string; name: string } | null;
  manufacturerCertified: boolean | null;
  suppliers: Array<{ id: string; name: string; licensed: boolean }>;
  unlicensedSuppliers: string[];
  compliant: boolean;
  reasons: string[];
  compliantCount: number;
  nonCompliantCount: number;
}
