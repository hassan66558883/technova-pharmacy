import { Controller, Get, HttpCode, Post, Res, UploadedFiles, UseInterceptors } from "@nestjs/common";
import { FileFieldsInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";
import {
  assignDeliverySchema,
  cancelDeliverySchema,
  createDeliveryFromOrderSchema,
  deliverDeliverySchema,
  driverRouteSchema,
  failDeliverySchema,
  idParamSchema,
  listDeliveriesSchema,
  orderIdParamSchema,
  prepareDeliverySchema,
  qrTokenParamSchema,
  returnDeliverySchema,
  type AssignDeliveryInput,
  type CancelDeliveryInput,
  type CreateDeliveryFromOrderInput,
  type DeliverDeliveryInput,
  type DriverRouteQuery,
  type FailDeliveryInput,
  type ListDeliveriesQuery,
  type PrepareDeliveryInput,
  type ReturnDeliveryInput,
} from "@medpharma/shared";
import type { AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { Actor, Auditor, Permissions, Public, ZBody, ZParams, ZQuery } from "../../core/http/decorators.js";
import { paginated, raw, withMessage } from "../../core/http/transform.interceptor.js";
import { storeUpload } from "../../core/storage.js";
import { DeliveriesService } from "./deliveries.service.js";

type IdParam = { id: string };
type PodFiles = { signature?: Express.Multer.File[]; photo?: Express.Multer.File[] };

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];

@Controller("livraisons")
export class DeliveriesController {
  constructor(private readonly deliveries: DeliveriesService) {}

  /** Vérification par le client final (§43) : publique, sans prix ni lots. Déclarée avant `:id`. */
  @Public()
  @Get("verifier/:qrToken")
  verify(@ZParams(qrTokenParamSchema) { qrToken }: { qrToken: string }) {
    return this.deliveries.verify(qrToken);
  }

  @Get("tournee")
  @Permissions("deliveries.view")
  route(@Actor() actor: RequestActor, @ZQuery(driverRouteSchema) query: DriverRouteQuery) {
    return this.deliveries.route(actor, query);
  }

  @Get()
  @Permissions("deliveries.view")
  async list(@Actor() actor: RequestActor, @ZQuery(listDeliveriesSchema) query: ListDeliveriesQuery) {
    const { data, total } = await this.deliveries.list(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Post("depuis-commande/:orderId")
  @Permissions("deliveries.create")
  async createFromOrder(@Actor() actor: RequestActor, @ZParams(orderIdParamSchema) { orderId }: { orderId: string }, @ZBody(createDeliveryFromOrderSchema) body: CreateDeliveryFromOrderInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.deliveries.createFromOrder(actor, orderId, body, auditor), "Bon de livraison créé");
  }

  @Get(":id")
  @Permissions("deliveries.view")
  get(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.deliveries.get(actor, id);
  }

  @Get(":id/document")
  @Permissions("deliveries.view")
  document(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.deliveries.document(actor, id, "delivery-note");
  }

  @Get(":id/liste-preparation")
  @Permissions("deliveries.view")
  pickingList(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.deliveries.document(actor, id, "picking-list");
  }

  @Get(":id/liste-emballage")
  @Permissions("deliveries.view")
  packingList(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam) {
    return this.deliveries.document(actor, id, "packing-list");
  }

  /** Le QR du bon de livraison, en SVG (bibliothèque `qrcode` côté API). */
  @Get(":id/qr.svg")
  @Permissions("deliveries.view")
  async qr(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Res() res: Response) {
    const svg = await this.deliveries.qrSvg(actor, id);
    res.setHeader("content-type", "image/svg+xml; charset=utf-8");
    res.setHeader("cache-control", "private, max-age=3600");
    res.send(svg);
    return raw(undefined);
  }

  @HttpCode(200)
  @Post(":id/affecter")
  @Permissions("deliveries.update")
  async assign(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(assignDeliverySchema) body: AssignDeliveryInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.deliveries.assign(actor, id, body, auditor), "Livraison affectée");
  }

  @HttpCode(200)
  @Post(":id/preparer")
  @Permissions("deliveries.update")
  async prepare(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(prepareDeliverySchema) body: PrepareDeliveryInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.deliveries.prepare(actor, id, body, auditor), "Livraison préparée");
  }

  @HttpCode(200)
  @Post(":id/expedier")
  @Permissions("deliveries.update")
  async ship(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    return withMessage(await this.deliveries.ship(actor, id, auditor), "Livraison expédiée");
  }

  @HttpCode(200)
  @Post(":id/en-transit")
  @Permissions("deliveries.update")
  async inTransit(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Auditor() auditor: AuditActor) {
    return withMessage(await this.deliveries.markInTransit(actor, id, auditor), "Livraison en transit");
  }

  /**
   * Preuve de livraison : multipart (`signature`, `photo` en images) ou JSON.
   * Ouverte aux détenteurs de `deliveries.update` ; un chauffeur en dispose
   * pour ses livraisons, et le service vérifie l'affectation.
   */
  @HttpCode(200)
  @Post(":id/livrer")
  @Permissions("deliveries.update")
  @UseInterceptors(FileFieldsInterceptor([{ name: "signature", maxCount: 1 }, { name: "photo", maxCount: 1 }], { limits: { fileSize: 8 * 1024 * 1024 } }))
  async deliver(
    @Actor() actor: RequestActor,
    @ZParams(idParamSchema) { id }: IdParam,
    @ZBody(deliverDeliverySchema) body: DeliverDeliveryInput,
    @UploadedFiles() files: PodFiles | undefined,
    @Auditor() auditor: AuditActor,
  ) {
    await this.deliveries.assertCanProve(actor, id);
    const signature = files?.signature?.[0];
    const photo = files?.photo?.[0];
    const signatureUrl = signature ? await storeUpload(signature, { folder: "deliveries", allowed: IMAGE_TYPES, maxBytes: 4 * 1024 * 1024 }) : null;
    const photoUrl = photo ? await storeUpload(photo, { folder: "deliveries", allowed: IMAGE_TYPES, maxBytes: 8 * 1024 * 1024 }) : null;
    const result = await this.deliveries.deliver(actor, id, body, { signatureUrl, photoUrl }, auditor);
    return withMessage(result, result.status === "DELIVERED" ? "Livraison confirmée" : "Livraison partielle enregistrée");
  }

  @HttpCode(200)
  @Post(":id/echec")
  @Permissions("deliveries.update")
  async fail(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(failDeliverySchema) body: FailDeliveryInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.deliveries.fail(actor, id, body, auditor), "Échec de livraison enregistré");
  }

  @HttpCode(200)
  @Post(":id/retourner")
  @Permissions("deliveries.update")
  async markReturned(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(returnDeliverySchema) body: ReturnDeliveryInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.deliveries.markReturned(actor, id, body, auditor), "Livraison retournée");
  }

  @HttpCode(200)
  @Post(":id/annuler")
  @Permissions("deliveries.cancel")
  async cancel(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @ZBody(cancelDeliverySchema) body: CancelDeliveryInput, @Auditor() auditor: AuditActor) {
    return withMessage(await this.deliveries.cancel(actor, id, body, auditor), "Livraison annulée");
  }
}
