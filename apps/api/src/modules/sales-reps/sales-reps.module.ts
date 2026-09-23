import { Module } from "@nestjs/common";
import { SalesRepsController } from "./sales-reps.controller.js";
import { SalesRepsService } from "./sales-reps.service.js";

@Module({
  controllers: [SalesRepsController],
  providers: [SalesRepsService],
  exports: [SalesRepsService],
})
export class SalesRepsModule {}
