/** Ce que renvoient les points d'entrée de la finance (§23, §24, §34, §36). */

export interface CashAccountRow {
  id: string;
  code: string;
  name: string;
  currency: string;
  accountId: string | null;
  status: string;
  openingBalance: string;
  totalIn: string;
  totalOut: string;
  balance: string;
  movements: number;
}

export interface BankAccountRow {
  id: string;
  code: string;
  bankName: string;
  accountNumber: string;
  iban: string | null;
  swift: string | null;
  currency: string;
  accountId: string | null;
  status: string;
  openingBalance: string;
  totalIn: string;
  totalOut: string;
  balance: string;
  movements: number;
  unreconciled: number;
}

export interface TreasuryMovementRow {
  id: string;
  direction: "IN" | "OUT";
  movementType: string;
  amount: string;
  signedAmount: string;
  movementDate: string;
  description: string | null;
  referenceType: string | null;
  referenceId: string | null;
  referenceNumber: string | null;
  reconciledAt: string | null;
  statementRef: string | null;
  createdByName: string | null;
  createdAt: string;
}

export interface TreasuryJournal {
  account: { kind: "CASH" | "BANK"; id: string; code: string; name: string; currency: string; status: string; openingBalance: string };
  balance: { openingBalance: string; totalIn: string; totalOut: string; balance: string; movements: number };
  periodIn: string;
  periodOut: string;
  periodNet: string;
  data: TreasuryMovementRow[];
  total: number;
}

export interface PaymentMethodRow {
  id: string;
  code: string;
  name: string;
  nameAr: string | null;
  kind: string;
  providerName: string | null;
  providerConfig: Record<string, unknown> | null;
  requiresReference: boolean;
  feePercent: string;
  status: string;
  cashAccountId: string | null;
  cashAccount: { id: string; code: string; name: string; currency: string } | null;
  bankAccountId: string | null;
  bankAccount: { id: string; code: string; name: string; currency: string } | null;
}

export interface PaymentAllocationRow {
  id: string;
  amount: string;
  invoiceId: string | null;
  supplierInvoiceId: string | null;
  documentNumber: string | null;
  supplierDocumentNumber: string | null;
  documentTotal: string;
  documentBalance: string;
  documentStatus: string | null;
  dueDate: string | null;
}

export interface PaymentRow {
  id: string;
  number: string;
  receiptNumber: string | null;
  direction: "IN" | "OUT";
  partyType: string;
  status: string;
  paidAt: string;
  paidOn: string;
  currency: string;
  exchangeRate: string;
  amount: string;
  amountBase: string;
  allocatedAmount: string;
  unallocatedAmount: string;
  isAdvance: boolean;
  reference: string | null;
  notes: string | null;
  partyName: string | null;
  customer: { id: string; code: string; name: string; legalName: string | null; address: string | null; city: string | null; country: string | null; phone: string | null; email: string | null; taxNumber: string | null } | null;
  supplier: { id: string; code: string; name: string } | null;
  paymentMethod: { id: string; code: string; name: string; nameAr: string | null; kind: string; requiresReference: boolean };
  cashAccount: { id: string; code: string; name: string } | null;
  bankAccount: { id: string; code: string; name: string } | null;
  createdByName: string | null;
  approvedById: string | null;
  approvedByName: string | null;
  approvedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  createdById: string | null;
  allocations: PaymentAllocationRow[];
}

export interface OpenDocumentRow {
  id: string;
  number: string;
  supplierInvoiceNumber?: string | null;
  issueDate: string;
  dueDate: string;
  currency: string;
  total: string;
  amountPaid: string;
  creditApplied: string;
  balance: string;
  status: string;
}

export interface ReceivableRow {
  customerId: string;
  customer: { id: string; code: string; name: string; phone: string | null; email: string | null; creditLimit: string; paymentTermDays: number };
  total: string;
  overdue: string;
  notDue: string;
  invoices: number;
  oldestDueDate: string | null;
  maxDaysLate: number;
  lastPaymentAt: string | null;
  paidToDate: string;
}

export interface PayableRow {
  supplierId: string;
  supplier: { id: string; code: string; name: string; phone: string | null; email: string | null; paymentTermDays: number };
  total: string;
  overdue: string;
  notDue: string;
  invoices: number;
  oldestDueDate: string | null;
  maxDaysLate: number;
  lastPaymentAt: string | null;
  paidToDate: string;
}

export const AGING_BUCKETS = ["current", "d0_30", "d31_60", "d61_90", "d90_plus"] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];

export interface AgingReport {
  asOf: string;
  data: Array<{ customer?: { id: string; code: string; name: string }; supplier?: { id: string; code: string; name: string }; buckets: Record<AgingBucket, string>; total: string }>;
  totals: Record<AgingBucket, string>;
  total: string;
}

export interface OverdueInvoiceRow {
  id: string;
  number: string;
  issueDate: string;
  dueDate: string;
  currency: string;
  total: string;
  balance: string;
  status: string;
  daysLate: number;
  customer: { id: string; code: string; name: string; phone: string | null };
}

export interface DueScheduleReport {
  days: number;
  horizon: string;
  data: Array<{ id: string; number: string; supplierInvoiceNumber: string | null; dueDate: string; currency: string; total: string; balance: string; status: string; daysLate: number; daysToDue: number; supplier: { id: string; code: string; name: string } }>;
  total: string;
  overdue: string;
}

export interface SupplierInvoiceRow {
  id: string;
  number: string;
  supplierInvoiceNumber: string | null;
  status: string;
  issueDate: string;
  dueDate: string;
  daysLate: number;
  currency: string;
  exchangeRate: string;
  subtotal: string;
  taxTotal: string;
  total: string;
  totalBase: string;
  amountPaid: string;
  balance: string;
  notes: string | null;
  cancelReason: string | null;
  supplier: { id: string; code: string; name: string; currency: string; paymentTermDays: number };
  purchaseOrder: { id: string; number: string } | null;
  goodsReceipt: { id: string; number: string } | null;
  payments: Array<{ id: string; amount: string; paymentNumber: string; paidAt: string; status: string }>;
}

export interface ExpenseCategoryRow {
  id: string;
  code: string;
  name: string;
  nameAr: string | null;
  accountId: string | null;
  status: string;
}

export interface ExpenseRow {
  id: string;
  number: string;
  status: string;
  description: string;
  expenseDate: string;
  currency: string;
  exchangeRate: string;
  amount: string;
  amountBase: string;
  receiptUrl: string | null;
  notes: string | null;
  category: { id: string; code: string; name: string; nameAr: string | null } | null;
  supplier: { id: string; code: string; name: string } | null;
  paymentMethod: { id: string; code: string; name: string; kind: string } | null;
  cashAccount: { id: string; code: string; name: string } | null;
  bankAccount: { id: string; code: string; name: string } | null;
  requestedByName: string | null;
  approvedByName: string | null;
  approvedAt: string | null;
  rejectedReason: string | null;
  paidAt: string | null;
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
  documentFooter: string;
  dateFormat: string;
}

export interface StatementEntry {
  date: string;
  kind: "INVOICE" | "CREDIT_NOTE" | "PAYMENT";
  id: string;
  number: string;
  label: string | null;
  debit: string;
  credit: string;
  dueDate: string | null;
  status: string | null;
  balance: string;
}

export interface CustomerStatement {
  company: CompanyHeader;
  settings: DocumentSettings;
  customer: { id: string; code: string; name: string; legalName: string | null; address: string | null; city: string | null; country: string | null; phone: string | null; email: string | null; taxNumber: string | null; currency: string; creditLimit: string; paymentTermDays: number };
  from: string | null;
  to: string;
  openingBalance: string;
  entries: StatementEntry[];
  totalInvoiced: string;
  totalCredited: string;
  totalPaid: string;
  closingBalance: string;
  unallocatedAdvances: string;
  openBalance: string;
}

export interface PaymentReceipt {
  company: CompanyHeader;
  settings: DocumentSettings;
  payment: PaymentRow;
}

// --- Comptabilité (§25) -----------------------------------------------------

export interface AccountRow {
  id: string;
  code: string;
  name: string;
  nameAr: string | null;
  type: string;
  isHeader: boolean;
  isSystem: boolean;
  status: string;
  parentId: string | null;
}

export interface JournalRow {
  id: string;
  code: string;
  name: string;
  type: string;
}

export interface JournalEntryLineRow {
  id: string;
  accountId: string;
  accountCode: string;
  accountName: string;
  accountType: string;
  description: string | null;
  debit: string;
  credit: string;
}

export interface JournalEntryRow {
  id: string;
  number: string;
  status: string;
  entryDate: string;
  description: string;
  referenceType: string | null;
  referenceId: string | null;
  referenceNumber: string | null;
  totalDebit: string;
  totalCredit: string;
  balanced: boolean;
  journal: JournalRow;
  postedAt: string | null;
  reversalOfId: string | null;
  reversedAt: string | null;
  lines: JournalEntryLineRow[];
}

export interface LedgerReport {
  account: AccountRow;
  openingBalance: string;
  totalDebit: string;
  totalCredit: string;
  closingBalance: string;
  data: Array<{ id: string; entryId: string; entryNumber: string; entryDate: string; journalCode: string; description: string | null; referenceNumber: string | null; debit: string; credit: string; balance: string }>;
  total: number;
}

export interface TrialBalanceReport {
  from: string | null;
  to: string | null;
  accounts: Array<{ id: string; code: string; name: string; type: string; debit: string; credit: string; balance: string }>;
  totalDebit: string;
  totalCredit: string;
  balanced: boolean;
}

export interface IncomeStatementReport {
  from: string | null;
  to: string | null;
  revenue: Array<{ id: string; code: string; name: string; amount: string }>;
  expenses: Array<{ id: string; code: string; name: string; amount: string }>;
  totalRevenue: string;
  totalExpenses: string;
  result: string;
}
