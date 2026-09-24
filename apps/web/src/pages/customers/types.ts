/** Types de l'API clients tels que le client web les consomme. */

export interface CustomerRow {
  id: string;
  code: string;
  name: string;
  customerType: "INDIVIDUAL" | "CORPORATE" | "INSTITUTION";
  contactName: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  /** Masqués (null) pour qui ne délivre pas d'ordonnance ni ne gère les fiches. */
  birthDate: string | null;
  gender: "M" | "F" | null;
  taxNumber: string | null;
  insuranceNumber: string | null;
  allergies: string | null;
  sensitiveHidden?: true;
  allowCredit: boolean;
  creditLimit: string;
  paymentTermDays: number;
  discountPercent: string;
  notes: string | null;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerBalance {
  creditLimit: string;
  balance: string;
  overdue: string;
  openSales: number;
  available: string;
  allowCredit: boolean;
}

export interface CustomerContact {
  id: string;
  name: string;
  role: string | null;
  phone: string | null;
  email: string | null;
  isPrimary: boolean;
}

export interface CustomerHistory {
  sales: Array<{ id: string; number: string; invoiceNumber: string | null; status: string; paymentStatus: string; date: string; total: string; balance: string; returnedAmount: string; branchName: string; lines: number }>;
  returns: Array<{ id: string; number: string; status: string; date: string; totalValue: string; refundAmount: string; reason: string }>;
  payments: Array<{ id: string; number: string; receiptNumber: string | null; status: string; date: string; amount: string; method: string }>;
  prescriptions: Array<{ id: string; number: string; status: string; date: string; doctorName: string | null; lines: number }>;
}
