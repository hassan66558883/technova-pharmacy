import { Controller, Get, HttpCode, Patch, Post } from "@nestjs/common";
import {
  createBankAccountSchema,
  createCashAccountSchema,
  idParamSchema,
  listTreasuryAccountsSchema,
  listTreasuryMovementsSchema,
  reconcileSchema,
  treasuryEntrySchema,
  treasuryTransferSchema,
  updateBankAccountSchema,
  updateCashAccountSchema,
  type CreateBankAccountInput,
  type CreateCashAccountInput,
  type ListTreasuryAccountsQuery,
  type ListTreasuryMovementsQuery,
  type ReconcileInput,
  type TreasuryEntryInput,
  type TreasuryTransferInput,
  type UpdateBankAccountInput,
  type UpdateCashAccountInput,
} from "@medpharma/shared";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, AnyPermission, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated, withMessage } from "../../core/http/transform.interceptor.js";
import { TreasuryService } from "./treasury.service.js";

type IdParam = { id: string };

/** Caisses (§23) : solde, journal des mouvements, dépôts, retraits. */
@Controller("finance/caisses")
export class CashController {
  constructor(private readonly treasury: TreasuryService) {}

  @Get()
  @Permissions("cash.view")
  async list(@Actor() actor: RequestActor, @ZQuery(listTreasuryAccountsSchema) query: ListTreasuryAccountsQuery) {
    const { data, total } = await this.treasury.listCash(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Post()
  @Permissions("cash.create")
  async create(@Actor() actor: RequestActor, @ZBody(createCashAccountSchema) body: CreateCashAccountInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.treasury.createCash(actor, body, auditor), "Caisse créée");
  }

  @Get(":id")
  @Permissions("cash.view")
  get(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.treasury.getCash(actor, id);
  }

  @Patch(":id")
  @Permissions("cash.update")
  async update(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(updateCashAccountSchema) body: UpdateCashAccountInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.treasury.updateCash(actor, id, body, auditor), "Caisse enregistrée");
  }

  /**
   * Le journal de la caisse : un relevé, pas une simple liste — il porte le
   * compte, le solde courant et les totaux de la période en plus des lignes.
   */
  @Get(":id/mouvements")
  @Permissions("cash.view")
  movements(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZQuery(listTreasuryMovementsSchema) query: ListTreasuryMovementsQuery) {
    return this.treasury.movements(actor, "CASH", id, query);
  }

  @HttpCode(200)
  @Post(":id/depot")
  @Permissions("cash.create")
  async deposit(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(treasuryEntrySchema) body: TreasuryEntryInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.treasury.deposit(actor, "CASH", id, body, auditor), "Dépôt enregistré");
  }

  @HttpCode(200)
  @Post(":id/retrait")
  @Permissions("cash.create")
  async withdraw(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(treasuryEntrySchema) body: TreasuryEntryInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.treasury.withdraw(actor, "CASH", id, body, auditor), "Retrait enregistré");
  }
}

/** Banques (§23) : solde, journal, dépôts, retraits, rapprochement. */
@Controller("finance/banques")
export class BankController {
  constructor(private readonly treasury: TreasuryService) {}

  @Get()
  @Permissions("bank.view")
  async list(@Actor() actor: RequestActor, @ZQuery(listTreasuryAccountsSchema) query: ListTreasuryAccountsQuery) {
    const { data, total } = await this.treasury.listBanks(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Post()
  @Permissions("bank.create")
  async create(@Actor() actor: RequestActor, @ZBody(createBankAccountSchema) body: CreateBankAccountInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.treasury.createBank(actor, body, auditor), "Compte bancaire créé");
  }

  @Get(":id")
  @Permissions("bank.view")
  get(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.treasury.getBank(actor, id);
  }

  @Patch(":id")
  @Permissions("bank.update")
  async update(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(updateBankAccountSchema) body: UpdateBankAccountInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.treasury.updateBank(actor, id, body, auditor), "Compte bancaire enregistré");
  }

  /** Le relevé du compte : compte, solde, totaux de la période et lignes. */
  @Get(":id/mouvements")
  @Permissions("bank.view")
  movements(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZQuery(listTreasuryMovementsSchema) query: ListTreasuryMovementsQuery) {
    return this.treasury.movements(actor, "BANK", id, query);
  }

  @HttpCode(200)
  @Post(":id/depot")
  @Permissions("bank.create")
  async deposit(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(treasuryEntrySchema) body: TreasuryEntryInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.treasury.deposit(actor, "BANK", id, body, auditor), "Dépôt enregistré");
  }

  @HttpCode(200)
  @Post(":id/retrait")
  @Permissions("bank.create")
  async withdraw(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(treasuryEntrySchema) body: TreasuryEntryInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.treasury.withdraw(actor, "BANK", id, body, auditor), "Retrait enregistré");
  }

  @HttpCode(200)
  @Post(":id/rapprochement")
  @Permissions("bank.approve")
  async reconcile(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(reconcileSchema) body: ReconcileInput, @Auditor() auditor: AuditActor) {
    const result = await this.treasury.reconcile(actor, id, body, auditor);
    return withMessage(result, `${result.reconciled} mouvement(s) rapproché(s)`);
  }
}

/** Transferts entre comptes de trésorerie (§23). */
@Controller("finance/tresorerie")
export class TreasuryController {
  constructor(private readonly treasury: TreasuryService) {}

  @HttpCode(200)
  @Post("transfert")
  @AnyPermission("cash.approve", "bank.approve")
  async transfer(@Actor() actor: RequestActor, @ZBody(treasuryTransferSchema) body: TreasuryTransferInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.treasury.transfer(actor, body, auditor), "Transfert enregistré");
  }
}
