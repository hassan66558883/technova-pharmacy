# TECHNOVA PHARMACY

**Solutions intelligentes. Transformation réelle.** — une plateforme SaaS de TECHNOTCHAD
pour les pharmacies : point de vente, ordonnances, stock par lots (FEFO),
achats, clients et crédit, finances, rapports. Chaque pharmacie est un
locataire isolé ; TECHNOTCHAD administre le parc (plans, abonnements, licences,
support) depuis une console séparée.

## Ce que contient le dépôt

| Dossier | Rôle | Port de développement |
|---|---|---|
| `apps/api` | API NestJS + Prisma 7 sur PostgreSQL, isolation par RLS | 4300 |
| `apps/web` | Client des pharmacies (React 19, Vite, PWA) | 5190 |
| `apps/admin` | Console d'administration TECHNOTCHAD | 5191 |
| `packages/shared` | Schémas zod, permissions, statuts, arithmétique monétaire exacte | — |
| `scripts/dev-db.ts` | PostgreSQL embarqué de développement | 5450 |

Langues officielles : **français** (par défaut) et **arabe**, affiché de droite à gauche. Pas d'anglais.

## Démarrer en développement

Prérequis : Node.js ≥ 22.12.

```bash
npm install
cp .env.example .env
npm run db:dev            # terminal 1 : PostgreSQL embarqué sur 127.0.0.1:5450
npm run db:setup          # une fois : build de shared, migrations, amorçage
npm run dev               # shared + API + client + console
```

- Client des pharmacies : http://localhost:5190
- Console TECHNOVA : http://localhost:5191
- API : http://localhost:4300/api/v1 (santé : `/api/v1/health`, disponibilité : `/api/v1/ready`)

La base de test (`technova_pharmacy_test`) se prépare avec
`node apps/api/scripts/deploy-test-db.mjs`.

## Comptes de démonstration

Créés par `npm run db:seed` quand `SEED_DEMO_TENANTS` n'est pas `false`
(mot de passe : `Admin@12345`, à changer hors développement).

| Compte | Où | Rôle |
|---|---|---|
| `owner@technova.local` | Console | Propriétaire TECHNOTCHAD |
| `admin@paix.demo.local` | Pharmacie de la Paix (plan Professional) | Administrateur de la pharmacie |
| `gerant@paix.demo.local` | Paix | Gérant |
| `pharmacien@paix.demo.local` | Paix | Pharmacien |
| `caisse@paix.demo.local` | Paix | Caissier |
| `magasin@paix.demo.local` | Paix | Magasinier |
| `compta@paix.demo.local` | Paix | Comptable |
| `admin@lac.demo.local` | Pharmacie du Lac (plan Basic) | Administrateur de la pharmacie |
| `caisse@lac.demo.local` | Lac | Caissier |

La Pharmacie de la Paix est livrée avec une activité de démonstration, créée
par les vrais services : 12 produits et leur stock (dont des lots proches de
l'expiration), un fournisseur, un client institutionnel à crédit, une
patiente avec une ordonnance ouverte, une journée de caisse close (5 ventes,
dont une à crédit) et les alertes de la passe de nuit. La Pharmacie du Lac
reste vide.

Les deux pharmacies servent aussi à vérifier l'isolation : rien de l'une n'est
visible depuis l'autre.

## Les modules

- **Point de vente** : postes de caisse, sessions avec fond et comptage de
  clôture, vente au prix du catalogue, remises plafonnées, taxe TTC/HT, lots
  servis en FEFO, encaissements mixtes et monnaie rendue, vente à crédit dans
  la limite du client, annulation motivée, ticket 80 mm et facture A4.
- **Ordonnances** : patient, prescripteur, validité, délivrance partielle ligne
  par ligne ; un médicament sur ordonnance ne se vend pas sans elle.
- **Retours clients** : demande sur les lots d'une vente, approbation qui remet
  en stock (ou en perte), réduit la dette et rembourse le surplus.
- **Stock** : lots et expirations, FEFO, mouvements journalisés, transferts,
  ajustements approuvés, inventaires, alertes de rupture et d'expiration.
- **Achats** : fournisseurs, bons de commande avec approbation, réceptions avec
  contrôle qualité, retours fournisseurs, factures et dettes.
- **Clients** : fiches, crédit, relevés, encaissements.
- **Finances** : caisses et banques, paiements, dépenses approuvées.
- **Rapports** : ventes, marges, stock, expirations, achats, finances ; exports
  Excel et PDF.
- **Plateforme** : plans et fonctionnalités, abonnements et règlements,
  licences (accès complet, lecture seule, bloqué), annonces, support, audit.

## Vérifier avant de livrer

```bash
npm run build -w @technova/shared
npm run typecheck
npm run test:api
npm run test -w @technova/web
npm run test -w @technova/admin
```

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — découpage, multi-locataire, licences
- [docs/DATABASE.md](docs/DATABASE.md) — schéma, RLS, garde-fous SQL, migrations
- [docs/SECURITY.md](docs/SECURITY.md) — authentification, isolation, audit, durcissement
- [docs/API.md](docs/API.md) — conventions et table complète des routes
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) — installation Docker ou serveur
- [docs/BACKUP.md](docs/BACKUP.md) — sauvegarde et restauration
- [docs/TESTING.md](docs/TESTING.md) — tests et bases de test
- [docs/ADMIN_GUIDE.md](docs/ADMIN_GUIDE.md) — administrer une pharmacie et la plateforme
- [docs/USER_GUIDE.md](docs/USER_GUIDE.md) — guide du comptoir et de l'officine

© TECHNOTCHAD — tous droits réservés.
