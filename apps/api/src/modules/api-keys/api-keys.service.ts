import { randomBytes } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { PERMISSION_CATALOGUE, isApiKeyScope, type CreateApiKeyInput } from "@technova/shared";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction } from "../../core/db.js";
import { BusinessRuleError, NotFoundError, ValidationError } from "../../core/errors.js";
import { hasPermission } from "../../core/permissions.js";
import { hashToken } from "../../core/tokens.js";

/**
 * Clés d'API d'une pharmacie (fonctionnalité API). La clé en clair n'est
 * montrée qu'une fois, à la création ; la base n'en garde que l'empreinte et
 * un préfixe lisible. Une clé ne porte jamais plus que son créateur ; elle ne
 * fait que lire (consulter, exporter, imprimer) et ne touche pas aux accès.
 */

const select = {
  id: true, name: true, prefix: true, scopes: true, lastUsedAt: true, lastUsedIp: true, expiresAt: true, revokedAt: true, createdAt: true, createdById: true,
} as const;

type Row = { id: string; name: string; prefix: string; scopes: string[]; lastUsedAt: Date | null; lastUsedIp: string | null; expiresAt: Date | null; revokedAt: Date | null; createdAt: Date; createdById: string | null };

function shape(row: Row) {
  const now = new Date();
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    scopes: row.scopes,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    lastUsedIp: row.lastUsedIp,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    status: row.revokedAt ? "REVOKED" : row.expiresAt && row.expiresAt <= now ? "EXPIRED" : "ACTIVE",
  };
}

const KNOWN = new Set(PERMISSION_CATALOGUE.map((p) => p.key));

@Injectable()
export class ApiKeysService {
  async list(actor: RequestActor) {
    const rows = await prisma.apiKey.findMany({ where: { tenantId: actor.tenantId }, select, orderBy: { createdAt: "desc" } });
    return rows.map(shape);
  }

  async create(actor: RequestActor, input: CreateApiKeyInput, auditor: AuditActor) {
    const scopes = [...new Set(input.scopes)].sort();
    const details: Array<{ path: string; message: string }> = [];
    scopes.forEach((scope) => {
      if (!KNOWN.has(scope)) details.push({ path: "body.scopes", message: `Permission inconnue : ${scope}` });
    });
    if (details.length) throw new ValidationError("Permissions invalides", details);
    const forbidden = scopes.filter((s) => !isApiKeyScope(s));
    if (forbidden.length) {
      throw new BusinessRuleError(`Une clé d'API ne fait que lire (consulter, exporter, imprimer), hors gestion des accès : ${forbidden.join(", ")}`, "BUSINESS_RULE", { messageKey: "errors.apiKeyScopeForbidden", messageParams: { scopes: forbidden.join(", ") } });
    }
    const beyond = scopes.filter((s) => !hasPermission(actor.security, s));
    if (beyond.length) {
      throw new BusinessRuleError(`Vous ne pouvez pas accorder ce que vous n'avez pas : ${beyond.join(", ")}`, "FORBIDDEN", { messageKey: "errors.apiKeyScopeBeyond", messageParams: { scopes: beyond.join(", ") } });
    }
    const expiresAt = input.expiresAt ? new Date(`${input.expiresAt}T23:59:59.000Z`) : null;
    if (expiresAt && expiresAt <= new Date()) throw new ValidationError("La date d'expiration est passée", [{ path: "body.expiresAt", message: "Date passée" }]);

    // tvp_<8 hexa>_<secret> : le préfixe (contrainte SQL) identifie la clé dans une liste sans rien révéler du secret.
    const prefix = `tvp_${randomBytes(4).toString("hex")}`;
    const secret = `${prefix}_${randomBytes(30).toString("base64url")}`;
    return transaction(async (tx) => {
      const row = await tx.apiKey.create({
        data: { tenantId: actor.tenantId, name: input.name, prefix, keyHash: hashToken(secret), scopes, expiresAt, createdById: actor.id },
        select,
      });
      await recordAudit(tx, auditor, { action: "CREATE", module: "api_keys", entityType: "api_key", entityId: row.id, summary: `Clé d'API « ${input.name} » créée (${prefix}…)`, after: { scopes, expiresAt: input.expiresAt ?? null } });
      return { ...shape(row), key: secret };
    });
  }

  async revoke(actor: RequestActor, id: string, auditor: AuditActor) {
    return transaction(async (tx) => {
      const row = await tx.apiKey.findFirst({ where: { id, tenantId: actor.tenantId }, select });
      if (!row) throw new NotFoundError("Clé d'API");
      if (row.revokedAt) return shape(row);
      const updated = await tx.apiKey.update({ where: { id }, data: { revokedAt: new Date() }, select });
      await recordAudit(tx, auditor, { action: "DELETE", module: "api_keys", entityType: "api_key", entityId: id, summary: `Clé d'API « ${row.name} » révoquée (${row.prefix}…)` });
      return shape(updated);
    });
  }
}
