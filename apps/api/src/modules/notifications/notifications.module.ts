import { Module } from "@nestjs/common";
import { MailService } from "./mail.service.js";
import { NotificationsController } from "./notifications.controller.js";
import { NotificationsService } from "./notifications.service.js";
import { SmsService } from "./sms.service.js";

@Module({
  controllers: [NotificationsController],
  providers: [NotificationsService, MailService, SmsService],
  exports: [NotificationsService, MailService, SmsService],
})
export class NotificationsModule {}
