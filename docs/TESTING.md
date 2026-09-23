# Tests

## Lancer

```bash
npm run db:dev                       # cluster de développement (crée aussi medpharma_test)
npm run test                         # tout : shared, api, web
npm run test:api                     # API seule (unitaires + intégration)
npm run test -w @medpharma/web       # parité fr/ar des traductions
npm run test:coverage -w @medpharma/api
```

Les tests d'intégration utilisent `TEST_DATABASE_URL` (base jetable) et sont
ignorés avec un avertissement si elle n'est pas définie. Chaque fichier de
test reconstruit la fixture (`seedTestCompany()` : une société, une agence,
les treize rôles, un compte par rôle) après avoir vidé toutes les tables.

Pour lancer plusieurs suites en parallèle sans qu'elles se vident la base
l'une l'autre :

```bash
cd apps/api
node scripts/create-test-db.mjs medpharma_test_stock
TEST_DATABASE_URL=postgresql://medpharma_app:medpharma_dev_password@127.0.0.1:5449/medpharma_test_stock?schema=public npx vitest run tests/integration/stock.test.ts
```

## Ce qui est testé

**Unitaires** (`packages/shared`, `apps/api/src/**/*.test.ts`) : arithmétique
monétaire (arrondis, pourcentages, conversions, répartition sans perte de
centime), quantités, numérotation des documents, FEFO (tri et allocation).

**Intégration** (`apps/api/tests/integration/*.test.ts`) — contre une vraie
base, à travers l'API HTTP :

- `auth` : connexion, réponses indiscernables, verrouillage, rotation des
  jetons, rejeu détecté, changement et réinitialisation de mot de passe,
  langue du profil, MFA (enrôlement, défi, codes de secours à usage unique,
  réinitialisation par un administrateur).
- `security` : refus audité sans permission, super administrateur, rôles
  système immuables, création de rôle, désactivation immédiate d'un compte,
  validation nommant les champs, journal d'audit en lecture seule, **chaîne
  d'audit** (modification directe refusée par le déclencheur, falsification
  détectée après désactivation du déclencheur), paramètres, société, agences,
  notifications, sondes.
- Chaque module métier (catalogue, fournisseurs, clients, entrepôts, stock,
  approvisionnement, ventes, livraisons, finance, réglementation…) a sa suite
  qui attaque ses règles : en SQL brut quand une contrainte ou un déclencheur
  existe (stock négatif, journal de stock append-only, ajustement final), par
  l'API pour les règles de service (FEFO, crédit, quarantaine des retours).

**Traductions** (`apps/web/src/i18n/locales.test.ts`) : exactement deux
langues, mêmes clés fichier par fichier, aucune valeur vide, aucun mot anglais
courant, aucune clé définie deux fois.

## Écrire un test

```ts
const describeDb = hasDatabase ? describe : describe.skip;
describeDb("mon module", () => {
  let app: INestApplication; let fixture: TestFixture;
  beforeAll(async () => { app = await testApp(); fixture = await seedTestCompany(); });
  afterAll(closeTestApp);
  it("refuse …", async () => {
    const token = await tokenFor(app, fixture.driver.email);
    const res = await request(app.getHttpServer()).post("/api/v1/…").set("Authorization", `Bearer ${token}`).send({});
    expect(res.status).toBe(403);
  });
});
```

Règles : un test par règle métier, le titre dit la règle, on vérifie aussi la
ligne d'audit produite, et on attaque la base directement quand la règle est
censée tenir sans le code.
