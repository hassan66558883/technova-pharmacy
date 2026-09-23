import { Controller, Get } from "@nestjs/common";
import {
  agingSchema,
  listReceivablesSchema,
  overdueInvoicesSchema,
  statementSchema,
  type AgingQuery,
  type ListReceivablesQuery,
  type OverdueInvoicesQuery,
  type StatementQuery,
} from "@medpharma/shared";
import { z } from "zod";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, Auditor, Permissions, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated } from "../../core/http/transform.interceptor.js";
import { ReceivablesService } from "./receivables.service.js";

const customerParamSchema = z.object({ customerId: z.uuid() });

/** Créances clients (§23, §34) : encours, balance âgée, retards, état de compte. */
@Controller("finance/creances")
export class ReceivablesController {
  constructor(private readonly receivables: ReceivablesService) {}

  @Get()
  @Permissions("receivables.view")
  async byCustomer(@Actor() actor: RequestActor, @ZQuery(listReceivablesSchema) query: ListReceivablesQuery) {
    const { data, total } = await this.receivables.byCustomer(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  /** Les totaux de l'encours, hors pagination. */
  @Get("totaux")
  @Permissions("receivables.view")
  async totals(@Actor() actor: RequestActor, @ZQuery(listReceivablesSchema) query: ListReceivablesQuery) {
    const { total, totalDue, totalOverdue, totalNotDue } = await this.receivables.byCustomer(actor, { ...query, page: 1, pageSize: 1 });
    return { customers: total, totalDue, totalOverdue, totalNotDue };
  }

  @Get("balance-agee")
  @Permissions("receivables.view")
  aging(@Actor() actor: RequestActor, @ZQuery(agingSchema) query: AgingQuery) {
    return this.receivables.aging(actor, query);
  }

  @Get("retards")
  @Permissions("receivables.view")
  async overdue(@Actor() actor: RequestActor, @ZQuery(overdueInvoicesSchema) query: OverdueInvoicesQuery) {
    const { data, total } = await this.receivables.overdue(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  /** L'état de compte imprimable d'un client (§34). */
  @Get(":customerId/releve")
  @Permissions("receivables.print")
  statement(@Actor() actor: RequestActor, @ZParams(customerParamSchema) { customerId }: { customerId: string }, @ZQuery(statementSchema) query: StatementQuery, @Auditor() auditor: AuditActor) {
    return this.receivables.statement(actor, customerId, query, auditor);
  }
}
