#!/usr/bin/env node
/**
 * Historique de ventes daté pour la base de démonstration.
 *
 * Complète `demo-data.mjs` sans rien effacer : crée des commandes livrées et
 * facturées dont la date d'émission s'étale sur les semaines passées, avec des
 * règlements complets, partiels ou absents. La courbe des ventes du tableau de
 * bord se dessine et des créances échues apparaissent.
 *
 * Tout passe par l'API HTTP : le stock ne bouge que par les livraisons.
 * Idempotent : les commandes portent la référence client « HIST-… » ; si l'une
 * d'elles existe déjà, le script s'arrête sans rien créer.
 *
 *   npm run demo:history
 */

const RACINE = (process.env.MEDPHARMAT_API_URL ?? "http://localhost:4200").replace(/\/+$/, "");
const BASE = `${RACINE}/api/v1`;
const MOT_DE_PASSE = process.env.SEED_DEMO_PASSWORD ?? process.env.SEED_ADMIN_PASSWORD ?? "Admin@12345";
const MARQUEUR = "HIST-";

const COMPTES = [
  "commercial@medpharma.local",
  "commercial.resp@medpharma.local",
  "magasinier@medpharma.local",
  "entrepot@medpharma.local",
  "logistique@medpharma.local",
  "chauffeur@medpharma.local",
  "comptable@medpharma.local",
  "finance@medpharma.local",
  "direction@medpharma.local",
  "admin@medpharma.local",
];

/** Lots volontairement courts du jeu de démonstration : ils doivent rester en rayon pour les alertes. */
const HORS_VENTE = /vitamine c|fer\b|acide folique|seringue/i;

/** Générateur déterministe : deux exécutions sur une base neuve donnent la même courbe. */
function mulberry32(graine) {
  let a = graine >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const alea = mulberry32(20260918);
const entre = (min, max) => min + Math.floor(alea() * (max - min + 1));
const parmi = (liste) => liste[Math.floor(alea() * liste.length)];

/** Date AAAA-MM-JJ décalée de `jours` par rapport à aujourd'hui (UTC). */
function jour(jours = 0) {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + jours)).toISOString().slice(0, 10);
}

class ErreurApi extends Error {
  constructor(methode, chemin, statut, charge) {
    super(`${methode} ${chemin} → ${statut}\n${JSON.stringify(charge, null, 2)}`);
  }
}

const sessions = new Map();

async function appel(session, methode, chemin, corps) {
  const entetes = { Accept: "application/json" };
  if (session) entetes.Authorization = `Bearer ${session.jeton}`;
  if (corps !== undefined) entetes["Content-Type"] = "application/json";
  const reponse = await fetch(`${BASE}${chemin}`, { method: methode, headers: entetes, body: corps === undefined ? undefined : JSON.stringify(corps) });
  const texte = await reponse.text();
  let charge;
  try {
    charge = texte ? JSON.parse(texte) : null;
  } catch {
    charge = texte;
  }
  if (!reponse.ok) throw new ErreurApi(methode, chemin, reponse.status, charge);
  return charge;
}
const get = async (session, chemin) => (await appel(session, "GET", chemin)).data;
const post = async (session, chemin, corps) => (await appel(session, "POST", chemin, corps ?? {})).data;

async function connexion(courriel) {
  const donnees = (await appel(null, "POST", "/auth/login", { email: courriel, password: MOT_DE_PASSE })).data;
  sessions.set(courriel, { courriel, jeton: donnees.accessToken, permissions: donnees.user.permissions ?? [] });
}

/** La session métier qui porte la permission ; `sauf` écarte l'auteur (pas d'auto-approbation). */
function acteur(permission, sauf = null) {
  const requises = Array.isArray(permission) ? permission : [permission];
  const candidats = [...sessions.values()].filter((s) => s.courriel !== sauf?.courriel && (s.permissions.includes("*") || requises.every((p) => s.permissions.includes(p))));
  const choisi = candidats.find((s) => !s.permissions.includes("*")) ?? candidats[0];
  if (!choisi) throw new Error(`Aucun compte ne porte « ${requises.join(" + ")} »`);
  return choisi;
}

const fcfa = (n) => `${Math.round(n)}.00`;

/**
 * Le programme : décalage de la date d'émission (jours) et sort de la facture.
 * Les plus anciennes, à crédit et impayées, dépassent leur échéance.
 */
const PROGRAMME = [
  [-74, "IMPAYEE"], [-66, "PARTIELLE"], [-58, "IMPAYEE"], [-47, "SOLDEE"], [-41, "PARTIELLE"], [-36, "IMPAYEE"],
  [-29, "SOLDEE"], [-28, "SOLDEE"], [-26, "PARTIELLE"], [-25, "SOLDEE"], [-23, "SOLDEE"], [-22, "IMPAYEE"],
  [-20, "SOLDEE"], [-19, "SOLDEE"], [-18, "PARTIELLE"], [-16, "SOLDEE"], [-15, "SOLDEE"], [-13, "SOLDEE"],
  [-12, "IMPAYEE"], [-11, "SOLDEE"], [-9, "SOLDEE"], [-8, "PARTIELLE"], [-7, "SOLDEE"], [-6, "SOLDEE"],
  [-5, "SOLDEE"], [-4, "IMPAYEE"], [-3, "SOLDEE"], [-2, "SOLDEE"], [-1, "PARTIELLE"],
];

async function principal() {
  console.log(`Historique de ventes — ${BASE}`);
  for (const courriel of COMPTES) await connexion(courriel);

  const vendeur = acteur("sales_orders.create");
  // Reprise : une exécution interrompue repart après la dernière commande « HIST-… » créée.
  const dejaFait = await appel(vendeur, "GET", `/ventes/commandes?q=${encodeURIComponent(MARQUEUR)}&pageSize=1`);
  const depart = dejaFait.meta?.total ?? 0;
  if (depart >= PROGRAMME.length) {
    console.log("L'historique « HIST-… » est déjà complet : rien à faire.");
    return;
  }
  if (depart > 0) console.log(`Reprise à la commande ${depart + 1} sur ${PROGRAMME.length}.`);

  const lecteur = acteur("customers.view");
  const clients = [];
  for (const c of await get(lecteur, "/clients?pageSize=100")) {
    if (c.status !== "ACTIVE") continue;
    const adresses = await get(lecteur, `/clients/${c.id}/adresses`);
    if (adresses.length > 0) clients.push({ ...c, adresseId: (adresses.find((a) => a.isDefault) ?? adresses[0]).id });
  }
  if (clients.length === 0) throw new Error("Aucun client avec adresse : lancez d'abord `npm run demo:data`.");
  const clientsCredit = clients.filter((c) => c.allowCredit);

  const stock = await get(acteur("stock.view"), "/stocks?pageSize=200");
  const vendables = stock.filter((l) => l.warehouseCode === "PRINCIPAL" && !HORS_VENTE.test(l.productName) && Number(l.quantityOnHand) - Number(l.quantityReserved) >= 120);
  if (vendables.length < 4) throw new Error("Stock vendable insuffisant : lancez d'abord `npm run demo:data`.");
  const entrepotId = vendables[0].warehouseId;

  const logisticien = acteur("deliveries.create");
  const preparateur = acteur("deliveries.update");
  const chauffeur = (await get(logisticien, "/logistique/chauffeurs?pageSize=20")).find((c) => c.status === "ACTIVE");
  const vehicule = (await get(logisticien, "/logistique/vehicules?pageSize=20")).find((v) => v.status === "ACTIVE");
  if (!chauffeur || !vehicule) throw new Error("Chauffeur ou véhicule manquant : lancez d'abord `npm run demo:data`.");
  const compteChauffeur = sessions.get("chauffeur@medpharma.local");

  const tresorier = acteur("payments.create");
  const modes = await get(tresorier, "/finance/modes-paiement");
  const especes = modes.find((m) => m.code === "ESPECES");
  const virement = modes.find((m) => m.code === "VIREMENT");
  const caisse = (await get(acteur("cash.view"), "/finance/caisses"))[0];
  const banque = (await get(acteur("bank.view"), "/finance/banques"))[0];

  const responsable = acteur("sales_orders.approve", vendeur);
  const comptable = acteur("receivables.create");
  const compteurs = { commandes: 0, factures: 0, encaissements: 0, total: 0 };

  for (let i = depart; i < PROGRAMME.length; i += 1) {
    const [decalage, sort] = PROGRAMME[i];
    // Une facture impayée ou partielle n'a de sens qu'à crédit.
    const aCredit = sort !== "SOLDEE" || alea() > 0.6;
    const client = aCredit && clientsCredit.length > 0 ? parmi(clientsCredit) : parmi(clients);
    const choisis = new Set();
    while (choisis.size < entre(2, 4)) choisis.add(parmi(vendables).productId);
    const items = [...choisis].map((productId) => ({ productId, quantity: `${entre(3, 14)}.000` }));

    const commande = await post(vendeur, "/ventes/commandes", {
      customerId: client.id,
      warehouseId: entrepotId,
      deliveryAddressId: client.adresseId,
      paymentMode: aCredit && client.allowCredit ? "CREDIT" : "CASH",
      requestedDeliveryAt: jour(1),
      customerReference: `${MARQUEUR}${String(i + 1).padStart(3, "0")}`,
      notes: "Reprise de l'historique des ventes.",
      items,
    });
    compteurs.commandes += 1;

    let etat = await post(vendeur, `/ventes/commandes/${commande.id}/confirmer`);
    if (etat.status === "PENDING_CREDIT") etat = await post(responsable, `/ventes/commandes/${commande.id}/approuver-credit`, { note: "Reprise d'historique validée." });

    const livraison = await post(logisticien, `/livraisons/depuis-commande/${commande.id}`, { plannedAt: jour(0), notes: "Reprise de l'historique des ventes." });
    await post(preparateur, `/livraisons/${livraison.id}/affecter`, { driverId: chauffeur.id, vehicleId: vehicule.id, routeName: `Tournée ${client.city ?? "N'Djamena"}`, routeOrder: (i % 8) + 1 });
    await post(preparateur, `/livraisons/${livraison.id}/preparer`, { packages: entre(1, 4) });
    await post(preparateur, `/livraisons/${livraison.id}/expedier`);
    const livreur = compteChauffeur ?? preparateur;
    await post(livreur, `/livraisons/${livraison.id}/en-transit`);
    await post(livreur, `/livraisons/${livraison.id}/livrer`, { podRecipientName: client.contactName ?? client.name, podComment: "Réception conforme au bon de livraison" });

    const brouillon = await post(comptable, `/ventes/factures/depuis-livraison/${livraison.id}`, {});
    const facture = await post(comptable, `/ventes/factures/${brouillon.id}/emettre`, { deductStock: false, issueDate: jour(decalage) });
    compteurs.factures += 1;
    compteurs.total += Number(facture.total);

    if (sort !== "IMPAYEE") {
      const total = Number(facture.total);
      // Un règlement intégral reprend le total au centime : on n'impute jamais plus que le solde.
      const montant = sort === "SOLDEE" ? facture.total : fcfa(Math.max(5, Math.round((total * entre(30, 60)) / 100 / 5) * 5));
      const parBanque = total > 400000 && banque;
      await post(tresorier, "/finance/paiements/encaissement", {
        customerId: client.id,
        paymentMethodId: parBanque ? virement.id : especes.id,
        ...(parBanque ? { bankAccountId: banque.id } : { cashAccountId: caisse.id }),
        currency: "XAF",
        amount: montant,
        paidAt: jour(Math.min(0, decalage + entre(0, 6))),
        reference: parBanque ? `VIR-${facture.number.split("-").pop()}` : null,
        notes: sort === "SOLDEE" ? "Règlement intégral" : "Acompte sur facture",
        allocations: [{ invoiceId: facture.id, amount: montant }],
      });
      compteurs.encaissements += 1;
    }
    console.log(`  ${facture.number} · ${jour(decalage)} · ${client.name} · ${facture.total} · ${sort}`);
  }

  const passe = await post(acteur("receivables.approve"), "/ventes/factures/marquer-echues");
  console.log(`\n${compteurs.commandes} commandes · ${compteurs.factures} factures (${Math.round(compteurs.total)} XAF) · ${compteurs.encaissements} encaissements · échues marquées : ${passe?.marked ?? "?"}`);
}

principal().catch((erreur) => {
  console.error(`\nÉchec : ${erreur.message}`);
  process.exit(1);
});
