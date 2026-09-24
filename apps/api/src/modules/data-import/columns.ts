import type { ImportType } from "@technova/shared";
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
  { key: "name", header: "Nom", required: true, example: "Doliprane 500 mg comprimé", hint: "Obligatoire, 2 à 200 caractères.", width: 36 },
  { key: "genericName", header: "DCI", aliases: ["Nom générique", "Nom générique / DCI"], example: "Paracétamol", width: 22 },
  { key: "activeIngredient", header: "Principe actif", example: "Paracétamol", width: 22 },
  { key: "internalCode", header: "Référence interne", aliases: ["Code interne"], example: "INT-0001", hint: "Unique parmi les produits vivants.", width: 16 },
  { key: "barcode", header: "Code-barres", example: "3400935955838", hint: "Unique parmi les produits vivants ; 3 à 64 caractères.", width: 18 },
  { key: "alternateBarcodes", header: "Codes-barres secondaires", example: "3400935955845|3400935955852", hint: "Plusieurs codes séparés par | ou par une virgule.", width: 26 },
  { key: "categoryCode", header: "Code catégorie", example: "ANTALG", hint: "Code d'une catégorie existante.", width: 16 },
  { key: "subcategoryCode", header: "Code sous-catégorie", example: "", hint: "Code d'une sous-catégorie de la catégorie choisie.", width: 18 },
  { key: "brandCode", header: "Code marque", example: "DOLI", hint: "Code d'une marque existante.", width: 16 },
  { key: "manufacturerCode", header: "Code fabricant", example: "SANOFI", hint: "Code d'un fabricant existant.", width: 16 },
  { key: "unitCode", header: "Code unité", example: "BTE", hint: "Code d'une unité existante.", width: 14 },
  { key: "taxRateCode", header: "Code taxe", example: "EXO", hint: "Code d'un taux de taxe existant.", width: 14 },
  { key: "productType", header: "Type", example: "OTC_MEDICINE", hint: "RX_MEDICINE (sur ordonnance), OTC_MEDICINE, MEDICAL_SUPPLY, COSMETIC, BABY ou OTHER. Vide : OTC_MEDICINE.", width: 16 },
  { key: "requiresPrescription", header: "Ordonnance obligatoire", example: "Non", hint: `${YES_NO}. Toujours Oui pour RX_MEDICINE.`, width: 14 },
  { key: "form", header: "Forme", example: "Comprimé", width: 14 },
  { key: "dosage", header: "Dosage", example: "500 mg", width: 12 },
  { key: "packaging", header: "Conditionnement", example: "Boîte de 16", width: 18 },
  { key: "packSize", header: "Unités par conditionnement", aliases: ["Taille du conditionnement"], example: "16", hint: "Nombre positif, 3 décimales au plus. Vide : 1.", width: 14 },
  { key: "purchasePrice", header: "Prix d'achat", example: "650.00", hint: "Nombre positif ou nul, 2 décimales au plus.", width: 14 },
  { key: "salePrice", header: "Prix de vente", example: "1000.00", hint: "Nombre positif ou nul, 2 décimales au plus.", width: 14 },
  { key: "maxDiscountPercent", header: "Remise max. (%)", example: "5", hint: "0 à 100.", width: 12 },
  { key: "minStock", header: "Stock minimal", example: "20", width: 12 },
  { key: "maxStock", header: "Stock maximal", example: "200", width: 12 },
  { key: "reorderPoint", header: "Seuil de réapprovisionnement", example: "40", width: 16 },
  { key: "registrationNumber", header: "N° d'AMM", aliases: ["N° d'enregistrement"], example: "AMM-2024-0143", width: 20 },
  { key: "storageCondition", header: "Conservation", example: "AMBIENT", hint: "AMBIENT, COOL, REFRIGERATED, FROZEN ou CONTROLLED. Vide : AMBIENT.", width: 16 },
  { key: "storageTempMin", header: "Température minimale (°C)", example: "15", hint: "Une décimale au plus.", width: 14 },
  { key: "storageTempMax", header: "Température maximale (°C)", example: "25", hint: "Une décimale au plus, supérieure ou égale à la minimale.", width: 14 },
  { key: "requiresBatch", header: "Suivi par lot", example: "Oui", hint: `${YES_NO}. Vide : Oui.`, width: 12 },
  { key: "isControlled", header: "Produit contrôlé", example: "Non", hint: `${YES_NO}. Vide : Non.`, width: 14 },
  { key: "description", header: "Description", example: "Antalgique et antipyrétique.", width: 32 },
  { key: "status", header: "Statut", example: "ACTIVE", hint: "ACTIVE ou INACTIVE. Vide : ACTIVE.", width: 12 },
];

const CUSTOMER_COLUMNS: ColumnDef[] = [
  { key: "code", header: "Code client", example: "", hint: "Laisser vide à la création : le code CLI-… est généré. Le renseigner pour mettre à jour une fiche existante.", width: 20 },
  { key: "name", header: "Nom", required: true, example: "Amina Hassan", hint: "Obligatoire, 2 à 160 caractères.", width: 30 },
  { key: "customerType", header: "Type", example: "INDIVIDUAL", hint: "INDIVIDUAL (particulier), CORPORATE (entreprise) ou INSTITUTION. Vide : INDIVIDUAL.", width: 16 },
  { key: "contactName", header: "Contact", example: "", width: 20 },
  { key: "phone", header: "Téléphone", example: "+235 66 00 00 01", hint: "Chiffres, espaces, +, parenthèses et tirets.", width: 18 },
  { key: "email", header: "Courriel", example: "amina@exemple.td", width: 26 },
  { key: "address", header: "Adresse", example: "Quartier Moursal", width: 30 },
  { key: "city", header: "Ville", example: "N'Djamena", width: 16 },
  { key: "birthDate", header: "Date de naissance", example: "1985-04-12", hint: "Date AAAA-MM-JJ.", width: 16 },
  { key: "gender", header: "Sexe", example: "F", hint: "M ou F.", width: 8 },
  { key: "insuranceNumber", header: "N° d'assuré", example: "", width: 16 },
  { key: "taxNumber", header: "NIF", example: "", width: 16 },
  { key: "allowCredit", header: "Vente à crédit", example: "Non", hint: `${YES_NO}. Vide : Non.`, width: 14 },
  { key: "creditLimit", header: "Limite de crédit", example: "0", hint: "Nombre positif ou nul. Vide : 0.", width: 16 },
  { key: "paymentTermDays", header: "Échéance (jours)", example: "0", hint: "Entier de 0 à 365. Vide : 0.", width: 14 },
  { key: "discountPercent", header: "Remise (%)", example: "0", hint: "0 à 100. Vide : 0.", width: 12 },
  { key: "notes", header: "Notes", example: "", width: 28 },
  { key: "status", header: "Statut", example: "ACTIVE", hint: "ACTIVE, INACTIVE ou BLOCKED. Vide : ACTIVE.", width: 12 },
];

const SUPPLIER_COLUMNS: ColumnDef[] = [
  { key: "code", header: "Code fournisseur", example: "", hint: "Laisser vide à la création : le code FRN-… est généré. Le renseigner pour mettre à jour une fiche existante.", width: 20 },
  { key: "name", header: "Nom", required: true, example: "Grossiste Pharma Centre", hint: "Obligatoire, 2 à 160 caractères.", width: 30 },
  { key: "legalName", header: "Raison sociale", example: "GPC SARL", width: 28 },
  { key: "country", header: "Pays", example: "Tchad", width: 14 },
  { key: "city", header: "Ville", example: "N'Djamena", width: 16 },
  { key: "address", header: "Adresse", example: "Avenue Mobutu", width: 30 },
  { key: "contactName", header: "Contact", example: "Youssouf Adam", width: 20 },
  { key: "phone", header: "Téléphone", example: "+235 22 00 00 00", width: 18 },
  { key: "email", header: "Courriel", example: "commandes@gpc.td", width: 26 },
  { key: "website", header: "Site web", example: "", width: 24 },
  { key: "taxNumber", header: "NIF", example: "NIF-0123", width: 16 },
  { key: "registrationNumber", header: "Registre du commerce", example: "RCCM-2019-B-113", width: 20 },
  { key: "paymentTermDays", header: "Échéance (jours)", example: "30", hint: "Entier de 0 à 365. Vide : 30.", width: 14 },
  { key: "currency", header: "Devise", example: "XAF", hint: "Code de devise pris en charge. Vide : XAF.", width: 10 },
  { key: "bankName", header: "Banque", example: "", width: 20 },
  { key: "bankAccount", header: "Compte bancaire", example: "", width: 20 },
  { key: "bankIban", header: "IBAN", example: "", width: 28 },
  { key: "bankSwift", header: "SWIFT", example: "", width: 14 },
  { key: "contractReference", header: "Référence du contrat", example: "", width: 18 },
  { key: "contractStart", header: "Début du contrat", example: "", hint: "Date AAAA-MM-JJ.", width: 16 },
  { key: "contractEnd", header: "Fin du contrat", example: "", hint: "Date AAAA-MM-JJ, postérieure au début.", width: 16 },
  { key: "rating", header: "Évaluation", example: "4", hint: "Entier de 1 à 5.", width: 12 },
  { key: "notes", header: "Notes", example: "", width: 28 },
  { key: "status", header: "Statut", example: "ACTIVE", hint: "ACTIVE, INACTIVE ou BLOCKED. Vide : ACTIVE.", width: 12 },
];

const PRICE_COLUMNS: ColumnDef[] = [
  { key: "productCode", header: "Code produit", required: true, example: "PRD-2026-000001", hint: "Obligatoire : code, référence interne ou code-barres d'un produit existant.", width: 24 },
  { key: "salePrice", header: "Prix de vente", example: "1000.00", hint: "Met à jour le prix de vente du produit. Laisser vide pour ne pas y toucher.", width: 14 },
  { key: "purchasePrice", header: "Prix d'achat", example: "650.00", hint: "Met à jour le prix d'achat du produit. Laisser vide pour ne pas y toucher.", width: 14 },
];

const OPENING_STOCK_COLUMNS: ColumnDef[] = [
  { key: "productCode", header: "Code produit", required: true, example: "PRD-2026-000001", hint: "Obligatoire : code, référence interne ou code-barres d'un produit existant.", width: 24 },
  { key: "warehouseCode", header: "Code entrepôt", required: true, example: "AG01-DEP", hint: "Obligatoire : code d'un entrepôt actif.", width: 18 },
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
