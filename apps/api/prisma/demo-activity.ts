import { randomUUID } from "node:crypto";
import type { AuditActor } from "../src/core/audit.js";
import type { RequestActor } from "../src/core/context.js";
import { asTenant, prisma, transaction } from "../src/core/db.js";
import { loadEntitlements } from "../src/core/license.js";
import { nextDocumentNumber } from "../src/core/numbering.js";
import { MailService } from "../src/modules/notifications/mail.service.js";
import { NotificationsService } from "../src/modules/notifications/notifications.service.js";
import { SmsService } from "../src/modules/notifications/sms.service.js";
import { PosService } from "../src/modules/sales/pos.service.js";
import { PrescriptionsService } from "../src/modules/sales/prescriptions.service.js";
import { SalesService } from "../src/modules/sales/sales.service.js";
import { SettingsService } from "../src/modules/settings/settings.service.js";
import { ExpiryService } from "../src/modules/stock/expiry.service.js";
import { StockService } from "../src/modules/stock/stock.service.js";

/**
 * L'activité de démonstration d'une pharmacie : un petit catalogue réaliste,
 * son stock initial (dont des lots proches de l'expiration), un client à
 * crédit, une ordonnance ouverte, et une journée de caisse close.
 *
 * Tout passe par les vrais services — stock initial, sessions, ventes FEFO,
 * ordonnances — pour que les données de démonstration obéissent aux mêmes
 * règles que celles d'une vraie pharmacie. Ne s'exécute que si la pharmacie
 * n'a encore aucun produit.
 */

interface DemoProduct {
  name: string;
  genericName: string;
  form: string;
  dosage: string;
  category: string;
  unit: string;
  purchasePrice: string;
  salePrice: string;
  rx?: boolean;
  type?: string;
  barcode: string;
  minStock: string;
  batches: Array<{ number: string; days: number; quantity: string }>;
}

const CATALOGUE: DemoProduct[] = [
  { name: "Paracétamol 500 mg", genericName: "Paracétamol", form: "Comprimé", dosage: "500 mg", category: "ANTALG", unit: "BOITE", purchasePrice: "350.00", salePrice: "600.00", barcode: "6130000000011", minStock: "20", batches: [{ number: "PARA-2401", days: 45, quantity: "30" }, { number: "PARA-2409", days: 420, quantity: "120" }] },
  { name: "Ibuprofène 400 mg", genericName: "Ibuprofène", form: "Comprimé", dosage: "400 mg", category: "ANTALG", unit: "BOITE", purchasePrice: "700.00", salePrice: "1200.00", barcode: "6130000000028", minStock: "15", batches: [{ number: "IBU-2406", days: 380, quantity: "60" }] },
  { name: "Amoxicilline 500 mg", genericName: "Amoxicilline", form: "Gélule", dosage: "500 mg", category: "ANTIBIO", unit: "BOITE", purchasePrice: "1500.00", salePrice: "2500.00", rx: true, type: "RX_MEDICINE", barcode: "6130000000035", minStock: "10", batches: [{ number: "AMOX-2403", days: 20, quantity: "8" }, { number: "AMOX-2410", days: 500, quantity: "40" }] },
  { name: "Artéméther + Luméfantrine 20/120", genericName: "Artéméther, luméfantrine", form: "Comprimé", dosage: "20/120 mg", category: "ANTIPALU", unit: "BOITE", purchasePrice: "1800.00", salePrice: "3000.00", rx: true, type: "RX_MEDICINE", barcode: "6130000000042", minStock: "15", batches: [{ number: "ALU-2407", days: 300, quantity: "50" }] },
  { name: "Amlodipine 5 mg", genericName: "Amlodipine", form: "Comprimé", dosage: "5 mg", category: "CARDIO", unit: "BOITE", purchasePrice: "1200.00", salePrice: "2000.00", rx: true, type: "RX_MEDICINE", barcode: "6130000000059", minStock: "10", batches: [{ number: "AMLO-2405", days: 610, quantity: "25" }] },
  { name: "Vitamine C 500 mg", genericName: "Acide ascorbique", form: "Comprimé effervescent", dosage: "500 mg", category: "VITAMINES", unit: "TUBE", purchasePrice: "900.00", salePrice: "1500.00", barcode: "6130000000066", minStock: "10", batches: [{ number: "VITC-2402", days: 240, quantity: "35" }] },
  { name: "Sels de réhydratation orale", genericName: "SRO", form: "Poudre", dosage: "20,5 g", category: "MED-OTC", unit: "SACHET", purchasePrice: "100.00", salePrice: "200.00", barcode: "6130000000073", minStock: "50", batches: [{ number: "SRO-2404", days: 700, quantity: "200" }] },
  { name: "Sirop contre la toux enfant", genericName: "Carbocistéine", form: "Sirop", dosage: "2 %", category: "MED-OTC", unit: "FLACON", purchasePrice: "1100.00", salePrice: "1800.00", barcode: "6130000000080", minStock: "10", batches: [{ number: "TOUX-2408", days: 150, quantity: "4" }] },
  { name: "Pansements adhésifs assortis", genericName: "Pansements", form: "Boîte", dosage: "20 pièces", category: "PANSEMENTS", unit: "BOITE", purchasePrice: "500.00", salePrice: "900.00", type: "MEDICAL_SUPPLY", barcode: "6130000000097", minStock: "10", batches: [{ number: "PANS-2401", days: 1000, quantity: "45" }] },
  { name: "Gel hydroalcoolique 100 ml", genericName: "Solution hydroalcoolique", form: "Gel", dosage: "100 ml", category: "DISPO", unit: "FLACON", purchasePrice: "600.00", salePrice: "1000.00", type: "MEDICAL_SUPPLY", barcode: "6130000000103", minStock: "20", batches: [{ number: "GEL-2406", days: 540, quantity: "60" }] },
  { name: "Lait de toilette bébé 250 ml", genericName: "Lait de toilette", form: "Lait", dosage: "250 ml", category: "BEBE", unit: "FLACON", purchasePrice: "1800.00", salePrice: "2900.00", type: "BABY", barcode: "6130000000110", minStock: "5", batches: [{ number: "BEBE-2403", days: 460, quantity: "18" }] },
  { name: "Crème hydratante visage 50 ml", genericName: "Crème hydratante", form: "Crème", dosage: "50 ml", category: "COSMETO", unit: "TUBE", purchasePrice: "3500.00", salePrice: "5500.00", type: "COSMETIC", barcode: "6130000000127", minStock: "5", batches: [{ number: "COSM-2402", days: 390, quantity: "12" }] },
];

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

export async function seedDemoActivity(tenantId: string, adminEmail: string): Promise<boolean> {
  return asTenant(tenantId, async () => {
    if ((await prisma.product.count({ where: { tenantId } })) > 0) return false;

    const admin = await prisma.user.findFirstOrThrow({ where: { tenantId, email: adminEmail }, select: { id: true, email: true, fullName: true, branchId: true, warehouseId: true } });
    const register = await prisma.cashRegister.findFirstOrThrow({ where: { tenantId }, select: { id: true, warehouseId: true } });
    const entitlements = await loadEntitlements(tenantId, { fresh: true });
    const actor = {
      id: admin.id, email: admin.email, fullName: admin.fullName, tenantId, branchId: admin.branchId, branchIds: null, warehouseId: register.warehouseId,
      language: "fr", mustChangePassword: false, sessionId: randomUUID(), security: { roles: [], permissions: [], isTenantAdmin: true },
      features: entitlements.features, licenseAccess: "FULL", kind: "USER",
    } as unknown as RequestActor;
    const auditor: AuditActor = { id: admin.id, label: "Amorçage (démonstration)", tenantId, branchId: admin.branchId };

    const settings = new SettingsService();
    const stock = new StockService(settings);
    const sales = new SalesService(stock, settings);

    // Catalogue et fournisseur
    const [categories, units, exempt] = await Promise.all([
      prisma.productCategory.findMany({ where: { tenantId }, select: { id: true, code: true } }),
      prisma.unit.findMany({ where: { tenantId }, select: { id: true, code: true } }),
      prisma.taxRate.findFirst({ where: { tenantId, code: "EXO" }, select: { id: true } }),
    ]);
    const supplierId = await transaction(async (tx) => {
      const code = await nextDocumentNumber(tx, tenantId, "SUPPLIER");
      return (await tx.supplier.create({ data: { tenantId, code, name: "Grossiste Pharma Tchad", city: "N'Djamena", phone: "+235 22 00 00 00", paymentTermDays: 30 }, select: { id: true } })).id;
    });
    const productIds = new Map<string, string>();
    await transaction(async (tx) => {
      for (const p of CATALOGUE) {
        const code = await nextDocumentNumber(tx, tenantId, "PRODUCT");
        const row = await tx.product.create({
          data: {
            tenantId, code, name: p.name, genericName: p.genericName, form: p.form, dosage: p.dosage, barcode: p.barcode,
            categoryId: categories.find((c) => c.code === p.category)?.id ?? null, unitId: units.find((u) => u.code === p.unit)?.id ?? null, taxRateId: exempt?.id ?? null,
            productType: p.type ?? "OTC_MEDICINE", requiresPrescription: Boolean(p.rx), purchasePrice: p.purchasePrice, salePrice: p.salePrice,
            minStock: p.minStock, reorderPoint: p.minStock, requiresBatch: true, createdById: admin.id,
          },
          select: { id: true },
        });
        productIds.set(p.name, row.id);
      }
    });

    // Stock initial : lots libérés, certains proches de l'expiration pour les alertes.
    await stock.openingStock(
      actor,
      {
        notes: "Stock de démonstration",
        lines: CATALOGUE.flatMap((p) => p.batches.map((b) => ({ productId: productIds.get(p.name)!, warehouseId: register.warehouseId, batchNumber: b.number, expiresAt: inDays(b.days), quantity: b.quantity, unitCost: p.purchasePrice, supplierId }))),
      },
      auditor,
    );

    // Clients : une institution à crédit, une patiente fidèle.
    const [institution, patient] = await transaction(async (tx) => {
      const a = await tx.customer.create({ data: { tenantId, code: await nextDocumentNumber(tx, tenantId, "CUSTOMER"), name: "Centre de santé communautaire", customerType: "INSTITUTION", allowCredit: true, creditLimit: "500000.00", paymentTermDays: 30, phone: "+235 66 11 22 33", createdById: admin.id }, select: { id: true } });
      const b = await tx.customer.create({ data: { tenantId, code: await nextDocumentNumber(tx, tenantId, "CUSTOMER"), name: "Achta Abakar", customerType: "INDIVIDUAL", phone: "+235 99 44 55 66", allergies: "Pénicilline", discountPercent: "5", createdById: admin.id }, select: { id: true } });
      return [a.id, b.id];
    });

    // Une ordonnance ouverte, pour la délivrer depuis la caisse.
    await new PrescriptionsService().create(
      actor,
      { customerId: patient, doctorName: "Dr Mahamat Saleh", facility: "Hôpital général de référence nationale", prescribedAt: inDays(-1), validUntil: inDays(30), items: [{ productId: productIds.get("Artéméther + Luméfantrine 20/120")!, quantityPrescribed: "1", frequency: "4 comprimés matin et soir pendant 3 jours" }, { productId: productIds.get("Paracétamol 500 mg")!, quantityPrescribed: "2", frequency: "1 comprimé toutes les 6 heures si fièvre" }] },
      auditor,
    );

    // Une journée de caisse : quelques ventes, dont une à crédit, puis la clôture.
    const pos = new PosService();
    const session = await pos.open(actor, { registerId: register.id, openingFloat: "25000.00" }, auditor);
    const cash = await prisma.paymentMethod.findFirstOrThrow({ where: { tenantId, code: "ESPECES" }, select: { id: true } });
    const momo = await prisma.paymentMethod.findFirstOrThrow({ where: { tenantId, code: "MOBILE_MONEY" }, select: { id: true } });
    const line = (name: string, quantity: string) => ({ productId: productIds.get(name)!, quantity });
    const demoSales = [
      { items: [line("Paracétamol 500 mg", "2"), line("Sels de réhydratation orale", "5")], payments: [{ paymentMethodId: cash.id, amount: "2200.00" }], amountTendered: "5000.00" },
      { items: [line("Vitamine C 500 mg", "1"), line("Gel hydroalcoolique 100 ml", "2")], payments: [{ paymentMethodId: momo.id, amount: "3500.00", reference: "MM-DEMO-0001" }] },
      { customerId: patient, items: [line("Crème hydratante visage 50 ml", "1")], payments: [{ paymentMethodId: cash.id, amount: "5225.00" }] },
      { customerId: institution, items: [line("Pansements adhésifs assortis", "10"), line("Gel hydroalcoolique 100 ml", "10")], payments: [] },
      { items: [line("Ibuprofène 400 mg", "1"), line("Paracétamol 500 mg", "1")], payments: [{ paymentMethodId: cash.id, amount: "1800.00" }] },
    ];
    for (const sale of demoSales) {
      await sales.create(actor, { registerId: register.id, walkInName: null, notes: null, withInvoice: false, ...sale }, auditor);
    }
    const counted = await pos.session(actor, session.id);
    await pos.close(actor, session.id, { countedCash: counted.totals.expectedCash, closingNotes: "Clôture de démonstration" }, auditor);

    // La passe de nuit, une fois : les lots proches de l'expiration et les stocks faibles sonnent déjà.
    const notifications = new NotificationsService(new MailService(), new SmsService(), settings);
    await new ExpiryService(stock, settings, notifications).runPass(tenantId, auditor);
    return true;
  });
}
