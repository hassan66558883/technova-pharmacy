# Architecture

TECHNOVA PHARMACY est une plateforme SaaS : une API, une base PostgreSQL, et
deux clients web — celui des pharmacies et la console de TECHNOTCHAD.

```
 Pharmacies (navigateur, PWA)        TECHNOTCHAD (navigateur)
        │  :5190 / nginx web                │  :5191 / nginx admin
        └──────────────┬────────────────────┘
                       │  /api/v1
                 ┌─────▼─────┐
                 │ API NestJS│  planificateurs (expiration, échéances,
                 │   :4300   │  abonnements, sauvegardes)
                 └─────┬─────┘
                       │  pool pg, SET ROLE technova_app
                 ┌─────▼─────┐
                 │PostgreSQL │  RLS forcée par pharmacie
                 └───────────┘
```

## Paquets

- **`packages/shared`** — ce que l'API et les clients doivent voir
  identiquement : permissions et rôles livrés, statuts, paramètres,
  fonctionnalités et plans, schémas zod des entrées, codes d'erreur,
  arithmétique décimale exacte (`money`, `quantity`), règle d'accès des
  licences (`licenseAccess`).
- **`apps/api`** — NestJS. Un module par domaine : `auth`, `platform`
  (pharmacies, plans, abonnements, licences, annonces, support, comptes
  TECHNOTCHAD, surveillance), `onboarding`, `company` (agences),
  `users`, `roles`, `settings`, `catalogue`, `suppliers`, `warehouses`,
  `stock`, `procurement`, `customers`, `sales` (caisse, ventes, ordonnances,
  retours clients), `finance`, `reports`, `dashboard`, `notifications`,
  `data-import`, `audit`, `backups`, `system`.
- **`apps/web`** — le client des pharmacies : React 19, TanStack Query,
  i18next (fr/en), PWA installable avec page hors ligne.
- **`apps/admin`** — la console TECHNOTCHAD, application distincte avec sa
  propre session.

## Cycle d'une requête

1. `requestId`, `helmet`, CORS, limitation de débit.
2. **Garde d'authentification** : jeton de pharmacie ou de plateforme selon la
   route (`@PlatformRoute`) ; construit l'acteur (utilisateur, pharmacie,
   agence de travail, agences accessibles, permissions).
3. **Garde de licence** : charge les droits de la pharmacie (plan ± licence,
   cache de 30 s invalidé à chaque changement) ; applique l'accès (`FULL`,
   `READ_ONLY`, `BLOCKED`) et `@RequireFeature`.
4. **Garde de permissions** : `@Permissions` / `@AnyPermission`.
5. **Périmètre de base** : la requête s'exécute dans le contexte de sa
   pharmacie ; chaque transaction pose `app.tenant_id`, la RLS fait le reste.
6. Validation zod, service, audit dans la même transaction, enveloppe
   `{ success, data }`.

## Modèle multi-locataire

- **Pharmacie** (`tenants`) : le locataire. Statut `ONBOARDING` (assistant de
  mise en service à terminer par son administrateur), `ACTIVE`, `SUSPENDED`,
  `CANCELLED` — seul TECHNOTCHAD change le statut.
- **Agences** (`branches`) et **entrepôts** : une pharmacie a une ou
  plusieurs agences (fonctionnalité `MULTI_BRANCH`), chaque entrepôt et chaque
  caisse appartient à une agence. Un utilisateur a une agence de travail,
  changeable dans la session parmi celles qui lui sont accessibles.
- **Abonnement** : plan, cycle (mensuel, trimestriel, annuel), période payée.
  Un règlement enregistré prolonge la période.
- **Licence** : ce que la pharmacie a le droit d'utiliser — plan, date
  d'expiration, délai de grâce, limites propres, fonctionnalités ajoutées ou
  retirées. L'accès en découle : complet, lecture seule pendant la grâce,
  bloqué ensuite.

## Le comptoir

Une **caisse** vend depuis un entrepôt de son agence et verse ses espèces dans
un tiroir (compte de trésorerie). Une **session** s'ouvre avec un fond et se
clôt par comptage ; l'écart est enregistré. Une **vente** est calculée par le
serveur : prix du catalogue, remise plafonnée, taxe (prix TTC ou HT), lots
choisis en FEFO parmi les lots libérés et non expirés, coût des lots ;
les encaissements entrent en trésorerie et le stock sort par des mouvements
journalisés. Une vente ne se modifie plus : elle s'annule (stock et argent
rendus) ou fait l'objet d'un **retour** approuvé. Les **ordonnances** bornent
la délivrance des médicaments sur ordonnance.

## Planificateurs

| Heure | Travail |
|---|---|
| 01:15 | Tenue des abonnements (retard, expiration, alertes de fin de licence) |
| 01:15 | Passe d'expiration des lots, alertes d'expiration et de rupture (par pharmacie) |
| 01:35 | Échéances fournisseurs (par pharmacie) |
| 02:00 | Sauvegarde vérifiée de la base |

Les passes par pharmacie utilisent `forEachTenant` : liste en mode système,
chaque passe dans le périmètre de sa pharmacie, l'échec de l'une n'arrête pas
les autres.

## Notifications

La notification interne est la source de vérité. Les copies par courriel et
SMS n'existent qu'avec la fonctionnalité `EXTERNAL_ALERTS` et les canaux
activés dans les paramètres de la pharmacie ; par défaut seules les alertes
d'importance « avertissement » et « critique » sortent, une fois par jour et
par objet.
