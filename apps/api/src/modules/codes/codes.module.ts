import { Module } from "@nestjs/common";
import { CodesController } from "./codes.controller.js";
import { CodesService } from "./codes.service.js";

/** Codes-barres et QR (§43) : génération des symboles imprimables. */
@Module({
  controllers: [CodesController],
  providers: [CodesService],
  exports: [CodesService],
})
export class CodesModule {}
