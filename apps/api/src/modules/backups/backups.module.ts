import { Module } from "@nestjs/common";
import { BackupsController } from "./backups.controller.js";
import { BackupsScheduler } from "./backups.scheduler.js";
import { BackupsService } from "./backups.service.js";

@Module({
  controllers: [BackupsController],
  providers: [BackupsService, BackupsScheduler],
  exports: [BackupsService],
})
export class BackupsModule {}
