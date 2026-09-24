// Présentation TECHNOVA PHARMACY (.pptx) — pptxgenjs, icônes Lucide rendues en PNG.
import { createRequire } from "node:module";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import * as Lu from "react-icons/lu";
import sharp from "sharp";

const require = createRequire(import.meta.url);
const pptxgen = require("pptxgenjs");

import path from "node:path";
import { fileURLToPath } from "node:url";
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "docs", "AfriquePharma-Presentation.pptx");

// Palette : vert TECHNOVA PHARMACY (relevé sur le logo) dominant, vert profond, voile vert, halos vert clair.
const C = { brand: "007F31", navy: "07421E", deep: "006629", ice: "EAFAF0", ice2: "CDF2DA", ink: "11221A", muted: "4F6458", line: "DDE6E0", teal: "22B85F", white: "FFFFFF", good: "17A34A", warn: "E39400" };
const FONT = "Calibri";
const BRAND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "apps", "web", "public", "brand");
const MARK = path.join(BRAND_DIR, "mark.png");
const LOGO = path.join(BRAND_DIR, "logo-full.png");

async function icon(name, colour = C.brand, size = 256) {
  const Cmp = Lu[name];
  if (!Cmp) throw new Error(`icône inconnue : ${name}`);
  const svg = renderToStaticMarkup(createElement(Cmp, { size, color: `#${colour}`, strokeWidth: 1.75 }));
  const png = await sharp(Buffer.from(svg)).png().toBuffer();
  return "image/png;base64," + png.toString("base64");
}

const pres = new pptxgen();
pres.layout = "LAYOUT_WIDE"; // 13.33 × 7.5
pres.author = "Afrique Pharma";
pres.title = "TECHNOVA PHARMACY — Présentation";
pres.lang = "fr-FR";
const W = 13.33;
const H = 7.5;

function title(slide, text, sub) {
  slide.addText(text, { x: 0.6, y: 0.45, w: W - 1.2, h: 0.75, fontFace: FONT, fontSize: 32, bold: true, color: C.navy, isTextBox: true, margin: 0 });
  if (sub) slide.addText(sub, { x: 0.6, y: 1.15, w: W - 1.2, h: 0.4, fontFace: FONT, fontSize: 15, color: C.muted, isTextBox: true, margin: 0 });
}

function footer(slide, n) {
  slide.addText("TECHNOVA PHARMACY", { x: 0.6, y: H - 0.45, w: 4, h: 0.3, fontFace: FONT, fontSize: 10, color: C.muted, isTextBox: true, margin: 0 });
  slide.addText(String(n), { x: W - 1.6, y: H - 0.45, w: 1, h: 0.3, fontFace: FONT, fontSize: 10, color: C.muted, align: "right", isTextBox: true, margin: 0 });
}

/** Une carte : icône dans un disque, titre, description. */
async function card(slide, { x, y, w, h, icon: name, head, body, dark = false }) {
  slide.addShape(pres.ShapeType.roundRect, { x, y, w, h, rectRadius: 0.12, fill: { color: dark ? "FFFFFF" : C.white, transparency: dark ? 88 : 0 }, line: { color: dark ? "FFFFFF" : C.line, transparency: dark ? 75 : 0, width: 0.75 }, shadow: dark ? undefined : { type: "outer", color: "07421E", blur: 6, offset: 2, angle: 90, opacity: 0.08 } });
  slide.addShape(pres.ShapeType.ellipse, { x: x + 0.22, y: y + 0.22, w: 0.5, h: 0.5, fill: { color: dark ? "FFFFFF" : C.ice, transparency: dark ? 80 : 0 }, line: { color: dark ? "FFFFFF" : C.ice, transparency: dark ? 80 : 0 } });
  slide.addImage({ data: await icon(name, dark ? C.white : C.brand), x: x + 0.33, y: y + 0.33, w: 0.28, h: 0.28 });
  slide.addText(head, { x: x + 0.85, y: y + 0.2, w: w - 1.0, h: 0.5, fontFace: FONT, fontSize: 14, bold: true, color: dark ? C.white : C.navy, valign: "middle", isTextBox: true, margin: 0 });
  slide.addText(body, { x: x + 0.22, y: y + 0.85, w: w - 0.44, h: h - 1.0, fontFace: FONT, fontSize: 11.5, color: dark ? "CDF2DA" : C.ink, valign: "top", isTextBox: true, margin: 0 });
}

function stat(slide, { x, y, w, value, label, colour = C.brand, dark = false }) {
  slide.addText(value, { x, y, w, h: 0.9, fontFace: FONT, fontSize: 44, bold: true, color: dark ? C.white : colour, align: "center", isTextBox: true, margin: 0 });
  slide.addText(label, { x, y: y + 0.9, w, h: 0.5, fontFace: FONT, fontSize: 12, color: dark ? "CDF2DA" : C.muted, align: "center", isTextBox: true, margin: 0 });
}

function bullets(slide, items, opts) {
  slide.addText(items.map((t, i) => ({ text: t, options: { bullet: { indent: 14 }, breakLine: i < items.length - 1, paraSpaceAfter: 6 } })), { fontFace: FONT, fontSize: 13, color: C.ink, valign: "top", isTextBox: true, margin: 0, ...opts });
}

let n = 0;

// 1. Couverture
{
  const s = pres.addSlide();
  s.background = { color: C.navy };
  s.addShape(pres.ShapeType.ellipse, { x: 8.2, y: -2.2, w: 7.5, h: 7.5, fill: { color: C.brand }, line: { color: C.brand } });
  s.addShape(pres.ShapeType.ellipse, { x: 10.6, y: 3.9, w: 4.5, h: 4.5, fill: { color: C.teal, transparency: 55 }, line: { color: C.teal, transparency: 55 } });
  s.addImage({ path: MARK, x: 0.7, y: 0.65, w: 0.7, h: 0.7 });
  s.addText("TECHNOVA PHARMACY", { x: 1.55, y: 0.7, w: 6, h: 0.6, fontFace: FONT, fontSize: 18, bold: true, color: C.white, valign: "middle", isTextBox: true, margin: 0 });
  s.addText("Le système de gestion complet du distributeur médical et pharmaceutique", { x: 0.7, y: 2.3, w: 8.2, h: 1.9, fontFace: FONT, fontSize: 38, bold: true, color: C.white, valign: "top", isTextBox: true, margin: 0 });
  s.addText("Catalogue · Stock et lots FEFO · Achats et importations · Ventes · Livraisons · Finance et comptabilité · Réglementation · Rapports", { x: 0.7, y: 4.45, w: 8, h: 0.9, fontFace: FONT, fontSize: 15, color: "9FE4B8", isTextBox: true, margin: 0 });
  s.addImage({ path: LOGO, x: 9.35, y: 0.75, w: 3.5, h: 3.5 * (427 / 520) });
  s.addText("Présentation · septembre 2026 · Interface en français et en arabe", { x: 0.7, y: H - 0.95, w: 8, h: 0.4, fontFace: FONT, fontSize: 12, color: "5FD08C", isTextBox: true, margin: 0 });
  s.addNotes("Ouverture : TECHNOVA PHARMACY remplace les tableurs et les outils dispersés par un seul système où chaque mouvement laisse une trace.");
}

// 2. Le constat
{
  const s = pres.addSlide();
  n = 2;
  title(s, "Le constat", "Ce qui coûte cher à un distributeur médical aujourd'hui");
  const rows = [
    ["LuFileSpreadsheet", "Des tableurs qui se contredisent", "Stock, ventes et caisse tenus séparément : personne n'a le même chiffre au même moment."],
    ["LuCalendarX", "Des lots qui expirent en rayon", "Sans suivi par lot, on vend le plus récent et on jette le plus ancien."],
    ["LuBadgeAlert", "Des créances qui dérivent", "Les limites de crédit ne sont pas appliquées, les relances arrivent trop tard."],
    ["LuShieldOff", "Aucune traçabilité", "Impossible de dire qui a modifié quoi, ni de répondre à un rappel de produit en une heure."],
  ];
  let y = 1.85;
  for (const [ic, head, body] of rows) {
    s.addShape(pres.ShapeType.ellipse, { x: 0.7, y: y + 0.05, w: 0.7, h: 0.7, fill: { color: C.ice }, line: { color: C.ice } });
    s.addImage({ data: await icon(ic, C.brand), x: 0.87, y: y + 0.22, w: 0.36, h: 0.36 });
    s.addText(head, { x: 1.7, y, w: 10.5, h: 0.4, fontFace: FONT, fontSize: 17, bold: true, color: C.navy, isTextBox: true, margin: 0 });
    s.addText(body, { x: 1.7, y: y + 0.4, w: 10.5, h: 0.5, fontFace: FONT, fontSize: 13, color: C.ink, isTextBox: true, margin: 0 });
    y += 1.25;
  }
  footer(s, n);
}

// 3. La réponse : un seul système
{
  const s = pres.addSlide();
  n = 3;
  title(s, "Un seul système, une seule vérité", "Chaque module alimente les autres : rien n'est ressaisi, rien n'est perdu");
  const mods = [
    ["LuPackage", "Catalogue", "Produits, codes-barres, QR d'enregistrement vérifiable, catégories, marques, fabricants, unités, taxes."],
    ["LuWarehouse", "Stock et lots", "Multi-entrepôts, zones, lots et expirations, FEFO, transferts, inventaires."],
    ["LuShoppingCart", "Achats et importations", "Demandes, devis comparés, bons de commande, réceptions, contrôle qualité, coût rendu."],
    ["LuReceipt", "Ventes", "Devis, commandes, contrôle de crédit, factures, avoirs, retours, tarifs."],
    ["LuTruck", "Livraisons", "Préparation, tournées, preuve de livraison avec signature et photo."],
    ["LuLandmark", "Finance et comptabilité", "Créances, dettes, caisse, banque, dépenses, écritures automatiques."],
    ["LuShieldCheck", "Réglementation", "Documents, conformité produit, rappels de lots."],
    ["LuChartColumn", "Rapports et tableau de bord", "27 rapports filtrables, export CSV et Excel, indicateurs en direct."],
  ];
  const cw = 2.95;
  const ch = 2.25;
  for (let i = 0; i < mods.length; i += 1) {
    const [ic, head, body] = mods[i];
    const x = 0.6 + (i % 4) * (cw + 0.2);
    const y = 1.8 + Math.floor(i / 4) * (ch + 0.25);
    await card(s, { x, y, w: cw, h: ch, icon: ic, head, body });
  }
  footer(s, n);
}

// 4. Le parcours d'une marchandise
{
  const s = pres.addSlide();
  n = 4;
  title(s, "Le parcours d'une marchandise", "Du bon de commande fournisseur à l'encaissement, chaque étape est un document numéroté");
  const steps = [
    ["LuClipboardList", "Demande d'achat", "MED-DA"],
    ["LuFileCheck", "Bon de commande", "MED-BCF"],
    ["LuPackageCheck", "Réception en quarantaine", "MED-BR"],
    ["LuFlaskConical", "Contrôle qualité", "Lot libéré"],
    ["LuShoppingBag", "Commande client", "MED-CMD"],
    ["LuTruck", "Livraison + preuve", "MED-BL"],
    ["LuFileText", "Facture", "MED-FAC"],
    ["LuCoins", "Paiement", "MED-REC"],
  ];
  const sw = 1.42;
  const gap = 0.12;
  const y = 2.4;
  for (let i = 0; i < steps.length; i += 1) {
    const [ic, head, code] = steps[i];
    const x = 0.6 + i * (sw + gap);
    s.addShape(pres.ShapeType.roundRect, { x, y, w: sw, h: 2.0, rectRadius: 0.1, fill: { color: i % 2 === 0 ? C.brand : C.deep }, line: { color: i % 2 === 0 ? C.brand : C.deep } });
    s.addImage({ data: await icon(ic, C.white), x: x + sw / 2 - 0.22, y: y + 0.25, w: 0.44, h: 0.44 });
    s.addText(head, { x: x + 0.08, y: y + 0.8, w: sw - 0.16, h: 0.7, fontFace: FONT, fontSize: 11.5, bold: true, color: C.white, align: "center", valign: "top", isTextBox: true, margin: 0 });
    s.addText(code, { x: x + 0.08, y: y + 1.5, w: sw - 0.16, h: 0.35, fontFace: FONT, fontSize: 10, color: "9FE4B8", align: "center", isTextBox: true, margin: 0 });
    s.addText(String(i + 1), { x: x + sw - 0.4, y: y - 0.2, w: 0.4, h: 0.4, fontFace: FONT, fontSize: 11, bold: true, color: C.navy, align: "center", valign: "middle", fill: { color: C.white }, line: { color: C.line }, isTextBox: true, margin: 0, shape: pres.ShapeType.ellipse });
  }
  s.addText([
    { text: "Le stock ne bouge jamais sans document. ", options: { bold: true, color: C.navy } },
    { text: "Réception, vente, transfert, ajustement, retour : chaque mouvement porte son lot, son coût, son auteur et son document d'origine, dans un journal qui ne peut pas être modifié. Les écritures comptables se génèrent au passage : achat à la réception, vente à la facture, encaissement au paiement." },
  ], { x: 0.6, y: 5.0, w: W - 1.2, h: 1.4, fontFace: FONT, fontSize: 13.5, color: C.ink, valign: "top", isTextBox: true, margin: 0 });
  footer(s, n);
}

// 5. Stock et lots — FEFO
{
  const s = pres.addSlide();
  n = 5;
  title(s, "Le stock, lot par lot", "Rien ne se vend sans un lot libéré et suffisamment loin de sa date d'expiration");
  bullets(s, [
    "Chaque lot porte son numéro, sa date d'expiration et son statut qualité : reçu, quarantaine, contrôle, libéré, bloqué, expiré, rappelé, détruit.",
    "FEFO automatique : la commande réserve d'abord les lots qui expirent en premier, jamais un lot bloqué ou en quarantaine.",
    "Zones d'entrepôt : réception, standard, chaîne du froid, quarantaine, endommagés, expirés, expédition ; emplacements étiquetés Code 128.",
    "Une passe de nuit marque les lots périmés, alerte sur les seuils bas et sur les expirations à 30, 60 et 90 jours.",
    "Ajustements avec motif obligatoire ; au-delà d'un seuil de valeur, approbation du responsable entrepôt.",
  ], { x: 0.6, y: 1.85, w: 7.2, h: 4.6 });
  s.addShape(pres.ShapeType.roundRect, { x: 8.3, y: 1.85, w: 4.45, h: 4.6, rectRadius: 0.14, fill: { color: C.navy }, line: { color: C.navy } });
  s.addText("Quatre horizons d'expiration", { x: 8.6, y: 2.05, w: 3.9, h: 0.4, fontFace: FONT, fontSize: 13, bold: true, color: "9FE4B8", isTextBox: true, margin: 0 });
  const horizons = [["Expiré", "bloqué et sorti de la vente", "EA5A50"], ["≤ 30 jours", "alerte critique, écoulement prioritaire", "E8A83A"], ["≤ 60 jours", "surveillance, promotion possible", "F5CD7E"], ["≤ 90 jours", "information, planification des achats", "7EE0A4"]];
  let hy = 2.6;
  for (const [h, d, col] of horizons) {
    s.addShape(pres.ShapeType.ellipse, { x: 8.65, y: hy + 0.12, w: 0.22, h: 0.22, fill: { color: col }, line: { color: col } });
    s.addText(h, { x: 9.0, y: hy, w: 3.5, h: 0.4, fontFace: FONT, fontSize: 15, bold: true, color: C.white, isTextBox: true, margin: 0 });
    s.addText(d, { x: 9.0, y: hy + 0.38, w: 3.5, h: 0.4, fontFace: FONT, fontSize: 11.5, color: "CDF2DA", isTextBox: true, margin: 0 });
    hy += 0.92;
  }
  footer(s, n);
}

// 6. Ventes et crédit
{
  const s = pres.addSlide();
  n = 6;
  title(s, "Vendre sans perdre le contrôle", "Le crédit client est une règle du système, pas une bonne intention");
  const cols = [
    ["LuUserCheck", "Contrôle de crédit", "Limite, échéance et vente à crédit définies par client. Une commande qui dépasse la limite attend la validation du responsable commercial."],
    ["LuLock", "Facture immuable", "Une facture émise ne se modifie plus : elle s'annule et se refait. Les avoirs s'imputent facture par facture."],
    ["LuRotateCcw", "Retours en quarantaine", "Tout retour client entre en quarantaine, passe au contrôle qualité, puis est libéré ou bloqué. Jamais directement en stock vendable."],
  ];
  for (let i = 0; i < cols.length; i += 1) {
    const [ic, head, body] = cols[i];
    await card(s, { x: 0.6 + i * 4.1, y: 1.85, w: 3.9, h: 2.9, icon: ic, head, body });
  }
  s.addShape(pres.ShapeType.roundRect, { x: 0.6, y: 5.0, w: W - 1.2, h: 1.5, rectRadius: 0.12, fill: { color: C.ice }, line: { color: "9FE4B8", width: 0.75 } });
  s.addImage({ data: await icon("LuSmartphone", C.brand), x: 0.9, y: 5.35, w: 0.8, h: 0.8 });
  s.addText([
    { text: "L'espace commercial, sur le téléphone. ", options: { bold: true, color: C.navy } },
    { text: "Visites du jour avec position GPS, commandes, ventes du mois face à l'objectif, encaissements, meilleurs clients, prospects à convertir et commissions. Un commercial ne voit que ses clients." },
  ], { x: 1.9, y: 5.15, w: W - 2.7, h: 1.2, fontFace: FONT, fontSize: 13, color: C.ink, valign: "middle", isTextBox: true, margin: 0 });
  footer(s, n);
}

// 7. Livraisons
{
  const s = pres.addSlide();
  n = 7;
  title(s, "Livrer, prouver, encaisser", "La marchandise sort du stock à l'expédition ; la preuve de livraison clôt la boucle");
  const flow = ["Bon de livraison depuis la commande réservée", "Chauffeur et véhicule affectés", "Liste de préparation et d'emballage", "Expédition : sortie de stock", "Preuve : nom, signature, photo, position", "Facture générée depuis la livraison"];
  for (let i = 0; i < flow.length; i += 1) {
    const y = 1.9 + i * 0.72;
    s.addShape(pres.ShapeType.ellipse, { x: 0.7, y: y + 0.08, w: 0.42, h: 0.42, fill: { color: C.brand }, line: { color: C.brand } });
    s.addText(String(i + 1), { x: 0.7, y: y + 0.08, w: 0.42, h: 0.42, fontFace: FONT, fontSize: 12, bold: true, color: C.white, align: "center", valign: "middle", isTextBox: true, margin: 0 });
    s.addText(flow[i], { x: 1.3, y, w: 6.2, h: 0.58, fontFace: FONT, fontSize: 14, color: C.ink, valign: "middle", isTextBox: true, margin: 0 });
  }
  await card(s, { x: 8.1, y: 1.85, w: 4.6, h: 2.15, icon: "LuQrCode", head: "Vérification par QR", body: "Le QR du bon de livraison permet au client de vérifier la livraison sans compte, depuis son téléphone." });
  await card(s, { x: 8.1, y: 4.25, w: 4.6, h: 2.15, icon: "LuMapPinned", head: "Tournée du chauffeur", body: "Écran conçu pour le téléphone : livraisons du jour, itinéraire, échec avec motif (la marchandise revient en stock)." });
  footer(s, n);
}

// 8. Finance et comptabilité
{
  const s = pres.addSlide();
  n = 8;
  title(s, "La finance sans ressaisie", "Chaque document métier écrit lui-même sa ligne comptable");
  const items = [
    ["LuHandCoins", "Créances", "Balance âgée 0–30, 31–60, 61–90, + 90 jours ; relevés de compte imprimables ; relances."],
    ["LuWallet", "Dettes", "Échéancier fournisseurs, factures créées à la réception, décaissements autorisés au-delà d'un seuil."],
    ["LuBanknote", "Caisse et banque", "Soldes, dépôts, retraits, transferts, rapprochement bancaire, mouvements en ajout seul."],
    ["LuBookOpen", "Comptabilité", "Plan SYSCOHADA, journaux VTE, ACH, CAI, BQ, OD, STK ; grand livre, balance, résultat."],
  ];
  for (let i = 0; i < items.length; i += 1) {
    const [ic, head, body] = items[i];
    await card(s, { x: 0.6 + (i % 2) * 4.0, y: 1.85 + Math.floor(i / 2) * 2.35, w: 3.8, h: 2.15, icon: ic, head, body });
  }
  s.addChart(pres.ChartType.bar, [{ name: "Écritures automatiques", labels: ["Facture client", "Avoir", "Réception", "Facture fournisseur", "Encaissement", "Décaissement", "Ajustement"], values: [2, 1, 2, 1, 1, 1, 1] }], {
    x: 8.6, y: 1.85, w: 4.15, h: 4.5, barDir: "bar", chartColors: [C.brand], showTitle: true, title: "Lignes d'écriture par document", titleFontSize: 12, titleColor: C.navy, titleFontFace: FONT,
    showValue: true, dataLabelPosition: "outEnd", dataLabelFontSize: 10, dataLabelColor: C.ink, catAxisLabelColor: C.ink, catAxisLabelFontSize: 10, valAxisHidden: true, valGridLine: { style: "none" }, catGridLine: { style: "none" }, showLegend: false,
  });
  footer(s, n);
}

// 9. Sécurité et traçabilité
{
  const s = pres.addSlide();
  n = 9;
  s.background = { color: C.navy };
  s.addText("Sécurité et traçabilité", { x: 0.6, y: 0.45, w: W - 1.2, h: 0.75, fontFace: FONT, fontSize: 32, bold: true, color: C.white, isTextBox: true, margin: 0 });
  s.addText("Conçu pour répondre à « qui a fait quoi, quand » en quelques secondes", { x: 0.6, y: 1.15, w: W - 1.2, h: 0.4, fontFace: FONT, fontSize: 15, color: "9FE4B8", isTextBox: true, margin: 0 });
  const secs = [
    ["LuKeyRound", "Authentification forte", "Mots de passe hachés, verrouillage après cinq échecs, jetons courts avec rafraîchissement, double authentification par application (TOTP) et codes de secours."],
    ["LuUsers", "Rôles et permissions", "13 rôles livrés, 43 modules, permissions fines par action, vérifiées à chaque requête. Un commercial ne voit que ses clients."],
    ["LuLink", "Journal d'audit chaîné", "Chaque action est enregistrée avec son empreinte et celle de l'entrée précédente : une altération se détecte à la vérification."],
    ["LuDatabaseBackup", "Sauvegardes vérifiées", "Sauvegarde quotidienne, restaurée automatiquement sur une base de contrôle : une sauvegarde n'est valide que si elle se restaure."],
    ["LuFileLock2", "Documents immuables", "Factures, paiements, écritures et mouvements de stock sont protégés par la base elle-même : ni modification ni suppression."],
    ["LuGlobe", "Déploiement maîtrisé", "Conteneurs Docker, Nginx et HTTPS, PostgreSQL, secrets hors du code, limitation de débit, en-têtes de sécurité."],
  ];
  for (let i = 0; i < secs.length; i += 1) {
    const [ic, head, body] = secs[i];
    await card(s, { x: 0.6 + (i % 3) * 4.1, y: 1.85 + Math.floor(i / 3) * 2.4, w: 3.9, h: 2.2, icon: ic, head, body, dark: true });
  }
  s.addText("TECHNOVA PHARMACY", { x: 0.6, y: H - 0.45, w: 4, h: 0.3, fontFace: FONT, fontSize: 10, color: "5FD08C", isTextBox: true, margin: 0 });
  s.addText(String(n), { x: W - 1.6, y: H - 0.45, w: 1, h: 0.3, fontFace: FONT, fontSize: 10, color: "5FD08C", align: "right", isTextBox: true, margin: 0 });
}

// 10. Réglementation et rappels
{
  const s = pres.addSlide();
  n = 10;
  title(s, "Réglementation et rappels de produits", "Un rappel se traite en minutes, pas en jours");
  bullets(s, [
    "Documents réglementaires : autorisations, enregistrements produits, licences, certificats fabricants et d'importation, avec expiration et alertes.",
    "Statut de conformité par produit : enregistré, en cours, expiré, non requis.",
    "Rappel de produit : les lots concernés sont bloqués immédiatement dans tous les entrepôts.",
    "Les clients qui ont reçu ces lots sont listés automatiquement à partir des livraisons.",
    "La récupération est suivie lot par lot jusqu'au rapport de clôture.",
    "QR d'enregistrement sur chaque produit : quiconque le scanne voit l'identité, le fabricant, le distributeur et le statut d'enregistrement, sans prix ni stock.",
  ], { x: 0.6, y: 1.85, w: 7.4, h: 4.6 });
  const steps = ["Déclarer le rappel", "Lots bloqués", "Clients identifiés", "Récupération suivie", "Rapport de clôture"];
  for (let i = 0; i < steps.length; i += 1) {
    const y = 1.95 + i * 0.9;
    s.addShape(pres.ShapeType.roundRect, { x: 8.5, y, w: 4.2, h: 0.72, rectRadius: 0.1, fill: { color: i === 0 ? C.brand : C.ice }, line: { color: i === 0 ? C.brand : "9FE4B8" } });
    s.addText(`${i + 1}.  ${steps[i]}`, { x: 8.7, y, w: 3.9, h: 0.72, fontFace: FONT, fontSize: 14, bold: true, color: i === 0 ? C.white : C.navy, valign: "middle", isTextBox: true, margin: 0 });
  }
  footer(s, n);
}

// 11. Tableau de bord
{
  const s = pres.addSlide();
  n = 11;
  title(s, "Le tableau de bord de la direction", "Ventes, stock, finance et opérations sur un seul écran, actualisés toutes les deux minutes");
  s.addShape(pres.ShapeType.roundRect, { x: 0.6, y: 1.8, w: W - 1.2, h: 1.55, rectRadius: 0.14, fill: { color: C.brand }, line: { color: C.brand } });
  const tiles = [["Chiffre d'affaires du mois", "+12,3 % vs mois précédent"], ["Commandes du mois", "Panier moyen affiché"], ["Ventes du jour", "vs hier"], ["Chiffre d'affaires annuel", "vs année précédente"]];
  for (let i = 0; i < tiles.length; i += 1) {
    const x = 0.8 + i * 3.02;
    s.addShape(pres.ShapeType.roundRect, { x, y: 1.95, w: 2.85, h: 1.25, rectRadius: 0.1, fill: { color: C.white, transparency: 85 }, line: { color: C.white, transparency: 70 } });
    s.addText(tiles[i][0].toUpperCase(), { x: x + 0.15, y: 2.02, w: 2.55, h: 0.3, fontFace: FONT, fontSize: 9, bold: true, color: "CDF2DA", isTextBox: true, margin: 0 });
    s.addText("● ● ●", { x: x + 0.15, y: 2.35, w: 2.55, h: 0.4, fontFace: FONT, fontSize: 16, bold: true, color: C.white, isTextBox: true, margin: 0 });
    s.addText(tiles[i][1], { x: x + 0.15, y: 2.78, w: 2.55, h: 0.3, fontFace: FONT, fontSize: 9.5, color: "9FE4B8", isTextBox: true, margin: 0 });
  }
  s.addChart(pres.ChartType.line, [{ name: "Ventes (kFCFA)", labels: ["S1", "S2", "S3", "S4", "S5", "S6", "S7", "S8"], values: [420, 465, 440, 510, 560, 545, 610, 640] }], {
    x: 0.6, y: 3.55, w: 7.6, h: 2.85, chartColors: [C.brand], lineSize: 2.5, lineDataSymbol: "circle", lineDataSymbolSize: 6, showTitle: true, title: "Évolution des ventes (exemple)", titleFontSize: 12, titleColor: C.navy, titleFontFace: FONT,
    catAxisLabelColor: C.muted, valAxisLabelColor: C.muted, catAxisLabelFontSize: 10, valAxisLabelFontSize: 10, valGridLine: { color: C.line, size: 0.5 }, catGridLine: { style: "none" }, showLegend: false,
  });
  s.addChart(pres.ChartType.doughnut, [{ name: "Commandes", labels: ["Livrées", "Réservées", "En attente de crédit", "Brouillon", "Annulées"], values: [58, 22, 8, 7, 5] }], {
    x: 8.4, y: 3.55, w: 4.35, h: 2.85, chartColors: [C.good, "1590B8", C.warn, "91A399", "DE3A30"], holeSize: 60, showTitle: true, title: "Commandes par statut (exemple)", titleFontSize: 12, titleColor: C.navy, titleFontFace: FONT,
    showLegend: true, legendPos: "r", legendFontSize: 9, legendColor: C.ink, showPercent: true, dataLabelFontSize: 9, dataLabelColor: C.white,
  });
  footer(s, n);
}

// 12. Rapports
{
  const s = pres.addSlide();
  n = 12;
  title(s, "27 rapports, tous filtrables et exportables", "Période, entrepôt, client, fournisseur, produit · CSV, Excel, impression");
  const groups = [
    ["LuTrendingUp", "Ventes (7)", "Journalières, mensuelles, par produit, par client, par commercial, par catégorie, par entrepôt."],
    ["LuBoxes", "Stocks (9)", "État, valorisation, mouvements, lots, expiration, stock faible, rotation lente, dormant, taux de rotation."],
    ["LuPiggyBank", "Finance (7)", "Créances, dettes, encaissements, dépenses, compte de résultat, trésorerie, marge brute."],
    ["LuShoppingCart", "Achats (4)", "Commandes fournisseurs, achats par fournisseur, produits achetés, performance des fournisseurs."],
  ];
  for (let i = 0; i < groups.length; i += 1) {
    const [ic, head, body] = groups[i];
    await card(s, { x: 0.6 + i * 3.1, y: 1.85, w: 2.95, h: 2.7, icon: ic, head, body });
  }
  s.addChart(pres.ChartType.bar, [{ name: "Rapports", labels: ["Ventes", "Stocks", "Finance", "Achats"], values: [7, 9, 7, 4] }], {
    x: 0.6, y: 4.75, w: W - 1.2, h: 1.7, barDir: "bar", chartColors: [C.brand], showValue: true, dataLabelPosition: "outEnd", dataLabelFontSize: 10, dataLabelColor: C.ink, catAxisLabelColor: C.ink, catAxisLabelFontSize: 10, valAxisHidden: true, valGridLine: { style: "none" }, catGridLine: { style: "none" }, showLegend: false, showTitle: false,
  });
  footer(s, n);
}

// 13. Deux langues, tous les écrans
{
  const s = pres.addSlide();
  n = 13;
  title(s, "Français et arabe, sur tous les écrans", "Le choix de langue est enregistré dans le profil ; l'arabe passe l'interface en droite-à-gauche");
  await card(s, { x: 0.6, y: 1.85, w: 3.9, h: 2.4, icon: "LuLanguages", head: "Interface bilingue", body: "Menus, formulaires, messages d'erreur, notifications et documents imprimés existent dans les deux langues. Aucun texte en anglais." });
  await card(s, { x: 4.7, y: 1.85, w: 3.9, h: 2.4, icon: "LuPrinter", head: "Documents officiels", body: "Devis, factures, bons de livraison, reçus, relevés et rapports s'impriment dans la langue active, avec l'en-tête et le logo de la société." });
  await card(s, { x: 8.8, y: 1.85, w: 3.9, h: 2.4, icon: "LuSmartphone", head: "Application installable", body: "Installée sur téléphone depuis le navigateur ; écrans Vente, Stock, Livraison et Espace commercial pensés pour le tactile ; scanner intégré." });
  s.addShape(pres.ShapeType.roundRect, { x: 0.6, y: 4.5, w: W - 1.2, h: 1.9, rectRadius: 0.12, fill: { color: C.navy }, line: { color: C.navy } });
  s.addText("Tableau de bord", { x: 1.0, y: 4.75, w: 5, h: 0.5, fontFace: FONT, fontSize: 22, bold: true, color: C.white, isTextBox: true, margin: 0 });
  s.addText("Bonjour, voici l'état de l'activité.", { x: 1.0, y: 5.3, w: 5, h: 0.4, fontFace: FONT, fontSize: 13, color: "9FE4B8", isTextBox: true, margin: 0 });
  s.addText("لوحة القيادة", { x: 7.3, y: 4.75, w: 5, h: 0.5, fontFace: "Arial", fontSize: 22, bold: true, color: C.white, align: "right", rtlMode: true, isTextBox: true, margin: 0 });
  s.addText("مرحباً، هذه حالة النشاط.", { x: 7.3, y: 5.3, w: 5, h: 0.4, fontFace: "Arial", fontSize: 13, color: "9FE4B8", align: "right", rtlMode: true, isTextBox: true, margin: 0 });
  s.addShape(pres.ShapeType.line, { x: 6.66, y: 4.8, w: 0, h: 1.3, line: { color: "5FD08C", width: 0.75 } });
  footer(s, n);
}

// 14. Chiffres clés
{
  const s = pres.addSlide();
  n = 14;
  title(s, "Un système livré et vérifié", "Ce qui existe aujourd'hui, mesuré");
  const stats = [["462", "routes d'API documentées"], ["250", "tests automatisés côté serveur"], ["27", "rapports filtrables et exportables"], ["13", "rôles prêts à l'emploi"], ["2", "langues : français et arabe"], ["1", "parcours complet testé de bout en bout"]];
  for (let i = 0; i < stats.length; i += 1) {
    const x = 0.6 + (i % 3) * 4.1;
    const y = 2.0 + Math.floor(i / 3) * 2.2;
    s.addShape(pres.ShapeType.roundRect, { x, y, w: 3.9, h: 1.9, rectRadius: 0.12, fill: { color: i % 2 === 0 ? C.ice : C.white }, line: { color: C.line, width: 0.75 } });
    stat(s, { x, y: y + 0.25, w: 3.9, value: stats[i][0], label: stats[i][1] });
  }
  footer(s, n);
}

// 15. Mise en service
{
  const s = pres.addSlide();
  n = 15;
  title(s, "Mise en service", "Quatre étapes pour démarrer avec vos données");
  const steps = [
    ["LuBuilding2", "Paramétrer la société", "Raison sociale, logo, devise, taxes, entrepôts et zones, numérotation, seuils d'approbation."],
    ["LuUsers", "Créer les comptes", "Utilisateurs et rôles ; double authentification recommandée pour la direction et la finance."],
    ["LuUpload", "Importer les données", "Produits, clients, fournisseurs, prix et stock initial depuis CSV ou Excel : validation, aperçu, erreurs ligne par ligne, puis confirmation."],
    ["LuRocket", "Démarrer", "Premières réceptions, premières ventes ; la comptabilité et les rapports se remplissent seuls."],
  ];
  for (let i = 0; i < steps.length; i += 1) {
    const [ic, head, body] = steps[i];
    const y = 1.85 + i * 1.15;
    s.addShape(pres.ShapeType.ellipse, { x: 0.7, y: y + 0.05, w: 0.8, h: 0.8, fill: { color: C.brand }, line: { color: C.brand } });
    s.addImage({ data: await icon(ic, C.white), x: 0.9, y: y + 0.25, w: 0.4, h: 0.4 });
    s.addText(`${i + 1}. ${head}`, { x: 1.8, y, w: 10.8, h: 0.42, fontFace: FONT, fontSize: 17, bold: true, color: C.navy, isTextBox: true, margin: 0 });
    s.addText(body, { x: 1.8, y: y + 0.42, w: 10.8, h: 0.5, fontFace: FONT, fontSize: 13, color: C.ink, isTextBox: true, margin: 0 });
  }
  footer(s, n);
}

// 16. Clôture
{
  const s = pres.addSlide();
  n = 16;
  s.background = { color: C.navy };
  s.addShape(pres.ShapeType.ellipse, { x: -2.5, y: 3.5, w: 7, h: 7, fill: { color: C.brand }, line: { color: C.brand } });
  s.addShape(pres.ShapeType.ellipse, { x: 10.5, y: -2.5, w: 5, h: 5, fill: { color: C.teal, transparency: 55 }, line: { color: C.teal, transparency: 55 } });
  s.addImage({ path: MARK, x: 0.7, y: 0.65, w: 0.7, h: 0.7 });
  s.addText("TECHNOVA PHARMACY", { x: 1.55, y: 0.7, w: 6, h: 0.6, fontFace: FONT, fontSize: 18, bold: true, color: C.white, valign: "middle", isTextBox: true, margin: 0 });
  s.addText("Un système. Une source de vérité. Le contrôle complet.", { x: 0.7, y: 2.4, w: 11.5, h: 1.6, fontFace: FONT, fontSize: 40, bold: true, color: C.white, isTextBox: true, margin: 0 });
  s.addText("Merci de votre attention. Le guide utilisateur et le guide administrateur accompagnent cette présentation.", { x: 0.7, y: 4.2, w: 9, h: 0.8, fontFace: FONT, fontSize: 16, color: "9FE4B8", isTextBox: true, margin: 0 });
  s.addNotes("Clôture : rappeler les deux guides livrés (utilisateur, administrateur) et proposer une démonstration sur les données de démonstration.");
}

await pres.writeFile({ fileName: OUT });
console.log("écrit :", OUT);
