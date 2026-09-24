import { Controller, Get } from "@nestjs/common";
import { idParamSchema } from "@technova/shared";
import type { RequestActor } from "../../core/context.js";
import { Actor, Permissions, RequireFeature, ZParams } from "../../core/http/decorators.js";
import { SupplierPerformanceService } from "./supplier-performance.service.js";

/** Performance d'un fournisseur, calculée depuis ses commandes et réceptions. */
@Controller("fournisseurs")
@RequireFeature("PURCHASES")
export class SupplierPerformanceController {
  constructor(private readonly performance: SupplierPerformanceService) {}

  @Get(":id/performance")
  @Permissions("suppliers.view")
  get(@Actor() actor: RequestActor, @ZParams(idParamSchema) { id }: { id: string }) {
    return this.performance.performance(actor, id);
  }
}
