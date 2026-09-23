import type { AccountType, JournalType } from "@medpharma/shared";
import type { DbClient } from "../../core/db.js";

/**
 * Le plan comptable minimal (SYSCOHADA simplifié) et les journaux, semés une
 * fois par société (§25).
 *
 * Les codes sont la seule poignée que les écritures automatiques connaissent :
 * `postings.ts` demande « 411 », jamais un identifiant. Un comptable peut
 * ajouter des sous-comptes sous ces têtes, il ne les renomme pas.
 */

export const ACCOUNT_CODES = {
  suppliers: "401",
  supplierAdvances: "4091",
  customers: "411",
  customerAdvances: "4191",
  tax: "445",
  bank: "521",
  cash: "571",
  stock: "31",
  purchases: "601",
  stockVariation: "603",
  externalServices: "62",
  otherExternalServices: "63",
  payroll: "66",
  otherCharges: "658",
  sales: "701",
  otherIncome: "758",
} as const;

export const JOURNAL_CODES = {
  sales: "VTE",
  purchases: "ACH",
  cash: "CAI",
  bank: "BQ",
  general: "OD",
  inventory: "STK",
} as const;

interface AccountSeed {
  code: string;
  name: string;
  nameAr: string;
  type: AccountType;
  isHeader?: boolean;
  parent?: string;
}

/** Ordre significatif : un parent précède toujours ses enfants. */
export const CHART_OF_ACCOUNTS: AccountSeed[] = [
  { code: "1", name: "Ressources durables", nameAr: "الموارد الدائمة", type: "EQUITY", isHeader: true },
  { code: "10", name: "Capital", nameAr: "رأس المال", type: "EQUITY", parent: "1" },
  { code: "12", name: "Report à nouveau", nameAr: "الترحيل من جديد", type: "EQUITY", parent: "1" },
  { code: "13", name: "Résultat de l'exercice", nameAr: "نتيجة السنة المالية", type: "EQUITY", parent: "1" },

  { code: "3", name: "Stocks", nameAr: "المخزون", type: "ASSET", isHeader: true },
  { code: "31", name: "Marchandises en stock", nameAr: "البضائع في المخزون", type: "ASSET", parent: "3" },

  { code: "4", name: "Tiers", nameAr: "الأطراف الثالثة", type: "ASSET", isHeader: true },
  { code: "40", name: "Fournisseurs et comptes rattachés", nameAr: "الموردون والحسابات المرتبطة", type: "LIABILITY", isHeader: true, parent: "4" },
  { code: "401", name: "Fournisseurs", nameAr: "الموردون", type: "LIABILITY", parent: "40" },
  { code: "4091", name: "Avances versées aux fournisseurs", nameAr: "الدفعات المقدمة للموردين", type: "ASSET", parent: "40" },
  { code: "41", name: "Clients et comptes rattachés", nameAr: "العملاء والحسابات المرتبطة", type: "ASSET", isHeader: true, parent: "4" },
  { code: "411", name: "Clients", nameAr: "العملاء", type: "ASSET", parent: "41" },
  { code: "4191", name: "Avances reçues des clients", nameAr: "الدفعات المقدمة من العملاء", type: "LIABILITY", parent: "41" },
  { code: "44", name: "État et collectivités", nameAr: "الدولة والجماعات", type: "LIABILITY", isHeader: true, parent: "4" },
  { code: "445", name: "Taxe sur la valeur ajoutée", nameAr: "الضريبة على القيمة المضافة", type: "LIABILITY", parent: "44" },

  { code: "5", name: "Trésorerie", nameAr: "الخزينة", type: "ASSET", isHeader: true },
  { code: "521", name: "Banques", nameAr: "البنوك", type: "ASSET", parent: "5" },
  { code: "571", name: "Caisse", nameAr: "الصندوق", type: "ASSET", parent: "5" },

  { code: "6", name: "Charges", nameAr: "الأعباء", type: "EXPENSE", isHeader: true },
  { code: "601", name: "Achats de marchandises", nameAr: "مشتريات البضائع", type: "EXPENSE", parent: "6" },
  { code: "603", name: "Variation de stock de marchandises", nameAr: "تغير مخزون البضائع", type: "EXPENSE", parent: "6" },
  { code: "62", name: "Services extérieurs", nameAr: "الخدمات الخارجية", type: "EXPENSE", parent: "6" },
  { code: "63", name: "Autres services extérieurs", nameAr: "خدمات خارجية أخرى", type: "EXPENSE", parent: "6" },
  { code: "66", name: "Charges de personnel", nameAr: "أعباء الموظفين", type: "EXPENSE", parent: "6" },
  { code: "658", name: "Charges diverses", nameAr: "أعباء متنوعة", type: "EXPENSE", parent: "6" },

  { code: "7", name: "Produits", nameAr: "الإيرادات", type: "REVENUE", isHeader: true },
  { code: "701", name: "Ventes de marchandises", nameAr: "مبيعات البضائع", type: "REVENUE", parent: "7" },
  { code: "758", name: "Produits divers", nameAr: "إيرادات متنوعة", type: "REVENUE", parent: "7" },
];

interface JournalSeed {
  code: string;
  name: string;
  type: JournalType;
}

export const JOURNALS: JournalSeed[] = [
  { code: JOURNAL_CODES.sales, name: "Journal des ventes", type: "SALES" },
  { code: JOURNAL_CODES.purchases, name: "Journal des achats", type: "PURCHASES" },
  { code: JOURNAL_CODES.cash, name: "Journal de caisse", type: "CASH" },
  { code: JOURNAL_CODES.bank, name: "Journal de banque", type: "BANK" },
  { code: JOURNAL_CODES.general, name: "Opérations diverses", type: "GENERAL" },
  { code: JOURNAL_CODES.inventory, name: "Journal des stocks", type: "INVENTORY" },
];

/**
 * Sème le plan comptable et les journaux. Idempotent : les comptes déjà
 * présents ne sont pas touchés, y compris s'ils ont été renommés. Appelé par
 * `prisma/seed.ts`, par l'API (`POST /comptabilite/comptes/initialiser`) et
 * par les tests.
 */
export async function seedChartOfAccounts(db: DbClient, companyId: string): Promise<{ accounts: number; journals: number }> {
  const idByCode = new Map<string, string>();
  let accounts = 0;
  for (const seed of CHART_OF_ACCOUNTS) {
    const parentId = seed.parent ? (idByCode.get(seed.parent) ?? null) : null;
    const existing = await db.account.findUnique({ where: { companyId_code: { companyId, code: seed.code } }, select: { id: true } });
    if (existing) {
      idByCode.set(seed.code, existing.id);
      continue;
    }
    const created = await db.account.create({
      data: { companyId, code: seed.code, name: seed.name, nameAr: seed.nameAr, type: seed.type, isHeader: seed.isHeader ?? false, isSystem: true, parentId, status: "ACTIVE" },
      select: { id: true },
    });
    idByCode.set(seed.code, created.id);
    accounts += 1;
  }

  let journals = 0;
  for (const journal of JOURNALS) {
    const existing = await db.journal.findUnique({ where: { companyId_code: { companyId, code: journal.code } }, select: { id: true } });
    if (existing) continue;
    await db.journal.create({ data: { companyId, code: journal.code, name: journal.name, type: journal.type } });
    journals += 1;
  }
  return { accounts, journals };
}
