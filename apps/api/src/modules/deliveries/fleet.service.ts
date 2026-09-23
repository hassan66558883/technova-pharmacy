import { Injectable } from "@nestjs/common";
import {
  FLEET_EXPIRY_ALERT_DAYS,
  type CreateDriverInput,
  type CreateVehicleInput,
  type ListDriversQuery,
  type ListVehiclesQuery,
  type UpdateDriverInput,
  type UpdateVehicleInput,
} from "@medpharma/shared";
import { diffFields, recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient } from "../../core/db.js";
import { BusinessRuleError, NotFoundError } from "../../core/errors.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { daysUntil, isoDate } from "../stock/fefo.js";

/**
 * La flotte (§21) : chauffeurs et véhicules. Un chauffeur peut être lié à un
 * compte utilisateur au rôle DRIVER — c'est ce lien qui lui ouvre sa tournée.
 * Les échéances (permis, assurance, visite technique) sont surveillées chaque
 * nuit ; une alerte par échéance et par jour, jamais plus.
 */

const driverSelect = {
  id: true, name: true, phone: true, licenseNumber: true, licenseExpiresAt: true, status: true, notes: true, userId: true, createdAt: true, updatedAt: true,
  user: { select: { id: true, fullName: true, email: true } },
  _count: { select: { deliveries: { where: { status: { in: ["PREPARING", "READY", "SHIPPED", "IN_TRANSIT"] } } } } },
} satisfies Prisma.DriverSelect;
type DriverRow = Prisma.DriverGetPayload<{ select: typeof driverSelect }>;

const vehicleSelect = {
  id: true, plateNumber: true, model: true, capacityKg: true, refrigerated: true, insuranceExpiresAt: true, inspectionExpiresAt: true, status: true, notes: true, createdAt: true, updatedAt: true,
  _count: { select: { deliveries: { where: { status: { in: ["PREPARING", "READY", "SHIPPED", "IN_TRANSIT"] } } } } },
} satisfies Prisma.VehicleSelect;
type VehicleRow = Prisma.VehicleGetPayload<{ select: typeof vehicleSelect }>;

function dateOnly(value: string | null | undefined): Date | null {
  return value ? new Date(`${value}T00:00:00.000Z`) : null;
}

/** L'état d'une échéance : expirée, imminente (sous 30 jours) ou saine. */
export function expiryState(date: Date | null): { date: string | null; daysLeft: number | null; state: "OK" | "EXPIRING" | "EXPIRED" | "NONE" } {
  if (!date) return { date: null, daysLeft: null, state: "NONE" };
  const daysLeft = daysUntil(date);
  return { date: isoDate(date), daysLeft, state: daysLeft < 0 ? "EXPIRED" : daysLeft <= FLEET_EXPIRY_ALERT_DAYS ? "EXPIRING" : "OK" };
}

export function shapeDriver(row: DriverRow) {
  const license = expiryState(row.licenseExpiresAt);
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    licenseNumber: row.licenseNumber,
    licenseExpiresAt: license.date,
    licenseDaysLeft: license.daysLeft,
    licenseState: license.state,
    status: row.status,
    notes: row.notes,
    userId: row.userId,
    user: row.user,
    openDeliveries: row._count.deliveries,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function shapeVehicle(row: VehicleRow) {
  const insurance = expiryState(row.insuranceExpiresAt);
  const inspection = expiryState(row.inspectionExpiresAt);
  return {
    id: row.id,
    plateNumber: row.plateNumber,
    model: row.model,
    capacityKg: row.capacityKg === null ? null : String(row.capacityKg),
    refrigerated: row.refrigerated,
    insuranceExpiresAt: insurance.date,
    insuranceDaysLeft: insurance.daysLeft,
    insuranceState: insurance.state,
    inspectionExpiresAt: inspection.date,
    inspectionDaysLeft: inspection.daysLeft,
    inspectionState: inspection.state,
    status: row.status,
    notes: row.notes,
    openDeliveries: row._count.deliveries,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

@Injectable()
export class FleetService {
  constructor(private readonly notifications: NotificationsService) {}

  // ---------------------------------------------------------------------------
  // Chauffeurs
  // ---------------------------------------------------------------------------

  private async loadDriver(db: DbClient, companyId: string, id: string): Promise<DriverRow> {
    const row = await db.driver.findFirst({ where: { id, companyId }, select: driverSelect });
    if (!row) throw new NotFoundError("Chauffeur");
    return row;
  }

  /** Le compte lié doit appartenir à la société, être actif, porter le rôle DRIVER et n'être lié à aucun autre chauffeur. */
  private async assertDriverAccount(db: DbClient, companyId: string, userId: string, driverId: string | null): Promise<void> {
    const user = await db.user.findFirst({
      where: { id: userId, companyId, deletedAt: null },
      select: { id: true, roles: { select: { role: { select: { code: true } } } }, driver: { select: { id: true } } },
    });
    if (!user) throw new NotFoundError("Utilisateur");
    if (!user.roles.some((r) => r.role.code === "DRIVER")) {
      throw new BusinessRuleError("Ce compte n'a pas le rôle Chauffeur", "BUSINESS_RULE", { messageKey: "errors.driverAccountRole" });
    }
    if (user.driver && user.driver.id !== driverId) {
      throw new BusinessRuleError("Ce compte est déjà lié à un autre chauffeur", "DUPLICATE", { messageKey: "errors.driverAccountTaken" });
    }
  }

  async listDrivers(actor: RequestActor, query: ListDriversQuery) {
    const where: Prisma.DriverWhereInput = {
      companyId: actor.companyId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.q ? { OR: [{ name: { contains: query.q, mode: "insensitive" } }, { phone: { contains: query.q } }, { licenseNumber: { contains: query.q, mode: "insensitive" } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.driver.findMany({ where, select: driverSelect, orderBy: { name: "asc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.driver.count({ where }),
    ]);
    return { data: rows.map(shapeDriver), total };
  }

  async getDriver(actor: RequestActor, id: string) {
    return shapeDriver(await this.loadDriver(prisma, actor.companyId, id));
  }

  /** Les comptes au rôle DRIVER encore libres (plus celui déjà lié au chauffeur édité). */
  async driverAccountCandidates(actor: RequestActor, driverId?: string) {
    return prisma.user.findMany({
      where: {
        companyId: actor.companyId,
        deletedAt: null,
        status: "ACTIVE",
        roles: { some: { role: { code: "DRIVER" } } },
        OR: [{ driver: null }, ...(driverId ? [{ driver: { id: driverId } }] : [])],
      },
      select: { id: true, fullName: true, email: true },
      orderBy: { fullName: "asc" },
    });
  }

  async createDriver(actor: RequestActor, input: CreateDriverInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      if (input.userId) await this.assertDriverAccount(tx, actor.companyId, input.userId, null);
      const created = await tx.driver.create({
        data: {
          companyId: actor.companyId, name: input.name, phone: input.phone ?? null, licenseNumber: input.licenseNumber ?? null, licenseExpiresAt: dateOnly(input.licenseExpiresAt),
          userId: input.userId ?? null, status: input.status, notes: input.notes ?? null,
        },
        select: driverSelect,
      });
      await recordAudit(tx, auditor, { action: "CREATE", module: "deliveries", entityType: "driver", entityId: created.id, summary: `Chauffeur ${created.name} créé`, after: input });
      return shapeDriver(created);
    });
  }

  async updateDriver(actor: RequestActor, id: string, input: UpdateDriverInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await this.loadDriver(tx, actor.companyId, id);
      if (input.userId) await this.assertDriverAccount(tx, actor.companyId, input.userId, id);
      const updated = await tx.driver.update({
        where: { id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.phone !== undefined ? { phone: input.phone } : {}),
          ...(input.licenseNumber !== undefined ? { licenseNumber: input.licenseNumber } : {}),
          ...(input.licenseExpiresAt !== undefined ? { licenseExpiresAt: dateOnly(input.licenseExpiresAt) } : {}),
          ...(input.userId !== undefined ? { userId: input.userId } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
        },
        select: driverSelect,
      });
      const diff = diffFields(shapeDriver(before) as unknown as Record<string, unknown>, shapeDriver(updated) as unknown as Record<string, unknown>);
      await recordAudit(tx, auditor, { action: "UPDATE", module: "deliveries", entityType: "driver", entityId: id, summary: `Chauffeur ${updated.name} modifié`, before: diff?.before, after: diff?.after });
      return shapeDriver(updated);
    });
  }

  // ---------------------------------------------------------------------------
  // Véhicules
  // ---------------------------------------------------------------------------

  private async loadVehicle(db: DbClient, companyId: string, id: string): Promise<VehicleRow> {
    const row = await db.vehicle.findFirst({ where: { id, companyId }, select: vehicleSelect });
    if (!row) throw new NotFoundError("Véhicule");
    return row;
  }

  async listVehicles(actor: RequestActor, query: ListVehiclesQuery) {
    const where: Prisma.VehicleWhereInput = {
      companyId: actor.companyId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.refrigerated ? { refrigerated: true } : {}),
      ...(query.q ? { OR: [{ plateNumber: { contains: query.q, mode: "insensitive" } }, { model: { contains: query.q, mode: "insensitive" } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.vehicle.findMany({ where, select: vehicleSelect, orderBy: { plateNumber: "asc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.vehicle.count({ where }),
    ]);
    return { data: rows.map(shapeVehicle), total };
  }

  async getVehicle(actor: RequestActor, id: string) {
    return shapeVehicle(await this.loadVehicle(prisma, actor.companyId, id));
  }

  private async assertPlateFree(db: DbClient, companyId: string, plateNumber: string, exceptId: string | null): Promise<void> {
    const existing = await db.vehicle.findFirst({ where: { companyId, plateNumber: { equals: plateNumber, mode: "insensitive" }, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true } });
    if (existing) throw new BusinessRuleError(`Le véhicule ${plateNumber} existe déjà`, "DUPLICATE", { messageKey: "errors.vehiclePlateExists", messageParams: { plate: plateNumber } });
  }

  async createVehicle(actor: RequestActor, input: CreateVehicleInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const plateNumber = input.plateNumber.toUpperCase();
      await this.assertPlateFree(tx, actor.companyId, plateNumber, null);
      const created = await tx.vehicle.create({
        data: {
          companyId: actor.companyId, plateNumber, model: input.model ?? null, capacityKg: input.capacityKg ?? null, refrigerated: input.refrigerated,
          insuranceExpiresAt: dateOnly(input.insuranceExpiresAt), inspectionExpiresAt: dateOnly(input.inspectionExpiresAt), status: input.status, notes: input.notes ?? null,
        },
        select: vehicleSelect,
      });
      await recordAudit(tx, auditor, { action: "CREATE", module: "deliveries", entityType: "vehicle", entityId: created.id, summary: `Véhicule ${plateNumber} créé`, after: { ...input, plateNumber } });
      return shapeVehicle(created);
    });
  }

  async updateVehicle(actor: RequestActor, id: string, input: UpdateVehicleInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const before = await this.loadVehicle(tx, actor.companyId, id);
      const plateNumber = input.plateNumber?.toUpperCase();
      if (plateNumber) await this.assertPlateFree(tx, actor.companyId, plateNumber, id);
      const updated = await tx.vehicle.update({
        where: { id },
        data: {
          ...(plateNumber ? { plateNumber } : {}),
          ...(input.model !== undefined ? { model: input.model } : {}),
          ...(input.capacityKg !== undefined ? { capacityKg: input.capacityKg } : {}),
          ...(input.refrigerated !== undefined ? { refrigerated: input.refrigerated } : {}),
          ...(input.insuranceExpiresAt !== undefined ? { insuranceExpiresAt: dateOnly(input.insuranceExpiresAt) } : {}),
          ...(input.inspectionExpiresAt !== undefined ? { inspectionExpiresAt: dateOnly(input.inspectionExpiresAt) } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
        },
        select: vehicleSelect,
      });
      const diff = diffFields(shapeVehicle(before) as unknown as Record<string, unknown>, shapeVehicle(updated) as unknown as Record<string, unknown>);
      await recordAudit(tx, auditor, { action: "UPDATE", module: "deliveries", entityType: "vehicle", entityId: id, summary: `Véhicule ${updated.plateNumber} modifié`, before: diff?.before, after: diff?.after });
      return shapeVehicle(updated);
    });
  }

  // ---------------------------------------------------------------------------
  // Échéances (permis, assurance, visite technique)
  // ---------------------------------------------------------------------------

  /**
   * Une alerte SYSTEM aux détenteurs de `deliveries.update` pour chaque
   * échéance sous 30 jours ou dépassée. La clé de déduplication porte la date
   * du jour : la passe peut tourner deux fois sans répéter une alerte.
   */
  async expiryAlerts(companyId: string, today = new Date()): Promise<{ drivers: number; vehicles: number; notified: number }> {
    const day = today.toISOString().slice(0, 10);
    const horizon = new Date(today.getTime() + FLEET_EXPIRY_ALERT_DAYS * 86_400_000);
    const [drivers, vehicles] = await Promise.all([
      prisma.driver.findMany({ where: { companyId, status: "ACTIVE", licenseExpiresAt: { lte: horizon } }, select: { id: true, name: true, licenseExpiresAt: true } }),
      prisma.vehicle.findMany({
        where: { companyId, status: { not: "INACTIVE" }, OR: [{ insuranceExpiresAt: { lte: horizon } }, { inspectionExpiresAt: { lte: horizon } }] },
        select: { id: true, plateNumber: true, insuranceExpiresAt: true, inspectionExpiresAt: true },
      }),
    ]);
    let notified = 0;
    const alert = async (kind: string, entityType: "driver" | "vehicle", entityId: string, label: string, date: Date, link: string) => {
      const days = daysUntil(date);
      const when = days < 0 ? `expiré depuis ${-days} jour(s)` : days === 0 ? "expire aujourd'hui" : `expire dans ${days} jour(s)`;
      notified += await this.notifications.notify(prisma, {
        companyId,
        permission: "deliveries.update",
        type: "SYSTEM",
        severity: days <= 7 ? "critical" : "warning",
        title: `${label} : ${kind} ${when}`,
        body: `Échéance le ${isoDate(date)}.`,
        link,
        entityType,
        entityId,
        dedupKey: `fleet-expiry:${entityType}:${entityId}:${kind}:${day}`,
      });
    };
    for (const driver of drivers) {
      if (driver.licenseExpiresAt) await alert("permis", "driver", driver.id, `Chauffeur ${driver.name}`, driver.licenseExpiresAt, "/logistique/chauffeurs");
    }
    for (const vehicle of vehicles) {
      if (vehicle.insuranceExpiresAt && vehicle.insuranceExpiresAt <= horizon) await alert("assurance", "vehicle", vehicle.id, `Véhicule ${vehicle.plateNumber}`, vehicle.insuranceExpiresAt, "/logistique/vehicules");
      if (vehicle.inspectionExpiresAt && vehicle.inspectionExpiresAt <= horizon) await alert("visite technique", "vehicle", vehicle.id, `Véhicule ${vehicle.plateNumber}`, vehicle.inspectionExpiresAt, "/logistique/vehicules");
    }
    return { drivers: drivers.length, vehicles: vehicles.length, notified };
  }
}
