import { Controller, Delete, Get, HttpCode, Patch, Post } from "@nestjs/common";
import {
  cancelVisitSchema,
  completeVisitSchema,
  computeCommissionsSchema,
  convertProspectSchema,
  createCommissionRuleSchema,
  createProspectSchema,
  createSalesTargetSchema,
  createVisitSchema,
  idParamSchema,
  listCommissionRulesSchema,
  listCommissionsSchema,
  listProspectsSchema,
  listSalesTargetsSchema,
  listVisitsSchema,
  payCommissionSchema,
  salesRepDashboardQuerySchema,
  salesTeamQuerySchema,
  targetsFollowUpSchema,
  todayVisitsSchema,
  updateCommissionRuleSchema,
  updateProspectSchema,
  updateSalesTargetSchema,
  updateVisitSchema,
  userIdParamSchema,
  type CancelVisitInput,
  type CompleteVisitInput,
  type ComputeCommissionsInput,
  type ConvertProspectInput,
  type CreateCommissionRuleInput,
  type CreateProspectInput,
  type CreateSalesTargetInput,
  type CreateVisitInput,
  type ListCommissionRulesQuery,
  type ListCommissionsQuery,
  type ListProspectsQuery,
  type ListSalesTargetsQuery,
  type ListVisitsQuery,
  type PayCommissionInput,
  type SalesRepDashboardQuery,
  type SalesTeamQuery,
  type TargetsFollowUpQuery,
  type TodayVisitsQuery,
  type UpdateCommissionRuleInput,
  type UpdateProspectInput,
  type UpdateSalesTargetInput,
  type UpdateVisitInput,
} from "@medpharma/shared";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated, withMessage } from "../../core/http/transform.interceptor.js";
import { SalesRepsService } from "./sales-reps.service.js";

type Id = { id: string };
type UserId = { userId: string };

/**
 * `/commerciaux`. Les chemins fixes (`moi`, `visites`, `prospects`, `objectifs`,
 * `commissions`) sont déclarés avant `:userId` pour ne jamais être pris pour
 * un identifiant.
 */
@Controller("commerciaux")
export class SalesRepsController {
  constructor(private readonly reps: SalesRepsService) {}

  // --- Équipe et espace personnel -----------------------------------------------

  @Get()
  @Permissions("sales_reps.manage")
  team(@Actor() actor: RequestActor, @ZQuery(salesTeamQuerySchema) query: SalesTeamQuery) {
    return this.reps.team(actor, query);
  }

  @Get("moi/tableau-de-bord")
  @Permissions("sales_reps.view")
  myDashboard(@Actor() actor: RequestActor, @ZQuery(salesRepDashboardQuerySchema) query: SalesRepDashboardQuery) {
    return this.reps.dashboard(actor, query);
  }

  // --- Visites ----------------------------------------------------------------

  @Get("visites")
  @Permissions("sales_reps.view")
  async listVisits(@Actor() actor: RequestActor, @ZQuery(listVisitsSchema) query: ListVisitsQuery) {
    const { data, total } = await this.reps.listVisits(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get("visites/aujourd-hui")
  @Permissions("sales_reps.view")
  todayVisits(@Actor() actor: RequestActor, @ZQuery(todayVisitsSchema) query: TodayVisitsQuery) {
    return this.reps.todayVisits(actor, query);
  }

  @Post("visites")
  @Permissions("sales_reps.create")
  createVisit(@Actor() actor: RequestActor, @ZBody(createVisitSchema) body: CreateVisitInput, @Auditor() auditor: AuditActor) {
    return this.reps.createVisit(actor, body, auditor);
  }

  @Get("visites/:id")
  @Permissions("sales_reps.view")
  getVisit(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: Id) {
    return this.reps.getVisit(actor, id);
  }

  @Patch("visites/:id")
  @Permissions("sales_reps.update")
  updateVisit(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: Id, @ZBody(updateVisitSchema) body: UpdateVisitInput, @Auditor() auditor: AuditActor) {
    return this.reps.updateVisit(actor, id, body, auditor);
  }

  @HttpCode(200)
  @Post("visites/:id/terminer")
  @Permissions("sales_reps.update")
  completeVisit(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: Id, @ZBody(completeVisitSchema) body: CompleteVisitInput, @Auditor() auditor: AuditActor) {
    return this.reps.completeVisit(actor, id, body, auditor);
  }

  @HttpCode(200)
  @Post("visites/:id/annuler")
  @Permissions("sales_reps.update")
  cancelVisit(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: Id, @ZBody(cancelVisitSchema) body: CancelVisitInput, @Auditor() auditor: AuditActor) {
    return this.reps.cancelVisit(actor, id, body, auditor);
  }

  // --- Prospects --------------------------------------------------------------

  @Get("prospects")
  @Permissions("sales_reps.view")
  async listProspects(@Actor() actor: RequestActor, @ZQuery(listProspectsSchema) query: ListProspectsQuery) {
    const { data, total } = await this.reps.listProspects(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Post("prospects")
  @Permissions("sales_reps.create")
  createProspect(@Actor() actor: RequestActor, @ZBody(createProspectSchema) body: CreateProspectInput, @Auditor() auditor: AuditActor) {
    return this.reps.createProspect(actor, body, auditor);
  }

  @Get("prospects/:id")
  @Permissions("sales_reps.view")
  getProspect(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: Id) {
    return this.reps.getProspect(actor, id);
  }

  @Patch("prospects/:id")
  @Permissions("sales_reps.update")
  updateProspect(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: Id, @ZBody(updateProspectSchema) body: UpdateProspectInput, @Auditor() auditor: AuditActor) {
    return this.reps.updateProspect(actor, id, body, auditor);
  }

  @Delete("prospects/:id")
  @Permissions("sales_reps.delete")
  async removeProspect(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: Id, @Auditor() auditor: AuditActor) {
    await this.reps.removeProspect(actor, id, auditor);
    return withMessage(null, "Prospect supprimé");
  }

  /** La conversion crée un client : elle exige aussi le droit de créer des clients. */
  @Post("prospects/:id/convertir")
  @Permissions("sales_reps.update", "customers.create")
  convertProspect(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: Id, @ZBody(convertProspectSchema) body: ConvertProspectInput, @Auditor() auditor: AuditActor) {
    return this.reps.convertProspect(actor, id, body, auditor);
  }

  // --- Objectifs --------------------------------------------------------------

  @Get("objectifs")
  @Permissions("sales_reps.view")
  async listTargets(@Actor() actor: RequestActor, @ZQuery(listSalesTargetsSchema) query: ListSalesTargetsQuery) {
    const { data, total } = await this.reps.listTargets(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get("objectifs/suivi")
  @Permissions("sales_reps.manage")
  targetsFollowUp(@Actor() actor: RequestActor, @ZQuery(targetsFollowUpSchema) query: TargetsFollowUpQuery) {
    return this.reps.targetsFollowUp(actor, query);
  }

  @Post("objectifs")
  @Permissions("sales_reps.manage")
  createTarget(@Actor() actor: RequestActor, @ZBody(createSalesTargetSchema) body: CreateSalesTargetInput, @Auditor() auditor: AuditActor) {
    return this.reps.createTarget(actor, body, auditor);
  }

  @Patch("objectifs/:id")
  @Permissions("sales_reps.manage")
  updateTarget(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: Id, @ZBody(updateSalesTargetSchema) body: UpdateSalesTargetInput, @Auditor() auditor: AuditActor) {
    return this.reps.updateTarget(actor, id, body, auditor);
  }

  @Delete("objectifs/:id")
  @Permissions("sales_reps.manage")
  async removeTarget(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: Id, @Auditor() auditor: AuditActor) {
    await this.reps.removeTarget(actor, id, auditor);
    return withMessage(null, "Objectif supprimé");
  }

  // --- Commissions ----------------------------------------------------------------

  @Get("commissions/regles")
  @Permissions("sales_reps.manage")
  async listRules(@Actor() actor: RequestActor, @ZQuery(listCommissionRulesSchema) query: ListCommissionRulesQuery) {
    const { data, total } = await this.reps.listRules(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Post("commissions/regles")
  @Permissions("sales_reps.manage")
  createRule(@Actor() actor: RequestActor, @ZBody(createCommissionRuleSchema) body: CreateCommissionRuleInput, @Auditor() auditor: AuditActor) {
    return this.reps.createRule(actor, body, auditor);
  }

  @Patch("commissions/regles/:id")
  @Permissions("sales_reps.manage")
  updateRule(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: Id, @ZBody(updateCommissionRuleSchema) body: UpdateCommissionRuleInput, @Auditor() auditor: AuditActor) {
    return this.reps.updateRule(actor, id, body, auditor);
  }

  @HttpCode(200)
  @Post("commissions/calculer")
  @Permissions("sales_reps.manage")
  computeCommissions(@Actor() actor: RequestActor, @ZBody(computeCommissionsSchema) body: ComputeCommissionsInput, @Auditor() auditor: AuditActor) {
    return this.reps.computeCommissions(actor, body, auditor);
  }

  /** Les totaux par statut voyagent dans `meta.totals`, à côté de la pagination. */
  @Get("commissions/moi")
  @Permissions("sales_reps.view")
  async myCommissions(@Actor() actor: RequestActor, @ZQuery(listCommissionsSchema) query: ListCommissionsQuery) {
    const { data, total, totals } = await this.reps.listCommissions(actor, { ...query, salesRepId: actor.id });
    return paginated(data, { page: query.page, pageSize: query.pageSize, total, totals } as { page: number; pageSize: number; total: number });
  }

  @Get("commissions")
  @Permissions("sales_reps.view")
  async listCommissions(@Actor() actor: RequestActor, @ZQuery(listCommissionsSchema) query: ListCommissionsQuery) {
    const { data, total, totals } = await this.reps.listCommissions(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total, totals } as { page: number; pageSize: number; total: number });
  }

  @HttpCode(200)
  @Post("commissions/:id/approuver")
  @Permissions("sales_reps.manage")
  approveCommission(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: Id, @Auditor() auditor: AuditActor) {
    return this.reps.approveCommission(actor, id, auditor);
  }

  @HttpCode(200)
  @Post("commissions/:id/payer")
  @Permissions("sales_reps.manage")
  payCommission(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: Id, @ZBody(payCommissionSchema) body: PayCommissionInput, @Auditor() auditor: AuditActor) {
    return this.reps.payCommission(actor, id, body, auditor);
  }

  // --- Un commercial vu par le responsable (déclaré en dernier : `:userId`) ------------

  @Get(":userId/tableau-de-bord")
  @Permissions("sales_reps.manage")
  dashboardOf(@Actor() actor: RequestActor, @ZParams(userIdParamSchema) { userId }: UserId, @ZQuery(salesRepDashboardQuerySchema) query: SalesRepDashboardQuery) {
    return this.reps.dashboard(actor, query, userId);
  }

  @Get(":userId/clients")
  @Permissions("sales_reps.manage")
  customersOf(@Actor() actor: RequestActor, @ZParams(userIdParamSchema) { userId }: UserId) {
    return this.reps.customersOf(actor, userId);
  }
}
