import { Controller, Delete, Get, HttpCode, Patch, Post } from "@nestjs/common";
import {
  createWarehouseLocationSchema,
  createWarehouseSchema,
  createWarehouseZoneSchema,
  generateLocationsSchema,
  idParamSchema,
  listWarehouseLocationsSchema,
  listWarehousesSchema,
  setWarehouseStatusSchema,
  updateWarehouseLocationSchema,
  updateWarehouseSchema,
  updateWarehouseZoneSchema,
  uuidSchema,
  warehouseLocationParamsSchema,
  warehouseZoneParamsSchema,
  type CreateWarehouseInput,
  type CreateWarehouseLocationInput,
  type CreateWarehouseZoneInput,
  type GenerateLocationsInput,
  type ListWarehouseLocationsQuery,
  type ListWarehousesQuery,
  type SetWarehouseStatusInput,
  type UpdateWarehouseInput,
  type UpdateWarehouseLocationInput,
  type UpdateWarehouseZoneInput,
} from "@medpharma/shared";
import { z } from "zod";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated, withMessage } from "../../core/http/transform.interceptor.js";
import { WarehousesService } from "./warehouses.service.js";

type IdParam = { id: string };
type ZoneParams = { id: string; zoneId: string };
type LocationParams = { id: string; locationId: string };

const labelsQuery = z.object({ zoneId: uuidSchema.optional() });

@Controller("entrepots")
export class WarehousesController {
  constructor(private readonly warehouses: WarehousesService) {}

  @Get()
  @Permissions("warehouses.view")
  async list(@Actor() actor: RequestActor, @ZQuery(listWarehousesSchema) query: ListWarehousesQuery) {
    const { data, total } = await this.warehouses.list(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  /** Déclarée avant `:id` : une route littérale ne doit pas être avalée par le paramètre. */
  @Get("responsables")
  @Permissions("warehouses.update")
  managerCandidates(@Actor() actor: RequestActor) {
    return this.warehouses.managerCandidates(actor);
  }

  @Post()
  @Permissions("warehouses.create")
  create(@Actor() actor: RequestActor, @ZBody(createWarehouseSchema) body: CreateWarehouseInput, @Auditor() auditor: AuditActor) {
    return this.warehouses.create(actor, body, auditor);
  }

  @Get(":id")
  @Permissions("warehouses.view")
  get(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.warehouses.get(actor, id);
  }

  @Get(":id/resume")
  @Permissions("warehouses.view")
  summary(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.warehouses.summary(actor, id);
  }

  @Patch(":id")
  @Permissions("warehouses.update")
  update(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(updateWarehouseSchema) body: UpdateWarehouseInput, @Auditor() auditor: AuditActor) {
    return this.warehouses.update(actor, id, body, auditor);
  }

  @HttpCode(200)
  @Post(":id/statut")
  @Permissions("warehouses.update")
  setStatus(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(setWarehouseStatusSchema) body: SetWarehouseStatusInput, @Auditor() auditor: AuditActor) {
    return this.warehouses.setStatus(actor, id, body, auditor);
  }

  @Delete(":id")
  @Permissions("warehouses.delete")
  async remove(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    await this.warehouses.remove(actor, id, auditor);
    return withMessage(null, "Entrepôt archivé");
  }

  // --- Zones ----------------------------------------------------------------

  @Get(":id/zones")
  @Permissions("warehouses.view")
  zones(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.warehouses.listZones(actor, id);
  }

  @Post(":id/zones")
  @Permissions("warehouses.update")
  createZone(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(createWarehouseZoneSchema) body: CreateWarehouseZoneInput, @Auditor() auditor: AuditActor) {
    return this.warehouses.createZone(actor, id, body, auditor);
  }

  @Patch(":id/zones/:zoneId")
  @Permissions("warehouses.update")
  updateZone(@Actor() actor: RequestActor, @ZParams(warehouseZoneParamsSchema) { id, zoneId }: ZoneParams, @ZBody(updateWarehouseZoneSchema) body: UpdateWarehouseZoneInput, @Auditor() auditor: AuditActor) {
    return this.warehouses.updateZone(actor, id, zoneId, body, auditor);
  }

  @Delete(":id/zones/:zoneId")
  @Permissions("warehouses.update")
  async removeZone(@Actor() actor: RequestActor, @ZParams(warehouseZoneParamsSchema) { id, zoneId }: ZoneParams, @Auditor() auditor: AuditActor) {
    await this.warehouses.removeZone(actor, id, zoneId, auditor);
    return withMessage(null, "Zone supprimée");
  }

  // --- Emplacements ----------------------------------------------------------

  @Get(":id/emplacements")
  @Permissions("locations.view")
  async locations(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZQuery(listWarehouseLocationsSchema) query: ListWarehouseLocationsQuery) {
    const { data, total } = await this.warehouses.listLocations(actor, id, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get(":id/emplacements/etiquettes")
  @Permissions("locations.view")
  labels(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZQuery(labelsQuery) query: { zoneId?: string }) {
    return this.warehouses.labels(actor, id, query.zoneId);
  }

  @Post(":id/emplacements")
  @Permissions("locations.create")
  createLocation(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(createWarehouseLocationSchema) body: CreateWarehouseLocationInput, @Auditor() auditor: AuditActor) {
    return this.warehouses.createLocation(actor, id, body, auditor);
  }

  @Post(":id/emplacements/generer")
  @Permissions("locations.create")
  generateLocations(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(generateLocationsSchema) body: GenerateLocationsInput, @Auditor() auditor: AuditActor) {
    return this.warehouses.generateLocations(actor, id, body, auditor);
  }

  @Patch(":id/emplacements/:locationId")
  @Permissions("locations.update")
  updateLocation(
    @Actor() actor: RequestActor,
    @ZParams(warehouseLocationParamsSchema) { id, locationId }: LocationParams,
    @ZBody(updateWarehouseLocationSchema) body: UpdateWarehouseLocationInput,
    @Auditor() auditor: AuditActor,
  ) {
    return this.warehouses.updateLocation(actor, id, locationId, body, auditor);
  }

  @Delete(":id/emplacements/:locationId")
  @Permissions("locations.delete")
  async removeLocation(@Actor() actor: RequestActor, @ZParams(warehouseLocationParamsSchema) { id, locationId }: LocationParams, @Auditor() auditor: AuditActor) {
    await this.warehouses.removeLocation(actor, id, locationId, auditor);
    return withMessage(null, "Emplacement supprimé");
  }
}
