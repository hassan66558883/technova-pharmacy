import { Injectable } from "@nestjs/common";
import { CURRENCIES, type CreateExchangeRateInput, type ListExchangeRatesQuery } from "@medpharma/shared";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction } from "../../core/db.js";
import { BusinessRuleError } from "../../core/errors.js";
import { companyCurrency, dateOnly, rate, toDate, userLabels } from "./common.js";

/**
 * Taux de change (§44). Un taux est daté et jamais modifié : un nouveau taux
 * s'ajoute à l'historique, et chaque document garde celui qu'il a appliqué.
 */
@Injectable()
export class ExchangeRatesService {
  async list(actor: RequestActor, query: ListExchangeRatesQuery) {
    const base = await companyCurrency(prisma, actor.companyId);
    const rows = await prisma.exchangeRate.findMany({ where: { companyId: actor.companyId, ...(query.currency ? { currency: query.currency } : {}) }, orderBy: [{ currency: "asc" }, { validFrom: "desc" }], take: query.limit });
    const names = await userLabels(prisma, rows.map((r) => r.createdById));
    const today = toDate(new Date().toISOString().slice(0, 10))!;
    const current: Record<string, string | null> = {};
    for (const currency of CURRENCIES) {
      if (currency === base) {
        current[currency] = "1.000000";
        continue;
      }
      const latest = await prisma.exchangeRate.findFirst({ where: { companyId: actor.companyId, currency, validFrom: { lte: today } }, orderBy: { validFrom: "desc" }, select: { rate: true } });
      current[currency] = latest ? rate(latest.rate) : null;
    }
    return {
      baseCurrency: base,
      currencies: CURRENCIES.filter((c) => c !== base),
      current,
      rates: rows.map((r) => ({ id: r.id, currency: r.currency, rate: rate(r.rate), validFrom: dateOnly(r.validFrom), source: r.source, createdById: r.createdById, createdByName: r.createdById ? (names.get(r.createdById) ?? null) : null, createdAt: r.createdAt.toISOString() })),
    };
  }

  async create(actor: RequestActor, input: CreateExchangeRateInput, auditor: AuditActor) {
    return transaction(async (tx) => {
      const base = await companyCurrency(tx, actor.companyId);
      if (input.currency === base) throw new BusinessRuleError(`${base} est la devise de la société : son taux vaut toujours 1`, "BUSINESS_RULE", { messageKey: "errors.baseCurrencyRate", messageParams: { currency: base } });
      const existing = await tx.exchangeRate.findUnique({ where: { companyId_currency_validFrom: { companyId: actor.companyId, currency: input.currency, validFrom: toDate(input.validFrom)! } }, select: { id: true } });
      if (existing) throw new BusinessRuleError(`Un taux ${input.currency} existe déjà au ${input.validFrom}`, "DUPLICATE", { messageKey: "errors.rateExists", messageParams: { currency: input.currency, date: input.validFrom } });
      const value = rate(input.rate);
      const created = await tx.exchangeRate.create({ data: { companyId: actor.companyId, currency: input.currency, rate: value, validFrom: toDate(input.validFrom)!, source: input.source ?? null, createdById: actor.id } });
      await recordAudit(tx, auditor, { action: "CONFIG_CHANGE", module: "settings", entityType: "exchange_rate", entityId: created.id, summary: `Taux de change ${input.currency} = ${value} ${base} à partir du ${input.validFrom}`, after: { currency: input.currency, rate: value, validFrom: input.validFrom, source: input.source ?? null } });
      return { id: created.id, currency: created.currency, rate: value, validFrom: input.validFrom, source: created.source, createdAt: created.createdAt.toISOString() };
    });
  }
}
