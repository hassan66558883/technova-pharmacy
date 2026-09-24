# Guide utilisateur

TECHNOVA PHARMACY s'ouvre dans un navigateur (ordinateur, tablette) et peut
s'installer comme une application. Chaque personne a son propre compte : ce
qu'elle voit dépend de son rôle et de son agence.

## Se connecter

Adresse courriel et mot de passe ; si la vérification en deux étapes est
activée, le code de l'application d'authentification. Après une période
d'inactivité fixée par la pharmacie, le poste se déconnecte tout seul.
**Profil** : langue (français ou anglais), mot de passe, 2FA, sessions
ouvertes. Le sélecteur en haut de l'écran change l'agence de travail quand on
en a plusieurs.

## Vendre au comptoir (Caisse)

1. **Ouvrir la session** : compter le fond de caisse et le saisir.
2. **Ajouter les produits** : scanner le code-barres (Entrée l'ajoute) ou
   rechercher par nom, DCI ou code. Chaque résultat montre le prix, le stock
   vendable et l'expiration la plus proche ; un produit sur ordonnance porte
   le badge *Ordonnance*.
3. **Ajuster** quantités et remises. Au-delà de la remise maximale du
   comptoir, il faut l'autorisation d'accorder une remise.
4. **Client** : facultatif (nom libre pour un client de passage). Un client
   enregistré apporte sa remise de base et, s'il y est autorisé, le crédit.
5. **Encaisser** : par défaut tout en espèces ; *Répartir* pour un paiement
   mixte (Mobile Money, carte… avec leur référence). Saisir les espèces
   remises pour que la monnaie s'affiche. Un reste non encaissé passe au
   crédit du client, dans sa limite.
6. **Imprimer** le ticket, ou la facture si elle a été demandée.

Les lots sont choisis automatiquement : ceux qui expirent en premier, jamais
un lot périmé, bloqué ou en quarantaine.

**Clôturer la session** en fin de service : l'écran affiche les espèces
attendues (fond + encaissements en espèces) ; saisir le comptage réel. L'écart
éventuel est enregistré.

## Délivrer une ordonnance

- **Ordonnances → Nouvelle ordonnance** : patient (ou client), médecin,
  date, validité, lignes prescrites (produit du catalogue ou libellé libre,
  posologie, quantité). Les allergies connues du client sont rappelées.
- À la caisse, **Délivrer une ordonnance** charge ce qui reste à servir.
  L'ordonnance peut être délivrée en plusieurs fois ; elle passe *délivrée en
  partie* puis *délivrée*. Une ordonnance expirée ou annulée ne se délivre
  plus, et une ordonnance déjà servie ne se modifie plus.

## Ventes, annulations, retours

- **Ventes** : tous les tickets et factures, avec les lots servis et les
  encaissements. *Émettre la facture* attribue un numéro de facture à un
  ticket. Onglet *Sessions de caisse* : l'historique des clôtures et écarts.
- **Annuler une vente** (motif obligatoire) remet le stock lot par lot et
  rembourse ; passé le délai d'annulation ou après la clôture de la session, il
  faut un responsable.
- **Faire un retour** : depuis la vente, choisir les lots et quantités
  rapportés et leur état (revendable, abîmé, périmé). Le retour est approuvé
  par un pharmacien ou un gérant : le produit revendable revient en stock,
  l'abîmé ou périmé est sorti en perte ; la dette du client baisse d'abord et
  seul le surplus est remboursé.

## Stock

- **Stocks** : quantités par entrepôt, lot et emplacement.
- **Lots** : statut (reçu, quarantaine, contrôle qualité, libéré, bloqué,
  rappelé, expiré, détruit) ; seul un lot libéré se vend.
- **Expiration** : les lots qui arrivent à échéance ; chaque nuit, les lots
  périmés passent *expirés* et des alertes sont envoyées.
- **Mouvements** : le journal de chaque entrée et sortie, avec le solde après.
- **Transferts**, **Ajustements** (approuvés au-delà d'un seuil),
  **Inventaires** (comptage, écarts, validation).

## Achats

**Fournisseurs**, **Bons de commande** (approbation au-delà d'un seuil, envoi,
réceptions partielles), **Réceptions** (lots, dates d'expiration, contrôle
qualité, facture fournisseur), **Retours fournisseurs**.

## Clients et finances

- **Clients** : fiche, allergies, crédit autorisé et limite, relevé.
- **Paiements** : encaisser une vente à crédit, payer un fournisseur, reçu
  imprimable.
- **Dépenses** (approuvées), **Caisses** et **Banques** (mouvements, soldes),
  **Dettes** fournisseurs.

## Rapports

Ventes (jour, mois, produit, client, caissier, catégorie, agence, mode de
paiement), marges, stock, expirations, achats, finances. Chaque rapport se
filtre (période, agence…) et s'exporte en Excel ou PDF.

## Notifications et abonnement

La cloche regroupe les alertes : ruptures, expirations, approbations en
attente, fin d'abonnement. Si l'abonnement expire, la pharmacie passe en
lecture seule pendant le délai de grâce : on consulte, on n'enregistre plus —
l'administrateur renouvelle auprès de TECHNOTCHAD (**Abonnement**,
**Support**).
