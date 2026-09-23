#!/usr/bin/env node
/**
 * Données de démonstration — Afrique Pharma ERP.
 *
 * Remplit la base de développement d'un jeu de données réaliste (fournisseurs,
 * catalogue, clients, achats, réceptions, ventes, livraisons, factures,
 * encaissements, retour, dettes et dépenses) en passant **uniquement par
 * l'API HTTP**. Aucun accès Prisma, aucun SQL : la règle du dépôt est
 * qu'aucune quantité ne bouge sans transaction de stock et qu'aucun document
 * n'existe sans sa ligne d'audit — seule l'API le garantit.
 *
 * Prérequis : le serveur de développement tourne (`npm run dev -w @medpharma/api`)
 * et la base a été amorcée (`npm run db:seed -w @medpharma/api`).
 *
 * Idempotent : le fournisseur porteur du marqueur PHARMA-DISTRIB-DEMO sert de
 * témoin. S'il existe déjà, le script s'arrête sans rien dupliquer.
 *
 * Variables d'environnement facultatives :
 *   MEDPHARMAT_API_URL   racine du serveur (défaut http://localhost:4200)
 *   SEED_DEMO_PASSWORD  mot de passe des comptes de démonstration
 *   SEED_ADMIN_PASSWORD idem, retombée (défaut Admin@12345)
 */

// ---------------------------------------------------------------------------
// Configuration et utilitaires
// ---------------------------------------------------------------------------

const RACINE = (process.env.MEDPHARMAT_API_URL ?? "http://localhost:4200").replace(/\/+$/, "");
const BASE = `${RACINE}/api/v1`;
const MOT_DE_PASSE = process.env.SEED_DEMO_PASSWORD ?? process.env.SEED_ADMIN_PASSWORD ?? "Admin@12345";

/** Marqueur du jeu de démonstration, porté par la raison sociale du premier fournisseur. */
const MARQUEUR = "PHARMA-DISTRIB-DEMO";

/** Comptes d'amorçage utilisés ; le script choisit lui-même celui qui porte la permission voulue. */
const COMPTES = [
  "commercial@medpharma.local",
  "commercial.resp@medpharma.local",
  "achats@medpharma.local",
  "magasinier@medpharma.local",
  "entrepot@medpharma.local",
  "logistique@medpharma.local",
  "chauffeur@medpharma.local",
  "comptable@medpharma.local",
  "finance@medpharma.local",
  "direction@medpharma.local",
  "admin@medpharma.local",
];

/** Générateur déterministe : la courbe doit varier, mais deux exécutions doivent coïncider. */
function mulberry32(graine) {
  let a = graine >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const alea = mulberry32(20260917);
/** Entier dans [min, max]. */
const entre = (min, max) => min + Math.floor(alea() * (max - min + 1));
/** Un élément au hasard. */
const parmi = (liste) => liste[Math.floor(alea() * liste.length)];

/** AAAA-MM-JJ du jour décalé de `jours`, en UTC comme une colonne `date`. */
function jour(jours = 0) {
  const maintenant = new Date();
  return new Date(Date.UTC(maintenant.getUTCFullYear(), maintenant.getUTCMonth(), maintenant.getUTCDate() + jours))
    .toISOString()
    .slice(0, 10);
}

/** Montant en chaîne décimale à deux décimales — jamais de flottant sur le fil. */
const fcfa = (valeur) => Number(valeur).toFixed(2);
/** Quantité en chaîne décimale. */
const qte = (valeur) => String(valeur);

let etapeCourante = 0;
function etape(titre) {
  etapeCourante += 1;
  console.log(`\n── ${String(etapeCourante).padStart(2, "0")}. ${titre}`);
}
function info(message) {
  console.log(`   ${message}`);
}

/** Erreur HTTP porteuse du corps de la réponse, pour un diagnostic immédiat. */
class ErreurApi extends Error {
  constructor(methode, chemin, statut, corps) {
    super(`${methode} ${chemin} → HTTP ${statut}`);
    this.name = "ErreurApi";
    this.statut = statut;
    this.corps = corps;
  }
}

// ---------------------------------------------------------------------------
// Client HTTP
// ---------------------------------------------------------------------------

/** Sessions ouvertes : courriel → { jeton, permissions, utilisateur }. */
const sessions = new Map();

async function appel(session, methode, chemin, corps) {
  const entetes = { Accept: "application/json" };
  if (session) entetes.Authorization = `Bearer ${session.jeton}`;
  if (corps !== undefined) entetes["Content-Type"] = "application/json";
  const reponse = await fetch(`${BASE}${chemin}`, {
    method: methode,
    headers: entetes,
    body: corps === undefined ? undefined : JSON.stringify(corps),
  });
  const texte = await reponse.text();
  let charge;
  try {
    charge = texte ? JSON.parse(texte) : null;
  } catch {
    charge = texte;
  }
  if (!reponse.ok) throw new ErreurApi(methode, chemin, reponse.status, charge);
  return charge?.data ?? charge;
}

const get = (session, chemin) => appel(session, "GET", chemin);
const post = (session, chemin, corps) => appel(session, "POST", chemin, corps);

/** Liste complète d'une ressource paginée ou non. */
async function liste(session, chemin) {
  const separateur = chemin.includes("?") ? "&" : "?";
  const donnees = await get(session, `${chemin}${separateur}pageSize=200`);
  return Array.isArray(donnees) ? donnees : [];
}

async function connexion(courriel) {
  const donnees = await appel(null, "POST", "/auth/login", { email: courriel, password: MOT_DE_PASSE });
  const session = { courriel, jeton: donnees.accessToken, permissions: donnees.user.permissions ?? [], utilisateur: donnees.user };
  sessions.set(courriel, session);
  return session;
}

/**
 * La session qui porte la permission demandée. Les comptes métier passent
 * avant l'administrateur, et `sauf` écarte l'auteur d'un document quand la
 * règle interdit de s'auto-approuver (`errors.selfApproval`).
 */
function acteur(permission, sauf = null) {
  const requises = Array.isArray(permission) ? permission : [permission];
  const candidats = [...sessions.values()].filter(
    (s) => s.courriel !== sauf?.courriel && (s.permissions.includes("*") || requises.every((p) => s.permissions.includes(p))),
  );
  const metier = candidats.filter((s) => !s.permissions.includes("*"));
  const choisi = metier[0] ?? candidats[0];
  if (!choisi) throw new Error(`Aucun compte de démonstration ne porte la (les) permission(s) « ${requises.join(" + ")} »`);
  return choisi;
}

// ---------------------------------------------------------------------------
// Le jeu de données
// ---------------------------------------------------------------------------

const FOURNISSEURS = [
  {
    name: "Pharma Distrib Tchad",
    legalName: `${MARQUEUR} SARL`,
    country: "Tchad",
    city: "N'Djamena",
    address: "Zone industrielle de Farcha, BP 1204",
    contactName: "Mahamat Ali Brahim",
    phone: "+235 66 21 40 12",
    email: "contact@pharmadistrib-demo.td",
    taxNumber: "NIF-TD-0451208",
    paymentTermDays: 30,
    currency: "XAF",
    rating: 4,
    notes: "Grossiste répartiteur national, livraison sous 72 h sur N'Djamena.",
  },
  {
    name: "Établissements Kebzabo Médical",
    legalName: "Ets Kebzabo Médical SA",
    country: "Tchad",
    city: "Moundou",
    address: "Avenue de la Liberté, quartier Doyon",
    contactName: "Nadège Kebzabo",
    phone: "+235 99 14 55 07",
    email: "commercial@kebzabo-medical.td",
    taxNumber: "NIF-TD-0198744",
    paymentTermDays: 45,
    currency: "XAF",
    rating: 3,
    notes: "Consommables et solutés, dépôt régional du Logone.",
  },
  {
    name: "Zhejiang Medipharm Co. Ltd",
    legalName: "Zhejiang Medipharm Import & Export Co. Ltd",
    country: "Chine",
    city: "Hangzhou",
    address: "128 Binjiang Road, Hangzhou, Zhejiang",
    contactName: "Li Wen",
    phone: "+86 571 8800 4412",
    email: "export@zj-medipharm.cn",
    paymentTermDays: 60,
    currency: "USD",
    rating: 4,
    bankName: "Bank of China",
    bankSwift: "BKCHCNBJ",
    notes: "Fournisseur à l'importation : facturation en dollars, transport maritime via Douala.",
  },
];

/**
 * Le catalogue. `vendable` distingue les références qui alimentent les
 * commandes clients de celles qui portent les lots proches de l'expiration et
 * le stock faible — pour que ces alertes restent visibles au tableau de bord.
 */
const PRODUITS = [
  { sku: "AMOX-500", nom: "Amoxicilline 500 mg, boîte de 16 gélules", cat: "ANTIBIO", unite: "BOITE", type: "MEDICINE", forme: "Gélule", dosage: "500 mg", cb: "6150010000017", achat: 2400, vente: 3600, min: 150, reappro: 250, vendable: true },
  { sku: "CEFTRI-1G", nom: "Ceftriaxone 1 g, poudre injectable", cat: "ANTIBIO", unite: "FLACON", type: "MEDICINE", forme: "Poudre injectable", dosage: "1 g", cb: "6150010000024", achat: 3800, vente: 5500, min: 120, reappro: 200, vendable: true },
  { sku: "METRO-250", nom: "Métronidazole 250 mg, boîte de 20 comprimés", cat: "ANTIBIO", unite: "BOITE", type: "MEDICINE", forme: "Comprimé", dosage: "250 mg", cb: "6150010000031", achat: 1200, vente: 1900, min: 150, reappro: 250, vendable: true },
  { sku: "PARA-500", nom: "Paracétamol 500 mg, boîte de 20 comprimés", cat: "ANTALG", unite: "BOITE", type: "MEDICINE", forme: "Comprimé", dosage: "500 mg", cb: "6150010000048", achat: 700, vente: 1200, min: 250, reappro: 400, vendable: true },
  { sku: "IBU-400", nom: "Ibuprofène 400 mg, boîte de 20 comprimés", cat: "ANTALG", unite: "BOITE", type: "MEDICINE", forme: "Comprimé", dosage: "400 mg", cb: "6150010000055", achat: 950, vente: 1500, min: 200, reappro: 320, vendable: true },
  { sku: "DICLO-75", nom: "Diclofénac 75 mg, ampoule injectable", cat: "ANTALG", unite: "AMPOULE", type: "MEDICINE", forme: "Solution injectable", dosage: "75 mg/3 ml", cb: "6150010000062", achat: 1600, vente: 2500, min: 150, reappro: 240, vendable: true },
  { sku: "ARTLUM-2012", nom: "Artéméther-Luméfantrine 20/120 mg, boîte de 24", cat: "ANTIPALU", unite: "BOITE", type: "MEDICINE", forme: "Comprimé", dosage: "20/120 mg", cb: "6150010000079", achat: 2900, vente: 4200, min: 200, reappro: 350, vendable: true },
  { sku: "ARTES-60", nom: "Artésunate 60 mg, flacon injectable", cat: "ANTIPALU", unite: "FLACON", type: "MEDICINE", forme: "Poudre injectable", dosage: "60 mg", cb: "6150010000086", achat: 5400, vente: 7800, min: 100, reappro: 180, vendable: true },
  { sku: "QUIN-300", nom: "Quinine 300 mg, boîte de 30 comprimés", cat: "ANTIPALU", unite: "BOITE", type: "MEDICINE", forme: "Comprimé", dosage: "300 mg", cb: "6150010000093", achat: 1800, vente: 2700, min: 120, reappro: 200, vendable: true },
  { sku: "SG5-500", nom: "Sérum glucosé 5 %, poche de 500 ml", cat: "PERFUSION", unite: "FLACON", type: "MEDICINE", forme: "Solution pour perfusion", dosage: "5 %", cb: "6150010000109", achat: 900, vente: 1400, min: 300, reappro: 480, vendable: true },
  { sku: "NACL-09", nom: "Chlorure de sodium 0,9 %, poche de 500 ml", cat: "PERFUSION", unite: "FLACON", type: "MEDICINE", forme: "Solution pour perfusion", dosage: "0,9 %", cb: "6150010000116", achat: 850, vente: 1300, min: 300, reappro: 480, vendable: true },
  { sku: "GANT-NIT", nom: "Gants d'examen nitrile non poudrés, boîte de 100", cat: "CONSOMMABLE", unite: "BOITE", type: "CONSUMABLE", forme: null, dosage: null, cb: "6150010000123", achat: 4200, vente: 6000, min: 80, reappro: 140, vendable: true },
  { sku: "VITC-500", nom: "Vitamine C 500 mg, boîte de 20 comprimés", cat: "VITAMINE", unite: "BOITE", type: "MEDICINE", forme: "Comprimé effervescent", dosage: "500 mg", cb: "6150010000130", achat: 600, vente: 1000, min: 150, reappro: 240, vendable: false },
  { sku: "FER-FOL", nom: "Fer + acide folique, boîte de 30 comprimés", cat: "VITAMINE", unite: "BOITE", type: "MEDICINE", forme: "Comprimé", dosage: "200 mg/0,4 mg", cb: "6150010000147", achat: 1100, vente: 1700, min: 120, reappro: 200, vendable: false },
  { sku: "SER-5ML", nom: "Seringue stérile 5 ml, boîte de 100", cat: "CONSOMMABLE", unite: "BOITE", type: "CONSUMABLE", forme: null, dosage: null, cb: "6150010000154", achat: 3100, vente: 4500, min: 100, reappro: 160, vendable: false },
  { sku: "THERM-IR", nom: "Thermomètre frontal infrarouge sans contact", cat: "DISPOSITIF", unite: "PIECE", type: "DEVICE", forme: null, dosage: null, cb: "6150010000161", achat: 12000, vente: 18500, min: 500, reappro: 600, vendable: false },
];

const CLIENTS = [
  { name: "Pharmacie du Chari", customerType: "PHARMACY", city: "N'Djamena", address: "Avenue Charles de Gaulle, quartier Klemat", contactName: "Dr Hawa Djimet", phone: "+235 66 30 11 02", creditLimit: 3000000, paymentTermDays: 30, allowCredit: true, remise: "2.00" },
  { name: "Pharmacie de l'Étoile", customerType: "PHARMACY", city: "N'Djamena", address: "Rue 3024, quartier Moursal", contactName: "Dr Souleymane Adoum", phone: "+235 66 44 78 21", creditLimit: 1500000, paymentTermDays: 30, allowCredit: true, remise: "0.00" },
  { name: "Clinique de l'Amitié", customerType: "CLINIC", city: "N'Djamena", address: "Avenue Mobutu, quartier Chagoua", contactName: "Dr Rachel Ngarta", phone: "+235 99 08 33 40", creditLimit: 2000000, paymentTermDays: 45, allowCredit: true, remise: "3.00" },
  { name: "Hôpital Provincial de Moundou", customerType: "HOSPITAL", city: "Moundou", address: "Quartier Doumbeur, route de Béré", contactName: "Dr Ngarlejy Madjadoum", phone: "+235 66 12 90 55", creditLimit: 5000000, paymentTermDays: 60, allowCredit: true, remise: "5.00" },
  { name: "Centre médical de Sarh", customerType: "MEDICAL_CENTER", city: "Sarh", address: "Avenue du Lac, quartier Kassaï", contactName: "Dr Bachar Tolli", phone: "+235 95 71 26 18", creditLimit: 800000, paymentTermDays: 30, allowCredit: true, remise: "0.00" },
  { name: "Grossiste Sahel Médical", customerType: "WHOLESALER", city: "N'Djamena", address: "Marché de Dembé, avenue Kondol", contactName: "Issa Abdelkerim", phone: "+235 66 55 19 73", creditLimit: 4000000, paymentTermDays: 30, allowCredit: true, remise: "6.00" },
  { name: "Pharmacie Abéché Centre", customerType: "PHARMACY", city: "Abéché", address: "Place de l'Indépendance, quartier Ridina", contactName: "Dr Fatimé Yaya", phone: "+235 99 62 04 88", creditLimit: 0, paymentTermDays: 0, allowCredit: false, remise: "0.00" },
  { name: "ONG Santé pour Tous", customerType: "NGO", city: "N'Djamena", address: "Quartier Ardep-Djoumal, BP 5510", contactName: "Marie-Josée Nadjita", phone: "+235 66 77 12 39", creditLimit: 1000000, paymentTermDays: 30, allowCredit: true, remise: "8.00" },
];

const DEPENSES = [
  { categorie: "LOYER", libelle: "Loyer du dépôt de Farcha — mois en cours", montant: 450000, decalage: -27, reglement: "BANQUE" },
  { categorie: "CARBURANT", libelle: "Carburant de la tournée de livraison", montant: 185000, decalage: -21, reglement: "CAISSE" },
  { categorie: "ELECTRICITE", libelle: "Facture SNE — chambre froide de l'entrepôt", montant: 236500, decalage: -16, reglement: "BANQUE" },
  { categorie: "TRANSPORT", libelle: "Transit et manutention du conteneur au port de Douala", montant: 640000, decalage: -11, reglement: "BANQUE" },
  { categorie: "ENTRETIEN", libelle: "Entretien du groupe électrogène de l'entrepôt", montant: 95000, decalage: -6, reglement: "CAISSE" },
  // La dernière reste approuvée sans être payée : le tableau de bord doit
  // aussi montrer ce qui attend encore un décaissement.
  { categorie: "FOURNITURE", libelle: "Fournitures de bureau et consommables d'impression", montant: 72500, decalage: -2, reglement: null },
];

const CATEGORIES_DEPENSE = [
  { code: "LOYER", name: "Loyers et charges locatives" },
  { code: "CARBURANT", name: "Carburant et lubrifiants" },
  { code: "ELECTRICITE", name: "Électricité et eau" },
  { code: "TRANSPORT", name: "Transport et transit" },
  { code: "ENTRETIEN", name: "Entretien et réparations" },
  { code: "FOURNITURE", name: "Fournitures de bureau" },
];

/**
 * Le programme des 25 commandes clients : chaque entrée dit jusqu'où la
 * commande est menée, ce qui garantit plusieurs statuts à l'anneau du tableau
 * de bord (INVOICED, DELIVERED, RESERVED, PENDING_CREDIT, CANCELLED, DRAFT).
 */
const PROGRAMME_COMMANDES = [
  ...Array.from({ length: 12 }, () => "FACTUREE"),
  ...Array.from({ length: 2 }, () => "LIVREE"),
  ...Array.from({ length: 3 }, () => "RESERVEE"),
  "EN_PREPARATION",
  ...Array.from({ length: 3 }, () => "CREDIT_EN_ATTENTE"),
  ...Array.from({ length: 2 }, () => "ANNULEE"),
  ...Array.from({ length: 2 }, () => "BROUILLON"),
];

/** Sort réservé à chacune des 12 factures : soldée, partielle ou impayée. */
const PROGRAMME_FACTURES = ["SOLDEE", "PARTIELLE", "IMPAYEE", "SOLDEE", "SOLDEE", "PARTIELLE", "IMPAYEE", "SOLDEE", "PARTIELLE", "IMPAYEE", "SOLDEE", "IMPAYEE"];

// ---------------------------------------------------------------------------
// Programme
// ---------------------------------------------------------------------------

const compteurs = {
  fournisseurs: 0, produits: 0, clients: 0, adresses: 0,
  bonsDeCommande: 0, receptions: 0, lots: 0,
  commandes: 0, livraisons: 0, factures: 0, encaissements: 0, avoirs: 0,
  facturesFournisseurs: 0, decaissements: 0, depenses: 0,
};

async function principal() {
  console.log("Données de démonstration Afrique Pharma — alimentation par l'API HTTP seule.");
  console.log(`Serveur : ${BASE}`);

  // --- Connexions --------------------------------------------------------
  etape("Connexion des comptes de démonstration");
  for (const courriel of COMPTES) {
    try {
      const session = await connexion(courriel);
      info(`${courriel} — ${session.permissions.includes("*") ? "toutes permissions" : `${session.permissions.length} permissions`}`);
    } catch (erreur) {
      if (erreur instanceof ErreurApi && erreur.statut === 401) {
        info(`${courriel} — connexion refusée, compte ignoré`);
        continue;
      }
      throw erreur;
    }
  }
  if (sessions.size === 0) throw new Error("Aucun compte n'a pu se connecter : vérifiez SEED_DEMO_PASSWORD et l'amorçage.");
  const admin = sessions.get("admin@medpharma.local") ?? [...sessions.values()].pop();

  // --- Garde d'idempotence ----------------------------------------------
  etape("Vérification qu'aucun jeu de démonstration n'est déjà en place");
  const temoin = await liste(acteur("suppliers.view"), `/fournisseurs?q=${encodeURIComponent(MARQUEUR)}`);
  if (temoin.length > 0) {
    console.log(`\nLe fournisseur témoin « ${MARQUEUR} » existe déjà (${temoin[0].name}).`);
    console.log("Les données de démonstration sont donc déjà en place : rien n'a été créé.");
    console.log("Pour repartir de zéro : réinitialisez la base de développement puis relancez l'amorçage.");
    return;
  }
  info("Aucun témoin trouvé — le jeu de démonstration peut être créé.");

  // --- Référentiels existants -------------------------------------------
  etape("Lecture des référentiels amorcés");
  const entrepots = await liste(acteur("warehouses.view"), "/entrepots");
  const entrepot = entrepots.find((e) => e.code === "PRINCIPAL") ?? entrepots[0];
  if (!entrepot) throw new Error("Aucun entrepôt : lancez d'abord l'amorçage (`npm run db:seed -w @medpharma/api`).");
  const categories = await liste(acteur("categories.view"), "/categories");
  const unites = await liste(acteur("settings.view"), "/unites");
  const taxes = await liste(acteur("settings.view"), "/taxes");
  const caisses = await liste(acteur("cash.view"), "/finance/caisses");
  const modes = await liste(acteur("payments.view"), "/finance/modes-paiement");
  const caisse = caisses.find((c) => c.code === "CAISSE") ?? caisses[0];
  const modeEspeces = modes.find((m) => m.code === "ESPECES");
  const modeVirement = modes.find((m) => m.code === "VIREMENT");
  if (!caisse || !modeEspeces || !modeVirement) throw new Error("Caisse ou modes de paiement absents : relancez l'amorçage.");
  const taxeDefaut = taxes.find((t) => t.isDefault) ?? taxes[0];
  const idCategorie = (code) => categories.find((c) => c.code === code)?.id ?? null;
  const idUnite = (code) => unites.find((u) => u.code === code)?.id ?? null;
  info(`entrepôt ${entrepot.code} · ${categories.length} catégories · ${unites.length} unités · caisse ${caisse.code}`);

  // --- Compte bancaire ---------------------------------------------------
  etape("Compte bancaire de la société");
  const banquier = acteur("bank.create");
  const banque = await post(banquier, "/finance/banques", {
    code: "BQ-CBT",
    bankName: "Commercial Bank Tchad",
    accountNumber: "30012 00145 78900123456 41",
    iban: "TD53 3001 2001 4578 9001 2345 641",
    swift: "CBTDTDND",
    currency: "XAF",
    openingBalance: fcfa(4500000),
  });
  info(`${banque.bankName} — solde d'ouverture ${banque.openingBalance ?? fcfa(4500000)} XAF`);

  // --- Approvisionnement de la caisse ------------------------------------
  etape("Approvisionnement de la caisse depuis la banque");
  await post(acteur("bank.approve"), "/finance/tresorerie/transfert", {
    fromKind: "BANK",
    fromId: banque.id,
    toKind: "CASH",
    toId: caisse.id,
    amount: fcfa(1500000),
    movementDate: jour(-28),
    description: "Alimentation de la caisse principale pour les dépenses courantes",
  });
  info(`1 500 000,00 XAF virés de ${banque.code ?? "BQ-CBT"} vers la caisse ${caisse.code}`);

  // --- Taux de change ----------------------------------------------------
  etape("Taux de change pour le fournisseur à l'importation");
  const parametreur = acteur("settings.update");
  for (const taux of [
    { currency: "USD", rate: "612.500000", validFrom: jour(-45), source: "BEAC (démonstration)" },
    { currency: "USD", rate: "618.750000", validFrom: jour(-10), source: "BEAC (démonstration)" },
    { currency: "EUR", rate: "655.957000", validFrom: jour(-45), source: "Parité fixe FCFA/EUR" },
  ]) {
    await post(parametreur, "/parametres/taux-de-change", taux);
    info(`1 ${taux.currency} = ${taux.rate} XAF à partir du ${taux.validFrom}`);
  }

  // --- Fournisseurs ------------------------------------------------------
  etape("Fournisseurs");
  const acheteur = acteur("suppliers.create");
  const fournisseurs = [];
  for (const donnees of FOURNISSEURS) {
    const cree = await post(acheteur, "/fournisseurs", { ...donnees, status: "ACTIVE" });
    fournisseurs.push(cree);
    compteurs.fournisseurs += 1;
    info(`${cree.code} · ${cree.name} (${donnees.currency}, ${donnees.country})`);
  }

  // --- Produits ----------------------------------------------------------
  etape("Catalogue produits");
  const createurProduit = acteur("products.create");
  const produits = [];
  for (const p of PRODUITS) {
    const cree = await post(createurProduit, "/produits", {
      sku: p.sku,
      barcode: p.cb,
      name: p.nom,
      categoryId: idCategorie(p.cat),
      unitId: idUnite(p.unite),
      taxRateId: taxeDefaut?.id ?? null,
      productType: p.type,
      form: p.forme,
      dosage: p.dosage,
      packaging: p.unite === "BOITE" ? "Boîte cartonnée" : null,
      countryOfOrigin: p.sku.startsWith("GANT") || p.sku.startsWith("SER-") ? "Chine" : "Inde",
      purchasePrice: fcfa(p.achat),
      salePrice: fcfa(p.vente),
      minStock: qte(p.min),
      reorderPoint: qte(p.reappro),
      maxStock: qte(p.reappro * 6),
      storageCondition: p.cat === "PERFUSION" ? "COOL" : "AMBIENT",
      regulatoryStatus: p.type === "MEDICINE" ? "REGISTERED" : "NOT_REQUIRED",
      registrationNumber: p.type === "MEDICINE" ? `AMM-TD-${p.cb.slice(-5)}` : null,
      requiresBatch: true,
      status: "ACTIVE",
    });
    produits.push({ ...p, id: cree.id, code: cree.sku ?? cree.internalCode ?? p.sku });
    compteurs.produits += 1;
  }
  info(`${produits.length} produits répartis sur ${new Set(PRODUITS.map((p) => p.cat)).size} catégories`);

  const produitsVendables = produits.filter((p) => p.vendable);
  const parSku = (sku) => produits.find((p) => p.sku === sku);

  // --- Clients -----------------------------------------------------------
  etape("Clients");
  const commercial = acteur("customers.create");
  const representant = sessions.get("commercial@medpharma.local");
  const clients = [];
  for (const c of CLIENTS) {
    const cree = await post(commercial, "/clients", {
      name: c.name,
      customerType: c.customerType,
      contactName: c.contactName,
      phone: c.phone,
      email: `contact@${c.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}.td`,
      address: c.address,
      city: c.city,
      country: "Tchad",
      creditLimit: fcfa(c.creditLimit),
      paymentTermDays: c.paymentTermDays,
      discountPercent: c.remise,
      currency: "XAF",
      allowCredit: c.allowCredit,
      salesRepId: representant?.utilisateur?.id ?? null,
      status: "ACTIVE",
    });
    const adresse = await post(acteur("customers.update"), `/clients/${cree.id}/adresses`, {
      label: c.customerType === "HOSPITAL" ? "Pharmacie hospitalière" : "Point de livraison principal",
      address: c.address,
      city: c.city,
      country: "Tchad",
      contactName: c.contactName,
      phone: c.phone,
      isDefault: true,
    });
    compteurs.clients += 1;
    compteurs.adresses += 1;
    clients.push({ ...c, id: cree.id, code: cree.code, adresseId: adresse.id });
    info(`${cree.code} · ${cree.name} (${c.city}, limite ${fcfa(c.creditLimit)} XAF)`);
  }

  // --- Flotte ------------------------------------------------------------
  etape("Chauffeur et véhicule");
  const logisticien = acteur("deliveries.create");
  const compteChauffeur = sessions.get("chauffeur@medpharma.local");
  const chauffeur = await post(logisticien, "/logistique/chauffeurs", {
    name: "Abakar Ousmane Déby",
    phone: "+235 66 18 24 90",
    licenseNumber: "TD-PC-448210",
    licenseExpiresAt: jour(520),
    userId: compteChauffeur?.utilisateur?.id ?? null,
    status: "ACTIVE",
  });
  const vehicule = await post(logisticien, "/logistique/vehicules", {
    plateNumber: "TD-4417-ND",
    model: "Toyota Hiace réfrigéré",
    capacityKg: "1500.00",
    refrigerated: true,
    insuranceExpiresAt: jour(210),
    inspectionExpiresAt: jour(140),
    status: "ACTIVE",
  });
  info(`${chauffeur.name} · véhicule ${vehicule.plateNumber}`);

  // --- Achats ------------------------------------------------------------
  etape("Bons de commande fournisseurs");

  /** Crée, soumet, fait approuver puis envoie un bon de commande. */
  async function bonDeCommande({ fournisseur, lignes, devise = "XAF", taux, dateCommande, attendue, reference, importation = false }) {
    const createur = acteur("purchase_orders.create");
    const commande = await post(createur, "/achats/commandes", {
      supplierId: fournisseur.id,
      warehouseId: entrepot.id,
      currency: devise,
      ...(taux ? { exchangeRate: taux } : {}),
      orderDate: dateCommande,
      expectedAt: attendue,
      supplierReference: reference,
      isImport: importation,
      items: lignes,
    });
    compteurs.bonsDeCommande += 1;
    let etat = await post(createur, `/achats/commandes/${commande.id}/soumettre`);
    if (etat.status === "PENDING_APPROVAL") {
      const approbateur = acteur("purchase_orders.approve", createur);
      etat = await post(approbateur, `/achats/commandes/${commande.id}/approuver`);
    }
    const envoye = await post(createur, `/achats/commandes/${commande.id}/envoyer`);
    info(`${envoye.number} · ${fournisseur.name} · ${envoye.total} ${devise} · ${envoye.status}`);
    return envoye;
  }

  const lignesAchat = (skus, quantites) =>
    skus.map((sku, i) => {
      const p = parSku(sku);
      return { productId: p.id, quantity: qte(quantites[i]), unitPrice: fcfa(p.achat), discountPercent: "0", taxRatePercent: "0" };
    });

  const bc1 = await bonDeCommande({
    fournisseur: fournisseurs[0],
    dateCommande: jour(-26),
    attendue: jour(-22),
    reference: "PDT-2026-0418",
    lignes: lignesAchat(
      ["AMOX-500", "CEFTRI-1G", "METRO-250", "PARA-500", "IBU-400", "DICLO-75", "ARTLUM-2012", "ARTES-60"],
      [900, 600, 800, 1400, 1100, 700, 1000, 500],
    ),
  });

  const bc2 = await bonDeCommande({
    fournisseur: fournisseurs[1],
    dateCommande: jour(-15),
    attendue: jour(-11),
    reference: "KBZ-2026-0093",
    lignes: lignesAchat(
      ["QUIN-300", "SG5-500", "NACL-09", "GANT-NIT", "VITC-500", "FER-FOL", "SER-5ML", "THERM-IR"],
      [700, 1200, 1200, 400, 500, 450, 350, 60],
    ),
  });

  const bc3 = await bonDeCommande({
    fournisseur: fournisseurs[2],
    devise: "USD",
    taux: "618.750000",
    dateCommande: jour(-5),
    attendue: jour(38),
    reference: "ZJM-EXP-2026-771",
    importation: true,
    lignes: [
      { productId: parSku("GANT-NIT").id, quantity: qte(1200), unitPrice: "5.40", discountPercent: "0", taxRatePercent: "0" },
      { productId: parSku("SER-5ML").id, quantity: qte(900), unitPrice: "3.85", discountPercent: "0", taxRatePercent: "0" },
      { productId: parSku("THERM-IR").id, quantity: qte(150), unitPrice: "14.20", discountPercent: "0", taxRatePercent: "0" },
    ],
  });
  info(`${bc3.number} reste en attente de réception (dossier d'importation en cours).`);

  // --- Réceptions et contrôle qualité ------------------------------------
  etape("Réceptions, lots datés et contrôle qualité");

  /**
   * Réceptionne un bon de commande, puis libère les lots au contrôle qualité.
   * Les expirations sont volontairement contrastées : la plupart au-delà d'un
   * an, quelques-unes sous soixante jours pour nourrir les alertes.
   */
  async function receptionner(commande, lots, referenceFacture) {
    const magasinier = acteur("goods_receipts.create");
    const detail = await get(magasinier, `/achats/commandes/${commande.id}`);
    const lignesParProduit = new Map(detail.items.map((i) => [i.productId, i.id]));
    const items = lots.map((lot) => {
      const p = parSku(lot.sku);
      return {
        productId: p.id,
        purchaseOrderItemId: lignesParProduit.get(p.id) ?? null,
        batchNumber: lot.numero,
        expiresAt: jour(lot.expire),
        manufacturedAt: jour(lot.fabrique ?? -240),
        quantityReceived: qte(lot.quantite),
      };
    });
    const brouillon = await post(magasinier, "/achats/receptions", {
      purchaseOrderId: commande.id,
      deliveryNoteRef: `BL-${commande.number.split("-").pop()}`,
      invoiceRef: referenceFacture,
      items,
    });
    await post(acteur("goods_receipts.receive"), `/achats/receptions/${brouillon.id}/receptionner`, {});
    const recu = await get(magasinier, `/achats/receptions/${brouillon.id}`);
    const controleur = acteur("quality.release");
    const controle = await post(controleur, `/achats/receptions/${brouillon.id}/controle-qualite`, {
      notes: "Contrôle visuel et documentaire : emballages intacts, notices conformes, chaîne du froid respectée.",
      createSupplierInvoice: true,
      items: recu.items.map((i) => ({ itemId: i.id, quantityAccepted: i.quantityReceived, quantityRejected: "0" })),
    });
    compteurs.receptions += 1;
    compteurs.lots += items.length;
    const facturesFrn = controle.supplierInvoices ?? [];
    compteurs.facturesFournisseurs += facturesFrn.length;
    info(`${recu.number} · ${items.length} lots · ${controle.status}/${controle.qcStatus}${facturesFrn.length ? ` · facture ${facturesFrn[0].number}` : ""}`);
    return facturesFrn;
  }

  await receptionner(
    bc1,
    [
      { sku: "AMOX-500", numero: "AMX-2604-A", quantite: 600, expire: 640 },
      { sku: "AMOX-500", numero: "AMX-2604-B", quantite: 300, expire: 430 },
      { sku: "CEFTRI-1G", numero: "CFT-1178", quantite: 600, expire: 520 },
      { sku: "METRO-250", numero: "MTZ-3390", quantite: 800, expire: 700 },
      { sku: "PARA-500", numero: "PCM-8801", quantite: 900, expire: 880 },
      { sku: "PARA-500", numero: "PCM-8802", quantite: 500, expire: 410 },
      { sku: "IBU-400", numero: "IBU-5512", quantite: 1100, expire: 760 },
      { sku: "DICLO-75", numero: "DCF-2210", quantite: 700, expire: 560 },
      { sku: "ARTLUM-2012", numero: "ALU-7734", quantite: 1000, expire: 610 },
      { sku: "ARTES-60", numero: "ART-4409", quantite: 500, expire: 480 },
    ],
    "PDT-FA-2026-0418",
  );

  await receptionner(
    bc2,
    [
      { sku: "QUIN-300", numero: "QNN-6621", quantite: 700, expire: 590 },
      { sku: "SG5-500", numero: "SG5-2211", quantite: 1200, expire: 450 },
      { sku: "NACL-09", numero: "NAC-3345", quantite: 1200, expire: 470 },
      { sku: "GANT-NIT", numero: "GNT-9080", quantite: 400, expire: 900 },
      // Trois lots volontairement proches de l'expiration : ils alimentent les alertes.
      { sku: "VITC-500", numero: "VTC-1190-CT", quantite: 500, expire: 38, fabrique: -700 },
      { sku: "FER-FOL", numero: "FFO-2077-CT", quantite: 450, expire: 52, fabrique: -680 },
      { sku: "SER-5ML", numero: "SRG-4412-CT", quantite: 350, expire: 25, fabrique: -900 },
      { sku: "THERM-IR", numero: "THR-0031", quantite: 60, expire: 1200 },
    ],
    "KBZ-FA-2026-0093",
  );

  // --- Ventes ------------------------------------------------------------
  etape("Commandes clients, livraisons, factures et encaissements");

  const vendeur = acteur("sales_orders.create");
  const responsableVentes = acteur("sales_orders.approve", vendeur);
  const preparateur = acteur("deliveries.update");
  const comptable = acteur("receivables.create");
  const encaisseur = acteur("payments.create");

  /** Deux à quatre lignes tirées du catalogue vendable, en quantités crédibles. */
  function lignesVente() {
    const choisis = new Set();
    const nb = entre(2, 4);
    while (choisis.size < nb) choisis.add(parmi(produitsVendables).sku);
    return [...choisis].map((sku) => {
      const p = parSku(sku);
      const base = p.vente >= 7000 ? entre(4, 14) : p.vente >= 3000 ? entre(8, 28) : entre(15, 55);
      return { productId: p.id, quantity: qte(base) };
    });
  }

  const commandes = [];
  const facturesEmises = [];
  let indexFacture = 0;

  for (let i = 0; i < PROGRAMME_COMMANDES.length; i += 1) {
    const sort = PROGRAMME_COMMANDES[i];
    // Les commandes bloquées sur le crédit visent le client à la limite la plus basse.
    const client = sort === "CREDIT_EN_ATTENTE" ? clients[4] : parmi(clients);
    const aCredit = client.allowCredit && sort !== "BROUILLON" ? true : client.allowCredit && alea() > 0.5;
    const items =
      sort === "CREDIT_EN_ATTENTE"
        ? [{ productId: parSku("ARTES-60").id, quantity: qte(entre(140, 190)) }]
        : lignesVente();

    const commande = await post(vendeur, "/ventes/commandes", {
      customerId: client.id,
      warehouseId: entrepot.id,
      deliveryAddressId: client.adresseId,
      paymentMode: aCredit ? "CREDIT" : "CASH",
      requestedDeliveryAt: jour(entre(1, 9)),
      customerReference: `BC-${client.code.split("-").pop()}-${String(i + 1).padStart(3, "0")}`,
      notes: parmi([
        "Livraison en matinée, entrée par la cour de service.",
        "Prévenir le pharmacien responsable avant la livraison.",
        "Commande de réapprovisionnement mensuel.",
        null,
      ]),
      items,
    });
    compteurs.commandes += 1;
    commandes.push(commande);

    if (sort === "BROUILLON") continue;

    if (sort === "ANNULEE") {
      await post(acteur("sales_orders.cancel"), `/ventes/commandes/${commande.id}/annuler`, {
        reason: parmi(["Client indisponible pour la réception", "Doublon avec la commande précédente"]),
      });
      continue;
    }

    let etat = await post(vendeur, `/ventes/commandes/${commande.id}/confirmer`);
    if (sort === "CREDIT_EN_ATTENTE") continue;
    if (etat.status === "PENDING_CREDIT") {
      etat = await post(responsableVentes, `/ventes/commandes/${commande.id}/approuver-credit`, { note: "Client à jour de ses règlements." });
    }
    if (sort === "RESERVEE") continue;

    // Livraison complète : affectation, préparation, expédition, preuve.
    const livraison = await post(logisticien, `/livraisons/depuis-commande/${commande.id}`, {
      plannedAt: jour(entre(0, 3)),
      notes: "Tournée régulière de N'Djamena et environs.",
    });
    compteurs.livraisons += 1;
    await post(preparateur, `/livraisons/${livraison.id}/affecter`, {
      driverId: chauffeur.id,
      vehicleId: vehicule.id,
      routeName: client.city === "N'Djamena" ? "Tournée centre-ville" : `Tournée ${client.city}`,
      routeOrder: (i % 8) + 1,
    });
    await post(preparateur, `/livraisons/${livraison.id}/preparer`, { packages: entre(1, 5) });
    // Une livraison reste prête à partir : le tableau de bord doit aussi
    // compter ce qui est en cours côté logistique.
    if (sort === "EN_PREPARATION") continue;
    await post(preparateur, `/livraisons/${livraison.id}/expedier`);
    const livreur = compteChauffeur ?? preparateur;
    await post(livreur, `/livraisons/${livraison.id}/en-transit`);
    await post(livreur, `/livraisons/${livraison.id}/livrer`, {
      podRecipientName: client.contactName,
      podComment: parmi(["Colis reçus en bon état", "Chaîne du froid vérifiée à la réception", "Réception conforme au bon de livraison"]),
      podLatitude: "12.104200",
      podLongitude: "15.044400",
    });

    if (sort === "LIVREE") continue;

    // Facturation depuis la livraison, puis règlement selon le programme.
    const brouillon = await post(comptable, `/ventes/factures/depuis-livraison/${livraison.id}`, {});
    const decalage = -Math.round((indexFacture * 29) / Math.max(1, PROGRAMME_FACTURES.length - 1)) - entre(0, 1);
    // `issueDate` est transmis pour étaler la courbe des ventes ; si l'API ne
    // l'accepte pas encore, zod l'ignore et la facture porte la date du jour.
    const facture = await post(comptable, `/ventes/factures/${brouillon.id}/emettre`, { deductStock: false, issueDate: jour(decalage) });
    compteurs.factures += 1;
    const sortFacture = PROGRAMME_FACTURES[indexFacture % PROGRAMME_FACTURES.length];
    indexFacture += 1;
    facturesEmises.push({ ...facture, client, sortFacture });

    if (sortFacture === "IMPAYEE") continue;
    const total = Number(facture.total);
    const montant = sortFacture === "SOLDEE" ? total : Math.round((total * entre(30, 60)) / 100 / 5) * 5;
    if (montant <= 0) continue;
    const parBanque = total > 400000;
    await post(encaisseur, "/finance/paiements/encaissement", {
      customerId: client.id,
      paymentMethodId: parBanque ? modeVirement.id : modeEspeces.id,
      ...(parBanque ? { bankAccountId: banque.id } : { cashAccountId: caisse.id }),
      currency: "XAF",
      amount: fcfa(montant),
      reference: parBanque ? `VIR-${facture.number.split("-").pop()}` : null,
      notes: sortFacture === "SOLDEE" ? "Règlement intégral" : "Acompte sur facture",
      allocations: [{ invoiceId: facture.id, amount: fcfa(montant) }],
    });
    compteurs.encaissements += 1;
  }
  info(`${compteurs.commandes} commandes · ${compteurs.livraisons} livraisons · ${compteurs.factures} factures · ${compteurs.encaissements} encaissements`);

  // --- Retour client -----------------------------------------------------
  etape("Retour client et avoir");
  const factureRetour = facturesEmises.find((f) => f.items?.some((i) => i.productId));
  if (factureRetour) {
    const ligne = factureRetour.items.find((i) => i.productId && Number(i.quantity) >= 3);
    if (ligne) {
      const retourneur = acteur("sales_returns.create");
      const retour = await post(retourneur, "/ventes/retours", {
        customerId: factureRetour.client.id,
        warehouseId: entrepot.id,
        invoiceId: factureRetour.id,
        reason: "Deux boîtes refusées par l'officine : emballage extérieur abîmé au transport.",
        items: [{ productId: ligne.productId, batchId: ligne.batchId ?? null, quantity: "2", condition: "GOOD" }],
      });
      await post(acteur("sales_returns.approve", retourneur), `/ventes/retours/${retour.id}/approuver`);
      const recu = await post(acteur("sales_returns.receive"), `/ventes/retours/${retour.id}/receptionner`, {});
      await post(acteur("sales_returns.release"), `/ventes/retours/${retour.id}/controle-qualite`, {
        notes: "Blister intact, péremption lointaine : marchandise réintégrable.",
        items: recu.items.map((i) => ({ itemId: i.id, result: "RELEASED" })),
      });
      const avoir = await post(acteur("sales_returns.approve", retourneur), `/ventes/retours/${retour.id}/generer-avoir`);
      await post(acteur("sales_returns.update"), `/ventes/retours/${retour.id}/cloturer`);
      compteurs.avoirs += 1;
      info(`${retour.number} · avoir ${avoir.number} de ${avoir.total} XAF`);
    }
  }

  // --- Dettes fournisseurs ----------------------------------------------
  etape("Factures fournisseurs saisies et décaissement partiel");
  const dettier = acteur("payables.create");
  const facturesFrn = [
    {
      supplierId: fournisseurs[0].id,
      supplierInvoiceNumber: "PDT-FA-2026-0377",
      issueDate: jour(-52),
      dueDate: jour(-22),
      currency: "XAF",
      subtotal: fcfa(1850000),
      taxTotal: fcfa(356125),
      notes: "Reliquat de la commande de trimestre — échéance dépassée.",
    },
    {
      supplierId: fournisseurs[1].id,
      supplierInvoiceNumber: "KBZ-FA-2026-0081",
      issueDate: jour(-34),
      dueDate: jour(-4),
      currency: "XAF",
      subtotal: fcfa(740000),
      taxTotal: fcfa(142450),
      notes: "Solutés et consommables du mois précédent.",
    },
    {
      supplierId: fournisseurs[2].id,
      supplierInvoiceNumber: "ZJM-INV-2026-0442",
      issueDate: jour(-9),
      dueDate: jour(51),
      currency: "USD",
      exchangeRate: "618.750000",
      subtotal: "9420.00",
      taxTotal: "0.00",
      notes: "Acompte sur le conteneur en cours d'acheminement.",
    },
  ];
  const emises = [];
  for (const donnees of facturesFrn) {
    const brouillon = await post(dettier, "/finance/dettes/factures", donnees);
    const emise = await post(dettier, `/finance/dettes/factures/${brouillon.id}/emettre`);
    compteurs.facturesFournisseurs += 1;
    emises.push(emise);
    info(`${emise.number} · ${emise.total} ${donnees.currency} · échéance ${emise.dueDate}`);
  }
  const marqueesFrn = await post(acteur("payables.approve"), "/finance/dettes/marquer-echues", {});
  info(`factures fournisseurs passées en échu : ${marqueesFrn.marked ?? 0}`);

  const aRegler = emises[1];
  if (aRegler) {
    const decaisseur = acteur(["payments.create", "payables.create"]);
    const montant = Math.round(Number(aRegler.balance) * 0.4);
    const paiement = await post(decaisseur, "/finance/paiements/decaissement", {
      supplierId: aRegler.supplier?.id ?? fournisseurs[1].id,
      paymentMethodId: modeVirement.id,
      bankAccountId: banque.id,
      currency: "XAF",
      amount: fcfa(montant),
      reference: "VIR-FRN-2026-0081",
      notes: "Règlement partiel négocié avec le fournisseur.",
      allocations: [{ supplierInvoiceId: aRegler.id, amount: fcfa(montant) }],
    });
    if (paiement.status === "PENDING_APPROVAL") {
      await post(acteur("payments.approve", decaisseur), `/finance/paiements/${paiement.id}/approuver`);
    }
    compteurs.decaissements += 1;
    info(`${paiement.number} · ${fcfa(montant)} XAF sur ${aRegler.number}`);
  }

  // --- Dépenses ----------------------------------------------------------
  etape("Dépenses d'exploitation");
  const saisisseur = acteur("expenses.create");
  const categoriesDepense = new Map();
  for (const c of CATEGORIES_DEPENSE) {
    const creee = await post(saisisseur, "/finance/depenses/categories", { ...c, status: "ACTIVE" });
    categoriesDepense.set(c.code, creee.id);
  }
  for (const d of DEPENSES) {
    const depense = await post(saisisseur, "/finance/depenses", {
      categoryId: categoriesDepense.get(d.categorie) ?? null,
      description: d.libelle,
      expenseDate: jour(d.decalage),
      currency: "XAF",
      amount: fcfa(d.montant),
    });
    await post(saisisseur, `/finance/depenses/${depense.id}/soumettre`);
    const approbateur = acteur(["expenses.approve", "payments.create"], saisisseur);
    await post(approbateur, `/finance/depenses/${depense.id}/approuver`);
    if (d.reglement) {
      await post(approbateur, `/finance/depenses/${depense.id}/payer`, {
        paymentMethodId: d.reglement === "BANQUE" ? modeVirement.id : modeEspeces.id,
        ...(d.reglement === "BANQUE" ? { bankAccountId: banque.id } : { cashAccountId: caisse.id }),
        paidAt: jour(d.decalage + 1),
        reference: d.reglement === "BANQUE" ? `VIR-DEP-${depense.number.split("-").pop()}` : null,
      });
    }
    compteurs.depenses += 1;
    info(`${depense.number} · ${d.libelle} · ${fcfa(d.montant)} XAF · ${d.reglement ? `réglée (${d.reglement.toLowerCase()})` : "approuvée, en attente de règlement"}`);
  }

  // --- Échéances clients -------------------------------------------------
  etape("Passe des échéances clients");
  const marquees = await post(acteur("receivables.approve"), "/ventes/factures/marquer-echues", {});
  info(`factures clients passées en échu : ${marquees.marked ?? 0}`);

  // --- Contrôle final ----------------------------------------------------
  etape("Contrôle du tableau de bord");
  const tableau = await get(admin, "/dashboard");
  const joursNonNuls = tableau.sales.trend.filter((p) => Number(p.value) > 0);
  const resume = {
    "ventes du jour": tableau.sales.today,
    "ventes du mois": tableau.sales.month,
    "jours non nuls sur la courbe (30 j)": `${joursNonNuls.length}/30`,
    "statuts de commandes": tableau.sales.ordersByStatus.map((s) => `${s.status}=${s.count}`).join(", "),
    "créances": tableau.finance.receivables,
    "créances échues": tableau.finance.overdueReceivables,
    "factures impayées": tableau.finance.unpaidInvoices,
    "dettes fournisseurs": tableau.finance.payables,
    "encaissements du mois": tableau.finance.collections,
    "solde caisse": tableau.finance.cashBalance,
    "solde banque": tableau.finance.bankBalance,
    "valeur du stock": tableau.stock.totalValue,
    "produits en stock": tableau.stock.productCount,
    "stock faible": tableau.stock.lowStock,
    "lots < 30 j": tableau.stock.expiring30,
    "lots < 60 j": tableau.stock.expiring60,
    "lots < 90 j": tableau.stock.expiring90,
  };
  for (const [cle, valeur] of Object.entries(resume)) info(`${cle.padEnd(38, ".")} ${valeur}`);

  console.log("\nCréé :");
  for (const [cle, valeur] of Object.entries(compteurs)) console.log(`   ${cle.padEnd(24, ".")} ${valeur}`);

  const avertissements = [];
  if (joursNonNuls.length < 2) {
    avertissements.push(
      "La courbe des ventes reste concentrée sur un seul jour : l'API d'émission de facture " +
        "(POST /ventes/factures/:id/emettre) fixe elle-même issueDate au jour courant et n'accepte " +
        "pas encore de date. Le script transmet déjà issueDate ; la courbe s'étalera dès que le " +
        "schéma issueInvoiceSchema l'acceptera.",
    );
  }
  if (Number(tableau.finance.overdueReceivables) <= 0) {
    avertissements.push(
      "Aucune créance client échue : l'échéance d'une facture est calculée à partir de sa date " +
        "d'émission, qui ne peut pas être antérieure au jour courant. Les dettes fournisseurs, " +
        "elles, portent bien des échéances dépassées.",
    );
  }
  if (Number(tableau.stock.expiring60) <= 0) avertissements.push("Aucun lot sous 60 jours : vérifiez que les lots -CT n'ont pas été consommés.");
  if (avertissements.length > 0) {
    console.log("\nÀ savoir :");
    for (const a of avertissements) console.log(`   • ${a}`);
  }

  console.log("\nDonnées de démonstration en place.");
}

principal().catch((erreur) => {
  console.error("\nÉCHEC — le script s'arrête.");
  if (erreur instanceof ErreurApi) {
    console.error(`   ${erreur.message}`);
    console.error(`   Corps de la réponse : ${JSON.stringify(erreur.corps, null, 2)}`);
  } else {
    console.error(`   ${erreur?.stack ?? erreur}`);
  }
  process.exitCode = 1;
});
