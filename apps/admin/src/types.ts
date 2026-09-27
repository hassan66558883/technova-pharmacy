/** Les formes renvoyées par l'API /platform. */

export interface PlanRef {
  id: string;
  code: string;
  name: string;
}

export interface LicenseSummary {
  id: string;
  number: string;
  status: string;
  startsAt: string;
  expiresAt: string;
  graceDays: number;
  maxUsers: number | null;
  maxBranches: number | null;
  maxWarehouses: number | null;
  maxProducts: number | null;
  extraFeatures: string[];
  disabledFeatures: string[];
  suspendedAt: string | null;
  suspendedReason: string | null;
  notes: string | null;
  plan: PlanRef;
  access?: "FULL" | "READ_ONLY" | "BLOCKED";
  daysLeft?: number;
}

export interface SubscriptionSummary {
  id: string;
  number: string;
  status: string;
  billingCycle: string;
  price: string;
  currency: string;
  currentPeriodEnd: string;
  trialEndsAt: string | null;
  autoRenew: boolean;
  plan: PlanRef;
}

export interface TenantRow {
  id: string;
  slug: string;
  name: string;
  legalName: string | null;
  status: string;
  onboardedAt: string | null;
  currency: string;
  timezone: string;
  locale: string;
  country: string | null;
  city: string | null;
  phone: string | null;
  email: string | null;
  platformNotes: string | null;
  createdAt: string;
  usage: { users: number; branches: number; products: number; warehouses: number };
  license: LicenseSummary | null;
  subscription: SubscriptionSummary | null;
}

export interface TenantDetail extends TenantRow {
  features: string[];
  limits: { maxUsers: number | null; maxBranches: number | null; maxWarehouses: number | null; maxProducts: number | null };
  admins: Array<{ id: string; fullName: string; email: string; phone: string | null; status: string; lastLoginAt: string | null }>;
  branches?: Array<{ id: string; code: string; name: string; status?: string }>;
  subscriptions: Array<{
    id: string;
    number: string;
    status: string;
    billingCycle: string;
    price: string;
    currency: string;
    startedAt: string;
    currentPeriodStart: string;
    currentPeriodEnd: string;
    cancelledAt: string | null;
    cancelReason: string | null;
    plan: { code: string; name: string };
  }>;
  payments: Array<{ id: string; number?: string; amount: string; currency?: string; method: string; reference: string | null; paidAt: string; periodStart: string; periodEnd: string; notes?: string | null }>;
}

export interface Plan {
  id: string;
  code: string;
  name: string;
  description: string | null;
  currency: string;
  priceMonthly: string | null;
  priceQuarterly: string | null;
  priceAnnual: string | null;
  trialDays: number;
  maxUsers: number | null;
  maxBranches: number | null;
  maxWarehouses: number | null;
  maxProducts: number | null;
  isPublic: boolean;
  sortOrder: number;
  status: string;
  featureCodes: string[];
  tenantCount: number;
}

export interface Feature {
  id: string;
  code: string;
  name: string;
  description: string | null;
  category: string;
  sortOrder: number;
  status: string;
  planCodes: string[];
}

export interface SubscriptionRow {
  id: string;
  number: string;
  billingCycle: string;
  status: string;
  startedAt: string;
  trialEndsAt: string | null;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  price: string;
  currency: string;
  autoRenew: boolean;
  cancelledAt: string | null;
  cancelReason: string | null;
  tenant: { id: string; name: string; slug: string; status: string };
  plan: PlanRef;
}

export interface Monitoring {
  generatedAt: string;
  tenants: Record<string, number>;
  tenantsCreatedLast30Days: number;
  /** Selon l'accès réellement appliqué : en service (dont essai), en délai de grâce, bloquées. */
  licenses: { inService: number; trial: number; grace: number; blocked: number };
  expiringSoon: Array<{ tenantId: string; tenantName: string; plan: string; status: string; expiresAt: string; daysLeft: number }>;
  openTickets: number;
  failedLoginsLast24h: number;
  lastVerifiedBackup: { startedAt: string; sizeBytes: string } | null;
  lastBackupAttempt: { startedAt: string; status: string } | null;
  database: { sizeBytes: string; openConnections: number; activeConnections: number; maxConnections: number };
  service: { status: "OPERATIONAL"; startedAt: string };
  uptimeSeconds: number;
  memory: { rssBytes: string; heapUsedBytes: string };
  nodeVersion: string;
}

export interface TicketRow {
  id: string;
  tenantId: string;
  number: string;
  subject: string;
  category: string;
  priority: string;
  status: string;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  tenant: { id: string; name: string; slug: string };
  openedBy: { id: string; fullName: string; email: string } | null;
  assignedTo: { id: string; fullName: string } | null;
  messageCount?: number;
}

export interface TicketDetail extends TicketRow {
  messages: Array<{ id: string; authorType: string; authorName: string | null; body: string; internal: boolean; createdAt: string }>;
}

export interface Announcement {
  id: string;
  title: string;
  body: string;
  severity: "info" | "warning" | "critical";
  audience: "ALL" | "SELECTED";
  targetTenantIds: string[];
  status: string;
  startsAt: string;
  endsAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PlatformUserRow {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  role: string;
  status: string;
  language: string;
  mfaEnabled: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface AuditPage {
  items: Array<{ id: string; action: string; module: string; entityType: string | null; entityId: string | null; summary: string | null; actorLabel: string | null; ipAddress: string | null; createdAt: string; before: unknown; after: unknown }>;
  page: number;
  pageSize: number;
  total: number;
  chain: { checked: number; unchained: number; intact: boolean; brokenAt: string | null };
}
