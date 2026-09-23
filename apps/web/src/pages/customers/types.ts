import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { apiList } from "@/services/api";

/** Types de l'API clients tels que le client web les consomme. */

export interface CustomerRow {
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
  registrationNumber: string | null;
  licenseNumber: string | null;
  licenseExpiresAt: string | null;
  creditLimit: string;
  paymentTermDays: number;
  discountPercent: string;
  currency: string;
  allowCredit: boolean;
  salesRepId: string | null;
  salesRep: { id: string; fullName: string; email: string } | null;
  notes: string | null;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerBalance {
  creditLimit: string;
  balance: string;
  overdue: string;
  available: string;
  currency: string;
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

export interface CustomerAddress {
  id: string;
  label: string;
  address: string;
  city: string | null;
  country: string | null;
  phone: string | null;
  contactName: string | null;
  latitude: string | null;
  longitude: string | null;
  isDefault: boolean;
}

export interface PortalUser {
  id: string;
  fullName: string;
  email: string;
  phone: string | null;
  status: string;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

interface UserRow {
  id: string;
  fullName: string;
  email: string;
  status: string;
  roles: Array<{ id: string; code: string; name: string }>;
}

const SALES_ROLES = new Set(["SALES_REP", "SALES_MANAGER"]);

/**
 * Les commerciaux affectables : utilisateurs actifs au rôle SALES_REP ou
 * SALES_MANAGER. Lu depuis `/users` (filtré ici, pour ne pas dépendre de
 * `roles.view`) ; indisponible pour un acteur sans `users.view`.
 */
export function useSalesReps() {
  const { can } = useAuth();
  return useQuery({
    queryKey: ["users", "sales-reps"],
    enabled: can("users.view"),
    queryFn: async () => {
      const result = await apiList<UserRow>("/users", { query: { pageSize: 200, status: "ACTIVE" } });
      return result.data.filter((u) => u.roles.some((r) => SALES_ROLES.has(r.code)));
    },
  });
}
