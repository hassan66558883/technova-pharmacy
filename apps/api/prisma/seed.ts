import { DEFAULT_WAREHOUSE_ZONES, PERMISSION_CATALOGUE, ROLE_SEEDS, SETTING_KEYS, WILDCARD_PERMISSION } from "@medpharma/shared";
import { PrismaPg } from "@prisma/adapter-pg";
import bcrypt from "bcryptjs";
import { Pool } from "pg";
import { PrismaClient } from "../src/generated/prisma/client.js";
import { seedChartOfAccounts } from "../src/modules/accounting/chart-of-accounts.js";

/**
 * Amorçage de développement et de première installation.
 *
 * Idempotent : chaque écriture est un upsert, relancer après une migration
 * complète les données de référence sans les dupliquer. Aucune donnée
 * transactionnelle n'est inventée ici.
 */

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

const COMPANY_SLUG = process.env.SEED_COMPANY_SLUG ?? "medpharma";
const COMPANY_NAME = process.env.SEED_COMPANY_NAME ?? "Afrique Pharma";
const ADMIN_EMAIL = (process.env.SEED_ADMIN_EMAIL ?? "admin@medpharma.local").toLowerCase();
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? "Admin@12345";
const SEED_DEMO_USERS = process.env.SEED_DEMO_USERS !== "false";

const DEMO_USERS: Array<{ role: string; email: string; fullName: string }> = [
  { role: "GENERAL_MANAGER", email: "direction@medpharma.local", fullName: "Direction Générale" },
  { role: "FINANCE_MANAGER", email: "finance@medpharma.local", fullName: "Responsable Finance" },
  { role: "ACCOUNTANT", email: "comptable@medpharma.local", fullName: "Comptable" },
  { role: "SALES_MANAGER", email: "commercial.resp@medpharma.local", fullName: "Responsable Commercial" },
  { role: "SALES_REP", email: "commercial@medpharma.local", fullName: "Commercial Terrain" },
  { role: "PROCUREMENT_MANAGER", email: "achats@medpharma.local", fullName: "Responsable Approvisionnement" },
  { role: "WAREHOUSE_MANAGER", email: "entrepot@medpharma.local", fullName: "Responsable Entrepôt" },
  { role: "STOREKEEPER", email: "magasinier@medpharma.local", fullName: "Magasinier" },
  { role: "LOGISTICS_MANAGER", email: "logistique@medpharma.local", fullName: "Responsable Logistique" },
  { role: "DRIVER", email: "chauffeur@medpharma.local", fullName: "Chauffeur" },
  { role: "COMPLIANCE_MANAGER", email: "conformite@medpharma.local", fullName: "Responsable Conformité" },
];

/** Référentiels du catalogue (§9). Aucun produit fictif : seulement ce qui permet d'en saisir un. */
const SEED_UNITS: Array<{ code: string; name: string; nameAr: string; symbol: string }> = [
  { code: "BOITE", name: "Boîte", nameAr: "علبة", symbol: "bte" },
  { code: "FLACON", name: "Flacon", nameAr: "قارورة", symbol: "fl" },
  { code: "AMPOULE", name: "Ampoule", nameAr: "أمبولة", symbol: "amp" },
  { code: "COMPRIME", name: "Comprimé", nameAr: "قرص", symbol: "cp" },
  { code: "SACHET", name: "Sachet", nameAr: "كيس", symbol: "sch" },
  { code: "TUBE", name: "Tube", nameAr: "أنبوب", symbol: "tb" },
  { code: "PIECE", name: "Pièce", nameAr: "قطعة", symbol: "pc" },
  { code: "LITRE", name: "Litre", nameAr: "لتر", symbol: "L" },
  { code: "KG", name: "Kilogramme", nameAr: "كيلوغرام", symbol: "kg" },
];

const SEED_TAX_RATES: Array<{ code: string; name: string; ratePercent: string; isDefault: boolean }> = [
  { code: "TVA", name: "TVA 19,25 %", ratePercent: "19.25", isDefault: true },
  { code: "EXO", name: "Exonéré", ratePercent: "0", isDefault: false },
];

const SEED_CATEGORIES: Array<{ code: string; name: string; nameAr: string }> = [
  { code: "ANTIBIO", name: "Antibiotiques", nameAr: "المضادات الحيوية" },
  { code: "ANTALG", name: "Antalgiques et anti-inflammatoires", nameAr: "المسكنات ومضادات الالتهاب" },
  { code: "ANTIPALU", name: "Antipaludéens", nameAr: "مضادات الملاريا" },
  { code: "VACCIN", name: "Vaccins et sérums", nameAr: "اللقاحات والأمصال" },
  { code: "PERFUSION", name: "Solutés et perfusions", nameAr: "المحاليل والتسريب" },
  { code: "VITAMINE", name: "Vitamines et compléments", nameAr: "الفيتامينات والمكملات" },
  { code: "DERMATO", name: "Dermatologie", nameAr: "الأمراض الجلدية" },
  { code: "DISPOSITIF", name: "Dispositifs médicaux", nameAr: "الأجهزة الطبية" },
  { code: "CONSOMMABLE", name: "Consommables médicaux", nameAr: "المستهلكات الطبية" },
  { code: "REACTIF", name: "Réactifs de laboratoire", nameAr: "كواشف المختبر" },
  { code: "EQUIPEMENT", name: "Équipements", nameAr: "المعدات" },
];

async function seedCatalogue(companyId: string): Promise<void> {
  for (const unit of SEED_UNITS) {
    await prisma.unit.upsert({
      where: { companyId_code: { companyId, code: unit.code } },
      update: {},
      create: { companyId, ...unit },
    });
  }
  console.log(`  unités : ${SEED_UNITS.length}`);

  const existingDefault = await prisma.taxRate.findFirst({ where: { companyId, isDefault: true }, select: { id: true } });
  for (const rate of SEED_TAX_RATES) {
    await prisma.taxRate.upsert({
      where: { companyId_code: { companyId, code: rate.code } },
      update: {},
      // Le taux par défaut n'est posé que si la société n'en a pas déjà un.
      create: { companyId, code: rate.code, name: rate.name, ratePercent: rate.ratePercent, isDefault: rate.isDefault && !existingDefault, status: "ACTIVE" },
    });
  }
  console.log(`  taux de taxe : ${SEED_TAX_RATES.length}`);

  for (const category of SEED_CATEGORIES) {
    await prisma.productCategory.upsert({
      where: { companyId_code: { companyId, code: category.code } },
      update: {},
      create: { companyId, ...category, status: "ACTIVE" },
    });
  }
  console.log(`  catégories de produits : ${SEED_CATEGORIES.length}`);
}

async function main(): Promise<void> {
  console.log("Amorçage des données de référence…");

  await prisma.permission.upsert({
    where: { key: WILDCARD_PERMISSION },
    update: {},
    create: { key: WILDCARD_PERMISSION, module: "system", action: "manage", label: "Toutes les permissions (super administrateur)" },
  });
  for (const permission of PERMISSION_CATALOGUE) {
    await prisma.permission.upsert({
      where: { key: permission.key },
      update: { module: permission.module, action: permission.action, label: permission.label },
      create: permission,
    });
  }
  console.log(`  permissions : ${PERMISSION_CATALOGUE.length + 1}`);

  const company = await prisma.company.upsert({
    where: { slug: COMPANY_SLUG },
    update: {},
    create: { slug: COMPANY_SLUG, name: COMPANY_NAME, code: "MED", currency: "XAF", timezone: "Africa/Ndjamena", country: "Tchad" },
  });
  const branch = await prisma.branch.upsert({
    where: { companyId_code: { companyId: company.id, code: "SIEGE" } },
    update: {},
    create: { companyId: company.id, code: "SIEGE", name: "Siège", isMain: true, status: "ACTIVE" },
  });
  console.log(`  société : ${company.name} · agence ${branch.name}`);

  const pruned = await prisma.setting.deleteMany({ where: { companyId: company.id, key: { notIn: SETTING_KEYS } } });
  if (pruned.count > 0) console.log(`  paramètres obsolètes retirés : ${pruned.count}`);

  const roleIdByCode = new Map<string, string>();
  for (const seed of ROLE_SEEDS) {
    const role = await prisma.role.upsert({
      where: { companyId_code: { companyId: company.id, code: seed.code } },
      update: { name: seed.name, nameAr: seed.nameAr, description: seed.description, isSystem: seed.isSystem },
      create: { companyId: company.id, code: seed.code, name: seed.name, nameAr: seed.nameAr, description: seed.description, isSystem: seed.isSystem },
    });
    roleIdByCode.set(seed.code, role.id);
    // Les droits des rôles système suivent le catalogue : une permission ajoutée
    // par une phase ultérieure est accordée au prochain amorçage.
    const permissions = await prisma.permission.findMany({ where: { key: { in: seed.permissions } }, select: { id: true } });
    await prisma.rolePermission.createMany({ data: permissions.map((p) => ({ roleId: role.id, permissionId: p.id })), skipDuplicates: true });
  }
  console.log(`  rôles : ${ROLE_SEEDS.length}`);

  const passwordHash = await bcrypt.hash(ADMIN_PASSWORD, 12);
  const admin = await prisma.user.upsert({
    where: { email: ADMIN_EMAIL },
    update: {},
    create: {
      companyId: company.id,
      branchId: branch.id,
      fullName: "Super Administrateur",
      email: ADMIN_EMAIL,
      passwordHash,
      status: "ACTIVE",
      language: "fr",
      mustChangePassword: process.env.NODE_ENV === "production",
    },
  });
  await prisma.userRole.upsert({
    where: { userId_roleId: { userId: admin.id, roleId: roleIdByCode.get("SUPER_ADMIN")! } },
    update: {},
    create: { userId: admin.id, roleId: roleIdByCode.get("SUPER_ADMIN")! },
  });
  console.log(`  super administrateur : ${ADMIN_EMAIL}`);

  if (SEED_DEMO_USERS) {
    for (const demo of DEMO_USERS) {
      const user = await prisma.user.upsert({
        where: { email: demo.email },
        update: {},
        create: { companyId: company.id, branchId: branch.id, fullName: demo.fullName, email: demo.email, passwordHash, status: "ACTIVE", language: "fr" },
      });
      await prisma.userRole.upsert({
        where: { userId_roleId: { userId: user.id, roleId: roleIdByCode.get(demo.role)! } },
        update: {},
        create: { userId: user.id, roleId: roleIdByCode.get(demo.role)! },
      });
    }
    console.log(`  comptes de démonstration : ${DEMO_USERS.length} (mot de passe : ${ADMIN_PASSWORD})`);
  }

  await seedCatalogue(company.id);
  await seedMainWarehouse(company.id, branch.id);
  await seedApprovalWorkflows(company.id);
  await seedFinance(company.id);

  console.log("Amorçage terminé.");
}

/**
 * Finance et comptabilité (§23, §24, §25) : le plan comptable SYSCOHADA
 * simplifié, les journaux, la caisse principale et les modes de paiement
 * livrés. Idempotent — le fournisseur d'un Mobile Money reste vide, c'est une
 * configuration que la société renseigne elle-même.
 */
async function seedFinance(companyId: string): Promise<void> {
  const chart = await seedChartOfAccounts(prisma, companyId);
  console.log(`  plan comptable : ${chart.accounts} compte(s) · ${chart.journals} journal(aux)`);

  const cash = await prisma.cashAccount.upsert({
    where: { companyId_code: { companyId, code: "CAISSE" } },
    update: {},
    create: { companyId, code: "CAISSE", name: "Caisse principale", currency: "XAF", openingBalance: "0.00", status: "ACTIVE" },
  });

  const methods: Array<{ code: string; name: string; nameAr: string; kind: string; providerName?: string; requiresReference?: boolean; cash?: boolean }> = [
    { code: "ESPECES", name: "Espèces", nameAr: "نقدا", kind: "CASH", cash: true },
    { code: "VIREMENT", name: "Virement bancaire", nameAr: "تحويل بنكي", kind: "BANK_TRANSFER", requiresReference: true },
    { code: "CHEQUE", name: "Chèque", nameAr: "شيك", kind: "CHEQUE", requiresReference: true },
    { code: "MOBILE_MONEY", name: "Mobile Money", nameAr: "المحفظة الإلكترونية", kind: "MOBILE_MONEY", providerName: "", requiresReference: true },
    { code: "CARTE", name: "Carte bancaire", nameAr: "بطاقة بنكية", kind: "CARD", requiresReference: true },
  ];
  for (const method of methods) {
    await prisma.paymentMethod.upsert({
      where: { companyId_code: { companyId, code: method.code } },
      update: {},
      create: {
        companyId, code: method.code, name: method.name, nameAr: method.nameAr, kind: method.kind,
        providerName: method.providerName ?? null, requiresReference: method.requiresReference ?? false,
        feePercent: "0", status: "ACTIVE", cashAccountId: method.cash ? cash.id : null,
      },
    });
  }
  console.log(`  caisse ${cash.code} · modes de paiement : ${methods.length}`);
}

/**
 * L'entrepôt principal (§16), avec ses zones par défaut. Les comptes de
 * démonstration magasinier et responsable entrepôt y sont rattachés s'ils
 * n'ont pas encore d'entrepôt.
 */
async function seedMainWarehouse(companyId: string, branchId: string): Promise<void> {
  const warehouse = await prisma.warehouse.upsert({
    where: { companyId_code: { companyId, code: "PRINCIPAL" } },
    update: {},
    create: { companyId, branchId, code: "PRINCIPAL", name: "Entrepôt principal", nameAr: "المستودع الرئيسي", isMain: true, status: "ACTIVE" },
  });
  for (const zone of DEFAULT_WAREHOUSE_ZONES) {
    await prisma.warehouseZone.upsert({
      where: { warehouseId_code: { warehouseId: warehouse.id, code: zone.code } },
      update: {},
      create: { warehouseId: warehouse.id, code: zone.code, name: zone.name, nameAr: zone.nameAr, zoneType: zone.zoneType, tempMin: zone.tempMin ?? null, tempMax: zone.tempMax ?? null },
    });
  }
  const attached = await prisma.user.updateMany({
    where: { companyId, warehouseId: null, email: { in: ["magasinier@medpharma.local", "entrepot@medpharma.local"] } },
    data: { warehouseId: warehouse.id },
  });
  console.log(`  entrepôt principal : ${warehouse.code} · ${DEFAULT_WAREHOUSE_ZONES.length} zones · ${attached.count} compte(s) rattaché(s)`);
}

/**
 * Les chaînes d'approbation du cahier des charges (§29). Semées par code : un
 * administrateur qui a retouché les étapes les garde, un amorçage ultérieur ne
 * réécrit que le nom et le seuil.
 */
const APPROVAL_WORKFLOWS: Array<{
  code: string;
  name: string;
  entityType: string;
  thresholdAmount: string | null;
  description: string;
  steps: Array<{ stepOrder: number; name: string; roleCode: string; minAmount?: string }>;
}> = [
  {
    code: "PURCHASE_REQUEST",
    name: "Demande d'achat",
    entityType: "PURCHASE_REQUEST",
    thresholdAmount: null,
    description: "Toute demande d'achat passe par le responsable approvisionnement.",
    steps: [{ stepOrder: 1, name: "Responsable approvisionnement", roleCode: "PROCUREMENT_MANAGER" }],
  },
  {
    code: "PURCHASE_ORDER",
    name: "Bon de commande",
    entityType: "PURCHASE_ORDER",
    thresholdAmount: null,
    description: "Approvisionnement, puis finance au-delà du seuil de commande.",
    steps: [
      { stepOrder: 1, name: "Responsable approvisionnement", roleCode: "PROCUREMENT_MANAGER" },
      { stepOrder: 2, name: "Responsable finance", roleCode: "FINANCE_MANAGER", minAmount: "1000000.00" },
    ],
  },
  {
    code: "SALES_ORDER_CREDIT",
    name: "Commande à crédit",
    entityType: "SALES_ORDER_CREDIT",
    thresholdAmount: null,
    description: "Responsable commercial, puis validation du crédit par la finance.",
    steps: [
      { stepOrder: 1, name: "Responsable commercial", roleCode: "SALES_MANAGER" },
      { stepOrder: 2, name: "Validation crédit finance", roleCode: "FINANCE_MANAGER" },
    ],
  },
  {
    code: "STOCK_ADJUSTMENT",
    name: "Ajustement de stock",
    entityType: "STOCK_ADJUSTMENT",
    thresholdAmount: null,
    description: "Tout ajustement au-delà du seuil revient au responsable entrepôt.",
    steps: [{ stepOrder: 1, name: "Responsable entrepôt", roleCode: "WAREHOUSE_MANAGER" }],
  },
  {
    code: "PAYMENT",
    name: "Paiement",
    entityType: "PAYMENT",
    thresholdAmount: null,
    description: "Un décaissement au-delà du seuil exige le responsable finance.",
    steps: [{ stepOrder: 1, name: "Responsable finance", roleCode: "FINANCE_MANAGER" }],
  },
  {
    code: "EXPENSE",
    name: "Dépense",
    entityType: "EXPENSE",
    thresholdAmount: null,
    description: "Toute dépense soumise passe par le responsable finance.",
    steps: [{ stepOrder: 1, name: "Responsable finance", roleCode: "FINANCE_MANAGER" }],
  },
];

async function seedApprovalWorkflows(companyId: string): Promise<void> {
  for (const seed of APPROVAL_WORKFLOWS) {
    const workflow = await prisma.approvalWorkflow.upsert({
      where: { companyId_code: { companyId, code: seed.code } },
      update: { name: seed.name, entityType: seed.entityType, thresholdAmount: seed.thresholdAmount, description: seed.description },
      create: { companyId, code: seed.code, name: seed.name, entityType: seed.entityType, thresholdAmount: seed.thresholdAmount, description: seed.description, isActive: true },
    });
    for (const step of seed.steps) {
      await prisma.approvalStep.upsert({
        where: { workflowId_stepOrder: { workflowId: workflow.id, stepOrder: step.stepOrder } },
        update: {},
        create: { workflowId: workflow.id, stepOrder: step.stepOrder, name: step.name, roleCode: step.roleCode, minAmount: step.minAmount ?? null },
      });
    }
  }
  console.log(`  workflows d'approbation : ${APPROVAL_WORKFLOWS.length}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
    await pool.end();
  });
