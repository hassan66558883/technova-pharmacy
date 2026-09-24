import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import { owner as prisma } from "../fixtures/company.js";
import { closeTestApp, hasDatabase, seedTestCompany, testApp, tokenFor, type TestFixture } from "../fixtures/company.js";

const describeDb = hasDatabase ? describe : describe.skip;

/** Les exports de listes, chacun sous sa permission et son module d'audit. */
const EXPORTS = [
  { path: "/api/v1/produits/export", module: "products", stem: "produits-" },
  { path: "/api/v1/clients/export", module: "customers", stem: "clients-" },
  { path: "/api/v1/fournisseurs/export", module: "suppliers", stem: "fournisseurs-" },
  { path: "/api/v1/finance/paiements/export", module: "finance", stem: "paiements-" },
  { path: "/api/v1/stocks/mouvements/export", module: "stock", stem: "mouvements-stock-" },
] as const;

describeDb("exports PDF des listes", () => {
  let app: INestApplication;
  let fixture: TestFixture;
  let admin: string;
  let cashier: string;
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const download = (token: string, path: string) =>
    request(app.getHttpServer())
      .get(path)
      .query({ format: "pdf" })
      .set(as(token))
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
        res.on("end", () => callback(null, Buffer.concat(chunks)));
      });

  beforeAll(async () => {
    fixture = await seedTestCompany();
    app = await testApp();
    admin = await tokenFor(app, fixture.admin.email);
    cashier = await tokenFor(app, fixture.cashier.email);
  });

  afterAll(async () => {
    await closeTestApp();
  });

  it.each(EXPORTS)("$path?format=pdf renvoie un PDF nommé et audité", async ({ path, module, stem }) => {
    const before = await prisma.auditLog.count({ where: { tenantId: fixture.tenantId, action: "EXPORT", module } });
    const response = await download(admin, path);
    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("application/pdf");
    expect(response.headers["content-disposition"]).toContain(stem);
    expect(response.headers["content-disposition"]).toContain(".pdf");
    expect((response.body as Buffer).subarray(0, 5).toString("latin1")).toBe("%PDF-");

    const audits = await prisma.auditLog.findMany({ where: { tenantId: fixture.tenantId, action: "EXPORT", module }, select: { summary: true }, orderBy: { createdAt: "desc" } });
    expect(audits.length).toBe(before + 1);
    expect(audits[0]?.summary).toContain("Export PDF");
  });

  it("le PDF reste sous la permission d'export du module", async () => {
    for (const { path } of EXPORTS) expect((await download(cashier, path)).status).toBe(403);
  });

  it("un format inconnu est refusé", async () => {
    const response = await request(app.getHttpServer()).get("/api/v1/clients/export").query({ format: "docx" }).set(as(admin));
    expect(response.status).toBe(400);
  });
});
