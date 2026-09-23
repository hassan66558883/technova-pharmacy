import { Injectable } from "@nestjs/common";
import type {
  CancelVisitInput,
  CompleteVisitInput,
  ComputeCommissionsInput,
  ConvertProspectInput,
  CreateCommissionRuleInput,
  CreateProspectInput,
  CreateSalesTargetInput,
  CreateVisitInput,
  ListCommissionRulesQuery,
  ListCommissionsQuery,
  ListProspectsQuery,
  ListSalesTargetsQuery,
  ListVisitsQuery,
  PayCommissionInput,
  SalesRepDashboardQuery,
  SalesTeamQuery,
  TargetsFollowUpQuery,
  TodayVisitsQuery,
  UpdateCommissionRuleInput,
  UpdateProspectInput,
  UpdateSalesTargetInput,
  UpdateVisitInput,
} from "@medpharma/shared";
import { OPEN_PROSPECT_STATUSES, money } from "@medpharma/shared";
import { diffFields, recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient } from "../../core/db.js";
import { BusinessRuleError, ForbiddenError, NotFoundError } from "../../core/errors.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { nextDocumentNumber } from "../../core/numbering.js";
import { hasPermission } from "../../core/permissions.js";

/**
 * Représentants commerciaux (§20, §10 côté mobilité).
 *
 * Le module ne possède que quatre tables — visites, prospects, objectifs,
 * commissions. Tout le reste (commandes, factures, paiements) est LU dans les
 * tables des modules ventes et finance pour en tirer les indicateurs d'un
 * commercial : ventes du mois, taux de réalisation, encaissements, meilleurs
 * clients. Ces lectures passent par `invoices.sales_rep_id`, `sales_orders.sales_rep_id`
 * et `customers.sales_rep_id`.
 *
 * Périmètre : `sales_reps.manage` (responsable commercial) voit toute l'équipe,
 * fixe les objectifs et les règles, approuve les commissions. Sans `manage`,
 * un utilisateur ne voit que ses propres données (`salesRepId = actor.id`).
 *
 * Dates : les bornes de jour et de mois sont calculées en UTC. Le terminal du
 * commercial peut passer sa date locale (`?date=`) pour « aujourd'hui ».
 */

const MODULE = "sales_reps";
const SALES_ROLE_CODES = ["SALES_REP", "SALES_MANAGER"] as const;
/** Une facture compte dès qu'elle est émise et tant qu'elle n'est pas annulée. */
const ISSUED_STATUSES = ["ISSUED", "PARTIALLY_PAID", "PAID", "OVERDUE"] as const;

const dateOnly = (value: Date | null | undefined): string | null => (value ? value.toISOString().slice(0, 10) : null);
const dec = (value: { toString(): string } | null | undefined): string => money.normalize(value?.toString() ?? "0");
const ymd = (d: Date): string => d.toISOString().slice(0, 10);

export function currentMonth(now = new Date()): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** [premier jour du mois, premier jour du mois suivant) en UTC. */
export function monthRange(month: string): { month: string; start: Date; end: Date } {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return { month, start: new Date(Date.UTC(y, m - 1, 1)), end: new Date(Date.UTC(y, m, 1)) };
}

/** [00:00, 24:00) UTC du jour demandé (AAAA-MM-JJ), ou d'aujourd'hui. */
export function dayRange(date?: string): { date: string; start: Date; end: Date } {
  const iso = date ?? ymd(new Date());
  const start = new Date(`${iso}T00:00:00.000Z`);
  return { date: iso, start, end: new Date(start.getTime() + 86_400_000) };
}

/** Taux de réalisation en pourcentage (1 décimale) — affichage seulement, jamais réinjecté dans un calcul. */
function achievement(realized: string, target: string): string | null {
  if (money.isZero(target)) return null;
  return ((Number(realized) / Number(target)) * 100).toFixed(1);
}

const personSelect = { id: true, fullName: true, email: true } as const;

const visitSelect = {
  id: true,
  number: true,
  status: true,
  salesRepId: true,
  salesRep: { select: personSelect },
  customerId: true,
  customer: { select: { id: true, code: true, name: true, city: true, phone: true, address: true } },
  prospectId: true,
  prospect: { select: { id: true, name: true, city: true, phone: true, address: true, status: true } },
  plannedAt: true,
  visitedAt: true,
  purpose: true,
  outcome: true,
  notes: true,
  latitude: true,
  longitude: true,
  nextVisitAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

const prospectSelect = {
  id: true, salesRepId: true, salesRep: { select: personSelect }, name: true, customerType: true, contactName: true, phone: true, email: true,
  address: true, city: true, status: true, notes: true, convertedCustomerId: true, createdAt: true, updatedAt: true,
} as const;

const targetSelect = {
  id: true, salesRepId: true, salesRep: { select: personSelect }, periodStart: true, periodEnd: true, targetAmount: true, targetVisits: true,
  targetNewCustomers: true, notes: true, createdAt: true, updatedAt: true,
} as const;

const ruleSelect = {
  id: true, name: true, salesRepId: true, salesRep: { select: personSelect }, ratePercent: true, basis: true, startsAt: true, endsAt: true, status: true, createdAt: true, updatedAt: true,
} as const;

const commissionSelect = {
  id: true, salesRepId: true, salesRep: { select: personSelect }, invoiceId: true, paymentId: true, periodMonth: true, baseAmount: true, ratePercent: true,
  amount: true, status: true, approvedById: true, approvedAt: true, paidAt: true, createdAt: true,
} as const;

type VisitRow = { latitude: { toString(): string } | null; longitude: { toString(): string } | null; nextVisitAt: Date | null };
function shapeVisit<T extends VisitRow>(row: T) {
  return { ...row, latitude: row.latitude?.toString() ?? null, longitude: row.longitude?.toString() ?? null, nextVisitAt: dateOnly(row.nextVisitAt) };
}

type TargetRow = { periodStart: Date; periodEnd: Date; targetAmount: { toString(): string } };
function shapeTarget<T extends TargetRow>(row: T) {
  return { ...row, periodStart: dateOnly(row.periodStart)!, periodEnd: dateOnly(row.periodEnd)!, targetAmount: dec(row.targetAmount) };
}

type RuleRow = { startsAt: Date; endsAt: Date | null; ratePercent: { toString(): string } };
function shapeRule<T extends RuleRow>(row: T) {
  return { ...row, startsAt: dateOnly(row.startsAt)!, endsAt: dateOnly(row.endsAt), ratePercent: Number(row.ratePercent.toString()).toFixed(2) };
}

type CommissionRow = Prisma.CommissionGetPayload<{ select: typeof commissionSelect }>;
function shapeCommission(row: CommissionRow) {
  return { ...row, baseAmount: dec(row.baseAmount), ratePercent: Number(row.ratePercent.toString()).toFixed(2), amount: dec(row.amount) };
}

/** Retire les relations d'une ligne avant de la mettre dans un diff d'audit. */
function flat<T extends Record<string, unknown>>(row: T): Record<string, unknown> {
  const { salesRep: _r, customer: _c, prospect: _p, createdAt: _ca, updatedAt: _ua, ...rest } = row;
  return rest;
}

@Injectable()
export class SalesRepsService {
  // --- Périmètre --------------------------------------------------------------

  /** `null` : l'acteur gère l'équipe et voit tout ; sinon l'identifiant auquel il est confiné. */
  private restrictedTo(actor: RequestActor): string | null {
    return actor.security.isSuperAdmin || hasPermission(actor.security, "sales_reps.manage") ? null : actor.id;
  }

  /** Le commercial visé par une lecture ou une écriture : soi-même par défaut ; un autre seulement pour un responsable. */
  private async resolveRep(db: DbClient, actor: RequestActor, requested?: string | null): Promise<string> {
    const restricted = this.restrictedTo(actor);
    if (restricted) {
      if (requested && requested !== restricted) throw new ForbiddenError("Un commercial n'agit que sur son propre espace");
      return restricted;
    }
    if (!requested || requested === actor.id) return actor.id;
    await this.assertUser(db, actor.companyId, requested);
    return requested;
  }

  private async assertUser(db: DbClient, companyId: string, userId: string) {
    const user = await db.user.findFirst({ where: { id: userId, companyId, deletedAt: null }, select: { id: true, fullName: true } });
    if (!user) throw new NotFoundError("Commercial");
    return user;
  }

  private scope(actor: RequestActor) {
    const repId = this.restrictedTo(actor);
    return { companyId: actor.companyId, ...(repId ? { salesRepId: repId } : {}) };
  }

  /** Les utilisateurs de l'équipe commerciale : rôle SALES_REP ou SALES_MANAGER, non archivés. */
  private salesUsers(db: DbClient, companyId: string) {
    return db.user.findMany({
      where: { companyId, deletedAt: null, roles: { some: { role: { code: { in: [...SALES_ROLE_CODES] } } } } },
      select: { ...personSelect, phone: true, status: true, roles: { select: { role: { select: { code: true, name: true } } } } },
      orderBy: { fullName: "asc" },
    });
  }

  // --- Indicateurs (lectures dans ventes et finance) --------------------------

  private async invoicedBetween(db: DbClient, companyId: string, repId: string, start: Date, end: Date) {
    const agg = await db.invoice.aggregate({
      where: { companyId, salesRepId: repId, status: { in: [...ISSUED_STATUSES] }, issueDate: { gte: start, lt: end } },
      _sum: { total: true },
      _count: true,
    });
    return { total: dec(agg._sum.total), count: agg._count };
  }

  private async ordersBetween(db: DbClient, companyId: string, repId: string, start: Date, end: Date) {
    const agg = await db.salesOrder.aggregate({
      where: { companyId, salesRepId: repId, status: { not: "CANCELLED" }, orderDate: { gte: start, lt: end } },
      _sum: { total: true },
      _count: true,
    });
    return { total: dec(agg._sum.total), count: agg._count };
  }

  /**
   * Encaissements du commercial : paiements entrants confirmés dont le client
   * lui est rattaché, ou qui sont imputés à l'une de ses factures.
   */
  private async collectedBetween(db: DbClient, companyId: string, repId: string, start: Date, end: Date): Promise<string> {
    const rows = await db.$queryRaw<Array<{ total: string | null }>>`
      SELECT SUM(p.amount_base)::text AS total
      FROM payments p
      LEFT JOIN customers c ON c.id = p.customer_id
      WHERE p.company_id = ${companyId}::uuid
        AND p.direction = 'IN' AND p.status = 'CONFIRMED'
        AND p.paid_at >= ${start} AND p.paid_at < ${end}
        AND (
          c.sales_rep_id = ${repId}::uuid
          OR EXISTS (
            SELECT 1 FROM payment_allocations pa JOIN invoices i ON i.id = pa.invoice_id
            WHERE pa.payment_id = p.id AND i.sales_rep_id = ${repId}::uuid
          )
        )
    `;
    return dec(rows[0]?.total);
  }

  /** Base COLLECTED d'une commission : la part des paiements confirmés du mois imputée aux factures du commercial. */
  private async allocatedToRepBetween(db: DbClient, companyId: string, repId: string, start: Date, end: Date): Promise<string> {
    const rows = await db.$queryRaw<Array<{ total: string | null }>>`
      SELECT SUM(pa.amount)::text AS total
      FROM payment_allocations pa
      JOIN payments p ON p.id = pa.payment_id
      JOIN invoices i ON i.id = pa.invoice_id
      WHERE p.company_id = ${companyId}::uuid AND p.direction = 'IN' AND p.status = 'CONFIRMED'
        AND p.paid_at >= ${start} AND p.paid_at < ${end}
        AND i.sales_rep_id = ${repId}::uuid AND i.status <> 'CANCELLED'
    `;
    return dec(rows[0]?.total);
  }

  private visitsDoneBetween(db: DbClient, companyId: string, repId: string, start: Date, end: Date) {
    return db.customerVisit.count({ where: { companyId, salesRepId: repId, status: "DONE", visitedAt: { gte: start, lt: end } } });
  }

  private visitsPlannedBetween(db: DbClient, companyId: string, repId: string, start: Date, end: Date) {
    return db.customerVisit.count({ where: { companyId, salesRepId: repId, status: "PLANNED", plannedAt: { gte: start, lt: end } } });
  }

  private newCustomersBetween(db: DbClient, companyId: string, repId: string, start: Date, end: Date) {
    return db.customer.count({ where: { companyId, salesRepId: repId, deletedAt: null, createdAt: { gte: start, lt: end } } });
  }

  /** L'objectif qui recouvre (même partiellement) la période : le plus récent d'abord. */
  private async targetOver(db: DbClient, companyId: string, repId: string, start: Date, end: Date) {
    const row = await db.salesTarget.findFirst({
      where: { companyId, salesRepId: repId, periodStart: { lt: end }, periodEnd: { gte: start } },
      select: targetSelect,
      orderBy: { periodStart: "desc" },
    });
    return row ? shapeTarget(row) : null;
  }

  private async trend(db: DbClient, companyId: string, repId: string, days: number, today: Date) {
    const end = new Date(today.getTime() + 86_400_000);
    const start = new Date(end.getTime() - days * 86_400_000);
    const rows = await db.$queryRaw<Array<{ day: string; total: string }>>`
      SELECT to_char(issue_date, 'YYYY-MM-DD') AS day, SUM(total)::text AS total
      FROM invoices
      WHERE company_id = ${companyId}::uuid AND sales_rep_id = ${repId}::uuid
        AND status IN ('ISSUED', 'PARTIALLY_PAID', 'PAID', 'OVERDUE')
        AND issue_date >= ${ymd(start)}::date AND issue_date < ${ymd(end)}::date
      GROUP BY issue_date ORDER BY issue_date
    `;
    const byDay = new Map(rows.map((r) => [r.day, dec(r.total)]));
    const points: Array<{ date: string; value: string }> = [];
    for (let i = 0; i < days; i += 1) {
      const day = ymd(new Date(start.getTime() + i * 86_400_000));
      points.push({ date: day, value: byDay.get(day) ?? money.zero });
    }
    return points;
  }

  private async topCustomers(db: DbClient, companyId: string, repId: string, since: Date, limit = 5) {
    const rows = await db.$queryRaw<Array<{ id: string; code: string; name: string; city: string | null; invoiced: string; invoices: number }>>`
      SELECT c.id, c.code, c.name, c.city, SUM(i.total)::text AS invoiced, COUNT(*)::int AS invoices
      FROM invoices i JOIN customers c ON c.id = i.customer_id
      WHERE i.company_id = ${companyId}::uuid AND i.sales_rep_id = ${repId}::uuid
        AND i.status IN ('ISSUED', 'PARTIALLY_PAID', 'PAID', 'OVERDUE')
        AND i.issue_date >= ${ymd(since)}::date
      GROUP BY c.id, c.code, c.name, c.city
      ORDER BY SUM(i.total) DESC, c.name ASC
      LIMIT ${limit}
    `;
    return rows.map((r) => ({ ...r, invoiced: dec(r.invoiced) }));
  }

  // --- Espace commercial --------------------------------------------------------

  async dashboard(actor: RequestActor, query: SalesRepDashboardQuery, userId?: string) {
    const repId = await this.resolveRep(prisma, actor, userId);
    const companyId = actor.companyId;
    const day = dayRange(query.date);
    const month = monthRange(day.date.slice(0, 7));
    const yearAgo = new Date(day.start.getTime() - 365 * 86_400_000);

    const [rep, visitsPlanned, visitsDone, orders, sales, target, collections, top, trend, commissions, prospects, customers] = await Promise.all([
      this.assertUser(prisma, companyId, repId),
      this.visitsPlannedBetween(prisma, companyId, repId, day.start, day.end),
      this.visitsDoneBetween(prisma, companyId, repId, day.start, day.end),
      this.ordersBetween(prisma, companyId, repId, day.start, day.end),
      this.invoicedBetween(prisma, companyId, repId, month.start, month.end),
      this.targetOver(prisma, companyId, repId, month.start, month.end),
      this.collectedBetween(prisma, companyId, repId, month.start, month.end),
      this.topCustomers(prisma, companyId, repId, yearAgo),
      this.trend(prisma, companyId, repId, 30, day.start),
      prisma.commission.groupBy({ by: ["status"], where: { companyId, salesRepId: repId, periodMonth: month.month }, _sum: { amount: true } }),
      prisma.prospect.count({ where: { companyId, salesRepId: repId, status: { in: [...OPEN_PROSPECT_STATUSES] } } }),
      prisma.customer.count({ where: { companyId, salesRepId: repId, deletedAt: null } }),
    ]);

    const commissionOf = (status: string) => dec(commissions.find((c) => c.status === status)?._sum.amount);
    const monthVisitsDone = await this.visitsDoneBetween(prisma, companyId, repId, month.start, month.end);

    return {
      generatedAt: new Date().toISOString(),
      date: day.date,
      month: month.month,
      salesRep: rep,
      customers,
      visitsToday: { planned: visitsPlanned, done: visitsDone },
      ordersToday: orders,
      salesMonth: sales,
      target: target
        ? { ...target, achievementPercent: achievement(sales.total, target.targetAmount), visitsDone: monthVisitsDone, visitsPercent: target.targetVisits > 0 ? ((monthVisitsDone / target.targetVisits) * 100).toFixed(1) : null }
        : null,
      collectionsMonth: collections,
      topCustomers: top,
      trend30: trend,
      commissionsMonth: { pending: commissionOf("PENDING"), approved: commissionOf("APPROVED"), paid: commissionOf("PAID") },
      openProspects: prospects,
    };
  }

  // --- Équipe -----------------------------------------------------------------

  async team(actor: RequestActor, query: SalesTeamQuery) {
    const companyId = actor.companyId;
    const { month, start, end } = monthRange(query.month ?? currentMonth());
    const users = await this.salesUsers(prisma, companyId);
    const rows = await Promise.all(
      users.map(async (u) => {
        const [customers, target, invoiced, visitsDone, visitsPlanned, orders] = await Promise.all([
          prisma.customer.count({ where: { companyId, salesRepId: u.id, deletedAt: null } }),
          this.targetOver(prisma, companyId, u.id, start, end),
          this.invoicedBetween(prisma, companyId, u.id, start, end),
          this.visitsDoneBetween(prisma, companyId, u.id, start, end),
          this.visitsPlannedBetween(prisma, companyId, u.id, start, end),
          this.ordersBetween(prisma, companyId, u.id, start, end),
        ]);
        const { roles, ...person } = u;
        return {
          ...person,
          roles: roles.map((r) => r.role),
          customers,
          targetAmount: target?.targetAmount ?? null,
          targetVisits: target?.targetVisits ?? null,
          invoiced: invoiced.total,
          invoiceCount: invoiced.count,
          orders: orders.count,
          achievementPercent: target ? achievement(invoiced.total, target.targetAmount) : null,
          visitsDone,
          visitsPlanned,
        };
      }),
    );
    return { month, members: rows };
  }

  async customersOf(actor: RequestActor, userId: string) {
    const repId = await this.resolveRep(prisma, actor, userId);
    const rows = await prisma.customer.findMany({
      where: { companyId: actor.companyId, salesRepId: repId, deletedAt: null },
      select: { id: true, code: true, name: true, customerType: true, city: true, phone: true, status: true, creditLimit: true, currency: true },
      orderBy: { name: "asc" },
    });
    return rows.map((c) => ({ ...c, creditLimit: dec(c.creditLimit) }));
  }

  // --- Visites ----------------------------------------------------------------

  private async findVisit(db: DbClient, actor: RequestActor, id: string) {
    const visit = await db.customerVisit.findFirst({ where: { id, ...this.scope(actor) }, select: visitSelect });
    if (!visit) throw new NotFoundError("Visite");
    return visit;
  }

  /** Le client ou le prospect visité doit exister dans la société — et, pour un prospect, appartenir au commercial. */
  private async assertVisitTarget(db: DbClient, actor: RequestActor, repId: string, customerId?: string | null, prospectId?: string | null) {
    if (customerId) {
      const customer = await db.customer.findFirst({ where: { id: customerId, companyId: actor.companyId, deletedAt: null }, select: { id: true } });
      if (!customer) throw new NotFoundError("Client");
    }
    if (prospectId) {
      const prospect = await db.prospect.findFirst({ where: { id: prospectId, companyId: actor.companyId, ...(this.restrictedTo(actor) ? { salesRepId: repId } : {}) }, select: { id: true } });
      if (!prospect) throw new NotFoundError("Prospect");
    }
  }

  async listVisits(actor: RequestActor, query: ListVisitsQuery) {
    const restricted = this.restrictedTo(actor);
    const where = {
      companyId: actor.companyId,
      ...(restricted ? { salesRepId: restricted } : query.salesRepId ? { salesRepId: query.salesRepId } : {}),
      ...(query.customerId ? { customerId: query.customerId } : {}),
      ...(query.prospectId ? { prospectId: query.prospectId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.purpose ? { purpose: query.purpose } : {}),
      ...(query.from || query.to
        ? { plannedAt: { ...(query.from ? { gte: dayRange(query.from).start } : {}), ...(query.to ? { lt: dayRange(query.to).end } : {}) } }
        : {}),
      ...(query.q
        ? { OR: [{ number: { contains: query.q, mode: "insensitive" as const } }, { customer: { name: { contains: query.q, mode: "insensitive" as const } } }, { prospect: { name: { contains: query.q, mode: "insensitive" as const } } }] }
        : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.customerVisit.findMany({ where, select: visitSelect, orderBy: { plannedAt: query.order === "asc" ? "asc" : "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.customerVisit.count({ where }),
    ]);
    return { data: rows.map(shapeVisit), total };
  }

  async todayVisits(actor: RequestActor, query: TodayVisitsQuery) {
    const repId = await this.resolveRep(prisma, actor, query.salesRepId);
    const day = dayRange(query.date);
    const rows = await prisma.customerVisit.findMany({
      where: { companyId: actor.companyId, salesRepId: repId, status: { not: "CANCELLED" }, plannedAt: { gte: day.start, lt: day.end } },
      select: visitSelect,
      orderBy: [{ status: "desc" }, { plannedAt: "asc" }],
    });
    return { date: day.date, visits: rows.map(shapeVisit) };
  }

  async getVisit(actor: RequestActor, id: string) {
    return shapeVisit(await this.findVisit(prisma, actor, id));
  }

  async createVisit(actor: RequestActor, input: CreateVisitInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const repId = await this.resolveRep(tx, actor, input.salesRepId);
      await this.assertVisitTarget(tx, actor, repId, input.customerId, input.prospectId);
      const number = await nextDocumentNumber(tx, actor.companyId, "VISIT");
      const created = await tx.customerVisit.create({
        data: {
          companyId: actor.companyId,
          salesRepId: repId,
          customerId: input.customerId ?? null,
          prospectId: input.prospectId ?? null,
          number,
          status: "PLANNED",
          plannedAt: new Date(input.plannedAt),
          purpose: input.purpose,
          notes: input.notes ?? null,
        },
        select: visitSelect,
      });
      const shaped = shapeVisit(created);
      await recordAudit(tx, auditor, {
        action: "CREATE", module: MODULE, entityType: "customer_visit", entityId: created.id,
        summary: `Visite planifiée : ${number} chez ${created.customer?.name ?? created.prospect?.name ?? "—"}`,
        after: flat(shaped),
      });
      return shaped;
    });
  }

  async updateVisit(actor: RequestActor, id: string, input: UpdateVisitInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await this.findVisit(tx, actor, id);
      if (before.status !== "PLANNED") throw new BusinessRuleError("Seule une visite planifiée se modifie", "BUSINESS_RULE", { messageKey: "salesReps.errors.visitNotPlanned" });
      const customerId = input.customerId !== undefined ? input.customerId : before.customerId;
      const prospectId = input.prospectId !== undefined ? input.prospectId : before.prospectId;
      if (Boolean(customerId) === Boolean(prospectId)) throw new BusinessRuleError("Une visite porte un client ou un prospect", "BUSINESS_RULE", { messageKey: "salesReps.errors.visitTarget" });
      await this.assertVisitTarget(tx, actor, before.salesRepId, customerId, prospectId);
      const after = await tx.customerVisit.update({
        where: { id },
        data: {
          customerId: customerId ?? null,
          prospectId: prospectId ?? null,
          ...(input.plannedAt !== undefined ? { plannedAt: new Date(input.plannedAt) } : {}),
          ...(input.purpose !== undefined ? { purpose: input.purpose } : {}),
          ...(input.notes !== undefined ? { notes: input.notes ?? null } : {}),
        },
        select: visitSelect,
      });
      const shaped = shapeVisit(after);
      await recordAudit(tx, auditor, {
        action: "UPDATE", module: MODULE, entityType: "customer_visit", entityId: id,
        summary: `Visite modifiée : ${after.number}`, ...diffFields(flat(shapeVisit(before)), flat(shaped)),
      });
      return shaped;
    });
  }

  /**
   * Terminer une visite : résultat, notes, position GPS si le terminal l'a
   * donnée, et — si le commercial fixe une prochaine date — la visite suivante
   * est planifiée d'office chez le même client ou prospect.
   */
  async completeVisit(actor: RequestActor, id: string, input: CompleteVisitInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await this.findVisit(tx, actor, id);
      if (before.status !== "PLANNED") throw new BusinessRuleError("Seule une visite planifiée peut être terminée", "BUSINESS_RULE", { messageKey: "salesReps.errors.visitNotPlanned" });
      const visitedAt = input.visitedAt ? new Date(input.visitedAt) : new Date();
      const after = await tx.customerVisit.update({
        where: { id },
        data: {
          status: "DONE",
          visitedAt,
          outcome: input.outcome,
          ...(input.notes !== undefined ? { notes: input.notes ?? null } : {}),
          latitude: input.latitude ?? null,
          longitude: input.longitude ?? null,
          nextVisitAt: input.nextVisitAt ? new Date(input.nextVisitAt) : null,
        },
        select: visitSelect,
      });
      let nextVisit: ReturnType<typeof shapeVisit> | null = null;
      if (input.nextVisitAt) {
        const number = await nextDocumentNumber(tx, actor.companyId, "VISIT");
        const created = await tx.customerVisit.create({
          data: {
            companyId: actor.companyId,
            salesRepId: before.salesRepId,
            customerId: before.customerId,
            prospectId: before.prospectId,
            number,
            status: "PLANNED",
            plannedAt: new Date(`${input.nextVisitAt}T09:00:00.000Z`),
            purpose: "FOLLOW_UP",
            notes: `Suite de la visite ${before.number}`,
          },
          select: visitSelect,
        });
        nextVisit = shapeVisit(created);
        await recordAudit(tx, auditor, {
          action: "CREATE", module: MODULE, entityType: "customer_visit", entityId: created.id,
          summary: `Visite planifiée : ${number} (suite de ${before.number})`, after: flat(nextVisit),
        });
      }
      const shaped = shapeVisit(after);
      await recordAudit(tx, auditor, {
        action: "STATUS_CHANGE", module: MODULE, entityType: "customer_visit", entityId: id,
        summary: `Visite ${after.number} terminée : ${input.outcome}`,
        before: { status: before.status },
        after: { status: "DONE", visitedAt, outcome: input.outcome, latitude: shaped.latitude, longitude: shaped.longitude, nextVisitAt: shaped.nextVisitAt },
      });
      return { ...shaped, nextVisit };
    });
  }

  async cancelVisit(actor: RequestActor, id: string, input: CancelVisitInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await this.findVisit(tx, actor, id);
      if (before.status !== "PLANNED") throw new BusinessRuleError("Seule une visite planifiée s'annule", "BUSINESS_RULE", { messageKey: "salesReps.errors.visitNotPlanned" });
      const reason = input.reason?.trim();
      const after = await tx.customerVisit.update({
        where: { id },
        data: { status: "CANCELLED", ...(reason ? { notes: [before.notes, `Annulée : ${reason}`].filter(Boolean).join("\n") } : {}) },
        select: visitSelect,
      });
      await recordAudit(tx, auditor, {
        action: "CANCEL", module: MODULE, entityType: "customer_visit", entityId: id,
        summary: `Visite ${after.number} annulée${reason ? ` (${reason})` : ""}`, before: { status: before.status }, after: { status: "CANCELLED", reason: reason ?? null },
      });
      return shapeVisit(after);
    });
  }

  // --- Prospects --------------------------------------------------------------

  private async findProspect(db: DbClient, actor: RequestActor, id: string) {
    const prospect = await db.prospect.findFirst({ where: { id, ...this.scope(actor) }, select: prospectSelect });
    if (!prospect) throw new NotFoundError("Prospect");
    return prospect;
  }

  async listProspects(actor: RequestActor, query: ListProspectsQuery) {
    const restricted = this.restrictedTo(actor);
    const where = {
      companyId: actor.companyId,
      ...(restricted ? { salesRepId: restricted } : query.salesRepId ? { salesRepId: query.salesRepId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.customerType ? { customerType: query.customerType } : {}),
      ...(query.city ? { city: { equals: query.city, mode: "insensitive" as const } } : {}),
      ...(query.q
        ? { OR: [{ name: { contains: query.q, mode: "insensitive" as const } }, { contactName: { contains: query.q, mode: "insensitive" as const } }, { phone: { contains: query.q } }, { city: { contains: query.q, mode: "insensitive" as const } }] }
        : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.prospect.findMany({ where, select: prospectSelect, orderBy: { createdAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.prospect.count({ where }),
    ]);
    return { data: rows, total };
  }

  async getProspect(actor: RequestActor, id: string) {
    const prospect = await this.findProspect(prisma, actor, id);
    const visits = await prisma.customerVisit.findMany({ where: { prospectId: id }, select: visitSelect, orderBy: { plannedAt: "desc" }, take: 20 });
    return { ...prospect, visits: visits.map(shapeVisit) };
  }

  async createProspect(actor: RequestActor, input: CreateProspectInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const repId = await this.resolveRep(tx, actor, input.salesRepId);
      const created = await tx.prospect.create({
        data: {
          companyId: actor.companyId,
          salesRepId: repId,
          name: input.name,
          customerType: input.customerType,
          contactName: input.contactName ?? null,
          phone: input.phone ?? null,
          email: input.email ?? null,
          address: input.address ?? null,
          city: input.city ?? null,
          notes: input.notes ?? null,
          status: input.status,
        },
        select: prospectSelect,
      });
      await recordAudit(tx, auditor, { action: "CREATE", module: MODULE, entityType: "prospect", entityId: created.id, summary: `Prospect créé : ${created.name}`, after: flat(created) });
      return created;
    });
  }

  async updateProspect(actor: RequestActor, id: string, input: UpdateProspectInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await this.findProspect(tx, actor, id);
      if (before.status === "CONVERTED") throw new BusinessRuleError("Un prospect converti ne se modifie plus", "BUSINESS_RULE", { messageKey: "salesReps.errors.prospectConverted" });
      const set = <K extends keyof UpdateProspectInput>(key: K) => (input[key] !== undefined ? { [key]: input[key] ?? null } : {});
      const after = await tx.prospect.update({
        where: { id },
        data: { ...set("name"), ...set("customerType"), ...set("contactName"), ...set("phone"), ...set("email"), ...set("address"), ...set("city"), ...set("notes"), ...set("status") },
        select: prospectSelect,
      });
      await recordAudit(tx, auditor, {
        action: before.status !== after.status ? "STATUS_CHANGE" : "UPDATE", module: MODULE, entityType: "prospect", entityId: id,
        summary: `Prospect modifié : ${after.name}${before.status !== after.status ? ` (${before.status} → ${after.status})` : ""}`, ...diffFields(flat(before), flat(after)),
      });
      return after;
    });
  }

  async removeProspect(actor: RequestActor, id: string, auditor: AuditActor): Promise<void> {
    await transaction(async (tx) => {
      const prospect = await this.findProspect(tx, actor, id);
      if (prospect.status === "CONVERTED") throw new BusinessRuleError("Un prospect converti ne se supprime pas : son client existe", "BUSINESS_RULE", { messageKey: "salesReps.errors.prospectConverted" });
      await tx.prospect.delete({ where: { id } });
      await recordAudit(tx, auditor, { action: "DELETE", module: MODULE, entityType: "prospect", entityId: id, summary: `Prospect supprimé : ${prospect.name}`, before: flat(prospect) });
    });
  }

  /**
   * Conversion : le prospect devient un client (code CUSTOMER attribué,
   * rattaché au même commercial, même type), et passe CONVERTED en gardant la
   * référence du client créé. Les visites déjà faites restent sur le prospect.
   */
  async convertProspect(actor: RequestActor, id: string, input: ConvertProspectInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const prospect = await this.findProspect(tx, actor, id);
      if (!OPEN_PROSPECT_STATUSES.includes(prospect.status as (typeof OPEN_PROSPECT_STATUSES)[number])) {
        throw new BusinessRuleError("Seul un prospect ouvert se convertit", "BUSINESS_RULE", { messageKey: "salesReps.errors.prospectClosed" });
      }
      const company = await tx.company.findUnique({ where: { id: actor.companyId }, select: { currency: true } });
      const code = await nextDocumentNumber(tx, actor.companyId, "CUSTOMER");
      const customer = await tx.customer.create({
        data: {
          companyId: actor.companyId,
          code,
          name: prospect.name,
          customerType: prospect.customerType,
          contactName: prospect.contactName,
          phone: prospect.phone,
          email: prospect.email,
          address: prospect.address,
          city: prospect.city,
          creditLimit: input.creditLimit,
          paymentTermDays: input.paymentTermDays,
          allowCredit: input.allowCredit,
          currency: input.currency ?? company?.currency ?? "XAF",
          salesRepId: prospect.salesRepId,
          notes: prospect.notes,
          status: "ACTIVE",
          createdById: actor.id,
        },
        select: { id: true, code: true, name: true, customerType: true, salesRepId: true, city: true, status: true },
      });
      const after = await tx.prospect.update({ where: { id }, data: { status: "CONVERTED", convertedCustomerId: customer.id }, select: prospectSelect });
      await recordAudit(tx, auditor, {
        action: "CREATE", module: "customers", entityType: "customer", entityId: customer.id,
        summary: `Client créé par conversion du prospect ${prospect.name} : ${customer.name} (${customer.code})`, after: { ...customer, prospectId: id },
      });
      await recordAudit(tx, auditor, {
        action: "STATUS_CHANGE", module: MODULE, entityType: "prospect", entityId: id,
        summary: `Prospect converti en client ${customer.code} : ${prospect.name}`,
        before: { status: prospect.status, convertedCustomerId: null }, after: { status: "CONVERTED", convertedCustomerId: customer.id },
      });
      return { ...after, customer };
    });
  }

  // --- Objectifs --------------------------------------------------------------

  private async findTarget(db: DbClient, actor: RequestActor, id: string) {
    const target = await db.salesTarget.findFirst({ where: { id, ...this.scope(actor) }, select: targetSelect });
    if (!target) throw new NotFoundError("Objectif");
    return shapeTarget(target);
  }

  async listTargets(actor: RequestActor, query: ListSalesTargetsQuery) {
    const restricted = this.restrictedTo(actor);
    const month = query.month ? monthRange(query.month) : null;
    const where = {
      companyId: actor.companyId,
      ...(restricted ? { salesRepId: restricted } : query.salesRepId ? { salesRepId: query.salesRepId } : {}),
      ...(month ? { periodStart: { lt: month.end }, periodEnd: { gte: month.start } } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.salesTarget.findMany({ where, select: targetSelect, orderBy: [{ periodStart: "desc" }, { salesRep: { fullName: "asc" } }], skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.salesTarget.count({ where }),
    ]);
    return { data: rows.map(shapeTarget), total };
  }

  async createTarget(actor: RequestActor, input: CreateSalesTargetInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const rep = await this.assertUser(tx, actor.companyId, input.salesRepId);
      const duplicate = await tx.salesTarget.findFirst({
        where: { companyId: actor.companyId, salesRepId: input.salesRepId, periodStart: new Date(input.periodStart), periodEnd: new Date(input.periodEnd) },
        select: { id: true },
      });
      if (duplicate) throw new BusinessRuleError("Un objectif existe déjà pour ce commercial sur cette période", "BUSINESS_RULE", { messageKey: "salesReps.errors.targetExists" });
      const created = await tx.salesTarget.create({
        data: {
          companyId: actor.companyId,
          salesRepId: input.salesRepId,
          periodStart: new Date(input.periodStart),
          periodEnd: new Date(input.periodEnd),
          targetAmount: input.targetAmount,
          targetVisits: input.targetVisits,
          targetNewCustomers: input.targetNewCustomers,
          notes: input.notes ?? null,
        },
        select: targetSelect,
      });
      const shaped = shapeTarget(created);
      await recordAudit(tx, auditor, {
        action: "CREATE", module: MODULE, entityType: "sales_target", entityId: created.id,
        summary: `Objectif fixé pour ${rep.fullName} : ${shaped.targetAmount} du ${shaped.periodStart} au ${shaped.periodEnd}`, after: flat(shaped),
      });
      return shaped;
    });
  }

  async updateTarget(actor: RequestActor, id: string, input: UpdateSalesTargetInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await this.findTarget(tx, actor, id);
      const after = shapeTarget(
        await tx.salesTarget.update({
          where: { id },
          data: {
            ...(input.targetAmount !== undefined ? { targetAmount: input.targetAmount } : {}),
            ...(input.targetVisits !== undefined ? { targetVisits: input.targetVisits } : {}),
            ...(input.targetNewCustomers !== undefined ? { targetNewCustomers: input.targetNewCustomers } : {}),
            ...(input.notes !== undefined ? { notes: input.notes ?? null } : {}),
          },
          select: targetSelect,
        }),
      );
      await recordAudit(tx, auditor, {
        action: "UPDATE", module: MODULE, entityType: "sales_target", entityId: id,
        summary: `Objectif modifié pour ${after.salesRep.fullName}`, ...diffFields(flat(before), flat(after)),
      });
      return after;
    });
  }

  async removeTarget(actor: RequestActor, id: string, auditor: AuditActor): Promise<void> {
    await transaction(async (tx) => {
      const target = await this.findTarget(tx, actor, id);
      await tx.salesTarget.delete({ where: { id } });
      await recordAudit(tx, auditor, { action: "DELETE", module: MODULE, entityType: "sales_target", entityId: id, summary: `Objectif supprimé pour ${target.salesRep.fullName}`, before: flat(target) });
    });
  }

  /** L'écran du responsable : par commercial, objectif du mois contre réalisé (facturé, visites faites, clients créés). */
  async targetsFollowUp(actor: RequestActor, query: TargetsFollowUpQuery) {
    const companyId = actor.companyId;
    const { month, start, end } = monthRange(query.month ?? currentMonth());
    const users = await this.salesUsers(prisma, companyId);
    const rows = await Promise.all(
      users.map(async (u) => {
        const [target, invoiced, visitsDone, newCustomers] = await Promise.all([
          this.targetOver(prisma, companyId, u.id, start, end),
          this.invoicedBetween(prisma, companyId, u.id, start, end),
          this.visitsDoneBetween(prisma, companyId, u.id, start, end),
          this.newCustomersBetween(prisma, companyId, u.id, start, end),
        ]);
        return {
          salesRep: { id: u.id, fullName: u.fullName, email: u.email },
          target: target ? { id: target.id, periodStart: target.periodStart, periodEnd: target.periodEnd, amount: target.targetAmount, visits: target.targetVisits, newCustomers: target.targetNewCustomers } : null,
          realized: { invoiced: invoiced.total, invoiceCount: invoiced.count, visitsDone, newCustomers },
          achievement: {
            amountPercent: target ? achievement(invoiced.total, target.targetAmount) : null,
            visitsPercent: target && target.targetVisits > 0 ? ((visitsDone / target.targetVisits) * 100).toFixed(1) : null,
            newCustomersPercent: target && target.targetNewCustomers > 0 ? ((newCustomers / target.targetNewCustomers) * 100).toFixed(1) : null,
          },
        };
      }),
    );
    const totals = rows.reduce(
      (acc, r) => ({
        target: money.add(acc.target, r.target?.amount ?? money.zero),
        invoiced: money.add(acc.invoiced, r.realized.invoiced),
        visitsDone: acc.visitsDone + r.realized.visitsDone,
        newCustomers: acc.newCustomers + r.realized.newCustomers,
      }),
      { target: money.zero, invoiced: money.zero, visitsDone: 0, newCustomers: 0 },
    );
    return { month, rows, totals: { ...totals, achievementPercent: achievement(totals.invoiced, totals.target) } };
  }

  // --- Règles de commission -----------------------------------------------------

  async listRules(actor: RequestActor, query: ListCommissionRulesQuery) {
    const where = {
      companyId: actor.companyId,
      ...(query.salesRepId ? { salesRepId: query.salesRepId } : {}),
      ...(query.basis ? { basis: query.basis } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.q ? { name: { contains: query.q, mode: "insensitive" as const } } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.commissionRule.findMany({ where, select: ruleSelect, orderBy: [{ status: "asc" }, { startsAt: "desc" }], skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.commissionRule.count({ where }),
    ]);
    return { data: rows.map(shapeRule), total };
  }

  async createRule(actor: RequestActor, input: CreateCommissionRuleInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      if (input.salesRepId) await this.assertUser(tx, actor.companyId, input.salesRepId);
      const created = await tx.commissionRule.create({
        data: {
          companyId: actor.companyId,
          salesRepId: input.salesRepId ?? null,
          name: input.name,
          ratePercent: input.ratePercent,
          basis: input.basis,
          startsAt: new Date(input.startsAt),
          endsAt: input.endsAt ? new Date(input.endsAt) : null,
          status: input.status,
        },
        select: ruleSelect,
      });
      const shaped = shapeRule(created);
      await recordAudit(tx, auditor, {
        action: "CREATE", module: MODULE, entityType: "commission_rule", entityId: created.id,
        summary: `Règle de commission créée : ${created.name} (${shaped.ratePercent} % sur ${created.basis}${created.salesRep ? `, ${created.salesRep.fullName}` : ", tous"})`, after: flat(shaped),
      });
      return shaped;
    });
  }

  async updateRule(actor: RequestActor, id: string, input: UpdateCommissionRuleInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await tx.commissionRule.findFirst({ where: { id, companyId: actor.companyId }, select: ruleSelect });
      if (!row) throw new NotFoundError("Règle de commission");
      const before = shapeRule(row);
      const startsAt = input.startsAt ?? before.startsAt;
      const endsAt = input.endsAt !== undefined ? input.endsAt : before.endsAt;
      if (endsAt && startsAt > endsAt) throw new BusinessRuleError("La fin précède le début", "BUSINESS_RULE", { messageKey: "salesReps.errors.periodOrder" });
      const after = shapeRule(
        await tx.commissionRule.update({
          where: { id },
          data: {
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.ratePercent !== undefined ? { ratePercent: input.ratePercent } : {}),
            ...(input.basis !== undefined ? { basis: input.basis } : {}),
            ...(input.startsAt !== undefined ? { startsAt: new Date(input.startsAt) } : {}),
            ...(input.endsAt !== undefined ? { endsAt: input.endsAt ? new Date(input.endsAt) : null } : {}),
            ...(input.status !== undefined ? { status: input.status } : {}),
          },
          select: ruleSelect,
        }),
      );
      await recordAudit(tx, auditor, {
        action: "UPDATE", module: MODULE, entityType: "commission_rule", entityId: id,
        summary: `Règle de commission modifiée : ${after.name}`, ...diffFields(flat(before), flat(after)),
      });
      return after;
    });
  }

  // --- Commissions ----------------------------------------------------------------

  async listCommissions(actor: RequestActor, query: ListCommissionsQuery) {
    const restricted = this.restrictedTo(actor);
    const where = {
      companyId: actor.companyId,
      ...(restricted ? { salesRepId: restricted } : query.salesRepId ? { salesRepId: query.salesRepId } : {}),
      ...(query.month ? { periodMonth: query.month } : {}),
      ...(query.status ? { status: query.status } : {}),
    };
    const [rows, total, sums] = await Promise.all([
      prisma.commission.findMany({ where, select: commissionSelect, orderBy: [{ periodMonth: "desc" }, { salesRep: { fullName: "asc" } }], skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.commission.count({ where }),
      prisma.commission.groupBy({ by: ["status"], where, _sum: { amount: true } }),
    ]);
    const sumOf = (status: string) => dec(sums.find((s) => s.status === status)?._sum.amount);
    return { data: rows.map(shapeCommission), total, totals: { pending: sumOf("PENDING"), approved: sumOf("APPROVED"), paid: sumOf("PAID") } };
  }

  /**
   * Calcul des commissions d'un mois. Pour chaque commercial, la règle active
   * la plus spécifique (la sienne avant la règle générale, la plus récente en
   * cas d'égalité) fixe le taux et la base :
   *   - INVOICED  : Σ factures émises du mois portant son `salesRepId` ;
   *   - COLLECTED : Σ imputations des paiements confirmés du mois sur ses factures.
   * Idempotent : les lignes PENDING du mois sont recalculées ; une ligne
   * APPROVED ou PAID n'est jamais touchée (le commercial est alors sauté).
   */
  async computeCommissions(actor: RequestActor, input: ComputeCommissionsInput, auditor: AuditActor) {
    const companyId = actor.companyId;
    const { month, start, end } = monthRange(input.month);
    return transaction(async (tx) => {
      const [users, invoiced, rules, locked] = await Promise.all([
        this.salesUsers(tx, companyId),
        tx.invoice.findMany({ where: { companyId, salesRepId: { not: null }, issueDate: { gte: start, lt: end } }, distinct: ["salesRepId"], select: { salesRepId: true } }),
        tx.commissionRule.findMany({
          where: { companyId, status: "ACTIVE", startsAt: { lt: end }, OR: [{ endsAt: null }, { endsAt: { gte: start } }] },
          select: ruleSelect,
          orderBy: { startsAt: "desc" },
        }),
        tx.commission.findMany({ where: { companyId, periodMonth: month, status: { in: ["APPROVED", "PAID"] } }, select: { salesRepId: true } }),
      ]);
      const repIds = new Set<string>([...users.map((u) => u.id), ...invoiced.map((i) => i.salesRepId).filter((id): id is string => Boolean(id))]);
      const lockedReps = new Set(locked.map((l) => l.salesRepId));

      await tx.commission.deleteMany({ where: { companyId, periodMonth: month, status: "PENDING" } });

      const created: Array<ReturnType<typeof shapeCommission>> = [];
      const skipped: Array<{ salesRepId: string; reason: "LOCKED" | "NO_RULE" | "NO_BASE" }> = [];
      for (const repId of repIds) {
        if (lockedReps.has(repId)) {
          skipped.push({ salesRepId: repId, reason: "LOCKED" });
          continue;
        }
        const rule = rules.find((r) => r.salesRepId === repId) ?? rules.find((r) => r.salesRepId === null);
        if (!rule) {
          skipped.push({ salesRepId: repId, reason: "NO_RULE" });
          continue;
        }
        const base = rule.basis === "INVOICED" ? (await this.invoicedBetween(tx, companyId, repId, start, end)).total : await this.allocatedToRepBetween(tx, companyId, repId, start, end);
        if (!money.isPositive(base)) {
          skipped.push({ salesRepId: repId, reason: "NO_BASE" });
          continue;
        }
        const rate = rule.ratePercent.toString();
        const row = await tx.commission.create({
          data: { companyId, salesRepId: repId, periodMonth: month, baseAmount: base, ratePercent: rate, amount: money.percentage(base, rate), status: "PENDING" },
          select: commissionSelect,
        });
        created.push(shapeCommission(row));
      }
      await recordAudit(tx, auditor, {
        action: "CREATE", module: MODULE, entityType: "commission",
        summary: `Commissions ${month} calculées : ${created.length} ligne(s), ${skipped.length} commercial(aux) sans ligne`,
        after: { month, created: created.map((c) => ({ salesRepId: c.salesRepId, baseAmount: c.baseAmount, ratePercent: c.ratePercent, amount: c.amount })), skipped },
      });
      return { month, created, skipped };
    });
  }

  private async findCommission(db: DbClient, actor: RequestActor, id: string) {
    const row = await db.commission.findFirst({ where: { id, companyId: actor.companyId }, select: commissionSelect });
    if (!row) throw new NotFoundError("Commission");
    return row;
  }

  async approveCommission(actor: RequestActor, id: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await this.findCommission(tx, actor, id);
      if (before.status !== "PENDING") throw new BusinessRuleError("Seule une commission en attente s'approuve", "BUSINESS_RULE", { messageKey: "salesReps.errors.commissionNotPending" });
      const after = await tx.commission.update({ where: { id }, data: { status: "APPROVED", approvedById: actor.id, approvedAt: new Date() }, select: commissionSelect });
      const shaped = shapeCommission(after);
      await recordAudit(tx, auditor, {
        action: "APPROVE", module: MODULE, entityType: "commission", entityId: id,
        summary: `Commission ${before.periodMonth} de ${before.salesRep.fullName} approuvée : ${shaped.amount}`, before: { status: "PENDING" }, after: { status: "APPROVED", amount: shaped.amount },
      });
      return shaped;
    });
  }

  /**
   * Marque la commission PAID avec sa date. Le décaissement lui-même — la
   * sortie de trésorerie — est une dépense saisie dans le module finance
   * (`expenses`), qui référence cette commission ; ce module ne touche ni la
   * caisse ni la banque.
   */
  async payCommission(actor: RequestActor, id: string, input: PayCommissionInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await this.findCommission(tx, actor, id);
      if (before.status !== "APPROVED") throw new BusinessRuleError("Seule une commission approuvée se paie", "BUSINESS_RULE", { messageKey: "salesReps.errors.commissionNotApproved" });
      const paidAt = input.paidAt ? new Date(`${input.paidAt}T12:00:00.000Z`) : new Date();
      const after = await tx.commission.update({ where: { id }, data: { status: "PAID", paidAt }, select: commissionSelect });
      const shaped = shapeCommission(after);
      await recordAudit(tx, auditor, {
        action: "PAYMENT", module: MODULE, entityType: "commission", entityId: id,
        summary: `Commission ${before.periodMonth} de ${before.salesRep.fullName} payée : ${shaped.amount}${input.reference ? ` (réf. ${input.reference})` : ""}`,
        before: { status: "APPROVED" }, after: { status: "PAID", paidAt, reference: input.reference ?? null },
      });
      return shaped;
    });
  }
}
