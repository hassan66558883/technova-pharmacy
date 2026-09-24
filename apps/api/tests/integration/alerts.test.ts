import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { invalidateEntitlements } from "../../src/core/license.js";
import { nextDocumentNumber } from "../../src/core/numbering.js";
import { FinanceScheduler } from "../../src/modules/finance/finance.scheduler.js";
import { NotificationsService } from "../../src/modules/notifications/notifications.service.js";
import { StockScheduler } from "../../src/modules/stock/stock.scheduler.js";
import { closeTestApp, hasDatabase, owner as prisma, seedTestCompany, testApp, tokenFor, type TestFixture } from "../fixtures/company.js";
import { dateIn, seedBatchWithStock } from "../fixtures/stock.js";

const describeDb = hasDatabase ? describe : describe.skip;

/**
 * Les alertes : la passe de nuit tourne pharmacie par pharmacie sous RLS (sans
 * périmètre elle ne verrait rien), ne répète pas une alerte du jour, et les
 * copies par courriel ou SMS n'existent qu'avec EXTERNAL_ALERTS et le canal
 * activé par la pharmacie.
 */
describeDb("alertes : passes de nuit et canaux externes", () => {
  let app: INestApplication;
  let fixture: TestFixture;
  let admin: string;
  const server = () => app.getHttpServer();

  beforeAll(async () => {
    fixture = await seedTestCompany();
    app = await testApp();
    admin = await tokenFor(app, fixture.admin.email);
    const tenantId = fixture.tenantId;
    const product = async (name: string, minStock: string) =>
      (await prisma.product.create({ data: { tenantId, code: await nextDocumentNumber(prisma, tenantId, "PRODUCT"), name, minStock, reorderPoint: minStock }, select: { id: true } })).id;
    await product("Produit en rupture", "10");
    const expiring = await product("Produit qui expire", "0");
    await seedBatchWithStock({ tenantId, productId: expiring, warehouseId: fixture.warehouseId, batchNumber: "EXP-SOON", expiresAt: dateIn(5), quantity: "4" });
  }, 120_000);

  afterAll(async () => {
    await closeTestApp();
  });

  const alertsOf = (type: string) => prisma.notification.count({ where: { tenantId: fixture.tenantId, userId: fixture.admin.id, type, channel: "INTERNAL" } });

  it("la passe de nuit voit les données de chaque pharmacie et alerte ses responsables", async () => {
    const outcomes = await app.get(StockScheduler).run();
    const mine = outcomes.find((o) => o.tenantId === fixture.tenantId);
    expect(mine?.error).toBeUndefined();
    expect(await alertsOf("OUT_OF_STOCK")).toBe(1);
    expect(await alertsOf("EXPIRING")).toBe(1);
  });

  it("relancée le même jour, elle ne répète aucune alerte", async () => {
    await app.get(StockScheduler).run();
    expect(await alertsOf("OUT_OF_STOCK")).toBe(1);
    expect(await alertsOf("EXPIRING")).toBe(1);
  });

  it("la passe des échéances fournisseurs tourne aussi sous le périmètre de la pharmacie", async () => {
    const outcomes = await app.get(FinanceScheduler).run();
    expect(outcomes.find((o) => o.tenantId === fixture.tenantId)?.error).toBeUndefined();
  });

  it("les canaux externes suivent le réglage de la pharmacie et la gravité", async () => {
    const service = app.get(NotificationsService);
    expect(await service.externalChannels(prisma, fixture.tenantId, { severity: "warning" })).toEqual([]);
    const response = await request(server()).patch("/api/v1/settings").set({ Authorization: `Bearer ${admin}` }).send({ values: { "notifications.emailEnabled": true } });
    expect(response.status).toBe(200);
    expect(await service.externalChannels(prisma, fixture.tenantId, { severity: "critical" })).toEqual(["EMAIL"]);
    expect(await service.externalChannels(prisma, fixture.tenantId, { severity: "info" })).toEqual([]);
    expect(await service.externalChannels(prisma, fixture.tenantId, { channels: ["SMS"] })).toEqual([]);
  });

  it("sans la fonctionnalité EXTERNAL_ALERTS, rien ne sort", async () => {
    await prisma.license.update({ where: { tenantId: fixture.tenantId }, data: { disabledFeatures: ["EXTERNAL_ALERTS"] } });
    invalidateEntitlements(fixture.tenantId);
    expect(await app.get(NotificationsService).externalChannels(prisma, fixture.tenantId, { severity: "critical" })).toEqual([]);
  });
});
