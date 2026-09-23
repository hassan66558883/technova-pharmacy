import type { ImportType } from "@medpharma/shared";
import { normalizeHeader } from "./parse.js";

/**
 * Le dictionnaire des colonnes : ce qu'un modèle propose et ce qu'une analyse
 * sait reconnaître.
 *
 * Chaque colonne porte son en-tête française (celle du modèle), ses variantes
 * acceptées, et la clé technique qui sert de nom de champ dans les erreurs. Le
 * rapprochement se fait sur la forme normalisée : la casse, les accents et la
 * ponctuation n'ont pas à être respectés par qui remplit le fichier.
 */

export interface ColumnDef {
  /** Nom du champ dans l'objet validé — aussi le `field` d'une erreur. */
  key: string;
  /** En-tête française du modèle. */
  header: string;
  /** Autres écritures acceptées (la clé technique l'est toujours). */
  aliases?: string[];
  required?: boolean;
  /** Valeur de la ligne d'exemple du modèle. */
  example?: string;
  /** Ce que la feuille « Instructions » dit de cette colonne. */
  hint?: string;
  width?: number;
}

const YES_NO = "Oui ou Non";

const PRODUCT_COLUMNS: ColumnDef[] = [
  { key: "name", header: "Nom", required: true, example: "Paracétamol 500 mg comprimé", hint: "Obligatoire, 2 à 200 caractères.", width: 36 },
  { key: "nameAr", header: "Nom (arabe)", example: "باراسيتامول ٥٠٠ ملغ", width: 24 },
  { key: "genericName", header: "Nom générique / DCI", aliases: ["DCI"], example: "Paracétamol", width: 26 },
  { key: "sku", header: "SKU", example: "PARA-500-CP", hint: "Unique parmi les produits vivants.", width: 16 },
  { key: "internalCode", header: "Code interne", example: "INT-0001", width: 16 },
  { key: "barcode", header: "Code-barres", example: "3401579876543", hint: "Unique parmi les produits vivants ; 3 à 64 caractères.", width: 18 },
  { key: "alternateBarcodes", header: "Codes-barres secondaires", example: "3401579876550|3401579876567", hint: "Plusieurs codes séparés par | ou par une virgule.", width: 26 },
  { key: "categoryCode", header: "Code catégorie", example: "ANTALG", hint: "Code d'une catégorie existante.", width: 16 },
  { key: "brandCode", header: "Code marque", example: "DOLI", hint: "Code d'une marque existante.", width: 16 },
  { key: "manufacturerCode", header: "Code fabricant", example: "SANOFI", hint: "Code d'un fabricant existant.", width: 16 },
  { key: "unitCode", header: "Code unité", example: "BTE", hint: "Code d'une unité existante.", width: 14 },
  { key: "taxRateCode", header: "Code taxe", example: "TVA18", hint: "Code d'un taux de taxe existant.", width: 14 },
  { key: "productType", header: "Type", example: "MEDICINE", hint: "MEDICINE, CONSUMABLE, DEVICE, EQUIPMENT, REAGENT, COSMETIC ou OTHER. Vide : MEDICINE.", width: 14 },
  { key: "form", header: "Forme", example: "Comprimé", width: 14 },
  { key: "dosage", header: "Dosage", example: "500 mg", width: 12 },
  { key: "packaging", header: "Conditionnement", example: "Boîte de 20", width: 18 },
  { key: "packSize", header: "Taille du conditionnement", example: "20", hint: "Nombre positif, 3 décimales au plus. Vide : 1.", width: 14 },
  { key: "purchasePrice", header: "Prix d'achat", example: "1200.00", hint: "Nombre positif ou nul, 2 décimales au plus.", width: 14 },
  { key: "salePrice", header: "Prix de vente", example: "1800.00", hint: "Nombre positif ou nul, 2 décimales au plus.", width: 14 },
  { key: "discountPercent", header: "Remise (%)", example: "0", hint: "0 à 100.", width: 12 },
  { key: "minStock", header: "Stock minimal", example: "50", width: 12 },
  { key: "maxStock", header: "Stock maximal", example: "500", width: 12 },
  { key: "reorderPoint", header: "Seuil de réapprovisionnement", example: "100", width: 16 },
  { key: "countryOfOrigin", header: "Pays d'origine", example: "France", width: 16 },
  { key: "registrationNumber", header: "N° d'enregistrement", example: "AMM-2024-0143", width: 20 },
  { key: "regulatoryStatus", header: "Statut réglementaire", example: "REGISTERED", hint: "REGISTERED, PENDING, NOT_REQUIRED, SUSPENDED ou EXPIRED. Vide : NOT_REQUIRED.", width: 20 },
  { key: "storageCondition", header: "Conservation", example: "AMBIENT", hint: "AMBIENT, COOL, REFRIGERATED, FROZEN ou CONTROLLED. Vide : AMBIENT.", width: 16 },
  { key: "storageTempMin", header: "Température minimale (°C)", example: "15", hint: "Une décimale au plus.", width: 14 },
  { key: "storageTempMax", header: "Température maximale (°C)", example: "25", hint: "Une décimale au plus, supérieure ou égale à la minimale.", width: 14 },
  { key: "requiresBatch", header: "Suivi par lot", example: "Oui", hint: `${YES_NO}. Vide : Oui.`, width: 12 },
  { key: "requiresSerial", header: "Suivi par série", example: "Non", hint: `${YES_NO}. Vide : Non.`, width: 12 },
  { key: "isControlled", header: "Produit contrôlé", example: "Non", hint: `${YES_NO}. Vide : Non.`, width: 14 },
  { key: "description", header: "Description", example: "Antalgique et antipyrétique.", width: 32 },
  { key: "status", header: "Statut", example: "ACTIVE", hint: "ACTIVE ou INACTIVE. Vide : ACTIVE.", width: 12 },
];

const CUSTOMER_COLUMNS: ColumnDef[] = [
  { key: "code", header: "Code client", example: "", hint: "Laisser vide à la création : le code MED-CLI-… est généré. Le renseigner pour mettre à jour une fiche existante.", width: 20 },
  { key: "name", header: "Nom", required: true, example: "Pharmacie du Centre", hint: "Obligatoire, 2 à 160 caractères.", width: 30 },
  { key: "legalName", header: "Raison sociale", example: "SARL Pharmacie du Centre", width: 28 },
  { key: "customerType", header: "Type", example: "PHARMACY", hint: "PHARMACY, HOSPITAL, CLINIC, MEDICAL_CENTER, NGO, GOVERNMENT, WHOLESALER, DISTRIBUTOR, INSTITUTION ou OTHER. Vide : PHARMACY.", width: 16 },
  { key: "contactName", header: "Contact", example: "Amina Hassan", width: 20 },
  { key: "phone", header: "Téléphone", example: "+235 66 00 00 01", hint: "Chiffres, espaces, +, parenthèses et tirets.", width: 18 },
  { key: "email", header: "Courriel", example: "contact@pharmacentre.td", width: 26 },
  { key: "address", header: "Adresse", example: "Avenue Charles de Gaulle", width: 30 },
  { key: "city", header: "Ville", example: "N'Djamena", width: 16 },
  { key: "country", header: "Pays", example: "Tchad", width: 14 },
  { key: "taxNumber", header: "NIF", example: "NIF-0099", width: 16 },
  { key: "registrationNumber", header: "RCCM", example: "RCCM-2019-B-113", width: 18 },
  { key: "licenseNumber", header: "Autorisation", example: "AUT-PH-0042", width: 16 },
  { key: "licenseExpiresAt", header: "Expiration autorisation", example: "2027-12-31", hint: "Date AAAA-MM-JJ.", width: 18 },
  { key: "creditLimit", header: "Limite de crédit", example: "500000.00", hint: "Nombre positif ou nul. Vide : 0.", width: 16 },
  { key: "paymentTermDays", header: "Échéance (jours)", example: "30", hint: "Entier de 0 à 365. Vide : 0.", width: 14 },
  { key: "discountPercent", header: "Remise (%)", example: "2.50", hint: "0 à 100. Vide : 0.", width: 12 },
  { key: "currency", header: "Devise", example: "XAF", hint: "Code de devise pris en charge. Vide : XAF.", width: 10 },
  { key: "allowCredit", header: "Vente à crédit", example: "Oui", hint: `${YES_NO}. Vide : Non.`, width: 14 },
  { key: "notes", header: "Notes", example: "Livraison le matin.", width: 28 },
  { key: "status", header: "Statut", example: "ACTIVE", hint: "ACTIVE, INACTIVE ou BLOCKED. Vide : ACTIVE.", width: 12 },
];

const SUPPLIER_COLUMNS: ColumnDef[] = [
  { key: "code", header: "Code fournisseur", example: "", hint: "Laisser vide à la création : le code MED-FRN-… est généré. Le renseigner pour mettre à jour une fiche existante.", width: 20 },
  { key: "name", header: "Nom", required: true, example: "Laboratoires Atlas", hint: "Obligatoire, 2 à 160 caractères.", width: 30 },
  { key: "legalName", header: "Raison sociale", example: "Atlas Pharma SA", width: 28 },
  { key: "country", header: "Pays", example: "Maroc", width: 14 },
  { key: "city", header: "Ville", example: "Casablanca", width: 16 },
  { key: "address", header: "Adresse", example: "Zone industrielle Ain Sebaa", width: 30 },
  { key: "contactName", header: "Contact", example: "Youssef Bennani", width: 20 },
  { key: "phone", header: "Téléphone", example: "+212 522 00 00 00", width: 18 },
  { key: "email", header: "Courriel", example: "export@atlas-pharma.ma", width: 26 },
  { key: "website", header: "Site web", example: "https://atlas-pharma.ma", width: 24 },
  { key: "taxNumber", header: "NIF", example: "MA-114455", width: 16 },
  { key: "registrationNumber", header: "Registre du commerce", example: "RC-98213", width: 20 },
  { key: "paymentTermDays", header: "Échéance (jours)", example: "45", hint: "Entier de 0 à 365. Vide : 30.", width: 14 },
  { key: "currency", header: "Devise", example: "EUR", hint: "Code de devise pris en charge. Vide : XAF.", width: 10 },
  { key: "bankName", header: "Banque", example: "Attijariwafa Bank", width: 20 },
  { key: "bankAccount", header: "Compte bancaire", example: "007780001234567890", width: 20 },
  { key: "bankIban", header: "IBAN", example: "MA64011519000001205000534921", width: 28 },
  { key: "bankSwift", header: "SWIFT", example: "BCMAMAMC", width: 14 },
  { key: "contractReference", header: "Référence du contrat", example: "CTR-2025-07", width: 18 },
  { key: "contractStart", header: "Début du contrat", example: "2025-01-01", hint: "Date AAAA-MM-JJ.", width: 16 },
  { key: "contractEnd", header: "Fin du contrat", example: "2027-12-31", hint: "Date AAAA-MM-JJ, postérieure au début.", width: 16 },
  { key: "rating", header: "Évaluation", example: "4", hint: "Entier de 1 à 5.", width: 12 },
  { key: "notes", header: "Notes", example: "Délai de livraison 6 semaines.", width: 28 },
  { key: "status", header: "Statut", example: "ACTIVE", hint: "ACTIVE, INACTIVE ou BLOCKED. Vide : ACTIVE.", width: 12 },
];

const PRICE_COLUMNS: ColumnDef[] = [
  { key: "productCode", header: "Code produit", required: true, example: "MED-PRD-2026-000001", hint: "Obligatoire : code, SKU ou code-barres d'un produit existant.", width: 24 },
  { key: "salePrice", header: "Prix de vente", example: "1800.00", hint: "Met à jour le prix de vente du produit. Laisser vide pour ne pas y toucher.", width: 14 },
  { key: "purchasePrice", header: "Prix d'achat", example: "1200.00", hint: "Met à jour le prix d'achat du produit. Laisser vide pour ne pas y toucher.", width: 14 },
  { key: "priceListCode", header: "Code liste de prix", example: "", hint: "Renseigné : la ligne va dans cette liste de prix au lieu du prix du produit.", width: 18 },
  { key: "minQuantity", header: "Quantité minimale", example: "0", hint: "Palier de la liste de prix. Vide : 0.", width: 16 },
];

const OPENING_STOCK_COLUMNS: ColumnDef[] = [
  { key: "productCode", header: "Code produit", required: true, example: "MED-PRD-2026-000001", hint: "Obligatoire : code, SKU ou code-barres d'un produit existant.", width: 24 },
  { key: "warehouseCode", header: "Code entrepôt", required: true, example: "PRINCIPAL", hint: "Obligatoire : code d'un entrepôt actif.", width: 18 },
  { key: "batchNumber", header: "Numéro de lot", required: true, example: "LOT-2026-001", hint: "Obligatoire, unique par produit.", width: 18 },
  { key: "expiresAt", header: "Date d'expiration", required: true, example: "2027-06-30", hint: "Obligatoire, date AAAA-MM-JJ, postérieure à aujourd'hui.", width: 16 },
  { key: "manufacturedAt", header: "Date de fabrication", example: "2025-06-30", hint: "Date AAAA-MM-JJ.", width: 18 },
  { key: "supplierCode", header: "Code fournisseur", example: "", hint: "Code d'un fournisseur existant.", width: 18 },
  { key: "quantity", header: "Quantité", required: true, example: "250", hint: "Obligatoire, nombre positif, 3 décimales au plus.", width: 12 },
  { key: "unitCost", header: "Coût unitaire", required: true, example: "1200.00", hint: "Obligatoire, nombre positif ou nul, 2 décimales au plus.", width: 14 },
];

export const IMPORT_COLUMNS: Record<ImportType, ColumnDef[]> = {
  products: PRODUCT_COLUMNS,
  customers: CUSTOMER_COLUMNS,
  suppliers: SUPPLIER_COLUMNS,
  prices: PRICE_COLUMNS,
  "opening-stock": OPENING_STOCK_COLUMNS,
};

/** Le nom de la feuille de données du modèle, et celui du fichier proposé. */
export const IMPORT_LABELS: Record<ImportType, string> = {
  products: "Produits",
  customers: "Clients",
  suppliers: "Fournisseurs",
  prices: "Prix",
  "opening-stock": "Stock initial",
};

/**
 * Rapproche les en-têtes lues des colonnes connues. Une en-tête inconnue est
 * simplement ignorée : un fichier exporté d'ailleurs porte souvent des colonnes
 * qui ne nous concernent pas, et ce n'est pas une erreur.
 */
export function mapHeaders(type: ImportType, headers: string[]): { indexByKey: Map<string, number>; recognized: string[] } {
  const lookup = new Map<string, string>();
  for (const column of IMPORT_COLUMNS[type]) {
    lookup.set(normalizeHeader(column.header), column.key);
    lookup.set(normalizeHeader(column.key), column.key);
    for (const alias of column.aliases ?? []) lookup.set(normalizeHeader(alias), column.key);
  }
  const indexByKey = new Map<string, number>();
  const recognized: string[] = [];
  headers.forEach((header, index) => {
    const key = lookup.get(normalizeHeader(header));
    if (key && !indexByKey.has(key)) {
      indexByKey.set(key, index);
      recognized.push(header);
    }
  });
  return { indexByKey, recognized };
}
