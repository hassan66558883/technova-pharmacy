import { Controller, Get, HttpCode, Post } from "@nestjs/common";
import {
  closeRecallSchema,
  createRecallSchema,
  idParamSchema,
  listRecallsSchema,
  recordRecoverySchema,
  type CloseRecallInput,
  type CreateRecallInput,
  type ListRecallsQuery,
  type RecordRecoveryInput,
} from "@medpharma/shared";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated, withMessage } from "../../core/http/transform.interceptor.js";
import { RecallsService } from "./recalls.service.js";

/** Rappels de produits (§26). L'ouverture bloque le stock ; la clôture est une approbation. */
@Controller("reglementation/rappels")
export class RecallsController {
  constructor(private readonly recalls: RecallsService) {}

  @Get()
  @Permissions("regulatory.view")
  async list(@Actor() actor: RequestActor, @ZQuery(listRecallsSchema) query: ListRecallsQuery) {
    const { data, total } = await this.recalls.list(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Post()
  @Permissions("regulatory.create")
  async open(@Actor() actor: RequestActor, @ZBody(createRecallSchema) body: CreateRecallInput, @Auditor() auditor: AuditActor) {
    const created = await this.recalls.open(actor, body, auditor);
    return withMessage(created, `Rappel ${created.number} ouvert`);
  }

  @Get(":id")
  @Permissions("regulatory.view")
  get(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }) {
    return this.recalls.get(actor, id);
  }

  @Get(":id/clients-concernes")
  @Permissions("regulatory.view")
  customers(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }) {
    return this.recalls.customers(actor, id);
  }

  @Get(":id/rapport")
  @Permissions("regulatory.print")
  report(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }, @Auditor() auditor: AuditActor) {
    return this.recalls.report(actor, id, auditor);
  }

  @HttpCode(200)
  @Post(":id/enregistrer-recuperation")
  @Permissions("regulatory.update")
  async recovery(
    @Actor() actor: RequestActor,
    @ZParams(idParamSchema) { id }: { id: string },
    @ZBody(recordRecoverySchema) body: RecordRecoveryInput,
    @Auditor() auditor: AuditActor,
  ) {
    return withMessage(await this.recalls.recordRecovery(actor, id, body, auditor), "Récupération enregistrée");
  }

  @HttpCode(200)
  @Post(":id/cloturer")
  @Permissions("regulatory.approve")
  async close(
    @Actor() actor: RequestActor,
    @ZParams(idParamSchema) { id }: { id: string },
    @ZBody(closeRecallSchema) body: CloseRecallInput,
    @Auditor() auditor: AuditActor,
  ) {
    return withMessage(await this.recalls.close(actor, id, body, auditor), "Rappel clôturé");
  }
}
