# Afrique Pharma ERP

Système autonome de gestion d'un distributeur médical et pharmaceutique :
fournisseurs → approvisionnement → importation → réception → contrôle qualité →
entrepôts → lots et expiration (FEFO) → ventes → livraison → facturation →
paiements → finances → rapports → direction.

Sans Odoo, sans dépendance à un progiciel : NestJS, PostgreSQL, React. Deux
langues seulement, le français (défaut) et l'arabe (droite-à-gauche). Aucun
texte anglais dans l'interface, les documents ni les courriels.

## État d'avancement

Les dix phases sont livrées (dernière : `46440fd`). L'API expose **462 points
d'entrée** sous `/api/v1`, documentés un à un dans
[docs/API.md](docs/API.md).

| Phase | Contenu | État |
|---|---|---|
| 1 | Architecture, PostgreSQL, authentification, MFA/TOTP, utilisateurs, rôles, permissions, audit chaîné, paramètres, sauvegardes, notifications | **livrée** |
| 2 | Produits, catégories, marques, fabricants, unités, taxes, fournisseurs, clients, entrepôts, zones et emplacements | **livrée** |
| 3 | Lots, expiration, FEFO, journal des mouvements, transferts, inventaires, ajustements, stock initial | **livrée** |
| 4 | Demandes d'achat, devis fournisseurs et comparaison, bons de commande, réceptions, contrôle qualité, importations, coût rendu, retours fournisseurs, taux de change | **livrée** |
| 5 | Listes de prix, promotions, devis clients, commandes, contrôle du crédit, réservation FEFO, factures, avoirs, retours clients, force de vente (visites, prospects, objectifs, commissions) | **livrée** |
| 6 | Préparation, colisage, expédition, tournées, chauffeurs, véhicules, preuve de livraison signée et vérifiable par QR | **livrée** |
| 7 | Créances, dettes, factures fournisseurs, paiements et imputations, caisse, banque, rapprochement, dépenses, plan comptable, journaux, écritures, balance et résultat | **livrée** |
| 8 | Documents réglementaires, licences, enregistrements, échéances, rappels de lots, circuits d'approbation configurables | **livrée** |
| 9 | Tableau de bord de direction et les 27 rapports (ventes, stocks, finance, achats), exportables en CSV et en classeur | **livrée** |
| 10 | Commercial mobile, tournée du chauffeur, portail client, importation de données, PWA | **livrée** |

## Pile technique

| Couche | Technologie |
|---|---|
| Client | React 19, TypeScript, Vite, Tailwind 4, TanStack Query, react-hook-form, i18next (fr, ar), PWA |
| API | Node.js 22+, NestJS 12, TypeScript, zod, Prisma 7 |
| Base | PostgreSQL 16 (production) — cluster embarqué en développement |
| Sécurité | JWT + jetons de rafraîchissement tournants, TOTP, bcrypt, RBAC, journal d'audit chaîné par hachage |
| Exploitation | Docker, Nginx, sauvegardes pg_dump vérifiées, contrôle préalable |

## Démarrage (développement)

Node.js 22.12 ou plus récent. Cinq commandes, dans deux terminaux.

```bash
npm install                   # installe les trois espaces de travail
cp .env.example .env          # puis remplacer les secrets « dev-only »
npm run db:dev                # terminal 1 : PostgreSQL embarqué sur 127.0.0.1:5449
npm run db:setup              # terminal 2 : construit shared, applique les migrations, amorce
npm run dev                   # terminal 2 : API sur :4200, client sur :5184
```

- `npm run db:dev` lance le cluster embarqué (`scripts/dev-db.ts`) et crée au
  passage la base jetable des tests.
- `npm run db:setup` enchaîne `npm run build -w @medpharma/shared`,
  `npm run db:deploy` (migrations Prisma) et `npm run db:seed` (société, rôles,
  permissions, plan comptable, comptes).
- `npm run dev` démarre les trois espaces de travail en parallèle. Le client
  relaie `/api` vers `http://localhost:4200`.
- `npm run demo:data` remplit la base de développement d'un jeu de démonstration
- `npm run demo:history` — ajoute un historique de ventes daté sur dix semaines (courbe du tableau de bord, créances échues) sans rien effacer ; reprend où il s'est arrêté.
  réaliste (fournisseurs, catalogue, clients, achats, ventes, livraisons,
  factures, encaissements, dettes et dépenses) par l'API seule, serveur démarré ;
  relancé sur une base déjà garnie, il s'arrête sans rien dupliquer.

Autres scripts utiles : `npm run build`, `npm run typecheck`, `npm run test`,
`npm run db:migrate`, `npm run db:reset`, `npm run db:studio`,
`npm run preflight`.

### Docker

Pour une machine unique — base, API et nginx qui sert le client et transmet
`/api` — tout est dans `docker-compose.yml` :

```bash
cp .env.example .env          # POSTGRES_PASSWORD, JWT_SECRET, JWT_REFRESH_SECRET,
                              # APP_ENCRYPTION_KEY, FRONTEND_URL sont obligatoires
docker compose run --rm api sh -c "cd apps/api && npx prisma migrate deploy && npx tsx prisma/seed.ts"
docker compose up -d          # client exposé sur ${HTTP_PORT}, 8080 par défaut
```

Le conteneur de l'API applique les migrations, exécute le contrôle préalable
puis démarre ; il refuse de servir si le contrôle échoue. Les comptes de
démonstration n'y sont pas créés (`SEED_DEMO_USERS: "false"`).

## Comptes de démonstration

L'amorçage (`apps/api/prisma/seed.ts`) crée l'administrateur, puis onze comptes
de démonstration — un par rôle — **sauf si** `SEED_DEMO_USERS=false`. Tous
partagent le mot de passe de l'administrateur, `Admin@12345`, à changer avant
toute mise en service.

| Courriel | Rôle |
|---|---|
| `admin@medpharma.local` | Super administrateur |
| `direction@medpharma.local` | Direction générale |
| `finance@medpharma.local` | Responsable finance |
| `comptable@medpharma.local` | Comptable |
| `commercial.resp@medpharma.local` | Responsable commercial |
| `commercial@medpharma.local` | Commercial terrain |
| `achats@medpharma.local` | Responsable approvisionnement |
| `entrepot@medpharma.local` | Responsable entrepôt |
| `magasinier@medpharma.local` | Magasinier |
| `logistique@medpharma.local` | Responsable logistique |
| `chauffeur@medpharma.local` | Chauffeur |
| `conformite@medpharma.local` | Responsable conformité |

Le courriel et le mot de passe de l'administrateur se changent par
`SEED_ADMIN_EMAIL` et `SEED_ADMIN_PASSWORD`.

## Tests

```bash
npm run test                    # les trois espaces de travail
npm run test:api                # intégration API seule
npm run test -w @medpharma/web  # client seul
npm run typecheck
```

| Suite | Fichiers | Tests |
|---|---|---|
| API (`apps/api`) | 21 | 250 |
| Client (`apps/web`) | 2 | 60 |
| Partagé (`packages/shared`) | 2 | 11 |

Les tests d'intégration tournent contre `TEST_DATABASE_URL` (base jetable
créée par `npm run db:dev`) et attaquent les règles en SQL brut : le journal
d'audit refuse toute modification, la chaîne détecte une falsification, un jeton
rejoué révoque sa famille, un compte se verrouille après cinq échecs, le stock
ne devient pas négatif, une facture émise et une écriture comptabilisée sont
immuables. Un test de parcours de bout en bout — de l'achat à l'encaissement —
vient compléter la suite.

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — conception
- [docs/DATABASE.md](docs/DATABASE.md) — modèle de données
- [docs/API.md](docs/API.md) — référence des 462 points d'entrée REST
- [docs/SECURITY.md](docs/SECURITY.md) — sécurité
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) — déploiement Ubuntu / Docker / Nginx
- [docs/BACKUP.md](docs/BACKUP.md) — sauvegardes et restauration
- [docs/TESTING.md](docs/TESTING.md) — tests
- [docs/AfriquePharma-Guide-Utilisateur.pdf](docs/AfriquePharma-Guide-Utilisateur.pdf) — guide utilisateur imprimable (généré par `scripts/docs/build-guide.py`)
- [docs/AfriquePharma-Presentation.pptx](docs/AfriquePharma-Presentation.pptx) — présentation du système (générée par `scripts/docs/build-deck.mjs`)
- [docs/sources/med-pharma-catalogue.csv](docs/sources/med-pharma-catalogue.csv) — catalogue AFRIQUE PHARMA (2 259 produits), prêt pour l'écran Importation de données
- [docs/USER_GUIDE.md](docs/USER_GUIDE.md) — guide utilisateur (fr / ar)
- [docs/ADMIN_GUIDE.md](docs/ADMIN_GUIDE.md) — guide administrateur (fr / ar)
