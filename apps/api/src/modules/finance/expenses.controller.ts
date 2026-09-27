import { Controller, Get, HttpCode, Patch, Post, Res, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import {
  createExpenseCategorySchema,
  financeReasonSchema,
  idParamSchema,
  listExpensesSchema,
  multipartExpenseSchema,
  payExpenseSchema,
  updateExpenseCategorySchema,
  updateExpenseSchema,
  type CreateExpenseCategoryInput,
  type FinanceReasonInput,
  type ListExpensesQuery,
  type MultipartExpenseInput,
  type PayExpenseInput,
  type UpdateExpenseCategoryInput,
  type UpdateExpenseInput,
} from "@technova/shared";
import type { Response } from "express";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { sendStoredFile, storeUpload } from "../../core/storage.js";
import { paginated, raw, withMessage } from "../../core/http/transform.interceptor.js";
import { ExpensesService } from "./expenses.service.js";

type IdParam = { id: string };

/** Types acceptés pour un justificatif : une pièce se scanne ou se photographie. */
const RECEIPT_TYPES = ["application/pdf", "image/png", "image/jpeg", "image/webp"];

/** Dépenses (§23) : catégories, saisie avec justificatif, approbation, paiement. */
@Controller("finance/depenses")
export class ExpensesController {
  constructor(private readonly expenses: ExpensesService) {}

  /** Déclaré avant `:id` : « categories » n'est pas un identifiant. */
  @Get("categories")
  @Permissions("expenses.view")
  listCategories(@Actor() actor: RequestActor) {
    return this.expenses.listCategories(actor);
  }

  @Post("categories")
  @Permissions("expenses.create")
  async createCategory(@Actor() actor: RequestActor, @ZBody(createExpenseCategorySchema) body: CreateExpenseCategoryInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.expenses.createCategory(actor, body, auditor), "Catégorie créée");
  }

  @Patch("categories/:id")
  @Permissions("expenses.update")
  async updateCategory(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(updateExpenseCategorySchema) body: UpdateExpenseCategoryInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.expenses.updateCategory(actor, id, body, auditor), "Catégorie enregistrée");
  }

  @Get()
  @Permissions("expenses.view")
  async list(@Actor() actor: RequestActor, @ZQuery(listExpensesSchema) query: ListExpensesQuery) {
    const { data, total } = await this.expenses.list(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  /** Le justificatif, réservé à qui peut voir la dépense (permission, pharmacie et agence vérifiées). */
  @Get(":id/justificatif")
  @Permissions("expenses.view")
  async receipt(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Res() res: Response) {
    const expense = await this.expenses.get(actor, id);
    sendStoredFile(res, expense.receiptUrl);
    return raw(undefined);
  }

  @Post()
  @Permissions("expenses.create")
  @UseInterceptors(FileInterceptor("receipt", { limits: { fileSize: 10 * 1024 * 1024 } }))
  async create(@Actor() actor: RequestActor, @ZBody(multipartExpenseSchema) body: MultipartExpenseInput, @UploadedFile() file: Express.Multer.File | undefined, @Auditor() auditor: AuditActor) {
    const receiptUrl = file ? await storeUpload(file, { folder: "expenses", allowed: RECEIPT_TYPES }) : null;
    return withMessage(await this.expenses.create(actor, body, receiptUrl, auditor), "Dépense enregistrée");
  }

  @Get(":id")
  @Permissions("expenses.view")
  get(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.expenses.get(actor, id);
  }

  @Patch(":id")
  @Permissions("expenses.update")
  @UseInterceptors(FileInterceptor("receipt", { limits: { fileSize: 10 * 1024 * 1024 } }))
  async update(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(updateExpenseSchema) body: UpdateExpenseInput, @UploadedFile() file: Express.Multer.File | undefined, @Auditor() auditor: AuditActor) {
    const receiptUrl = file ? await storeUpload(file, { folder: "expenses", allowed: RECEIPT_TYPES }) : null;
    return withMessage(await this.expenses.update(actor, id, body, receiptUrl, auditor), "Dépense enregistrée");
  }

  @HttpCode(200)
  @Post(":id/soumettre")
  @Permissions("expenses.create")
  async submit(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    return withMessage(await this.expenses.submit(actor, id, auditor), "Dépense soumise à approbation");
  }

  @HttpCode(200)
  @Post(":id/approuver")
  @Permissions("expenses.approve")
  async approve(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    return withMessage(await this.expenses.approve(actor, id, auditor), "Dépense approuvée");
  }

  @HttpCode(200)
  @Post(":id/rejeter")
  @Permissions("expenses.reject")
  async reject(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(financeReasonSchema) body: FinanceReasonInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.expenses.reject(actor, id, body.reason, auditor), "Dépense rejetée");
  }

  @HttpCode(200)
  @Post(":id/payer")
  @Permissions("expenses.approve", "payments.create")
  async pay(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(payExpenseSchema) body: PayExpenseInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.expenses.pay(actor, id, body, auditor), "Dépense payée");
  }

  @HttpCode(200)
  @Post(":id/annuler")
  @Permissions("expenses.cancel")
  async cancel(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(financeReasonSchema) body: FinanceReasonInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.expenses.cancel(actor, id, body.reason, auditor), "Dépense annulée");
  }
}
