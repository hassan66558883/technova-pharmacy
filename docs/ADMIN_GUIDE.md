# Guide d'administration

Deux administrations distinctes : celle **d'une pharmacie** (son
administrateur, dans le client TECHNOVA PHARMACY) et celle **de la
plateforme** (TECHNOTCHAD, dans la console).

---

## Partie 1 — Administrer sa pharmacie

### Mise en service

À la première connexion, l'administrateur termine l'assistant
**Bienvenue** : fiche de la pharmacie (raison sociale, NIF, RCCM, numéro
d'agrément, adresse, logo), horaires d'ouverture, préférences (devise, taxe,
en-tête et pied de ticket). Tant que l'assistant n'est pas terminé, le reste
de l'application reste fermé.

### Agences, entrepôts, caisses

- **Agences** : une pharmacie a au moins une agence ; plusieurs agences
  demandent la fonctionnalité *Multi-agences*. Chaque agence a son dépôt.
- **Entrepôts** : rattachés à une agence ; un entrepôt peut tolérer le stock
  négatif (déconseillé).
- **Postes de caisse** (**Caisse → Postes de caisse**, permission
  `pos.manage`) : chaque caisse vend depuis un entrepôt de son agence et verse
  ses espèces dans un *tiroir* (caisse de trésorerie). Désactiver une caisse
  exige que sa session soit close.

### Utilisateurs et rôles

| Rôle | Pour |
|---|---|
| Administrateur de la pharmacie | tout, y compris les accès |
| Gérant | toute l'activité et les approbations, sans la gestion des accès |
| Pharmacien | comptoir, ordonnances, retours, lots, expiration, réceptions |
| Caissier | ventes, sessions de caisse, clients, demandes de retour |
| Magasinier | réceptions, mouvements, transferts, inventaires |
| Comptable | paiements, dépenses, créances, dettes, rapports |

Un utilisateur a une agence de travail et, au choix, l'accès à toutes les
agences ou à une liste. Les rôles personnalisés relèvent des *Permissions
avancées*. Le nombre d'utilisateurs est plafonné par le plan.

### Paramètres utiles

- **Comptoir** : taxe (taux par défaut, prix TTC ou HT, libellé), session
  obligatoire, remise maximale sans autorisation, vente à crédit, délai
  d'annulation d'une vente, préfixes des tickets et factures.
- **Stock** : durée de vie minimale pour vendre un lot, horizon d'alerte
  d'expiration, stock négatif, quarantaine des réceptions.
- **Notifications** : alertes de rupture, d'expiration, de bons de commande,
  d'échéances ; copies par courriel ou SMS (fonctionnalité *Alertes courriel et
  SMS*).

### Abonnement et support

**Abonnement** montre le plan, les fonctionnalités, les limites, la date
d'expiration et l'historique des règlements. À l'expiration, la pharmacie
passe en **lecture seule** pendant le délai de grâce (on consulte, on
n'enregistre plus), puis l'accès est bloqué jusqu'au renouvellement.
**Support** permet d'ouvrir un ticket à TECHNOTCHAD et d'en suivre les
réponses.

---

## Partie 2 — Administrer la plateforme (console TECHNOTCHAD)

### Accès

La console est une application à part (`https://admin…`), réservée aux
comptes TECHNOTCHAD : propriétaire, administrateur, support, facturation.
Activer la 2FA (**Mon compte**) pour chaque compte.

### Créer une pharmacie

**Pharmacies → Nouvelle pharmacie** : fiche, plan, cycle de facturation,
période d'essai ou abonnement actif, et le compte de son administrateur (le
courriel est unique sur toute la plateforme ; transmettre le mot de passe
initial hors ligne). La pharmacie est créée avec son agence principale, son
dépôt, sa caisse et son tiroir, ses modes de paiement et ses rôles.

### Faire vivre un abonnement

Sur la fiche d'une pharmacie :

- **Changer de plan** : la souscription en cours est remplacée, la licence
  suit le nouveau plan (prix convenu facultatif).
- **Enregistrer un règlement** : montant, mode, référence, nombre de cycles
  couverts — la période payée et la licence sont prolongées d'autant.
- **Résilier l'abonnement** : motif obligatoire ; l'accès reste jusqu'à la
  fin de la période payée.

Chaque nuit, un abonnement dont la période est dépassée passe *en retard*
(licence en lecture seule pendant la grâce) puis *expiré* ; les pharmacies
dont la licence expire bientôt sont prévenues.

### Licence

**Modifier** : date d'expiration, délai de grâce, limites propres (vides = celles
du plan), fonctionnalités ajoutées ou retirées. **Suspendre** (motif
obligatoire) coupe immédiatement l'accès ; **Réactiver** le rend. Le statut de
la pharmacie (suspendue, résiliée) se change aussi depuis sa fiche.

### Catalogue commercial

**Plans et fonctionnalités** : prix par cycle, durée d'essai, limites,
fonctionnalités incluses. Un changement s'applique immédiatement aux
pharmacies du plan. Désactiver une fonctionnalité la retire de toutes.

### Support, annonces, paramètres

- **Support** : fil de chaque ticket, notes internes invisibles de la
  pharmacie, statut, priorité, assignation.
- **Annonces** : message à toutes les pharmacies ou à une sélection, avec
  période d'affichage.
- **Paramètres** : coordonnées du support affichées dans les pharmacies, plan
  d'essai par défaut, inscription libre, délai de grâce et alerte d'expiration
  par défaut.

### Surveillance, sauvegardes, audit

- **Vue d'ensemble** : parc, licences qui arrivent à échéance, tickets
  ouverts, connexions refusées, santé du service.
- **Sauvegardes** : dernière sauvegarde vérifiée, échecs, lancement à la
  demande, téléchargement (voir BACKUP.md).
- **Journal d'audit** : toutes les actions de la plateforme, avec
  vérification de la chaîne d'empreintes.
- **Comptes TECHNOTCHAD** : création, rôle, désactivation, réinitialisation
  du mot de passe (temporaire, à communiquer hors ligne).
