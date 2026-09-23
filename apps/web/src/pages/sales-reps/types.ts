import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { api, apiList } from "@/services/api";
import type { CustomerRow } from "@/pages/customers/types";

/** Types de l'API `/commerciaux` tels que le client web les consomme. */

export interface Person {
  id: string;
  fullName: string;
  email: string;
}

export interface VisitRow {
  id: string;
  number: string;
  status: string;
  salesRepId: string;
  salesRep: Person;
  customerId: string | null;
  customer: { id: string; code: string; name: string; city: string | null; phone: string | null; address: string | null } | null;
  prospectId: string | null;
  prospect: { id: string; name: string; city: string | null; phone: string | null; address: string | null; status: string } | null;
  plannedAt: string;
  visitedAt: string | null;
  purpose: string;
  outcome: string | null;
  notes: string | null;
  latitude: string | null;
  longitude: string | null;
  nextVisitAt: string | null;
  createdAt: string;
}

export interface ProspectRow {
  id: string;
  salesRepId: string;
  salesRep: Person;
  name: string;
  customerType: string;
  contactName: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  status: string;
  notes: string | null;
  convertedCustomerId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TargetRow {
  id: string;
  salesRepId: string;
  salesRep: Person;
  periodStart: string;
  periodEnd: string;
  targetAmount: string;
  targetVisits: number;
  targetNewCustomers: number;
  notes: string | null;
}

export interface RuleRow {
  id: string;
  name: string;
  salesRepId: string | null;
  salesRep: Person | null;
  ratePercent: string;
  basis: string;
  startsAt: string;
  endsAt: string | null;
  status: string;
}

export interface CommissionRow {
  id: string;
  salesRepId: string;
  salesRep: Person;
  periodMonth: string;
  baseAmount: string;
  ratePercent: string;
  amount: string;
  status: string;
  approvedAt: string | null;
  paidAt: string | null;
}

export interface CommissionTotals {
  pending: string;
  approved: string;
  paid: string;
}

export interface Dashboard {
  generatedAt: string;
  date: string;
  month: string;
  salesRep: { id: string; fullName: string };
  customers: number;
  visitsToday: { planned: number; done: number };
  ordersToday: { total: string; count: number };
  salesMonth: { total: string; count: number };
  target: (TargetRow & { achievementPercent: string | null; visitsDone: number; visitsPercent: string | null }) | null;
  collectionsMonth: string;
  topCustomers: Array<{ id: string; code: string; name: string; city: string | null; invoiced: string; invoices: number }>;
  trend30: Array<{ date: string; value: string }>;
  commissionsMonth: CommissionTotals;
  openProspects: number;
}

export interface TeamMember extends Person {
  phone: string | null;
  status: string;
  roles: Array<{ code: string; name: string }>;
  customers: number;
  targetAmount: string | null;
  targetVisits: number | null;
  invoiced: string;
  invoiceCount: number;
  orders: number;
  achievementPercent: string | null;
  visitsDone: number;
  visitsPlanned: number;
}

export interface FollowUpRow {
  salesRep: Person;
  target: { id: string; periodStart: string; periodEnd: string; amount: string; visits: number; newCustomers: number } | null;
  realized: { invoiced: string; invoiceCount: number; visitsDone: number; newCustomers: number };
  achievement: { amountPercent: string | null; visitsPercent: string | null; newCustomersPercent: string | null };
}

export interface FollowUp {
  month: string;
  rows: FollowUpRow[];
  totals: { target: string; invoiced: string; visitsDone: number; newCustomers: number; achievementPercent: string | null };
}

/** Le mois courant « AAAA-MM » du terminal (heure locale). */
export function currentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

/** La date locale « AAAA-MM-JJ » du terminal : c'est elle qui dit « aujourd'hui » au serveur. */
export function localDate(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function monthBounds(month: string): { start: string; end: string } {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const last = new Date(y, m, 0).getDate();
  return { start: `${month}-01`, end: `${month}-${String(last).padStart(2, "0")}` };
}

/** L'équipe commerciale (responsable seulement) : sert aux listes de choix. */
export function useSalesTeam(month?: string) {
  const { can } = useAuth();
  return useQuery({
    queryKey: ["sales-reps", "team", month ?? ""],
    enabled: can("sales_reps.manage"),
    queryFn: () => api<{ month: string; members: TeamMember[] }>("/commerciaux", { query: { month } }),
  });
}

/** Les clients que l'acteur peut visiter : son portefeuille, ou tous pour un responsable. */
export function useCustomerOptions() {
  return useQuery({
    queryKey: ["customers", "options"],
    queryFn: async () => (await apiList<CustomerRow>("/clients", { query: { pageSize: 200, status: "ACTIVE" } })).data,
  });
}

export function useProspectOptions() {
  return useQuery({
    queryKey: ["sales-reps", "prospects", "options"],
    queryFn: async () => (await apiList<ProspectRow>("/commerciaux/prospects", { query: { pageSize: 200 } })).data.filter((p) => p.status !== "CONVERTED" && p.status !== "LOST"),
  });
}
