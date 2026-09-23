import { Controller, Get, HttpCode, Param, Post } from "@nestjs/common";
import { booleanQuery, paginationSchema } from "@medpharma/shared";
import { z } from "zod";
import type { RequestActor } from "../../core/context.js";
import { Actor, ZQuery } from "../../core/http/decorators.js";
import { paginated } from "../../core/http/transform.interceptor.js";
import { NotificationsService } from "./notifications.service.js";

const listSchema = paginationSchema.extend({ unreadOnly: booleanQuery(false) });
type ListQuery = z.infer<typeof listSchema>;

@Controller("notifications")
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  async list(@Actor() actor: RequestActor, @ZQuery(listSchema) query: ListQuery) {
    const { data, total } = await this.notifications.listForUser(actor, query);
    return paginated(data, { page: query.page, pageSize: query.pageSize, total });
  }

  @Get("unread-count")
  async unread(@Actor() actor: RequestActor) {
    return { unread: await this.notifications.unreadCount(actor) };
  }

  @HttpCode(200)
  @Post("read-all")
  async readAll(@Actor() actor: RequestActor) {
    await this.notifications.markRead(actor, "all");
    return null;
  }

  @HttpCode(200)
  @Post(":id/read")
  async read(@Actor() actor: RequestActor, @Param("id") id: string) {
    await this.notifications.markRead(actor, id);
    return null;
  }
}
