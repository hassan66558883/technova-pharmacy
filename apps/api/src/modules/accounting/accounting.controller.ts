import { Controller, Get, HttpCode, Patch, Post, Res } from "@nestjs/common";
import {
  accountingReasonSchema,
  createAccountSchema,
  createJournalEntrySchema,
  createJournalSchema,
  exportAccountingSchema,
  idParamSchema,
  incomeStatementSchema,
  ledgerSchema,
  listAccountsSchema,
  listJournalEntriesSchema,
  trialBalanceSchema,
  updateAccountSchema,
  updateJournalEntrySchema,
  updateJournalSchema,
  type AccountingReasonInput,
  type CreateAccountInput,
  type CreateJournalEntryInput,
  type CreateJournalInput,
  type ExportAccountingQuery,
  type IncomeStatementQuery,
  type LedgerQuery,
  type ListAccountsQuery,
  type ListJournalEntriesQuery,
  type TrialBalanceQuery,
  type UpdateAccountInput,
  type UpdateJournalEntryInput,
  type UpdateJournalInput,
} from "@medpharma/shared";
import type { Response } from "express";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated, raw, withMessage } from "../../core/http/transform.interceptor.js";
import { AccountingService } from "./accounting.service.js";

type IdParam = { id: string };

/** Comptabilité (§25) : plan comptable, journaux, écritures, états. */
@Controller("comptabilite")
export class AccountingController {
  constructor(private readonly accounting: AccountingService) {}

  // --- Plan comptable ------------------------------------------------------

  @Get("comptes")
  @Permissions("accounting.view")
  async listAccounts(@Actor() actor: RequestActor, @ZQuery(listAccountsSchema) query: ListAccountsQuery) {
    const { data, total } = await this.accounting.listAccounts(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  /** Déclaré avant `:id` : « arborescence » n'est pas un identifiant. */
  @Get("comptes/arborescence")
  @Permissions("accounting.view")
  tree(@Actor() actor: RequestActor) {
    return this.accounting.accountTree(actor);
  }

  @HttpCode(200)
  @Post("comptes/initialiser")
  @Permissions("accounting.create")
  async initialise(@Actor() actor: RequestActor, @Auditor() auditor: AuditActor) {
    const result = await this.accounting.initialise(actor, auditor);
    return withMessage(result, `${result.accounts} compte(s) et ${result.journals} journal(aux) créé(s)`);
  }

  @Post("comptes")
  @Permissions("accounting.create")
  async createAccount(@Actor() actor: RequestActor, @ZBody(createAccountSchema) body: CreateAccountInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.accounting.createAccount(actor, body, auditor), "Compte créé");
  }

  @Patch("comptes/:id")
  @Permissions("accounting.update")
  async updateAccount(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(updateAccountSchema) body: UpdateAccountInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.accounting.updateAccount(actor, id, body, auditor), "Compte enregistré");
  }

  // --- Journaux ------------------------------------------------------------

  @Get("journaux")
  @Permissions("accounting.view")
  listJournals(@Actor() actor: RequestActor) {
    return this.accounting.listJournals(actor);
  }

  @Post("journaux")
  @Permissions("accounting.create")
  async createJournal(@Actor() actor: RequestActor, @ZBody(createJournalSchema) body: CreateJournalInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.accounting.createJournal(actor, body, auditor), "Journal créé");
  }

  @Patch("journaux/:id")
  @Permissions("accounting.update")
  async updateJournal(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(updateJournalSchema) body: UpdateJournalInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.accounting.updateJournal(actor, id, body, auditor), "Journal enregistré");
  }

  // --- États ---------------------------------------------------------------

  @Get("grand-livre")
  @Permissions("accounting.view")
  async ledger(@Actor() actor: RequestActor, @ZQuery(ledgerSchema) query: LedgerQuery) {
    return this.accounting.ledger(actor, query);
  }

  @Get("balance")
  @Permissions("accounting.view")
  trialBalance(@Actor() actor: RequestActor, @ZQuery(trialBalanceSchema) query: TrialBalanceQuery) {
    return this.accounting.trialBalance(actor, query);
  }

  @Get("resultat")
  @Permissions("accounting.view")
  incomeStatement(@Actor() actor: RequestActor, @ZQuery(incomeStatementSchema) query: IncomeStatementQuery) {
    return this.accounting.incomeStatement(actor, query);
  }

  @Get("export")
  @Permissions("accounting.export")
  async export(@Actor() actor: RequestActor, @ZQuery(exportAccountingSchema) query: ExportAccountingQuery, @Auditor() auditor: AuditActor, @Res() res: Response) {
    const file = await this.accounting.export(actor, query, auditor);
    res.setHeader("content-type", file.contentType);
    res.setHeader("content-disposition", `attachment; filename="${file.fileName}"`);
    res.send(file.body);
    return raw(undefined);
  }

  // --- Écritures -----------------------------------------------------------

  @Get("ecritures")
  @Permissions("accounting.view")
  async listEntries(@Actor() actor: RequestActor, @ZQuery(listJournalEntriesSchema) query: ListJournalEntriesQuery) {
    const { data, total } = await this.accounting.listEntries(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get("ecritures/:id")
  @Permissions("accounting.view")
  getEntry(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.accounting.getEntry(actor, id);
  }

  @Post("ecritures")
  @Permissions("accounting.create")
  async createEntry(@Actor() actor: RequestActor, @ZBody(createJournalEntrySchema) body: CreateJournalEntryInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.accounting.createEntry(actor, body, auditor), "Écriture enregistrée en brouillon");
  }

  @Patch("ecritures/:id")
  @Permissions("accounting.update")
  async updateEntry(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(updateJournalEntrySchema) body: UpdateJournalEntryInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.accounting.updateEntry(actor, id, body, auditor), "Écriture enregistrée");
  }

  @HttpCode(200)
  @Post("ecritures/:id/comptabiliser")
  @Permissions("accounting.post")
  async post(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    const entry = await this.accounting.post(actor, id, auditor);
    return withMessage(entry, `Écriture ${entry.number} comptabilisée`);
  }

  @HttpCode(200)
  @Post("ecritures/:id/extourner")
  @Permissions("accounting.post")
  async reverse(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(accountingReasonSchema) body: AccountingReasonInput, @Auditor() auditor: AuditActor) {
    const entry = await this.accounting.reverse(actor, id, body.reason, auditor);
    return withMessage(entry, `Écriture extournée par ${entry.number}`);
  }
}
