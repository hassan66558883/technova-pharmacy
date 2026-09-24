import { owner as prisma } from "../fixtures/company.js";
import { nextDocumentNumber } from "../../src/core/numbering.js";

/**
 * Fixture stock : deux produits lotés, un produit sans stock avec seuil, trois
 * entrepôts (A, B, et C qui tolère le négatif), un emplacement dans A, un
 * fournisseur. Écrite directement en base — les tests du stock ne dépendent
 * pas des API du catalogue ni des entrepôts.
 *
 * Les codes fournisseur et produit sortent de `nextDocumentNumber` : la
 * séquence documentaire avance comme elle le ferait via l'API, et un produit
 * créé ensuite par le catalogue ou une importation ne retombe pas sur un code
 * déjà pris. Les trois entrepôts s'ajoutent, dans l'agence principale, au dépôt
 * provisionné avec elle (qui reste l'entrepôt principal).
 */

export interface StockFixture {
  supplierId: string;
  unitId: string;
  categoryId: string;
  /** Loté, coût 100.00, min 10, réapprovisionnement 20. */
  productA: { id: string; code: string };
  /** Loté, coût 50.00, min 10, réapprovisionnement 20. */
  productB: { id: string; code: string };
  /** Jamais approvisionné, min 50 : rupture attendue. */
  productC: { id: string; code: string };
  warehouseA: { id: string; code: string };
  warehouseB: { id: string; code: string };
  /** allow_negative_stock = true. */
  warehouseC: { id: string; code: string };
  locationA1: { id: string; code: string };
}

export async function seedStockFixture(tenantId: string, branchId: string): Promise<StockFixture> {
  const supplierCode = await nextDocumentNumber(prisma, tenantId, "SUPPLIER");
  const supplier = await prisma.supplier.create({ data: { tenantId, code: supplierCode, name: "Fournisseur Test" } });
  const unit = await prisma.unit.create({ data: { tenantId, code: "BTE", name: "Boîte", symbol: "bte" } });
  const category = await prisma.productCategory.create({ data: { tenantId, code: "ANTIB", name: "Antibiotiques" } });

  const product = async (name: string, purchasePrice: string, minStock: string, reorderPoint: string) =>
    prisma.product.create({
      data: { tenantId, code: await nextDocumentNumber(prisma, tenantId, "PRODUCT"), name, unitId: unit.id, categoryId: category.id, purchasePrice, salePrice: "0.00", minStock, reorderPoint, requiresBatch: true },
      select: { id: true, code: true },
    });
  const productA = await product("Amoxicilline 500 mg", "100.00", "10", "20");
  const productB = await product("Paracétamol 1 g", "50.00", "10", "20");
  const productC = await product("Gants nitrile M", "10.00", "50", "0");

  const warehouse = (code: string, name: string, allowNegativeStock = false) =>
    prisma.warehouse.create({ data: { tenantId, branchId, code, name, allowNegativeStock, isMain: false }, select: { id: true, code: true } });
  const warehouseA = await warehouse("WH-A", "Entrepôt central");
  const warehouseB = await warehouse("WH-B", "Dépôt secondaire");
  const warehouseC = await warehouse("WH-C", "Dépôt tolérant", true);
  const locationA1 = await prisma.warehouseLocation.create({ data: { tenantId, warehouseId: warehouseA.id, code: "A-01-01", aisle: "A", rack: "01", shelf: "01" }, select: { id: true, code: true } });

  return { supplierId: supplier.id, unitId: unit.id, categoryId: category.id, productA, productB, productC, warehouseA, warehouseB, warehouseC, locationA1 };
}

/** AAAA-MM-JJ à `days` jours d'aujourd'hui (UTC). */
export function dateIn(days: number): string {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + days)).toISOString().slice(0, 10);
}

/** Un lot déjà en stock, créé sans passer par l'API — pour tester les règles de sélection. */
export async function seedBatchWithStock(input: {
  tenantId: string;
  productId: string;
  warehouseId: string;
  batchNumber: string;
  expiresAt: string;
  quantity: string;
  status?: string;
  unitCost?: string;
  receivedAt?: Date;
}): Promise<string> {
  const status = input.status ?? "RELEASED";
  const batch = await prisma.inventoryBatch.create({
    data: {
      tenantId: input.tenantId,
      productId: input.productId,
      batchNumber: input.batchNumber,
      expiresAt: new Date(`${input.expiresAt}T00:00:00.000Z`),
      receivedAt: input.receivedAt ?? new Date(),
      receivedQuantity: input.quantity,
      unitCost: input.unitCost ?? "100.00",
      status,
      releasedAt: status === "RELEASED" ? new Date() : null,
      statusReason: ["BLOCKED", "RECALLED", "DESTROYED"].includes(status) ? "fixture" : null,
    },
    select: { id: true },
  });
  await prisma.stockLevel.create({ data: { tenantId: input.tenantId, warehouseId: input.warehouseId, productId: input.productId, batchId: batch.id, quantityOnHand: input.quantity } });
  return batch.id;
}
