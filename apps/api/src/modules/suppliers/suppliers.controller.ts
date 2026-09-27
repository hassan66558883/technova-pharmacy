import { Controller, Delete, Get, HttpCode, Patch, Post, Res, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import {
  createSupplierSchema,
  exportSuppliersSchema,
  idParamSchema,
  listSuppliersSchema,
  setSupplierStatusSchema,
  supplierContactParamsSchema,
  supplierContactSchema,
  supplierDocumentParamsSchema,
  supplierDocumentSchema,
  updateSupplierContactSchema,
  updateSupplierSchema,
  type CreateSupplierInput,
  type ExportSuppliersQuery,
  type ListSuppliersQuery,
  type SetSupplierStatusInput,
  type SupplierContactInput,
  type SupplierDocumentInput,
  type UpdateSupplierContactInput,
  type UpdateSupplierInput,
} from "@technova/shared";
import type { Response } from "express";
import { z } from "zod";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated, raw, withMessage } from "../../core/http/transform.interceptor.js";
import { sendStoredFile, storeUpload } from "../../core/storage.js";
import { SuppliersService } from "./suppliers.service.js";

type ContactParams = { id: string; contactId: string };
type DocumentParams = { id: string; documentId: string };

/** Un formulaire multipart ne sait pas envoyer `null` : un champ vide vaut absence. */
const multipartDocumentSchema = z.preprocess(
  (value) => (value && typeof value === "object" ? Object.fromEntries(Object.entries(value).filter(([, v]) => v !== "")) : value),
  supplierDocumentSchema,
);

@Controller("fournisseurs")
export class SuppliersController {
  constructor(private readonly suppliers: SuppliersService) {}

  @Get()
  @Permissions("suppliers.view")
  async list(@Actor() actor: RequestActor, @ZQuery(listSuppliersSchema) query: ListSuppliersQuery) {
    const { data, total } = await this.suppliers.list(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  /** Déclarée avant `:id` : « export » n'est pas un identifiant. */
  @Get("export")
  @Permissions("suppliers.export")
  async export(@Actor() actor: RequestActor, @ZQuery(exportSuppliersSchema) query: ExportSuppliersQuery, @Auditor() auditor: AuditActor, @Res() res: Response) {
    const file = await this.suppliers.export(actor, query, auditor);
    res.setHeader("content-type", file.contentType);
    res.setHeader("content-disposition", `attachment; filename="${file.fileName}"`);
    res.send(file.buffer);
    return raw(undefined);
  }

  @Get(":id")
  @Permissions("suppliers.view")
  get(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }) {
    return this.suppliers.get(actor, id);
  }

  @Post()
  @Permissions("suppliers.create")
  create(@Actor() actor: RequestActor, @ZBody(createSupplierSchema) body: CreateSupplierInput, @Auditor() auditor: AuditActor) {
    return this.suppliers.create(actor, body, auditor);
  }

  @Patch(":id")
  @Permissions("suppliers.update")
  update(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }, @ZBody(updateSupplierSchema) body: UpdateSupplierInput, @Auditor() auditor: AuditActor) {
    return this.suppliers.update(actor, id, body, auditor);
  }

  @HttpCode(200)
  @Post(":id/statut")
  @Permissions("suppliers.update")
  setStatus(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }, @ZBody(setSupplierStatusSchema) body: SetSupplierStatusInput, @Auditor() auditor: AuditActor) {
    return this.suppliers.setStatus(actor, id, body, auditor);
  }

  @Delete(":id")
  @Permissions("suppliers.delete")
  async remove(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }, @Auditor() auditor: AuditActor) {
    await this.suppliers.remove(actor, id, auditor);
    return withMessage(null, "Fournisseur archivé");
  }

  @Get(":id/historique")
  @Permissions("suppliers.view")
  history(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }) {
    return this.suppliers.history(actor, id);
  }

  // --- Contacts ---------------------------------------------------------------

  @Get(":id/contacts")
  @Permissions("suppliers.view")
  contacts(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }) {
    return this.suppliers.listContacts(actor, id);
  }

  @Post(":id/contacts")
  @Permissions("suppliers.update")
  createContact(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }, @ZBody(supplierContactSchema) body: SupplierContactInput, @Auditor() auditor: AuditActor) {
    return this.suppliers.createContact(actor, id, body, auditor);
  }

  @Patch(":id/contacts/:contactId")
  @Permissions("suppliers.update")
  updateContact(@Actor() actor: RequestActor, @ZParams(supplierContactParamsSchema) params: ContactParams, @ZBody(updateSupplierContactSchema) body: UpdateSupplierContactInput, @Auditor() auditor: AuditActor) {
    return this.suppliers.updateContact(actor, params.id, params.contactId, body, auditor);
  }

  @Delete(":id/contacts/:contactId")
  @Permissions("suppliers.update")
  async removeContact(@Actor() actor: RequestActor, @ZParams(supplierContactParamsSchema) params: ContactParams, @Auditor() auditor: AuditActor) {
    await this.suppliers.removeContact(actor, params.id, params.contactId, auditor);
    return withMessage(null, "Contact supprimé");
  }

  // --- Documents --------------------------------------------------------------

  @Get(":id/documents")
  @Permissions("suppliers.view")
  documents(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }) {
    return this.suppliers.listDocuments(actor, id);
  }

  @Post(":id/documents")
  @Permissions("suppliers.update")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: 10 * 1024 * 1024 } }))
  async createDocument(
    @Actor() actor: RequestActor,
    @ZParams(idParamSchema) { id }: { id: string },
    @ZBody(multipartDocumentSchema) body: SupplierDocumentInput,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Auditor() auditor: AuditActor,
  ) {
    const fileUrl = file ? await storeUpload(file, { folder: "suppliers", allowed: ["application/pdf", "image/png", "image/jpeg", "image/webp"] }) : null;
    return this.suppliers.createDocument(actor, id, body, fileUrl, auditor);
  }

  /** Le fichier d'un document, réservé à qui peut voir le fournisseur de sa pharmacie. */
  @Get(":id/documents/:documentId/fichier")
  @Permissions("suppliers.view")
  async documentFile(@Actor() actor: RequestActor, @ZParams(supplierDocumentParamsSchema) params: DocumentParams, @Res() res: Response) {
    const documents = await this.suppliers.listDocuments(actor, params.id);
    const document = documents.find((d) => d.id === params.documentId);
    sendStoredFile(res, document?.fileUrl);
    return raw(undefined);
  }

  @Delete(":id/documents/:documentId")
  @Permissions("suppliers.update")
  async removeDocument(@Actor() actor: RequestActor, @ZParams(supplierDocumentParamsSchema) params: DocumentParams, @Auditor() auditor: AuditActor) {
    await this.suppliers.removeDocument(actor, params.id, params.documentId, auditor);
    return withMessage(null, "Document supprimé");
  }
}
