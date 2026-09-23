import { Controller, Get, Res } from "@nestjs/common";
import { idParamSchema } from "@medpharma/shared";
import type { Response } from "express";
import type { RequestActor } from "../../core/context.js";
import { Actor, Permissions, ZParams } from "../../core/http/decorators.js";
import { raw } from "../../core/http/transform.interceptor.js";
import { CodesService } from "./codes.service.js";

type IdParam = { id: string };

/** Génération de QR (§43) : un SVG, servi tel quel pour l'étiquette imprimable. */
@Controller("codes")
export class CodesController {
  constructor(private readonly codes: CodesService) {}

  @Get("produits/:id/qr.svg")
  @Permissions("products.view")
  async productQr(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Res() res: Response) {
    const markup = await this.codes.productQr(actor, id);
    res.type("image/svg+xml").send(markup);
    return raw(undefined);
  }

  @Get("produits/:id/enregistrement-qr.svg")
  @Permissions("products.view")
  async productRegistrationQr(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Res() res: Response) {
    const markup = await this.codes.productRegistrationQr(actor, id);
    res.type("image/svg+xml").send(markup);
    return raw(undefined);
  }

  @Get("lots/:id/qr.svg")
  @Permissions("batches.view")
  async batchQr(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: IdParam, @Res() res: Response) {
    const markup = await this.codes.batchQr(actor, id);
    res.type("image/svg+xml").send(markup);
    return raw(undefined);
  }
}
