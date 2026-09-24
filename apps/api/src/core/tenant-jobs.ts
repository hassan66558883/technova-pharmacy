import { asSystem, asTenant, prisma } from "./db.js";
import { logger } from "./logger.js";

/**
 * Un travail de nuit, pharmacie par pharmacie.
 *
 * La liste des pharmacies se lit en mode système (la table `tenants` est sous
 * RLS comme le reste) ; chaque passe tourne ensuite dans le périmètre de sa
 * pharmacie, avec les mêmes politiques d'isolation qu'une requête HTTP. Sans
 * ce périmètre, les politiques ne laisseraient rien voir et la passe ne ferait
 * rien — en silence. L'échec d'une pharmacie n'arrête pas les suivantes.
 * Les pharmacies résiliées sont laissées de côté.
 */
export async function forEachTenant<T>(job: string, pass: (tenantId: string) => Promise<T>): Promise<Array<{ tenantId: string; result?: T; error?: string }>> {
  const tenants = await asSystem(() => prisma.tenant.findMany({ where: { status: { not: "CANCELLED" } }, select: { id: true }, orderBy: { createdAt: "asc" } }));
  const outcomes: Array<{ tenantId: string; result?: T; error?: string }> = [];
  for (const tenant of tenants) {
    try {
      const result = await asTenant(tenant.id, () => pass(tenant.id));
      logger.info({ tenantId: tenant.id, job, result }, `${job} terminée`);
      outcomes.push({ tenantId: tenant.id, result });
    } catch (error) {
      logger.error({ err: error, tenantId: tenant.id, job }, `${job} échouée`);
      outcomes.push({ tenantId: tenant.id, error: (error as Error).message });
    }
  }
  return outcomes;
}
