/**
 * Amorçage des tests. Les tests d'intégration tournent contre la base jetable
 * TEST_DATABASE_URL ; les tests unitaires n'ont besoin de rien ici.
 */
process.env.NODE_ENV = "test";
process.env.JWT_SECRET ??= "test-secret-value-that-is-long-enough-000000";
process.env.JWT_REFRESH_SECRET ??= "test-refresh-secret-that-is-long-enough-0000";
process.env.APP_ENCRYPTION_KEY ??= "dGVzdC1lbmNyeXB0aW9uLWtleS0zMi1ieXRlcy1sb25nISE=";
process.env.DATABASE_URL ??= process.env.TEST_DATABASE_URL ?? "postgresql://localhost:5450/technova_pharmacy_test";
process.env.LOG_LEVEL = "silent";
process.env.UPLOAD_DIR ??= `${process.env.TMP ?? process.env.TEMP ?? "/tmp"}/technova-pharmacy-test-uploads`;

import { afterAll } from "vitest";

afterAll(async () => {
  const { closeOwner } = await import("./fixtures/company.js");
  await closeOwner().catch(() => undefined);
  const { disconnectDb } = await import("../src/core/db.js");
  await disconnectDb();
});
