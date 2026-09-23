# Architecture

Afrique Pharma ERP est un système autonome : un client web, une API et une base
PostgreSQL, sans progiciel tiers, sans Odoo, sans service externe obligatoire.

```
Navigateurs (LAN, smartphones, PWA)
        │ HTTPS
      Nginx              sert le client construit, transmet /api à l'API
        │
   API NestJS            contrôleurs → services (transactions + audit) → Prisma
        │
   PostgreSQL            une base, un rôle applicatif, les règles dans le schéma
```

## Principes

1. **Les règles vivent dans la base.** Chaque statut est une contrainte CHECK,
   chaque invariant financier ou de stock est une contrainte ou un déclencheur :
   le stock ne devient pas négatif (sauf entrepôt configuré), un mouvement de
   stock ne se modifie ni ne se supprime, un lot libéré porte une signature, un
   ajustement approuvé est immuable, le journal d'audit est en ajout seul. Le
   code applique les mêmes règles avec des messages traduits ; la base les
   garantit même à un code qui les oublierait.
2. **Rien ne bouge sans transaction.** Toute opération métier tourne dans
   `transaction()` (PostgreSQL, `READ COMMITTED` par défaut, verrous de ligne
   explicites sur le stock et les séquences). L'écriture d'audit est dans la
   même transaction que l'action : une action sans trace est impossible, une
   action annulée ne laisse pas de fantôme.
3. **Le stock n'a qu'une porte.** `StockService.applyMovement` est le seul code
   qui touche `stock_levels`, et il écrit toujours la ligne du journal
   `inventory_transactions` (§17). Réceptions, ventes, retours, transferts,
   ajustements, inventaires et destructions passent tous par là.
4. **FEFO.** L'allocation des lots pour une vente (`allocateFefo`) exclut les
   lots expirés, bloqués, rappelés, en quarantaine ou sous la durée de vie
   minimale, puis prend les lots par date d'expiration croissante (§11).
5. **Argent exact.** Les montants circulent en chaînes décimales et sont
   calculés en entiers (`money` de `@medpharma/shared`), stockés en
   `numeric(16,2)`. Les quantités ont trois décimales. Aucun flottant.
6. **Deux langues, jamais l'anglais.** Le client ne contient que `fr` et `ar` ;
   l'API renvoie des messages français et une clé stable (`messageKey`) que le
   client traduit. Les documents imprimés suivent la langue active.
7. **Sécurité par conception.** Voir [SECURITY.md](SECURITY.md).

## Dépôt

```
packages/shared     constantes, schémas zod, types, arithmétique monétaire (API + client)
apps/api            NestJS : src/core (db, audit, erreurs, jetons, gardes), src/modules/<module>
apps/web            React : src/pages, src/components/ui, src/layouts, src/locales/{fr,ar}
scripts/dev-db.ts   PostgreSQL embarqué pour le développement
docker/, docker-compose.yml, apps/*/Dockerfile, apps/web/nginx.conf
docs/               cette documentation
```

## Flux d'une requête

1. `requestId` attribue un identifiant repris dans les journaux et les erreurs.
2. `helmet`, CORS, limitation de débit (générale et serrée sur l'authentification).
3. `AuthGuard` vérifie le JWT, relit le compte et ses permissions en base (une
   désactivation ou un changement de rôle prend effet à la requête suivante).
4. `PermissionsGuard` compare `@Permissions()` aux droits de l'acteur ; un refus
   est audité (`PERMISSION_DENIED`).
5. `@ZBody/@ZQuery/@ZParams` valident avec zod ; rien d'invalide n'atteint un
   service.
6. Le service exécute la transaction, écrit l'audit, renvoie la donnée nue.
7. `TransformInterceptor` emballe `{ success, data, meta? }` ;
   `AllExceptionsFilter` traduit toute erreur (métier, Prisma, contrainte SQL par
   son nom) en `{ success: false, error: { code, message, messageKey } }`.

## Modules

| Module | Rôle |
|---|---|
| auth | connexion, MFA/TOTP, rafraîchissement tournant, mots de passe, sessions, langue |
| users, roles | comptes, rôles, permissions (catalogue `module.action`) |
| company, settings | société, agences, registre de paramètres |
| audit, backups, notifications | journal chaîné, sauvegardes vérifiées, alertes internes/courriel/SMS |
| catalogue | produits, catégories, marques, fabricants, unités, taxes |
| suppliers, customers | tiers, contacts, adresses, documents, crédit |
| warehouses | entrepôts, zones typées, emplacements et étiquettes |
| stock | lots, journal des mouvements, FEFO, transferts, ajustements, inventaires, expiration |
| procurement (dont imports, purchase-returns) | demandes d'achat, devis, bons de commande, réceptions, contrôle qualité, coût rendu |
| sales (dont returns), deliveries | devis, commandes, crédit, réservation FEFO, livraisons, preuves, retours |
| finance, accounting | créances, dettes, paiements, caisse, banque, dépenses, écritures |
| regulatory, reports, dashboard | conformité, rapports, tableau de bord de direction |

## Numérotation

`MED-<PRÉFIXE>-<ANNÉE>-<SÉQUENCE>` : le préfixe vient de `DOCUMENT_TYPES`, le code
société de la fiche société. L'allocation est un `INSERT … ON CONFLICT DO
UPDATE` verrouillant la ligne de séquence dans la transaction de l'appelant :
deux écritures concurrentes se sérialisent, une transaction annulée rend son
numéro (§35).

## Journal d'audit

Chaque entrée porte l'utilisateur, l'action, le module, l'enregistrement, les
anciennes et nouvelles valeurs (champs modifiés seulement, secrets masqués),
l'adresse IP, la session, la requête et l'horodatage (§30). Un déclencheur
refuse toute modification ou suppression. Chaque entrée hache son contenu et le
hachage de la précédente ; `GET /audit-logs/verify` recalcule la chaîne et
désigne la première rupture (ligne modifiée, retirée ou insérée), même par
quelqu'un qui aurait retiré le déclencheur.
