/** Formes renvoyées par `/fournisseurs` — dates `@db.Date` en AAAA-MM-JJ, décimaux en chaînes. */

export interface SupplierRow {
  id: string;
  code: string;
  name: string;
  legalName: string | null;
  country: string | null;
  city: string | null;
  address: string | null;
  contactName: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  taxNumber: string | null;
  registrationNumber: string | null;
  paymentTermDays: number;
  currency: string;
  bankName: string | null;
  bankAccount: string | null;
  bankIban: string | null;
  bankSwift: string | null;
  contractReference: string | null;
  contractStart: string | null;
  contractEnd: string | null;
  rating: number | null;
  notes: string | null;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface SupplierContact {
  id: string;
  name: string;
  role: string | null;
  phone: string | null;
  email: string | null;
  isPrimary: boolean;
}

export interface SupplierDocument {
  id: string;
  type: string;
  title: string;
  fileUrl: string | null;
  reference: string | null;
  issuedAt: string | null;
  expiresAt: string | null;
  notes: string | null;
  expired: boolean;
  expiringSoon: boolean;
}

export interface SupplierDetail extends SupplierRow {
  contacts: SupplierContact[];
  documents: SupplierDocument[];
}

export interface SupplierBatch {
  id: string;
  batchNumber: string;
  expiresAt: string | null;
  receivedAt: string;
  status: string;
  receivedQuantity: string;
  unitCost: string;
  product: { id: string; code: string; name: string };
}

export interface SupplierPurchase {
  id: string;
  number: string;
  date: string | null;
  expectedAt: string | null;
  status: string;
  total: string;
  totalBase: string;
  currency: string;
}

export interface SupplierHistory {
  purchases: SupplierPurchase[];
  payments: unknown[];
  batches: SupplierBatch[];
}
