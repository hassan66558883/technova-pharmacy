import { Controller, Get, Patch, Post } from "@nestjs/common";
import {
  createDriverSchema,
  createVehicleSchema,
  idParamSchema,
  listDriversSchema,
  listVehiclesSchema,
  updateDriverSchema,
  updateVehicleSchema,
  uuidSchema,
  type CreateDriverInput,
  type CreateVehicleInput,
  type ListDriversQuery,
  type ListVehiclesQuery,
  type UpdateDriverInput,
  type UpdateVehicleInput,
} from "@medpharma/shared";
import { z } from "zod";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated, withMessage } from "../../core/http/transform.interceptor.js";
import { FleetService } from "./fleet.service.js";

type IdParam = { id: string };
const candidatesQuery = z.object({ driverId: uuidSchema.optional() });

/** Chauffeurs et véhicules (§21) : `deliveries.view` pour lire, `deliveries.create/update` pour gérer. */
@Controller("logistique")
export class FleetController {
  constructor(private readonly fleet: FleetService) {}

  // --- Chauffeurs -------------------------------------------------------------------

  @Get("chauffeurs")
  @Permissions("deliveries.view")
  async listDrivers(@Actor() actor: RequestActor, @ZQuery(listDriversSchema) query: ListDriversQuery) {
    const { data, total } = await this.fleet.listDrivers(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  /** Avant `:id` : les comptes au rôle DRIVER encore libres. */
  @Get("chauffeurs/comptes")
  @Permissions("deliveries.update")
  driverAccounts(@Actor() actor: RequestActor, @ZQuery(candidatesQuery) query: { driverId?: string }) {
    return this.fleet.driverAccountCandidates(actor, query.driverId);
  }

  @Get("chauffeurs/:id")
  @Permissions("deliveries.view")
  getDriver(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.fleet.getDriver(actor, id);
  }

  @Post("chauffeurs")
  @Permissions("deliveries.create")
  async createDriver(@Actor() actor: RequestActor, @ZBody(createDriverSchema) body: CreateDriverInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.fleet.createDriver(actor, body, auditor), "Chauffeur créé");
  }

  @Patch("chauffeurs/:id")
  @Permissions("deliveries.update")
  async updateDriver(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(updateDriverSchema) body: UpdateDriverInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.fleet.updateDriver(actor, id, body, auditor), "Chauffeur enregistré");
  }

  // --- Véhicules --------------------------------------------------------------------

  @Get("vehicules")
  @Permissions("deliveries.view")
  async listVehicles(@Actor() actor: RequestActor, @ZQuery(listVehiclesSchema) query: ListVehiclesQuery) {
    const { data, total } = await this.fleet.listVehicles(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get("vehicules/:id")
  @Permissions("deliveries.view")
  getVehicle(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.fleet.getVehicle(actor, id);
  }

  @Post("vehicules")
  @Permissions("deliveries.create")
  async createVehicle(@Actor() actor: RequestActor, @ZBody(createVehicleSchema) body: CreateVehicleInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.fleet.createVehicle(actor, body, auditor), "Véhicule créé");
  }

  @Patch("vehicules/:id")
  @Permissions("deliveries.update")
  async updateVehicle(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(updateVehicleSchema) body: UpdateVehicleInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.fleet.updateVehicle(actor, id, body, auditor), "Véhicule enregistré");
  }
}
