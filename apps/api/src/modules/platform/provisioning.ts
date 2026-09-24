import { DEFAULT_EXPENSE_CATEGORIES, ROLE_SEEDS, TENANT_ADMIN_ROLE, type BillingCycle } from "@technova/shared";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import type { DbClient, TxClient } from "../../core/db.js";
import { BusinessRuleError } from "../../core/errors.js";
import { hashPassword } from "../../core/password.js";
import { provisionBranch } from "../company/company.service.js";
import { startSubscription } from "./billing.js";

/**
 * Provisionnement d'une pharmacie : tout ce qu'il faut pour qu'elle ouvre sa
 * caisse le jour même, sans rien inventer de transactionnel.
 *
 *   · la fiche (statut ONBOARDING tant que l'assistant n'est pas terminé) ;
 *   · les rôles livrés et leurs permissions ;
 *   · les référentiels : unités, taxes, catégories, catégories de dépenses,
 *     modes de paiement ;
 *   · l'agence principale, son entrepôt, son tiroir-caisse et sa caisse ;
 *   · l'administrateur de la pharmacie (toutes agences) ;
 *   · la souscription (essai ou active) et la licence.
 *
 * Tourne dans UNE transaction en contexte plateforme ; dès la fiche créée, le
 * contexte de base passe sur la nouvelle pharmacie, pour que chaque ligne créée
 * porte son tenant_id et que les clés composites vérifient l'appartenance.
 */

export interface ProvisionTenantInput {
  name: string;
  slug?: string;
  legalName?: string | null;
  country?: string | null;
  city?: string | null;
  phone?: string | null;
  email?: string | null;
  currency: string;
  timezone: string;
  locale: "fr" | "en";
  planId: string;
  billingCycle: BillingCycle;
  startWithTrial: boolean;
  admin: { fullName: string; email: string; phone?: string | null; password: string };
  platformNotes?: string | null;
  createdByPlatformUserId?: string | null;
}

export interface ProvisionedTenant {
  tenantId: string;
  slug: string;
  adminUserId: string;
  branchId: string;
  warehouseId: string;
  registerId: string;
  subscriptionId: string;
}

const SEED_UNITS = [
  { code: "BOITE", name: "Boîte", symbol: "bte" },
  { code: "FLACON", name: "Flacon", symbol: "fl" },
  { code: "AMPOULE", name: "Ampoule", symbol: "amp" },
  { code: "COMPRIME", name: "Comprimé", symbol: "cp" },
  { code: "SACHET", name: "Sachet", symbol: "sch" },
  { code: "TUBE", name: "Tube", symbol: "tb" },
  { code: "PIECE", name: "Pièce", symbol: "pc" },
  { code: "PLAQUETTE", name: "Plaquette", symbol: "plq" },
];

const SEED_TAX_RATES = [
  { code: "EXO", name: "Exonéré (0 %)", ratePercent: "0", isDefault: true },
  { code: "TVA18", name: "TVA 18 %", ratePercent: "18", isDefault: false },
];

/** Catégories de départ d'une officine ; une catégorie avec parent est une sous-catégorie. */
const SEED_CATEGORIES: Array<{ code: string; name: string; parent?: string }> = [
  { code: "MED-RX", name: "Médicaments sur ordonnance" },
  { code: "MED-OTC", name: "Médicaments en vente libre" },
  { code: "DISPO", name: "Dispositifs et consommables médicaux" },
  { code: "COSMETO", name: "Dermo-cosmétique" },
  { code: "BEBE", name: "Bébé et maternité" },
  { code: "AUTRES", name: "Autres produits" },
  { code: "ANTIBIO", name: "Antibiotiques", parent: "MED-RX" },
  { code: "ANTIPALU", name: "Antipaludéens", parent: "MED-RX" },
  { code: "CARDIO", name: "Cardiologie", parent: "MED-RX" },
  { code: "ANTALG", name: "Antalgiques", parent: "MED-OTC" },
  { code: "VITAMINES", name: "Vitamines et compléments", parent: "MED-OTC" },
  { code: "PANSEMENTS", name: "Pansements", parent: "DISPO" },
];

const SEED_PAYMENT_METHODS: Array<{ code: string; name: string; kind: string; requiresReference?: boolean; cash?: boolean; sortOrder: number }> = [
  { code: "ESPECES", name: "Espèces", kind: "CASH", cash: true, sortOrder: 1 },
  { code: "MOBILE_MONEY", name: "Mobile Money", kind: "MOBILE_MONEY", requiresReference: true, sortOrder: 2 },
  { code: "CARTE", name: "Carte bancaire", kind: "CARD", requiresReference: true, sortOrder: 3 },
  { code: "ASSURANCE", name: "Assurance / tiers payant", kind: "INSURANCE", requiresReference: true, sortOrder: 4 },
  { code: "VIREMENT", name: "Virement bancaire", kind: "BANK_TRANSFER", requiresReference: true, sortOrder: 5 },
  { code: "CHEQUE", name: "Chèque", kind: "CHEQUE", requiresReference: true, sortOrder: 6 },
];

/** « Pharmacie de l'Espoir » → « pharmacie-de-l-espoir ». */
export function slugify(name: string): string {
  const base = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return base.length >= 3 ? base : `pharmacie-${base || "x"}`;
}

async function uniqueSlug(db: DbClient, wanted: string): Promise<string> {
  let candidate = wanted;
  for (let i = 2; await db.tenant.findUnique({ where: { slug: candidate }, select: { id: true } }); i += 1) {
    candidate = `${wanted.slice(0, 45)}-${i}`;
  }
  return candidate;
}

/** Les rôles livrés avec leurs permissions ; renvoie code → id. */
export async function seedTenantRoles(tx: TxClient, tenantId: string): Promise<Map<string, string>> {
  const roleIds = new Map<string, string>();
  const permissions = await tx.permission.findMany({ select: { id: true, key: true } });
  const idOf = new Map(permissions.map((p) => [p.key, p.id]));
  for (const seed of ROLE_SEEDS) {
    const role = await tx.role.upsert({
      where: { tenantId_code: { tenantId, code: seed.code } },
      update: { name: seed.name, nameEn: seed.nameEn, description: seed.description, isSystem: seed.isSystem },
      create: { tenantId, code: seed.code, name: seed.name, nameEn: seed.nameEn, description: seed.description, isSystem: seed.isSystem },
    });
    roleIds.set(seed.code, role.id);
    const wanted = seed.permissions.map((key) => idOf.get(key)).filter((id): id is string => Boolean(id));
    await tx.rolePermission.createMany({ data: wanted.map((permissionId) => ({ tenantId, roleId: role.id, permissionId })), skipDuplicates: true });
  }
  return roleIds;
}

/** Les référentiels de départ. Idempotent : relancé, il ne duplique rien. */
export async function seedTenantReferences(tx: TxClient, tenantId: string, branch: { id: string; cashAccountId: string }): Promise<void> {
  for (const unit of SEED_UNITS) {
    await tx.unit.upsert({ where: { tenantId_code: { tenantId, code: unit.code } }, update: {}, create: { tenantId, ...unit } });
  }
  for (const rate of SEED_TAX_RATES) {
    await tx.taxRate.upsert({ where: { tenantId_code: { tenantId, code: rate.code } }, update: {}, create: { tenantId, ...rate, status: "ACTIVE" } });
  }
  const categoryIds = new Map<string, string>();
  for (const category of SEED_CATEGORIES) {
    const row = await tx.productCategory.upsert({
      where: { tenantId_code: { tenantId, code: category.code } },
      update: {},
      create: { tenantId, code: category.code, name: category.name, parentId: category.parent ? (categoryIds.get(category.parent) ?? null) : null, status: "ACTIVE" },
      select: { id: true },
    });
    categoryIds.set(category.code, row.id);
  }
  for (const category of DEFAULT_EXPENSE_CATEGORIES) {
    await tx.expenseCategory.upsert({ where: { tenantId_code: { tenantId, code: category.code } }, update: {}, create: { tenantId, code: category.code, name: category.name, status: "ACTIVE" } });
  }
  const currency = (await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { currency: true } })).currency;
  await tx.cashAccount.update({ where: { id: branch.cashAccountId }, data: { currency } });
  for (const method of SEED_PAYMENT_METHODS) {
    await tx.paymentMethod.upsert({
      where: { tenantId_code: { tenantId, code: method.code } },
      update: {},
      create: {
        tenantId, code: method.code, name: method.name, kind: method.kind, requiresReference: method.requiresReference ?? false,
        availableAtPos: true, sortOrder: method.sortOrder, feePercent: "0", status: "ACTIVE",
        cashAccountId: method.cash ? branch.cashAccountId : null,
      },
    });
  }
}

export async function provisionTenant(tx: TxClient, input: ProvisionTenantInput, auditor: AuditActor): Promise<ProvisionedTenant> {
  const email = input.admin.email.trim().toLowerCase();
  if (await tx.user.findUnique({ where: { email }, select: { id: true } })) {
    throw new BusinessRuleError(`L'adresse ${email} a déjà un compte TECHNOVA PHARMACY`, "DUPLICATE", { messageKey: "platform.errors.adminEmailTaken", details: [{ path: "body.admin.email", message: "Déjà utilisée" }] });
  }
  const slug = await uniqueSlug(tx, input.slug ?? slugify(input.name));
  const tenant = await tx.tenant.create({
    data: {
      slug, name: input.name, legalName: input.legalName ?? null, status: "ONBOARDING",
      currency: input.currency, timezone: input.timezone, locale: input.locale,
      country: input.country ?? null, city: input.city ?? null, phone: input.phone ?? null, email: input.email ?? null,
      platformNotes: input.platformNotes ?? null,
    },
    select: { id: true, slug: true, name: true },
  });
  // À partir d'ici, la transaction travaille pour la nouvelle pharmacie.
  await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenant.id}, true)`;

  const roleIds = await seedTenantRoles(tx, tenant.id);
  const branch = await tx.branch.create({ data: { tenantId: tenant.id, code: "AG01", name: "Agence principale", isMain: true, city: input.city ?? null, phone: input.phone ?? null }, select: { id: true, code: true, name: true } });
  const provisioned = await provisionBranch(tx, tenant.id, branch, { checkLimits: false });
  await seedTenantReferences(tx, tenant.id, { id: branch.id, cashAccountId: provisioned.cashAccountId });

  const admin = await tx.user.create({
    data: {
      tenantId: tenant.id,
      branchId: branch.id,
      allBranches: true,
      warehouseId: provisioned.warehouseId,
      fullName: input.admin.fullName,
      email,
      phone: input.admin.phone ?? null,
      passwordHash: await hashPassword(input.admin.password),
      language: input.locale,
      status: "ACTIVE",
      roles: { create: [{ tenantId: tenant.id, roleId: roleIds.get(TENANT_ADMIN_ROLE)! }] },
    },
    select: { id: true },
  });

  const subscription = await startSubscription(tx, {
    tenantId: tenant.id,
    planId: input.planId,
    billingCycle: input.billingCycle,
    trial: input.startWithTrial,
    createdById: input.createdByPlatformUserId ?? null,
  });

  await recordAudit(tx, { ...auditor, tenantId: null, branchId: null }, {
    action: "CREATE",
    module: "platform",
    entityType: "tenant",
    entityId: tenant.id,
    summary: `Pharmacie créée : ${tenant.name} (${tenant.slug}), administrateur ${email}, abonnement ${subscription.number} (${subscription.status})`,
    after: { slug, name: tenant.name, planId: input.planId, billingCycle: input.billingCycle, trial: subscription.status === "TRIAL", admin: email },
  });

  return {
    tenantId: tenant.id,
    slug,
    adminUserId: admin.id,
    branchId: branch.id,
    warehouseId: provisioned.warehouseId,
    registerId: provisioned.registerId,
    subscriptionId: subscription.id,
  };
}
