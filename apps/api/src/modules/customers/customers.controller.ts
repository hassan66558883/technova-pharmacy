import { Controller, Delete, Get, HttpCode, Patch, Post, Res } from "@nestjs/common";
import {
  createCustomerAddressSchema,
  createCustomerContactSchema,
  createCustomerPortalUserSchema,
  createCustomerSchema,
  customerAddressParamsSchema,
  customerContactParamsSchema,
  exportCustomersSchema,
  idParamSchema,
  listCustomersSchema,
  setCustomerStatusSchema,
  updateCustomerAddressSchema,
  updateCustomerContactSchema,
  updateCustomerSchema,
  type CreateCustomerAddressInput,
  type CreateCustomerContactInput,
  type CreateCustomerInput,
  type CreateCustomerPortalUserInput,
  type ExportCustomersQuery,
  type ListCustomersQuery,
  type SetCustomerStatusInput,
  type UpdateCustomerAddressInput,
  type UpdateCustomerContactInput,
  type UpdateCustomerInput,
} from "@medpharma/shared";
import type { Response } from "express";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, Auditor, Permissions, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated, raw, withMessage } from "../../core/http/transform.interceptor.js";
import { CustomersService } from "./customers.service.js";

type Id = { id: string };
type ContactParams = { id: string; contactId: string };
type AddressParams = { id: string; addressId: string };

@Controller("clients")
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  @Get()
  @Permissions("customers.view")
  async list(@Actor() actor: RequestActor, @ZQuery(listCustomersSchema) query: ListCustomersQuery) {
    const { data, total } = await this.customers.list(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  /** Déclaré avant `:id` : « export » n'est pas un identifiant. */
  @Get("export")
  @Permissions("customers.export")
  async export(@Actor() actor: RequestActor, @ZQuery(exportCustomersSchema) query: ExportCustomersQuery, @Auditor() auditor: AuditActor, @Res() res: Response) {
    const file = await this.customers.export(actor, query, auditor);
    res.setHeader("content-type", file.contentType);
    res.setHeader("content-disposition", `attachment; filename="${file.fileName}"`);
    res.send(file.body);
    return raw(undefined);
  }

  @Post()
  @Permissions("customers.create")
  create(@Actor() actor: RequestActor, @ZBody(createCustomerSchema) body: CreateCustomerInput, @Auditor() auditor: AuditActor) {
    return this.customers.create(actor, body, auditor);
  }

  @Get(":id")
  @Permissions("customers.view")
  get(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: Id) {
    return this.customers.get(actor, id);
  }

  @Patch(":id")
  @Permissions("customers.update")
  update(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: Id, @ZBody(updateCustomerSchema) body: UpdateCustomerInput, @Auditor() auditor: AuditActor) {
    return this.customers.update(actor, id, body, auditor);
  }

  @HttpCode(200)
  @Post(":id/statut")
  @Permissions("customers.update")
  setStatus(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: Id, @ZBody(setCustomerStatusSchema) body: SetCustomerStatusInput, @Auditor() auditor: AuditActor) {
    return this.customers.setStatus(actor, id, body, auditor);
  }

  @Delete(":id")
  @Permissions("customers.delete")
  async remove(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: Id, @Auditor() auditor: AuditActor) {
    await this.customers.remove(actor, id, auditor);
    return withMessage(null, "Client archivé");
  }

  @Get(":id/solde")
  @Permissions("customers.view")
  balance(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: Id) {
    return this.customers.balance(actor, id);
  }

  @Get(":id/historique")
  @Permissions("customers.view")
  history(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: Id) {
    return this.customers.history(actor, id);
  }

  // --- Contacts -------------------------------------------------------------

  @Get(":id/contacts")
  @Permissions("customers.view")
  contacts(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: Id) {
    return this.customers.listContacts(actor, id);
  }

  @Post(":id/contacts")
  @Permissions("customers.update")
  createContact(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: Id, @ZBody(createCustomerContactSchema) body: CreateCustomerContactInput, @Auditor() auditor: AuditActor) {
    return this.customers.createContact(actor, id, body, auditor);
  }

  @Patch(":id/contacts/:contactId")
  @Permissions("customers.update")
  updateContact(
    @Actor() actor: RequestActor,
    @ZParams(customerContactParamsSchema) { id, contactId }: ContactParams,
    @ZBody(updateCustomerContactSchema) body: UpdateCustomerContactInput,
    @Auditor() auditor: AuditActor,
  ) {
    return this.customers.updateContact(actor, id, contactId, body, auditor);
  }

  @Delete(":id/contacts/:contactId")
  @Permissions("customers.update")
  async removeContact(@Actor() actor: RequestActor, @ZParams(customerContactParamsSchema) { id, contactId }: ContactParams, @Auditor() auditor: AuditActor) {
    await this.customers.removeContact(actor, id, contactId, auditor);
    return withMessage(null, "Contact supprimé");
  }

  // --- Adresses de livraison ------------------------------------------------

  @Get(":id/adresses")
  @Permissions("customers.view")
  addresses(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: Id) {
    return this.customers.listAddresses(actor, id);
  }

  @Post(":id/adresses")
  @Permissions("customers.update")
  createAddress(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: Id, @ZBody(createCustomerAddressSchema) body: CreateCustomerAddressInput, @Auditor() auditor: AuditActor) {
    return this.customers.createAddress(actor, id, body, auditor);
  }

  @Patch(":id/adresses/:addressId")
  @Permissions("customers.update")
  updateAddress(
    @Actor() actor: RequestActor,
    @ZParams(customerAddressParamsSchema) { id, addressId }: AddressParams,
    @ZBody(updateCustomerAddressSchema) body: UpdateCustomerAddressInput,
    @Auditor() auditor: AuditActor,
  ) {
    return this.customers.updateAddress(actor, id, addressId, body, auditor);
  }

  @Delete(":id/adresses/:addressId")
  @Permissions("customers.update")
  async removeAddress(@Actor() actor: RequestActor, @ZParams(customerAddressParamsSchema) { id, addressId }: AddressParams, @Auditor() auditor: AuditActor) {
    await this.customers.removeAddress(actor, id, addressId, auditor);
    return withMessage(null, "Adresse supprimée");
  }

  // --- Portail client -------------------------------------------------------

  @Get(":id/utilisateur-portail")
  @Permissions("customers.view")
  portalUsers(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: Id) {
    return this.customers.listPortalUsers(actor, id);
  }

  @Post(":id/utilisateur-portail")
  @Permissions("customers.approve")
  createPortalUser(
    @Actor() actor: RequestActor,
    @ZParams(idParamSchema) { id }: Id,
    @ZBody(createCustomerPortalUserSchema) body: CreateCustomerPortalUserInput,
    @Auditor() auditor: AuditActor,
  ) {
    return this.customers.createPortalUser(actor, id, body, auditor);
  }
}
