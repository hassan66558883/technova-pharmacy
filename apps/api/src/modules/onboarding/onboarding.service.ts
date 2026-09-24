import { Injectable } from "@nestjs/common";
import { PLATFORM_SETTING_DEFAULTS, findSetting, validateSettingValue, type OnboardingInput, type TenantSignupInput } from "@technova/shared";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import type { RequestActor } from "../../core/context.js";
import { asSystem, prisma, transaction, type TxClient } from "../../core/db.js";
import { BusinessRuleError, ForbiddenError, NotFoundError, ValidationError } from "../../core/errors.js";
import { invalidateEntitlements } from "../../core/license.js";
import { provisionTenant } from "../platform/provisioning.js";

/**
 * L'ouverture d'une pharmacie.
 *
 * Provisionnée par TECHNOTCHAD (ou par l'inscription libre), la pharmacie
 * reste en ONBOARDING tant que son administrateur n'a pas rempli l'assistant :
 * sa fiche, sa configuration de caisse, son agence principale. La validation
 * applique tout dans une seule transaction, puis la fait passer ACTIVE — le
 * seul changement de statut qu'une pharmacie peut faire elle-même, et une
 * seule fois (le déclencheur tenants_platform_fields y veille).
 */

/** Les paramètres que l'assistant écrit, et d'où ils viennent. */
function settingValues(input: OnboardingInput): Record<string, unknown> {
  const c = input.configuration;
  return {
    "pos.taxEnabled": Number(c.defaultTaxRate) > 0,
    "pos.defaultTaxRate": c.defaultTaxRate,
    "pos.taxLabel": c.taxLabel,
    "pos.pricesIncludeTax": c.pricesIncludeTax,
    "pos.receiptNumberPrefix": c.receiptPrefix,
    "pos.invoiceNumberPrefix": c.invoicePrefix,
    "stock.expiryWarningDays": c.expiryWarningDays,
    "stock.lowStockThreshold": c.lowStockThreshold,
  };
}

@Injectable()
export class OnboardingService {
  /** Ce que l'assistant affiche : l'état actuel, pré-rempli. */
  async state(actor: RequestActor) {
    const [tenant, branch, methods, settings] = await Promise.all([
      prisma.tenant.findUniqueOrThrow({
        where: { id: actor.tenantId },
        select: {
          name: true, legalName: true, status: true, onboardedAt: true, address: true, city: true, country: true, phone: true, email: true,
          taxNumber: true, registrationNumber: true, licenseNumber: true, currency: true, timezone: true, locale: true,
          receiptHeader: true, receiptFooter: true, invoiceHeader: true, invoiceFooter: true,
        },
      }),
      prisma.branch.findFirst({ where: { tenantId: actor.tenantId, isMain: true, deletedAt: null }, select: { id: true, code: true, name: true, address: true, city: true, phone: true, businessHours: true } }),
      prisma.paymentMethod.findMany({ where: { tenantId: actor.tenantId }, orderBy: { sortOrder: "asc" }, select: { code: true, name: true, kind: true, status: true } }),
      prisma.setting.findMany({ where: { tenantId: actor.tenantId, key: { in: Object.keys(settingValues({ configuration: { defaultTaxRate: "0" } } as OnboardingInput)) } }, select: { key: true, value: true } }),
    ]);
    const stored = new Map(settings.map((s) => [s.key, s.value]));
    const setting = (key: string) => stored.get(key) ?? findSetting(key)?.default ?? null;
    return {
      status: tenant.status,
      onboardedAt: tenant.onboardedAt?.toISOString() ?? null,
      canComplete: actor.security.isTenantAdmin,
      company: {
        name: tenant.name, legalName: tenant.legalName, address: tenant.address, city: tenant.city, country: tenant.country, phone: tenant.phone, email: tenant.email,
        taxNumber: tenant.taxNumber, registrationNumber: tenant.registrationNumber, licenseNumber: tenant.licenseNumber,
        currency: tenant.currency, timezone: tenant.timezone, locale: tenant.locale,
      },
      configuration: {
        defaultTaxRate: String(setting("pos.defaultTaxRate") ?? "0"),
        taxLabel: String(setting("pos.taxLabel") ?? "TVA"),
        pricesIncludeTax: Boolean(setting("pos.pricesIncludeTax")),
        receiptPrefix: String(setting("pos.receiptNumberPrefix") ?? "TCK"),
        invoicePrefix: String(setting("pos.invoiceNumberPrefix") ?? "FAC"),
        expiryWarningDays: Number(setting("stock.expiryWarningDays") ?? 90),
        lowStockThreshold: Number(setting("stock.lowStockThreshold") ?? 5),
        paymentMethods: methods.filter((m) => m.status === "ACTIVE").map((m) => m.code),
        receiptHeader: tenant.receiptHeader, receiptFooter: tenant.receiptFooter, invoiceHeader: tenant.invoiceHeader, invoiceFooter: tenant.invoiceFooter,
      },
      availablePaymentMethods: methods.map((m) => ({ code: m.code, name: m.name, kind: m.kind })),
      branch,
    };
  }

  /** Valide l'assistant : tout ou rien, puis la pharmacie ouvre. */
  async complete(actor: RequestActor, input: OnboardingInput, auditor: AuditActor) {
    if (!actor.security.isTenantAdmin) throw new ForbiddenError("Seul l'administrateur de la pharmacie termine l'ouverture");

    const values = settingValues(input);
    const invalid: Array<{ path: string; message: string }> = [];
    for (const [key, value] of Object.entries(values)) {
      const result = validateSettingValue(key, value);
      if (!result.ok) invalid.push({ path: `body.configuration.${key}`, message: result.message });
    }
    if (invalid.length) throw new ValidationError("Configuration invalide", invalid);

    await transaction(async (tx) => {
      const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: actor.tenantId }, select: { status: true } });
      if (tenant.status !== "ONBOARDING") throw new BusinessRuleError("Cette pharmacie est déjà ouverte", "BUSINESS_RULE", { messageKey: "onboarding.errors.alreadyDone" });

      const known = await tx.paymentMethod.findMany({ where: { tenantId: actor.tenantId }, select: { code: true } });
      const knownCodes = new Set(known.map((m) => m.code));
      const unknownMethods = input.configuration.paymentMethods.filter((code) => !knownCodes.has(code));
      if (unknownMethods.length) throw new ValidationError("Mode de paiement inconnu", unknownMethods.map((code) => ({ path: "body.configuration.paymentMethods", message: `Inconnu : ${code}` })));

      const c = input.company;
      const cfg = input.configuration;
      await tx.tenant.update({
        where: { id: actor.tenantId },
        data: {
          name: c.name, legalName: c.legalName ?? null, address: c.address ?? null, city: c.city ?? null, country: c.country ?? null, phone: c.phone ?? null, email: c.email ?? null,
          taxNumber: c.taxNumber ?? null, registrationNumber: c.registrationNumber ?? null, licenseNumber: c.licenseNumber ?? null,
          currency: c.currency, timezone: c.timezone, locale: c.locale,
          receiptHeader: cfg.receiptHeader ?? null, receiptFooter: cfg.receiptFooter ?? null, invoiceHeader: cfg.invoiceHeader ?? null, invoiceFooter: cfg.invoiceFooter ?? null,
        },
      });

      await this.writeSettings(tx, actor, values);
      await this.applyTaxRate(tx, actor.tenantId, cfg.defaultTaxRate, cfg.taxLabel);
      await tx.paymentMethod.updateMany({ where: { tenantId: actor.tenantId, code: { in: cfg.paymentMethods } }, data: { status: "ACTIVE", availableAtPos: true } });
      await tx.paymentMethod.updateMany({ where: { tenantId: actor.tenantId, code: { notIn: cfg.paymentMethods } }, data: { status: "INACTIVE", availableAtPos: false } });
      // La caisse suit la devise choisie.
      await tx.cashAccount.updateMany({ where: { tenantId: actor.tenantId }, data: { currency: c.currency } });

      const branch = await tx.branch.findFirst({ where: { tenantId: actor.tenantId, isMain: true, deletedAt: null }, select: { id: true } });
      if (!branch) throw new NotFoundError("Agence principale");
      const clash = await tx.branch.findFirst({ where: { tenantId: actor.tenantId, code: input.branch.code, NOT: { id: branch.id } }, select: { id: true } });
      if (clash) throw new BusinessRuleError(`Le code d'agence ${input.branch.code} est déjà utilisé`, "DUPLICATE", { details: [{ path: "body.branch.code", message: "Déjà utilisé" }] });
      await tx.branch.update({
        where: { id: branch.id },
        data: {
          code: input.branch.code, name: input.branch.name, address: input.branch.address ?? null, city: input.branch.city ?? null, phone: input.branch.phone ?? null,
          ...(input.branch.businessHours ? { businessHours: input.branch.businessHours } : {}),
        },
      });

      // La seule transition de statut ouverte à une pharmacie : ONBOARDING → ACTIVE, une fois.
      await tx.tenant.update({ where: { id: actor.tenantId }, data: { status: "ACTIVE", onboardedAt: new Date() } });

      await recordAudit(tx, auditor, {
        action: "UPDATE",
        module: "company",
        entityType: "tenant",
        entityId: actor.tenantId,
        summary: `Ouverture de la pharmacie terminée : ${c.name}, agence ${input.branch.code} — ${input.branch.name}`,
        after: { company: { name: c.name, currency: c.currency, timezone: c.timezone, locale: c.locale }, configuration: { ...values, paymentMethods: cfg.paymentMethods }, branch: { code: input.branch.code, name: input.branch.name } },
      });
    });
    invalidateEntitlements(actor.tenantId);
    return this.state(actor);
  }

  private async writeSettings(tx: TxClient, actor: RequestActor, values: Record<string, unknown>) {
    for (const [key, value] of Object.entries(values)) {
      const category = findSetting(key)?.category ?? "general";
      await tx.setting.upsert({
        where: { tenantId_key: { tenantId: actor.tenantId, key } },
        update: { value: value as object, category, updatedById: actor.id },
        create: { tenantId: actor.tenantId, key, value: value as object, category, updatedById: actor.id },
      });
    }
  }

  /** Le taux par défaut de la caisse : repris s'il existe déjà, créé sinon, et seul marqué par défaut. */
  private async applyTaxRate(tx: TxClient, tenantId: string, ratePercent: string, label: string) {
    const existing = await tx.taxRate.findFirst({ where: { tenantId, ratePercent, status: "ACTIVE" }, select: { id: true } });
    const rate = existing ?? (await tx.taxRate.create({ data: { tenantId, code: `T${ratePercent.replace(".", "")}`.slice(0, 20), name: `${label} ${ratePercent} %`, ratePercent, status: "ACTIVE" }, select: { id: true } }));
    await tx.taxRate.updateMany({ where: { tenantId, NOT: { id: rate.id } }, data: { isDefault: false } });
    await tx.taxRate.update({ where: { id: rate.id }, data: { isDefault: true } });
  }

  // --- Inscription libre -----------------------------------------------------

  private async platformSetting<K extends keyof typeof PLATFORM_SETTING_DEFAULTS>(key: K): Promise<(typeof PLATFORM_SETTING_DEFAULTS)[K]> {
    const row = await asSystem(() => prisma.platformSetting.findUnique({ where: { key } }));
    return (row?.value as (typeof PLATFORM_SETTING_DEFAULTS)[K] | undefined) ?? PLATFORM_SETTING_DEFAULTS[key];
  }

  /** Est-ce que TECHNOTCHAD a ouvert l'inscription libre ? (page publique) */
  async signupOpen(): Promise<{ open: boolean; trialPlan: string }> {
    return { open: ((await this.platformSetting("signup.enabled")) as unknown) === true, trialPlan: String(await this.platformSetting("trial.defaultPlan")) };
  }

  /** Une pharmacie s'inscrit elle-même, en essai. Refusé si l'inscription est fermée. */
  async signup(input: TenantSignupInput, auditor: AuditActor) {
    const { open, trialPlan } = await this.signupOpen();
    if (!open) throw new ForbiddenError("L'inscription en ligne n'est pas ouverte : contactez TECHNOTCHAD");
    const planCode = input.planCode ?? trialPlan;
    return asSystem(async () => {
      const plan = await prisma.plan.findFirst({ where: { code: planCode, status: "ACTIVE", isPublic: true }, select: { id: true } });
      if (!plan) throw new ValidationError("Plan inconnu", [{ path: "body.planCode", message: "Plan indisponible" }]);
      const created = await transaction(
        (tx) =>
          provisionTenant(
            tx,
            {
              name: input.pharmacyName, country: input.country, city: input.city, phone: input.phone,
              currency: "XAF", timezone: "Africa/Ndjamena", locale: "fr", planId: plan.id, billingCycle: "MONTHLY", startWithTrial: true,
              admin: { fullName: input.adminName, email: input.adminEmail, phone: input.phone, password: input.password },
              platformNotes: "Inscription en ligne",
            },
            auditor,
          ),
        { timeout: 60_000 },
      );
      return { slug: created.slug, adminEmail: input.adminEmail.toLowerCase() };
    });
  }
}
