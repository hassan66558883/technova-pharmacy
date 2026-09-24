# Tests

## Lancer

```bash
npm run db:dev                              # PostgreSQL embarqué (terminal à part)
node apps/api/scripts/deploy-test-db.mjs    # migrations sur la base de test
npm run build -w @technova/shared
npm run test:api                            # API : unitaires + intégration (210 tests)
npm run test -w @technova/web               # client : traductions, utilitaires
npm run test -w @technova/admin             # console : parité des traductions
npm run typecheck                           # tous les espaces de travail
```

Les tests d'intégration utilisent `TEST_DATABASE_URL` (base jetable, vidée par
chaque suite) et tournent **en série** (`fileParallelism: false`). Pour lancer
une suite en parallèle d'une autre, lui donner sa propre base :

```bash
node apps/api/scripts/create-test-db.mjs technova_pharmacy_test_pos
TEST_DATABASE_URL=<url imprimée> npx vitest run tests/integration/pos.test.ts   # depuis apps/api
```

Sans `TEST_DATABASE_URL`, les suites d'intégration sont ignorées (les tests
unitaires tournent quand même).

## Fixtures

`apps/api/tests/fixtures/company.ts` :

- `seedTestCompany({ plan })` vide la base puis provisionne une pharmacie par
  le vrai service (agence, dépôt, caisse et tiroir, modes de paiement, rôles
  livrés) et un utilisateur par rôle (`admin`, `manager`, `pharmacist`,
  `cashier`, `storekeeper`, `accountant`…), mot de passe `TEST_PASSWORD`.
- `testApp()`, `tokenFor(app, email)`, `platformTokenFor(...)`,
  `seedPlatformUser(role)`.
- `owner` : un client Prisma **sans RLS**, pour préparer des données et
  vérifier en base ce que l'API a écrit.

`apps/api/tests/fixtures/stock.ts` : `seedStockFixture`, `seedBatchWithStock`
(un lot déjà en stock, avec statut et coût), `dateIn(jours)`.

## Ce que couvrent les suites

| Suite | Règles attaquées |
|---|---|
| `isolation` | pharmacie A contre B en HTTP et en SQL brut ; sans contexte la base ne renvoie rien ; clés composites ; rôle applicatif soumis à la RLS |
| `platform`, `onboarding` | provisionnement, plans, abonnements, licences et accès (complet, lecture seule, bloqué), assistant de mise en service, inscription libre |
| `auth`, `security`, `account-policy`, `api-keys` | verrouillage, rotation et réutilisation des jetons, MFA, 2FA exigée des administrateurs, clés d'API en lecture seule, permissions, refus audités |
| `pos` | session obligatoire, FEFO, remises plafonnées, ordonnance, crédit et limite, annulation, clôture et écart, immuabilité en SQL |
| `prescriptions`, `customer-returns` | délivrance partielle, verrou après délivrance, expiration ; retour borné, remboursement du seul surplus, perte des lots abîmés |
| `stock`, `warehouses`, `catalogue`, `suppliers`, `procurement` | mouvements, lots, transferts, inventaires, réceptions et contrôle qualité |
| `customers`, `finance`, `reports`, `pdf-exports`, `data-import` | crédit client, trésorerie, rapports par agence, exports |
| `alerts` | passes de nuit sous RLS, alertes dédupliquées, canaux externes selon le plan |

Les tests unitaires couvrent la numérotation, l'allocation FEFO, le calcul
d'une ligne de vente (TTC/HT) et les libellés des PDF.

## Écrire un test

- Préparer via `owner` ce qui n'est pas l'objet du test ; passer par l'API pour
  ce qui l'est.
- Vérifier le code d'erreur (`body.error.code`) et la clé de traduction
  (`body.error.messageKey`), pas le texte.
- Pour chaque règle tenue en SQL, ajouter une attaque directe
  (`owner.$executeRawUnsafe(...)` doit échouer).
