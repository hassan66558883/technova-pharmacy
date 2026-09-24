import { Injectable } from "@nestjs/common";
import { SETTING_DEFINITIONS, findSetting, validateSettingValue, type UpdateSettingsInput } from "@technova/shared";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction, type DbClient } from "../../core/db.js";
import { ValidationError } from "../../core/errors.js";

/** Valeur d'un paramètre (surcharge de la pharmacie, sinon valeur par défaut du registre). */
export async function readSetting<T = unknown>(db: DbClient, tenantId: string, key: string): Promise<T> {
  const def = findSetting(key);
  if (!def) throw new Error(`Paramètre inconnu : ${key}`);
  const row = await db.setting.findUnique({ where: { tenantId_key: { tenantId, key } }, select: { value: true } });
  return (row ? row.value : def.default) as T;
}

/**
 * Paramètres système. Le registre partagé déclare ce qui existe et la valeur
 * par défaut ; la base garde les surcharges. `get` fusionne les deux.
 */
@Injectable()
export class SettingsService {
  async all(db: DbClient, tenantId: string): Promise<Record<string, unknown>> {
    const rows = await db.setting.findMany({ where: { tenantId }, select: { key: true, value: true } });
    const overrides = new Map(rows.map((r) => [r.key, r.value]));
    const out: Record<string, unknown> = {};
    for (const def of SETTING_DEFINITIONS) out[def.key] = overrides.has(def.key) ? overrides.get(def.key) : def.default;
    return out;
  }

  get<T = unknown>(db: DbClient, tenantId: string, key: string): Promise<T> {
    return readSetting<T>(db, tenantId, key);
  }

  async getMoney(db: DbClient, tenantId: string, key: string): Promise<string> {
    return String(await this.get(db, tenantId, key));
  }

  async getBoolean(db: DbClient, tenantId: string, key: string): Promise<boolean> {
    return Boolean(await this.get(db, tenantId, key));
  }

  async getNumber(db: DbClient, tenantId: string, key: string): Promise<number> {
    return Number(await this.get(db, tenantId, key));
  }

  async list(actor: RequestActor) {
    const values = await this.all(prisma, actor.tenantId);
    return { definitions: SETTING_DEFINITIONS, values };
  }

  async update(actor: RequestActor, input: UpdateSettingsInput, auditor: AuditActor) {
    const details: Array<{ path: string; message: string }> = [];
    const validated: Array<{ key: string; value: unknown; category: string }> = [];
    for (const [key, value] of Object.entries(input.values)) {
      const result = validateSettingValue(key, value);
      if (!result.ok) details.push({ path: `body.values.${key}`, message: result.message });
      else validated.push({ key, value: result.value, category: findSetting(key)!.category });
    }
    if (details.length > 0) throw new ValidationError("Paramètres invalides", details);

    return transaction(async (tx) => {
      const before = await this.all(tx, actor.tenantId);
      for (const { key, value, category } of validated) {
        await tx.setting.upsert({
          where: { tenantId_key: { tenantId: actor.tenantId, key } },
          update: { value: value as object, category, updatedById: actor.id },
          create: { tenantId: actor.tenantId, key, value: value as object, category, updatedById: actor.id },
        });
      }
      const after = await this.all(tx, actor.tenantId);
      const changed = validated.filter((v) => JSON.stringify(before[v.key]) !== JSON.stringify(after[v.key]));
      if (changed.length > 0) {
        await recordAudit(tx, auditor, {
          action: "CONFIG_CHANGE",
          module: "settings",
          entityType: "settings",
          summary: `Paramètres modifiés : ${changed.map((c) => c.key).join(", ")}`,
          before: Object.fromEntries(changed.map((c) => [c.key, before[c.key]])),
          after: Object.fromEntries(changed.map((c) => [c.key, after[c.key]])),
        });
      }
      return { definitions: SETTING_DEFINITIONS, values: after };
    });
  }
}
