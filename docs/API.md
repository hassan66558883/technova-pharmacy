# API REST

Référence complète des points d'entrée de Afrique Pharma ERP. Tout ce qui suit est
compilé depuis les contrôleurs `apps/api/src/modules/**/*.controller.ts` :
chaque ligne des tableaux correspond à un décorateur `@Get/@Post/@Patch/@Delete`
réellement présent dans le code. **462 routes** réparties sur **53 contrôleurs**.

---

## 1. Conventions générales

### 1.1 Préfixe et versions

Toutes les routes portent le préfixe `/api/v1` (`app.setGlobalPrefix("api/v1")`
dans `apps/api/src/app.ts`). Les chemins des tableaux ci-dessous sont donnés
**sans** ce préfixe : `GET /produits` se demande en réalité à
`GET /api/v1/produits`.

Les chemins sont en français, comme les routes du client web. En
développement, l'API écoute sur `http://localhost:4200` et le client sur
`http://localhost:5184` (qui relaie `/api` vers l'API).

### 1.2 Enveloppe de réponse

Un contrôleur renvoie la donnée nue ; `TransformInterceptor`
(`apps/api/src/core/http/transform.interceptor.ts`) l'emballe. Trois formes
seulement.

**Succès simple**

```json
{ "success": true, "data": { "id": "0193…", "code": "PRD-0001" } }
```

**Succès avec message d'accompagnement** (helper `withMessage`, utilisé par les
routes d'action : approuver, annuler, expédier…)

```json
{ "success": true, "data": { … }, "message": "Commande approuvée" }
```

**Liste paginée** (helper `paginated`)

```json
{
  "success": true,
  "data": [ … ],
  "meta": { "page": 1, "pageSize": 25, "total": 137, "totalPages": 6 }
}
```

**Échec**

```json
{
  "success": false,
  "error": {
    "code": "BUSINESS_RULE",
    "message": "Le lot est expiré",
    "messageKey": "rules.expiredBatch",
    "details": [{ "path": "items.0.batchId", "message": "Lot expiré" }]
  },
  "requestId": "7f3c…"
}
```

- `code` : une valeur de `ERROR_CODES` (§1.6), sur laquelle le client bascule.
- `message` : texte français, toujours présent.
- `messageKey` : identifiant stable de la règle, traduit côté client en
  français et en arabe. Le client le préfère au `message` quand il le connaît.
- `details` : erreurs par champ (`path` / `message`), surtout pour la
  validation zod.
- `requestId` : repris de l'en-tête de réponse `x-request-id` et des journaux
  serveur.

Les téléchargements (documents imprimables, exports, images, QR) sortent du
cadre : ils sont renvoyés tels quels (helper `raw`) avec leur propre
`Content-Type`.

### 1.3 Pagination, tri et recherche

Toute liste accepte les paramètres de `paginationSchema`
(`packages/shared/src/schemas/common.ts`) :

| Paramètre | Type | Défaut | Contrainte |
|---|---|---|---|
| `page` | entier | `1` | ≥ 1 |
| `pageSize` | entier | `25` | 1 à 200 |
| `sort` | chaîne | — | 64 caractères au plus |
| `order` | `asc` \| `desc` | `desc` | |
| `q` | chaîne | — | recherche libre, 120 caractères au plus |

Les schémas de liste de chaque module étendent ce socle avec leurs propres
filtres (`status`, `warehouseId`, `from`, `to`…). `totalPages` est recalculé
par l'intercepteur, jamais par le service.

### 1.4 Authentification

**Jeton d'accès.** `POST /auth/login` renvoie `accessToken` (JWT) et
`expiresIn` (secondes). Toute requête suivante porte :

```
Authorization: Bearer <accessToken>
```

`AuthGuard` vérifie la signature puis **relit le compte et ses permissions en
base** : une désactivation ou un changement de rôle prend effet à la requête
suivante.

**Jeton de rafraîchissement.** Il n'est jamais renvoyé dans le corps : il est
déposé dans un témoin `medpharma_rt`, `httpOnly`, `sameSite=lax`, `secure` en
production, limité au chemin `/api/v1/auth`
(`apps/api/src/modules/auth/auth.controller.ts`). `POST /auth/refresh` le lit
dans le témoin — ou, à défaut, dans le champ `refreshToken` du corps, pour les
clients qui ne gèrent pas les témoins — et le fait tourner. Un jeton rejoué
révoque toute sa famille de sessions.

**Routes publiques.** Cinq groupes portent `@Public()` et ne demandent aucun
jeton :

| Route | Rôle |
|---|---|
| `POST /auth/login`, `/auth/mfa/verify`, `/auth/refresh`, `/auth/logout` | cycle de session |
| `POST /auth/forgot-password`, `/auth/reset-password` | réinitialisation du mot de passe |
| `GET /health`, `GET /ready` | sondes d'exploitation |
| `GET /files/:folder/:name` | fichier téléversé servi par l'API |
| `GET /livraisons/verifier/:qrToken` | vérification publique d'un bon de livraison par son QR |

### 1.5 Second facteur (MFA / TOTP)

Quand le compte a le second facteur activé, `POST /auth/login` ne renvoie pas
de session mais un défi :

```json
{ "success": true, "data": { "mfaRequired": true, "challengeToken": "…" } }
```

Le `challengeToken` vit cinq minutes. Le client le renvoie avec le code à six
chiffres sur `POST /auth/mfa/verify`, qui répond alors comme une connexion
normale. L'inscription se fait en deux temps : `POST /auth/mfa/enrol` (secret
et QR), puis `POST /auth/mfa/enable` (code de confirmation, renvoie les codes
de secours). `POST /auth/mfa/disable` exige le mot de passe.
`POST /users/:id/reset-mfa` permet à un administrateur de retirer le second
facteur d'un compte bloqué.

### 1.6 Autorisation

Chaque route porte `@Permissions("module.action")` — toutes les permissions
citées sont exigées — ou `@AnyPermission(…)` — une seule suffit. Les clés
proviennent de `PERMISSION_CATALOGUE`
(`packages/shared/src/constants/permissions.ts`). Un refus renvoie
`403 FORBIDDEN` **et** écrit une ligne d'audit `PERMISSION_DENIED`.

Dans les tableaux, la colonne « Permission(s) » se lit ainsi :

- `stock.view` → permission unique exigée ;
- `expenses.approve` + `payments.create` → les deux exigées (`@Permissions`) ;
- `quality.release` **ou** `quality.block` → une seule suffit (`@AnyPermission`) ;
- `authentifié` → route sans décorateur de permission : un jeton valide suffit ;
- `publique` → `@Public()`, aucun jeton.

### 1.7 Codes d'erreur

Valeurs de `ERROR_CODES` (`packages/shared/src/types/api.ts`) avec le statut
HTTP produit par `apps/api/src/core/errors.ts`.

| Code | HTTP | Signification |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Corps ou requête refusés par zod ; `details` porte les champs |
| `UNAUTHENTICATED` | 401 | Jeton absent, illisible ou session inexistante |
| `INVALID_CREDENTIALS` | 401 | Couple courriel / mot de passe faux |
| `ACCOUNT_LOCKED` | 401 | Compte verrouillé après cinq échecs |
| `ACCOUNT_INACTIVE` | 401 | Compte suspendu ou archivé |
| `MFA_REQUIRED` | 401 | Second facteur exigé et non fourni |
| `MFA_INVALID` | 401 | Code TOTP ou code de secours refusé |
| `TOKEN_EXPIRED` | 401 | Jeton d'accès ou de rafraîchissement périmé |
| `TOKEN_INVALID` | 401 | Jeton falsifié, révoqué ou rejoué |
| `FORBIDDEN` | 403 | Permission manquante |
| `NOT_FOUND` | 404 | Enregistrement introuvable (ou hors de la société de l'acteur) |
| `CONFLICT` | 409 | Conflit d'état ; enregistrement lié manquant ou encore utilisé |
| `DUPLICATE` | 409 | Valeur déjà utilisée (index unique) |
| `BUSINESS_RULE` | 409 | Une règle métier a refusé l'opération |
| `INSUFFICIENT_STOCK` | 409 | Quantité disponible insuffisante |
| `EXPIRED_STOCK` | 409 | Lot expiré ou sous la durée de vie minimale |
| `BLOCKED_STOCK` | 409 | Lot bloqué, rappelé ou en quarantaine |
| `CREDIT_LIMIT_EXCEEDED` | 409 | Encours client au-delà de sa limite |
| `IMMUTABLE_RECORD` | 409 | Pièce validée : ni modification ni suppression |
| `PAYMENT_EXCEEDS_BALANCE` | 409 | Imputation supérieure au solde du document |
| `APPROVAL_REQUIRED` | 409 | Une approbation doit précéder l'opération |
| `RATE_LIMITED` | 429 | Limitation de débit atteinte |
| `INTERNAL_ERROR` | 500 / 503 | Erreur inattendue ; base injoignable en 503 |

Les erreurs PostgreSQL et Prisma sont traduites avant de sortir
(`apps/api/src/core/http/exception.filter.ts`) : `P2002` → `DUPLICATE`,
`P2003` → `CONFLICT`, `P2025` → `NOT_FOUND`, `P1001`/`P1002` → 503. Une
violation de contrainte nommée est rendue par son nom, qui sert de clé de
traduction `rules.<nom>` côté client. Traces, SQL et chaînes de connexion ne
quittent jamais le serveur.

### 1.8 Numérotation des documents

Les pièces reçoivent un numéro `MED-<PRÉFIXE>-<ANNÉE>-<SÉQUENCE>` — par exemple
`MED-FAC-2026-000001` — où `MED` est le code de la société, la séquence est sur
six chiffres et le préfixe vient de `DOCUMENT_TYPES`
(`packages/shared/src/constants/statuses.ts`).

| Type | Préfixe | Type | Préfixe |
|---|---|---|---|
| `SALES_QUOTATION` | `DEV` | `PURCHASE_REQUEST` | `DA` |
| `PURCHASE_ORDER` | `BCF` | `SUPPLIER_QUOTATION` | `DP` |
| `SALES_ORDER` | `CMD` | `IMPORT_SHIPMENT` | `IMP` |
| `INVOICE` | `FAC` | `TRANSFER` | `TRF` |
| `DELIVERY` | `BL` | `ADJUSTMENT` | `AJU` |
| `GOODS_RECEIPT` | `REG` | `INVENTORY_COUNT` | `INV` |
| `SALES_RETURN` | `RET` | `EXPENSE` | `DEP` |
| `PURCHASE_RETURN` | `RTF` | `SUPPLIER_INVOICE` | `FRF` |
| `PAYMENT` | `PAY` | `JOURNAL_ENTRY` | `ECR` |
| `RECEIPT` | `REC` | `CUSTOMER` | `CLI` |
| `CREDIT_NOTE` | `AV` | `SUPPLIER` | `FRN` |
| `PRODUCT` | `PRD` | `BATCH` | `LOT` |
| `RECALL` | `RAP` | `VISIT` | `VIS` |
| `APPROVAL` | `APP` | | |

L'allocation verrouille la ligne de `document_sequences` dans la transaction de
l'appelant : deux écritures concurrentes se sérialisent, une transaction
annulée rend son numéro.

### 1.9 Argent, quantités et dates

- Les montants circulent en **chaînes décimales** (`"12500.00"`), jamais en
  flottants, deux décimales au plus (`moneySchema`).
- Les quantités ont trois décimales au plus (`quantitySchema`).
- Les taux de change ont six décimales (`rateSchema`), les pourcentages deux et
  restent dans 0–100 (`percentSchema`).
- Les dates seules sont au format `AAAA-MM-JJ` (`dateOnlySchema`) ; les
  horodatages sont des chaînes ISO 8601 en UTC.
- Un booléen dans une chaîne de requête se lit `true`, `1`, `yes` ou `on` ;
  tout le reste vaut faux.

### 1.10 Limitation de débit

Définie dans `apps/api/src/core/http/middleware.ts`, en-têtes `draft-7`.

| Portée | Fenêtre | Plafond |
|---|---|---|
| Toutes les routes | 60 secondes | 900 requêtes |
| `POST /auth/login`, `/auth/mfa/verify`, `/auth/forgot-password`, `/auth/reset-password` | 15 minutes | 40 requêtes |

Au-delà : `429` avec `code: "RATE_LIMITED"`. Les plafonds sont relevés à
100 000 en environnement de test.

### 1.11 Corps multipart

Quelques routes acceptent du `multipart/form-data` pour joindre un fichier :
logo de société, image de produit, documents fournisseur, documents
d'importation, documents réglementaires, justificatif de dépense, signature et
photo de preuve de livraison, fichiers d'importation de données. Les schémas
correspondants (`multipartDocumentSchema`, `multipartExpenseSchema`,
`createDocumentMultipart`, `updateDocumentMultipart`) sont définis dans le
contrôleur, car ils valident des champs texte accompagnant le fichier.

### 1.12 Audit

Toute écriture est enregistrée dans `audit_logs` dans la **même transaction**
que l'action : utilisateur, action, module, enregistrement, anciennes et
nouvelles valeurs (champs modifiés seulement, secrets masqués), adresse IP,
session, requête. Le journal est en ajout seul et chaîné par hachage ;
`GET /audit-logs/verify` recalcule la chaîne et désigne la première rupture.

### 1.13 En-têtes

| En-tête | Sens | Rôle |
|---|---|---|
| `Authorization: Bearer <jeton>` | requête | Jeton d'accès |
| `Cookie: medpharma_rt=<jeton>` | requête | Jeton de rafraîchissement (posé par l'API) |
| `X-Request-Id` | requête (facultatif) | Identifiant repris tel quel s'il fait 8 à 64 caractères alphanumériques |
| `x-request-id` | réponse | Identifiant de la requête, repris dans `error.requestId` |
| `Content-Type: application/json` | requête | Sauf multipart (§1.11) |

---

## 2. Modules

### 2.1 auth — sessions, mot de passe, second facteur

`apps/api/src/modules/auth/auth.controller.ts` — 14 routes.

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| POST | `/auth/login` | publique | `loginSchema` | Connexion ; renvoie le jeton d'accès ou un défi MFA, pose le témoin de rafraîchissement |
| POST | `/auth/mfa/verify` | publique | `mfaVerifySchema` | Valide le code TOTP du défi et ouvre la session |
| POST | `/auth/refresh` | publique | témoin `medpharma_rt` ou `refreshToken` | Fait tourner le jeton de rafraîchissement |
| POST | `/auth/logout` | publique | témoin `medpharma_rt` | Révoque la session courante et efface le témoin |
| GET | `/auth/me` | authentifié | — | Acteur courant : identité, société, rôles, permissions (`AuthenticatedUser`) |
| POST | `/auth/change-password` | authentifié | `changePasswordSchema` | Change son propre mot de passe |
| POST | `/auth/preferences` | authentifié | `updatePreferencesSchema` | Change sa langue et ses préférences |
| POST | `/auth/forgot-password` | publique | `forgotPasswordSchema` | Demande un lien de réinitialisation |
| POST | `/auth/reset-password` | publique | `resetPasswordSchema` | Fixe un nouveau mot de passe depuis le jeton reçu |
| POST | `/auth/mfa/enrol` | authentifié | — | Ouvre l'inscription TOTP : secret et QR |
| POST | `/auth/mfa/enable` | authentifié | `mfaEnableSchema` | Confirme l'inscription et renvoie les codes de secours |
| POST | `/auth/mfa/disable` | authentifié | `mfaDisableSchema` | Retire le second facteur (mot de passe exigé) |
| GET | `/auth/sessions` | authentifié | — | Sessions actives du compte |
| DELETE | `/auth/sessions/:id` | authentifié | — | Révoque une session (et sa famille) |

### 2.2 users — comptes

`apps/api/src/modules/users/users.controller.ts` — 8 routes.

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/users` | `users.view` | `listUsersSchema` | Liste paginée des comptes |
| GET | `/users/:id` | `users.view` | `idParamSchema` | Fiche d'un compte |
| POST | `/users` | `users.create` | `createUserSchema` | Crée un compte et lui affecte ses rôles |
| PATCH | `/users/:id` | `users.update` | `updateUserSchema` | Modifie identité, agence, entrepôt, rôles |
| POST | `/users/:id/status` | `users.manage` | `setUserStatusSchema` | Active, suspend ou archive un compte |
| POST | `/users/:id/reset-password` | `users.manage` | `adminResetPasswordSchema` | Réinitialise le mot de passe d'un compte |
| POST | `/users/:id/reset-mfa` | `users.manage` | `idParamSchema` | Retire le second facteur d'un compte |
| DELETE | `/users/:id` | `users.delete` | `idParamSchema` | Archive un compte |

### 2.3 roles — rôles et catalogue de permissions

`apps/api/src/modules/roles/roles.controller.ts` — 6 routes.

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/roles` | `roles.view` | — | Rôles de la société, avec leurs permissions |
| GET | `/permissions` | `roles.view` | — | Catalogue complet `module.action`, groupé par module |
| GET | `/roles/:id` | `roles.view` | `idParamSchema` | Fiche d'un rôle |
| POST | `/roles` | `roles.create` | `createRoleSchema` | Crée un rôle |
| PATCH | `/roles/:id` | `roles.update` | `updateRoleSchema` | Modifie un rôle et ses permissions |
| DELETE | `/roles/:id` | `roles.delete` | `idParamSchema` | Supprime un rôle non système et inutilisé |

### 2.4 company — société et agences

`apps/api/src/modules/company/company.controller.ts` — 6 routes.

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/company` | `company.view` | — | Fiche société : identité, code de numérotation, devise |
| PATCH | `/company` | `company.update` | `updateCompanySchema` | Modifie la fiche société |
| POST | `/company/logo` | `company.update` | multipart (`logo`) | Téléverse le logo |
| GET | `/branches` | `company.view` | `branchQuery` (contrôleur) | Liste des agences |
| POST | `/branches` | `company.manage` | `createBranchSchema` | Crée une agence |
| PATCH | `/branches/:id` | `company.manage` | `updateBranchSchema` | Modifie une agence |

### 2.5 settings — registre de paramètres

`apps/api/src/modules/settings/settings.controller.ts` — 2 routes.

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/settings` | `settings.view` | — | Registre complet : valeur effective et valeur par défaut |
| PATCH | `/settings` | `settings.update` | `updateSettingsSchema` | Écrit les surcharges de paramètres |

### 2.6 audit — journal chaîné

`apps/api/src/modules/audit/audit.controller.ts` — 3 routes.

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/audit-logs` | `audit.view` | `listAuditSchema` (contrôleur) | Journal filtrable par utilisateur, action, module, période |
| GET | `/audit-logs/verify` | `audit.view` | — | Recalcule la chaîne de hachage et désigne la première rupture |
| GET | `/audit-logs/modules` | `audit.view` | — | Modules présents dans le journal, pour le filtre |

### 2.7 backups — sauvegardes

`apps/api/src/modules/backups/backups.controller.ts` — 4 routes.

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/backups` | `backups.view` | — | Historique des sauvegardes et leur vérification |
| GET | `/backups/status` | `backups.view` | — | État du service : dernière réussite, planification, espace |
| POST | `/backups` | `backups.create` | — | Déclenche une sauvegarde immédiate |
| GET | `/backups/:id/download` | `backups.create` | — | Télécharge l'archive d'une sauvegarde |

### 2.8 notifications — alertes internes

`apps/api/src/modules/notifications/notifications.controller.ts` — 4 routes.

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/notifications` | authentifié | `listSchema` (contrôleur) | Notifications du compte, paginées |
| GET | `/notifications/unread-count` | authentifié | — | Nombre de notifications non lues |
| POST | `/notifications/read-all` | authentifié | — | Marque tout comme lu |
| POST | `/notifications/:id/read` | authentifié | — | Marque une notification comme lue |

### 2.9 dashboard — tableau de bord de direction

`apps/api/src/modules/dashboard/dashboard.controller.ts` — 1 route.

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/dashboard` | `dashboard.view` | — | Indicateurs consolidés : ventes, stock, créances, expiration, alertes |

### 2.10 system — exploitation et fichiers

`apps/api/src/modules/system/system.controller.ts` — 3 routes. Seules routes
hors préfixe fonctionnel, toutes publiques.

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/health` | publique | — | Sonde de vivacité (exclue des journaux d'accès) |
| GET | `/ready` | publique | — | Sonde de disponibilité : la base répond |
| GET | `/files/:folder/:name` | publique | — | Sert un fichier téléversé (logo, image, justificatif) |

### 2.11 catalogue — produits, catégories, marques, fabricants, unités, taxes

Six contrôleurs, 32 routes.

**Produits** — `catalogue.controller.ts` (9 routes)

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/produits` | `products.view` | `listProductsSchema` | Liste paginée : recherche, catégorie, marque, fabricant, statut |
| GET | `/produits/export` | `products.export` | `exportProductsSchema` | Export des produits filtrés (`format` : `csv` par défaut, `xlsx` ou `pdf`) |
| GET | `/produits/code-barres/:code` | `products.view` | `barcodeParamSchema` | Retrouve un produit par son code-barres |
| GET | `/produits/verification/:qrToken` | publique | `qrTokenParamSchema` | Vérification publique d'un produit par son QR d'enregistrement : identité, fabricant, distributeur, statut d'enregistrement (ni prix, ni stock) |
| GET | `/produits/:id` | `products.view` | `idParamSchema` | Fiche produit complète |
| POST | `/produits` | `products.create` | `createProductSchema` | Crée un produit (numéro `MED-PRD-…`) |
| PATCH | `/produits/:id` | `products.update` | `updateProductSchema` | Modifie un produit |
| POST | `/produits/:id/statut` | `products.update` | `setProductStatusSchema` | Change le statut commercial du produit |
| POST | `/produits/:id/image` | `products.update` | multipart (`image`) | Téléverse l'image du produit |
| DELETE | `/produits/:id` | `products.delete` | `idParamSchema` | Archive un produit (`deleted_at`) |

**Catégories** — `categories.controller.ts` (5 routes)

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/categories` | `categories.view` | `listCategoriesSchema` | Catégories, à plat ou en arborescence |
| GET | `/categories/:id` | `categories.view` | `idParamSchema` | Fiche catégorie |
| POST | `/categories` | `categories.create` | `createCategorySchema` | Crée une catégorie (parente facultative) |
| PATCH | `/categories/:id` | `categories.update` | `updateCategorySchema` | Modifie une catégorie |
| DELETE | `/categories/:id` | `categories.delete` | `idParamSchema` | Archive une catégorie |

**Marques** — `brands.controller.ts` (5 routes)

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/marques` | `brands.view` | `listBrandsSchema` | Liste paginée des marques |
| GET | `/marques/:id` | `brands.view` | `idParamSchema` | Fiche marque |
| POST | `/marques` | `brands.create` | `createBrandSchema` | Crée une marque rattachée à un fabricant |
| PATCH | `/marques/:id` | `brands.update` | `updateBrandSchema` | Modifie une marque |
| DELETE | `/marques/:id` | `brands.delete` | `idParamSchema` | Archive une marque |

**Fabricants** — `manufacturers.controller.ts` (5 routes)

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/fabricants` | `manufacturers.view` | `listManufacturersSchema` | Liste paginée des fabricants |
| GET | `/fabricants/:id` | `manufacturers.view` | `idParamSchema` | Fiche fabricant |
| POST | `/fabricants` | `manufacturers.create` | `createManufacturerSchema` | Crée un fabricant |
| PATCH | `/fabricants/:id` | `manufacturers.update` | `updateManufacturerSchema` | Modifie un fabricant |
| DELETE | `/fabricants/:id` | `manufacturers.delete` | `idParamSchema` | Archive un fabricant |

**Unités** — `units.controller.ts` (4 routes)

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/unites` | `settings.view` | — | Unités de mesure |
| POST | `/unites` | `settings.update` | `createUnitSchema` | Crée une unité |
| PATCH | `/unites/:id` | `settings.update` | `updateUnitSchema` | Modifie une unité |
| DELETE | `/unites/:id` | `settings.update` | `idParamSchema` | Supprime une unité inutilisée |

**Taux de taxe** — `tax-rates.controller.ts` (4 routes)

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/taxes` | `settings.view` | — | Taux de taxe et taux par défaut |
| POST | `/taxes` | `settings.update` | `createTaxRateSchema` | Crée un taux (0 à 100) |
| PATCH | `/taxes/:id` | `settings.update` | `updateTaxRateSchema` | Modifie un taux |
| DELETE | `/taxes/:id` | `settings.update` | `idParamSchema` | Supprime un taux inutilisé |

### 2.12 suppliers — fournisseurs

`apps/api/src/modules/suppliers/suppliers.controller.ts` — 15 routes.

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/fournisseurs` | `suppliers.view` | `listSuppliersSchema` | Liste paginée : recherche, type, statut, devise |
| GET | `/fournisseurs/export` | `suppliers.export` | `exportSuppliersSchema` | Export des fournisseurs filtrés (`csv`, `xlsx` ou `pdf`) |
| GET | `/fournisseurs/:id` | `suppliers.view` | `idParamSchema` | Fiche fournisseur |
| POST | `/fournisseurs` | `suppliers.create` | `createSupplierSchema` | Crée un fournisseur (numéro `MED-FRN-…`) |
| PATCH | `/fournisseurs/:id` | `suppliers.update` | `updateSupplierSchema` | Modifie un fournisseur |
| POST | `/fournisseurs/:id/statut` | `suppliers.update` | `setSupplierStatusSchema` | Change le statut du fournisseur |
| DELETE | `/fournisseurs/:id` | `suppliers.delete` | `idParamSchema` | Archive un fournisseur |
| GET | `/fournisseurs/:id/historique` | `suppliers.view` | `idParamSchema` | Historique des commandes, réceptions et paiements |
| GET | `/fournisseurs/:id/contacts` | `suppliers.view` | `idParamSchema` | Contacts du fournisseur |
| POST | `/fournisseurs/:id/contacts` | `suppliers.update` | `supplierContactSchema` | Ajoute un contact |
| PATCH | `/fournisseurs/:id/contacts/:contactId` | `suppliers.update` | `updateSupplierContactSchema` | Modifie un contact |
| DELETE | `/fournisseurs/:id/contacts/:contactId` | `suppliers.update` | `supplierContactParamsSchema` | Supprime un contact |
| GET | `/fournisseurs/:id/documents` | `suppliers.view` | `idParamSchema` | Documents du fournisseur |
| POST | `/fournisseurs/:id/documents` | `suppliers.update` | `multipartDocumentSchema` (contrôleur) | Joint un document (multipart) |
| DELETE | `/fournisseurs/:id/documents/:documentId` | `suppliers.update` | `supplierDocumentParamsSchema` | Supprime un document |

La performance fournisseur est servie par le module procurement : voir
`GET /fournisseurs/:id/performance` au §2.16.

### 2.13 customers — clients

`apps/api/src/modules/customers/customers.controller.ts` — 19 routes.

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/clients` | `customers.view` | `listCustomersSchema` | Liste paginée : recherche, type, statut, commercial |
| GET | `/clients/export` | `customers.export` | `exportCustomersSchema` | Export des clients filtrés (`csv`, `xlsx` ou `pdf`) |
| POST | `/clients` | `customers.create` | `createCustomerSchema` | Crée un client (numéro `MED-CLI-…`) |
| GET | `/clients/:id` | `customers.view` | `idParamSchema` | Fiche client |
| PATCH | `/clients/:id` | `customers.update` | `updateCustomerSchema` | Modifie un client |
| POST | `/clients/:id/statut` | `customers.update` | `setCustomerStatusSchema` | Change le statut du client |
| DELETE | `/clients/:id` | `customers.delete` | `idParamSchema` | Archive un client |
| GET | `/clients/:id/solde` | `customers.view` | `idParamSchema` | Encours, limite de crédit, échu |
| GET | `/clients/:id/historique` | `customers.view` | `idParamSchema` | Commandes, factures, livraisons, paiements |
| GET | `/clients/:id/contacts` | `customers.view` | `idParamSchema` | Contacts du client |
| POST | `/clients/:id/contacts` | `customers.update` | `createCustomerContactSchema` | Ajoute un contact |
| PATCH | `/clients/:id/contacts/:contactId` | `customers.update` | `updateCustomerContactSchema` | Modifie un contact |
| DELETE | `/clients/:id/contacts/:contactId` | `customers.update` | `customerContactParamsSchema` | Supprime un contact |
| GET | `/clients/:id/adresses` | `customers.view` | `idParamSchema` | Adresses de livraison |
| POST | `/clients/:id/adresses` | `customers.update` | `createCustomerAddressSchema` | Ajoute une adresse |
| PATCH | `/clients/:id/adresses/:addressId` | `customers.update` | `updateCustomerAddressSchema` | Modifie une adresse |
| DELETE | `/clients/:id/adresses/:addressId` | `customers.update` | `customerAddressParamsSchema` | Supprime une adresse |
| GET | `/clients/:id/utilisateur-portail` | `customers.view` | `idParamSchema` | Comptes du portail rattachés au client |
| POST | `/clients/:id/utilisateur-portail` | `customers.approve` | `createCustomerPortalUserSchema` | Ouvre un compte de portail pour le client |

### 2.14 warehouses — entrepôts, zones, emplacements

`apps/api/src/modules/warehouses/warehouses.controller.ts` — 18 routes.

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/entrepots` | `warehouses.view` | `listWarehousesSchema` | Liste paginée des entrepôts |
| GET | `/entrepots/responsables` | `warehouses.update` | — | Comptes éligibles comme responsables d'entrepôt |
| POST | `/entrepots` | `warehouses.create` | `createWarehouseSchema` | Crée un entrepôt |
| GET | `/entrepots/:id` | `warehouses.view` | `idParamSchema` | Fiche entrepôt |
| GET | `/entrepots/:id/resume` | `warehouses.view` | `idParamSchema` | Synthèse : occupation, valeur, alertes |
| PATCH | `/entrepots/:id` | `warehouses.update` | `updateWarehouseSchema` | Modifie un entrepôt |
| POST | `/entrepots/:id/statut` | `warehouses.update` | `setWarehouseStatusSchema` | Change le statut de l'entrepôt |
| DELETE | `/entrepots/:id` | `warehouses.delete` | `idParamSchema` | Archive un entrepôt |
| GET | `/entrepots/:id/zones` | `warehouses.view` | `idParamSchema` | Zones typées (froid, quarantaine, endommagés…) |
| POST | `/entrepots/:id/zones` | `warehouses.update` | `createWarehouseZoneSchema` | Crée une zone |
| PATCH | `/entrepots/:id/zones/:zoneId` | `warehouses.update` | `updateWarehouseZoneSchema` | Modifie une zone |
| DELETE | `/entrepots/:id/zones/:zoneId` | `warehouses.update` | `warehouseZoneParamsSchema` | Supprime une zone vide |
| GET | `/entrepots/:id/emplacements` | `locations.view` | `listWarehouseLocationsSchema` | Emplacements, filtrables par zone |
| GET | `/entrepots/:id/emplacements/etiquettes` | `locations.view` | `labelsQuery` (contrôleur) | Planche d'étiquettes imprimables |
| POST | `/entrepots/:id/emplacements` | `locations.create` | `createWarehouseLocationSchema` | Crée un emplacement |
| POST | `/entrepots/:id/emplacements/generer` | `locations.create` | `generateLocationsSchema` | Génère une grille d'emplacements (allée × travée × niveau) |
| PATCH | `/entrepots/:id/emplacements/:locationId` | `locations.update` | `updateWarehouseLocationSchema` | Modifie un emplacement |
| DELETE | `/entrepots/:id/emplacements/:locationId` | `locations.delete` | `warehouseLocationParamsSchema` | Supprime un emplacement vide |

### 2.15 stock — niveaux, lots, mouvements, transferts, ajustements, inventaires, expiration

Quatre contrôleurs, 30 routes.

**Niveaux, lots, mouvements, FEFO, expiration** — `stock.controller.ts` (11 routes)

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/stocks` | `stock.view` | `listStockLevelsSchema` | Niveaux par entrepôt × emplacement × produit × lot |
| GET | `/stocks/produits/:id/resume` | `stock.view` | `idParamSchema` | Synthèse d'un produit : en main, réservé, disponible, par entrepôt |
| GET | `/stocks/mouvements/export` | `stock.export` | `exportStockMovementsSchema` | Export du journal des mouvements (`xlsx` par défaut, `csv` ou `pdf`) |
| GET | `/stocks/mouvements` | `stock.view` | `listStockMovementsSchema` | Journal `inventory_transactions`, filtrable |
| GET | `/stocks/lots` | `batches.view` | `listBatchesSchema` | Lots : produit, statut, expiration, fournisseur |
| GET | `/stocks/lots/:id` | `batches.view` | `idParamSchema` | Fiche lot et sa traçabilité |
| POST | `/stocks/lots/:id/statut` | `batches.update` **ou** `batches.release` **ou** `batches.block` **ou** `quality.release` **ou** `quality.block` **ou** `quality.update` **ou** `stock.adjust` **ou** `expiry.update` | `setBatchStatusSchema` | Change le statut d'un lot (libéré, bloqué, rappelé, détruit) |
| POST | `/stocks/stock-initial` | `stock.adjust` | `openingStockSchema` | Saisit le stock initial d'ouverture |
| GET | `/stocks/expiration` | `expiry.view` | `expiryDashboardSchema` | Tableau de bord d'expiration par horizon |
| POST | `/stocks/expiration/rafraichir` | `expiry.update` | — | Recalcule les statuts d'expiration des lots |
| POST | `/stocks/fefo/simuler` | `stock.view` | `fefoSimulateSchema` | Simule une allocation FEFO sans rien réserver |

**Transferts** — `transfers.controller.ts` (7 routes)

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/stocks/transferts` | `stock.view` | `listTransfersSchema` | Liste paginée des transferts |
| GET | `/stocks/transferts/:id` | `stock.view` | `idParamSchema` | Fiche transfert et ses lignes |
| POST | `/stocks/transferts` | `stock.transfer` | `createTransferSchema` | Crée un transfert A → B (numéro `MED-TRF-…`) |
| POST | `/stocks/transferts/:id/approuver` | `stock.approve` | `idParamSchema` | Approuve un transfert |
| POST | `/stocks/transferts/:id/expedier` | `stock.transfer` | `idParamSchema` | Expédie : sortie de l'entrepôt d'origine |
| POST | `/stocks/transferts/:id/recevoir` | `stock.transfer` | `receiveTransferSchema` | Réceptionne à destination (reçu ≤ envoyé) |
| POST | `/stocks/transferts/:id/annuler` | `stock.transfer` | `stockReasonSchema` | Annule un transfert avec motif |

**Ajustements** — `adjustments.controller.ts` (5 routes)

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/stocks/ajustements` | `stock.view` | `listAdjustmentsSchema` | Liste paginée des ajustements |
| GET | `/stocks/ajustements/:id` | `stock.view` | `idParamSchema` | Fiche ajustement |
| POST | `/stocks/ajustements` | `stock.adjust` | `createAdjustmentSchema` | Crée un ajustement motivé (numéro `MED-AJU-…`) |
| POST | `/stocks/ajustements/:id/approuver` | `stock.approve` | `idParamSchema` | Approuve : applique les mouvements, la pièce devient immuable |
| POST | `/stocks/ajustements/:id/rejeter` | `stock.approve` | `stockReasonSchema` | Rejette un ajustement avec motif |

**Inventaires physiques** — `inventory-counts.controller.ts` (7 routes)

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/stocks/inventaires` | `stock.view` | `listInventoryCountsSchema` | Liste paginée des inventaires |
| GET | `/stocks/inventaires/:id` | `stock.view` | `idParamSchema` | Fiche inventaire et ses écarts |
| POST | `/stocks/inventaires` | `stock.adjust` | `createInventoryCountSchema` | Ouvre un inventaire (numéro `MED-INV-…`) |
| POST | `/stocks/inventaires/:id/comptages` | `stock.adjust` | `inventoryCountEntriesSchema` | Saisit les quantités comptées |
| POST | `/stocks/inventaires/:id/cloturer` | `stock.adjust` | `idParamSchema` | Clôture le comptage et calcule les écarts |
| POST | `/stocks/inventaires/:id/approuver` | `stock.approve` | `idParamSchema` | Approuve : génère l'ajustement correspondant |
| POST | `/stocks/inventaires/:id/annuler` | `stock.adjust` | `stockReasonSchema` | Annule un inventaire avec motif |

### 2.16 procurement — approvisionnement et importation

Sept contrôleurs, 58 routes.

**Demandes d'achat** — `purchase-requests.controller.ts` (9 routes)

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/achats/demandes` | `purchase_requests.view` | `listPurchaseRequestsSchema` | Liste paginée : statut, priorité, demandeur, période |
| GET | `/achats/demandes/:id` | `purchase_requests.view` | `idParamSchema` | Fiche demande et ses lignes |
| POST | `/achats/demandes` | `purchase_requests.create` | `createPurchaseRequestSchema` | Crée une demande (numéro `MED-DA-…`) |
| PATCH | `/achats/demandes/:id` | `purchase_requests.update` | `updatePurchaseRequestSchema` | Modifie une demande en brouillon |
| DELETE | `/achats/demandes/:id` | `purchase_requests.delete` | `idParamSchema` | Supprime une demande en brouillon |
| POST | `/achats/demandes/:id/soumettre` | `purchase_requests.update` | `idParamSchema` | Soumet la demande à l'approbation |
| POST | `/achats/demandes/:id/approuver` | `purchase_requests.approve` | `idParamSchema` | Approuve la demande (approbation signée) |
| POST | `/achats/demandes/:id/rejeter` | `purchase_requests.reject` | `procurementReasonSchema` | Rejette la demande avec motif |
| POST | `/achats/demandes/:id/annuler` | `purchase_requests.cancel` | `procurementReasonSchema` | Annule la demande avec motif |

**Devis fournisseurs** — `quotations.controller.ts` (9 routes)

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/achats/devis` | `supplier_quotations.view` | `listSupplierQuotationsSchema` | Liste paginée des consultations et offres |
| GET | `/achats/devis/comparaison` | `supplier_quotations.view` | `quotationComparisonSchema` | Tableau comparatif des offres d'une même demande |
| GET | `/achats/devis/:id` | `supplier_quotations.view` | `idParamSchema` | Fiche devis et ses lignes |
| POST | `/achats/devis` | `supplier_quotations.create` | `createSupplierQuotationSchema` | Crée une consultation (numéro `MED-DP-…`) |
| POST | `/achats/devis/:id/envoyer` | `supplier_quotations.update` | `idParamSchema` | Marque la consultation comme envoyée |
| POST | `/achats/devis/:id/enregistrer-offre` | `supplier_quotations.update` | `recordQuotationOfferSchema` | Saisit l'offre reçue : prix, devise, taux, validité |
| POST | `/achats/devis/:id/document` | `supplier_quotations.update` | multipart | Joint l'offre reçue en pièce |
| POST | `/achats/devis/:id/selectionner` | `supplier_quotations.approve` | `idParamSchema` | Retient cette offre ; les autres sont écartées |
| POST | `/achats/devis/:id/annuler` | `supplier_quotations.cancel` | `procurementReasonSchema` | Annule la consultation avec motif |

**Bons de commande** — `purchase-orders.controller.ts` (11 routes)

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/achats/commandes` | `purchase_orders.view` | `listPurchaseOrdersSchema` | Liste paginée : fournisseur, statut, période, entrepôt |
| GET | `/achats/commandes/:id` | `purchase_orders.view` | `idParamSchema` | Fiche commande et ses lignes |
| GET | `/achats/commandes/:id/document` | `purchase_orders.print` | `idParamSchema` | Bon de commande imprimable |
| POST | `/achats/commandes` | `purchase_orders.create` | `createPurchaseOrderSchema` | Crée une commande (numéro `MED-BCF-…`) |
| PATCH | `/achats/commandes/:id` | `purchase_orders.update` | `updatePurchaseOrderSchema` | Modifie une commande en brouillon |
| POST | `/achats/commandes/:id/soumettre` | `purchase_orders.update` | `idParamSchema` | Soumet la commande à l'approbation |
| POST | `/achats/commandes/:id/approuver` | `purchase_orders.approve` | `idParamSchema` | Approuve la commande (approbation signée) |
| POST | `/achats/commandes/:id/rejeter` | `purchase_orders.reject` | `procurementReasonSchema` | Rejette la commande avec motif |
| POST | `/achats/commandes/:id/envoyer` | `purchase_orders.update` | `idParamSchema` | Marque la commande comme envoyée au fournisseur |
| POST | `/achats/commandes/:id/annuler` | `purchase_orders.cancel` | `procurementReasonSchema` | Annule la commande avec motif |
| POST | `/achats/commandes/:id/cloturer` | `purchase_orders.update` | `idParamSchema` | Clôture une commande partiellement reçue |

**Réceptions et contrôle qualité** — `goods-receipts.controller.ts` (6 routes)

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/achats/receptions` | `goods_receipts.view` | `listGoodsReceiptsSchema` | Liste paginée des réceptions |
| GET | `/achats/receptions/:id` | `goods_receipts.view` | `idParamSchema` | Fiche réception et ses lignes |
| POST | `/achats/receptions` | `goods_receipts.create` | `createGoodsReceiptSchema` | Ouvre une réception sur une commande (numéro `MED-REG-…`) |
| POST | `/achats/receptions/:id/receptionner` | `goods_receipts.receive` | `receiveGoodsReceiptSchema` | Réceptionne : crée les lots et les mouvements d'entrée |
| POST | `/achats/receptions/:id/controle-qualite` | `quality.release` **ou** `quality.block` | `qualityControlSchema` | Libère ou bloque les lots après contrôle |
| POST | `/achats/receptions/:id/annuler` | `goods_receipts.cancel` | `procurementReasonSchema` | Annule la réception avec motif |

**Importations et coût rendu** — `imports.controller.ts` (12 routes)

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/achats/importations` | `imports.view` | `listImportShipmentsSchema` | Liste paginée des dossiers d'importation |
| GET | `/achats/importations/:id` | `imports.view` | `idParamSchema` | Fiche dossier : transport, frais, documents |
| GET | `/achats/importations/:id/cout-rendu` | `imports.view` | `allocateLandedCostsSchema` | Simule le coût rendu unitaire selon la méthode de répartition |
| POST | `/achats/importations` | `imports.create` | `createImportShipmentSchema` | Ouvre un dossier d'importation (numéro `MED-IMP-…`) |
| PATCH | `/achats/importations/:id` | `imports.update` | `updateImportShipmentSchema` | Modifie le dossier |
| POST | `/achats/importations/:id/avancer` | `imports.update` | `advanceImportShipmentSchema` | Fait avancer le dossier d'une étape (expédié, au port, douane, dédouané…) |
| POST | `/achats/importations/:id/frais` | `imports.update` | `landedCostSchema` | Ajoute un frais (fret, assurance, douane, transport…) |
| DELETE | `/achats/importations/:id/frais/:childId` | `imports.update` | `importChildParamsSchema` | Retire un frais |
| POST | `/achats/importations/:id/repartir-frais` | `imports.post` | `allocateLandedCostsSchema` | Répartit les frais sur les lignes (valeur, quantité ou poids) |
| POST | `/achats/importations/:id/annuler-repartition` | `imports.post` | `idParamSchema` | Annule la répartition des frais |
| POST | `/achats/importations/:id/documents` | `imports.update` | `multipartDocumentSchema` (contrôleur) | Joint un document (facture commerciale, connaissement…) |
| DELETE | `/achats/importations/:id/documents/:childId` | `imports.update` | `importChildParamsSchema` | Retire un document |

**Retours fournisseurs** — `purchase-returns.controller.ts` (8 routes)

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/achats/retours` | `purchase_returns.view` | `listPurchaseReturnsSchema` | Liste paginée des retours fournisseurs |
| GET | `/achats/retours/:id` | `purchase_returns.view` | `idParamSchema` | Fiche retour et ses lignes |
| POST | `/achats/retours` | `purchase_returns.create` | `createPurchaseReturnSchema` | Crée un retour motivé (numéro `MED-RTF-…`) |
| POST | `/achats/retours/:id/approuver` | `purchase_returns.approve` | `idParamSchema` | Approuve le retour |
| POST | `/achats/retours/:id/rejeter` | `purchase_returns.reject` | `procurementReasonSchema` | Rejette le retour avec motif |
| POST | `/achats/retours/:id/expedier` | `purchase_returns.update` | `idParamSchema` | Expédie : sortie de stock des lots retournés |
| POST | `/achats/retours/:id/cloturer` | `purchase_returns.update` | `closePurchaseReturnSchema` | Clôture le retour et enregistre l'avoir fournisseur |
| POST | `/achats/retours/:id/annuler` | `purchase_returns.cancel` | `procurementReasonSchema` | Annule le retour avec motif |

**Taux de change et performance fournisseur** — `exchange-rates.controller.ts` (3 routes)

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/parametres/taux-de-change` | `settings.view` | `listExchangeRatesSchema` | Taux de change par devise et date de validité |
| POST | `/parametres/taux-de-change` | `settings.update` | `createExchangeRateSchema` | Enregistre un taux (strictement positif) |
| GET | `/fournisseurs/:id/performance` | `suppliers.view` | `idParamSchema` | Indicateurs du fournisseur : ponctualité, conformité, litiges, note |

### 2.17 sales — tarification, devis, commandes, factures, avoirs, retours

Six contrôleurs, 57 routes.

**Tarification** — `pricing.controller.ts` (8 routes)

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/ventes/tarifs` | `sales_orders.view` | `listPriceListsSchema` | Listes de prix |
| GET | `/ventes/tarifs/:id` | `sales_orders.view` | `idParamSchema` | Fiche liste de prix et ses paliers |
| POST | `/ventes/tarifs` | `sales_orders.update` | `createPriceListSchema` | Crée une liste de prix |
| PATCH | `/ventes/tarifs/:id` | `sales_orders.update` | `updatePriceListSchema` | Modifie une liste de prix |
| GET | `/ventes/promotions` | `sales_orders.view` | `listPromotionsSchema` | Promotions en cours et planifiées |
| POST | `/ventes/promotions` | `sales_orders.update` | `createPromotionSchema` | Crée une promotion (pourcentage ou montant, datée) |
| PATCH | `/ventes/promotions/:id` | `sales_orders.update` | `updatePromotionSchema` | Modifie une promotion |
| POST | `/ventes/tarification/simuler` | `sales_orders.view` | `simulatePriceSchema` | Calcule le prix net appliqué à un client et une quantité |

**Devis clients** — `quotations.controller.ts` (10 routes)

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/ventes/devis` | `sales_quotations.view` | `listQuotationsSchema` | Liste paginée des devis |
| GET | `/ventes/devis/:id` | `sales_quotations.view` | `idParamSchema` | Fiche devis et ses lignes |
| GET | `/ventes/devis/:id/document` | `sales_quotations.print` | `idParamSchema` | Devis imprimable |
| POST | `/ventes/devis` | `sales_quotations.create` | `createQuotationSchema` | Crée un devis (numéro `MED-DEV-…`) |
| PATCH | `/ventes/devis/:id` | `sales_quotations.update` | `updateQuotationSchema` | Modifie un devis en brouillon |
| POST | `/ventes/devis/:id/envoyer` | `sales_quotations.update` | `idParamSchema` | Marque le devis comme envoyé |
| POST | `/ventes/devis/:id/accepter` | `sales_quotations.update` | `idParamSchema` | Enregistre l'acceptation du client |
| POST | `/ventes/devis/:id/refuser` | `sales_quotations.update` | `salesReasonSchema` | Enregistre le refus du client avec motif |
| POST | `/ventes/devis/:id/convertir` | `sales_orders.create` | `convertQuotationSchema` | Convertit le devis en commande |
| POST | `/ventes/devis/:id/annuler` | `sales_quotations.cancel` | `salesReasonSchema` | Annule le devis avec motif |

**Commandes clients** — `orders.controller.ts` (11 routes)

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/ventes/commandes` | `sales_orders.view` | `listSalesOrdersSchema` | Liste paginée : client, statut, entrepôt, commercial, période |
| GET | `/ventes/commandes/:id` | `sales_orders.view` | `idParamSchema` | Fiche commande, lignes et lots réservés |
| GET | `/ventes/commandes/:id/document` | `sales_orders.print` | `idParamSchema` | Bon de commande imprimable |
| POST | `/ventes/commandes` | `sales_orders.create` | `createSalesOrderSchema` | Crée une commande (numéro `MED-CMD-…`) |
| PATCH | `/ventes/commandes/:id` | `sales_orders.update` | `updateSalesOrderSchema` | Modifie une commande en brouillon |
| POST | `/ventes/commandes/:id/confirmer` | `sales_orders.update` | `idParamSchema` | Confirme : contrôle du crédit puis réservation FEFO |
| POST | `/ventes/commandes/:id/approuver-credit` | `sales_orders.approve` | `creditDecisionSchema` | Approuve le dépassement de crédit |
| POST | `/ventes/commandes/:id/refuser-credit` | `sales_orders.approve` | `salesReasonSchema` | Refuse le crédit avec motif |
| POST | `/ventes/commandes/:id/liberer` | `sales_orders.release` | `salesReasonSchema` | Libère les lots réservés |
| POST | `/ventes/commandes/:id/annuler` | `sales_orders.cancel` | `salesReasonSchema` | Annule la commande et libère les réservations |
| POST | `/ventes/commandes/:id/cloturer` | `sales_orders.update` | `idParamSchema` | Clôture une commande partiellement livrée |

**Factures** — `invoices.controller.ts` (11 routes)

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/ventes/factures` | `receivables.view` | `listInvoicesSchema` | Liste paginée des factures |
| GET | `/ventes/factures/echues` | `receivables.view` | `listInvoicesSchema` | Factures échues seulement |
| POST | `/ventes/factures/marquer-echues` | `receivables.approve` | — | Passe en échu les factures dont la date est dépassée |
| GET | `/ventes/factures/:id` | `receivables.view` | `idParamSchema` | Fiche facture et ses lignes |
| GET | `/ventes/factures/:id/document` | `receivables.print` | `idParamSchema` | Facture imprimable |
| POST | `/ventes/factures` | `receivables.create` | `createInvoiceSchema` | Crée une facture libre (numéro `MED-FAC-…`) |
| POST | `/ventes/factures/depuis-commande/:orderId` | `receivables.create` | `invoiceFromOrderSchema` | Facture depuis une commande |
| POST | `/ventes/factures/depuis-livraison/:deliveryId` | `receivables.create` | `invoiceFromOrderSchema` | Facture depuis une livraison |
| PATCH | `/ventes/factures/:id` | `receivables.create` | `updateInvoiceSchema` | Modifie une facture en brouillon |
| POST | `/ventes/factures/:id/emettre` | `receivables.create` | `issueInvoiceSchema` | Émet la facture : elle devient immuable |
| POST | `/ventes/factures/:id/annuler` | `receivables.cancel` | `salesReasonSchema` | Annule la facture avec motif |

**Avoirs** — `credit-notes.controller.ts` (7 routes)

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/ventes/avoirs` | `receivables.view` | `listCreditNotesSchema` | Liste paginée des avoirs |
| GET | `/ventes/avoirs/:id` | `receivables.view` | `idParamSchema` | Fiche avoir et ses lignes |
| GET | `/ventes/avoirs/:id/document` | `receivables.print` | `idParamSchema` | Avoir imprimable |
| POST | `/ventes/avoirs` | `receivables.create` | `createCreditNoteSchema` | Crée un avoir motivé (numéro `MED-AV-…`) |
| POST | `/ventes/avoirs/:id/emettre` | `receivables.create` | `idParamSchema` | Émet l'avoir |
| POST | `/ventes/avoirs/:id/imputer` | `receivables.create` | `applyCreditNoteSchema` | Impute l'avoir sur une ou plusieurs factures |
| POST | `/ventes/avoirs/:id/annuler` | `receivables.cancel` | `salesReasonSchema` | Annule l'avoir avec motif |

**Retours clients** — `returns.controller.ts` (10 routes)

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/ventes/retours` | `sales_returns.view` | `listSalesReturnsSchema` | Liste paginée des retours clients |
| GET | `/ventes/retours/:id` | `sales_returns.view` | `idParamSchema` | Fiche retour et ses lignes |
| POST | `/ventes/retours` | `sales_returns.create` | `createSalesReturnSchema` | Crée un retour motivé (numéro `MED-RET-…`) |
| POST | `/ventes/retours/:id/approuver` | `sales_returns.approve` | `idParamSchema` | Approuve le retour |
| POST | `/ventes/retours/:id/rejeter` | `sales_returns.reject` | `salesReasonSchema` | Rejette le retour avec motif |
| POST | `/ventes/retours/:id/annuler` | `sales_returns.cancel` | `salesReasonSchema` | Annule le retour avec motif |
| POST | `/ventes/retours/:id/receptionner` | `sales_returns.receive` | `receiveSalesReturnSchema` | Réceptionne les produits en quarantaine |
| POST | `/ventes/retours/:id/controle-qualite` | `sales_returns.release` **ou** `sales_returns.block` | `salesReturnQcSchema` | Libère ou bloque les lots retournés |
| POST | `/ventes/retours/:id/cloturer` | `sales_returns.update` | `idParamSchema` | Clôture le retour |
| POST | `/ventes/retours/:id/generer-avoir` | `sales_returns.approve` | `idParamSchema` | Génère l'avoir correspondant au retour |

### 2.18 sales-reps — force de vente

`apps/api/src/modules/sales-reps/sales-reps.controller.ts` — 30 routes.

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/commerciaux` | `sales_reps.manage` | `salesTeamQuerySchema` | Équipe commerciale et ses indicateurs |
| GET | `/commerciaux/moi/tableau-de-bord` | `sales_reps.view` | `salesRepDashboardQuerySchema` | Tableau de bord du commercial connecté |
| GET | `/commerciaux/visites` | `sales_reps.view` | `listVisitsSchema` | Liste paginée des visites |
| GET | `/commerciaux/visites/aujourd-hui` | `sales_reps.view` | `todayVisitsSchema` | Visites planifiées du jour |
| POST | `/commerciaux/visites` | `sales_reps.create` | `createVisitSchema` | Planifie une visite (numéro `MED-VIS-…`) |
| GET | `/commerciaux/visites/:id` | `sales_reps.view` | `idParamSchema` | Fiche visite |
| PATCH | `/commerciaux/visites/:id` | `sales_reps.update` | `updateVisitSchema` | Modifie une visite planifiée |
| POST | `/commerciaux/visites/:id/terminer` | `sales_reps.update` | `completeVisitSchema` | Clôture la visite : compte rendu et géolocalisation |
| POST | `/commerciaux/visites/:id/annuler` | `sales_reps.update` | `cancelVisitSchema` | Annule la visite avec motif |
| GET | `/commerciaux/prospects` | `sales_reps.view` | `listProspectsSchema` | Liste paginée des prospects |
| POST | `/commerciaux/prospects` | `sales_reps.create` | `createProspectSchema` | Crée un prospect |
| GET | `/commerciaux/prospects/:id` | `sales_reps.view` | `idParamSchema` | Fiche prospect |
| PATCH | `/commerciaux/prospects/:id` | `sales_reps.update` | `updateProspectSchema` | Modifie un prospect |
| DELETE | `/commerciaux/prospects/:id` | `sales_reps.delete` | `idParamSchema` | Supprime un prospect |
| POST | `/commerciaux/prospects/:id/convertir` | `sales_reps.update` + `customers.create` | `convertProspectSchema` | Convertit le prospect en client |
| GET | `/commerciaux/objectifs` | `sales_reps.view` | `listSalesTargetsSchema` | Objectifs par commercial et par période |
| GET | `/commerciaux/objectifs/suivi` | `sales_reps.manage` | `targetsFollowUpSchema` | Suivi objectif / réalisé de l'équipe |
| POST | `/commerciaux/objectifs` | `sales_reps.manage` | `createSalesTargetSchema` | Fixe un objectif |
| PATCH | `/commerciaux/objectifs/:id` | `sales_reps.manage` | `updateSalesTargetSchema` | Modifie un objectif |
| DELETE | `/commerciaux/objectifs/:id` | `sales_reps.manage` | `idParamSchema` | Supprime un objectif |
| GET | `/commerciaux/commissions/regles` | `sales_reps.manage` | `listCommissionRulesSchema` | Règles de commission |
| POST | `/commerciaux/commissions/regles` | `sales_reps.manage` | `createCommissionRuleSchema` | Crée une règle (taux, base facturé ou encaissé) |
| PATCH | `/commerciaux/commissions/regles/:id` | `sales_reps.manage` | `updateCommissionRuleSchema` | Modifie une règle |
| POST | `/commerciaux/commissions/calculer` | `sales_reps.manage` | `computeCommissionsSchema` | Calcule les commissions d'une période |
| GET | `/commerciaux/commissions/moi` | `sales_reps.view` | `listCommissionsSchema` | Commissions du commercial connecté |
| GET | `/commerciaux/commissions` | `sales_reps.view` | `listCommissionsSchema` | Commissions, filtrables par commercial et période |
| POST | `/commerciaux/commissions/:id/approuver` | `sales_reps.manage` | `idParamSchema` | Approuve une commission |
| POST | `/commerciaux/commissions/:id/payer` | `sales_reps.manage` | `payCommissionSchema` | Marque une commission comme payée |
| GET | `/commerciaux/:userId/tableau-de-bord` | `sales_reps.manage` | `salesRepDashboardQuerySchema` | Tableau de bord d'un commercial donné |
| GET | `/commerciaux/:userId/clients` | `sales_reps.manage` | `userIdParamSchema` | Portefeuille client d'un commercial |

### 2.19 deliveries — livraisons, chauffeurs, véhicules

Deux contrôleurs, 26 routes.

**Livraisons** — `deliveries.controller.ts` (17 routes)

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/livraisons/verifier/:qrToken` | publique | `qrTokenParamSchema` | Vérifie l'authenticité d'un bon de livraison par son QR |
| GET | `/livraisons/tournee` | `deliveries.view` | `driverRouteSchema` | Tournée du jour d'un chauffeur |
| GET | `/livraisons` | `deliveries.view` | `listDeliveriesSchema` | Liste paginée : statut, chauffeur, véhicule, période |
| POST | `/livraisons/depuis-commande/:orderId` | `deliveries.create` | `createDeliveryFromOrderSchema` | Crée un bon de livraison depuis une commande (numéro `MED-BL-…`) |
| GET | `/livraisons/:id` | `deliveries.view` | `idParamSchema` | Fiche livraison et ses lignes |
| GET | `/livraisons/:id/document` | `deliveries.view` | `idParamSchema` | Bon de livraison imprimable |
| GET | `/livraisons/:id/liste-preparation` | `deliveries.view` | `idParamSchema` | Liste de préparation (par emplacement) |
| GET | `/livraisons/:id/liste-emballage` | `deliveries.view` | `idParamSchema` | Liste de colisage |
| GET | `/livraisons/:id/qr.svg` | `deliveries.view` | `idParamSchema` | QR de vérification du bon, en SVG |
| POST | `/livraisons/:id/affecter` | `deliveries.update` | `assignDeliverySchema` | Affecte un chauffeur et un véhicule |
| POST | `/livraisons/:id/preparer` | `deliveries.update` | `prepareDeliverySchema` | Enregistre les quantités préparées |
| POST | `/livraisons/:id/expedier` | `deliveries.update` | `idParamSchema` | Expédie : sortie de stock des lots préparés |
| POST | `/livraisons/:id/en-transit` | `deliveries.update` | `idParamSchema` | Passe la livraison en transit |
| POST | `/livraisons/:id/livrer` | `deliveries.update` | `deliverDeliverySchema` (+ multipart `signature`, `photo`) | Preuve de livraison : destinataire, signature, photo, position |
| POST | `/livraisons/:id/echec` | `deliveries.update` | `failDeliverySchema` | Enregistre un échec de livraison avec motif |
| POST | `/livraisons/:id/retourner` | `deliveries.update` | `returnDeliverySchema` | Marque la livraison comme retournée |
| POST | `/livraisons/:id/annuler` | `deliveries.cancel` | `cancelDeliverySchema` | Annule la livraison avec motif |

**Flotte** — `fleet.controller.ts` (9 routes)

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/logistique/chauffeurs` | `deliveries.view` | `listDriversSchema` | Liste paginée des chauffeurs |
| GET | `/logistique/chauffeurs/comptes` | `deliveries.update` | `candidatesQuery` (contrôleur) | Comptes utilisateurs rattachables à un chauffeur |
| GET | `/logistique/chauffeurs/:id` | `deliveries.view` | `idParamSchema` | Fiche chauffeur (permis, échéance) |
| POST | `/logistique/chauffeurs` | `deliveries.create` | `createDriverSchema` | Crée un chauffeur |
| PATCH | `/logistique/chauffeurs/:id` | `deliveries.update` | `updateDriverSchema` | Modifie un chauffeur |
| GET | `/logistique/vehicules` | `deliveries.view` | `listVehiclesSchema` | Liste paginée des véhicules |
| GET | `/logistique/vehicules/:id` | `deliveries.view` | `idParamSchema` | Fiche véhicule (capacité, réfrigération, échéances) |
| POST | `/logistique/vehicules` | `deliveries.create` | `createVehicleSchema` | Crée un véhicule |
| PATCH | `/logistique/vehicules/:id` | `deliveries.update` | `updateVehicleSchema` | Modifie un véhicule |

### 2.20 finance — trésorerie, modes de paiement, paiements, créances, dettes, dépenses

Cinq contrôleurs, 61 routes.

**Trésorerie : caisses, banques, transferts** — `treasury.controller.ts` (16 routes)

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/finance/caisses` | `cash.view` | `listTreasuryAccountsSchema` | Caisses et leurs soldes |
| POST | `/finance/caisses` | `cash.create` | `createCashAccountSchema` | Crée une caisse |
| GET | `/finance/caisses/:id` | `cash.view` | `idParamSchema` | Fiche caisse |
| PATCH | `/finance/caisses/:id` | `cash.update` | `updateCashAccountSchema` | Modifie une caisse |
| GET | `/finance/caisses/:id/mouvements` | `cash.view` | `listTreasuryMovementsSchema` | Mouvements de la caisse (journal en ajout seul) |
| POST | `/finance/caisses/:id/depot` | `cash.create` | `treasuryEntrySchema` | Dépôt en caisse |
| POST | `/finance/caisses/:id/retrait` | `cash.create` | `treasuryEntrySchema` | Retrait de caisse |
| GET | `/finance/banques` | `bank.view` | `listTreasuryAccountsSchema` | Comptes bancaires et leurs soldes |
| POST | `/finance/banques` | `bank.create` | `createBankAccountSchema` | Crée un compte bancaire |
| GET | `/finance/banques/:id` | `bank.view` | `idParamSchema` | Fiche compte bancaire |
| PATCH | `/finance/banques/:id` | `bank.update` | `updateBankAccountSchema` | Modifie un compte bancaire |
| GET | `/finance/banques/:id/mouvements` | `bank.view` | `listTreasuryMovementsSchema` | Mouvements du compte bancaire |
| POST | `/finance/banques/:id/depot` | `bank.create` | `treasuryEntrySchema` | Dépôt en banque |
| POST | `/finance/banques/:id/retrait` | `bank.create` | `treasuryEntrySchema` | Retrait bancaire |
| POST | `/finance/banques/:id/rapprochement` | `bank.approve` | `reconcileSchema` | Rapproche des mouvements avec le relevé |
| POST | `/finance/tresorerie/transfert` | `cash.approve` **ou** `bank.approve` | `treasuryTransferSchema` | Transfert entre deux comptes de trésorerie |

**Modes de paiement** — `payments.controller.ts` (5 routes)

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/finance/modes-paiement` | `settings.view` **ou** `payments.view` **ou** `expenses.view` | `listPaymentMethodsSchema` | Modes de paiement configurés |
| GET | `/finance/modes-paiement/:id` | `settings.view` **ou** `payments.view` | `idParamSchema` | Fiche mode de paiement |
| POST | `/finance/modes-paiement` | `settings.update` | `createPaymentMethodSchema` | Crée un mode de paiement |
| PATCH | `/finance/modes-paiement/:id` | `settings.update` | `updatePaymentMethodSchema` | Modifie un mode de paiement |
| DELETE | `/finance/modes-paiement/:id` | `settings.update` | `idParamSchema` | Supprime un mode de paiement inutilisé |

**Paiements** — `payments.controller.ts` (12 routes)

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/finance/paiements` | `payments.view` | `listPaymentsSchema` | Liste paginée : sens, tiers, mode, statut, période |
| GET | `/finance/paiements/totaux` | `payments.view` | `listPaymentsSchema` | Totaux encaissés et décaissés sur le même filtre |
| GET | `/finance/paiements/documents-ouverts` | `payments.view` | `openDocumentsSchema` (contrôleur) | Factures ouvertes imputables pour un tiers |
| GET | `/finance/paiements/export` | `payments.export` | `exportPaymentsSchema` | Export des paiements (`csv`, `xlsx` ou `pdf`) |
| POST | `/finance/paiements/encaissement` | `payments.create` | `createCustomerPaymentSchema` | Encaissement client (numéro `MED-PAY-…`) |
| POST | `/finance/paiements/decaissement` | `payments.create` + `payables.create` | `createSupplierPaymentSchema` | Décaissement fournisseur |
| GET | `/finance/paiements/:id` | `payments.view` | `idParamSchema` | Fiche paiement et ses imputations |
| GET | `/finance/paiements/:id/recu` | `payments.print` | `idParamSchema` | Reçu imprimable (numéro `MED-REC-…`) |
| POST | `/finance/paiements/:id/imputer` | `payments.update` | `allocatePaymentSchema` | Impute le paiement sur des factures |
| POST | `/finance/paiements/:id/approuver` | `payments.approve` | `idParamSchema` | Approuve le paiement : il devient immuable |
| POST | `/finance/paiements/:id/rejeter` | `payments.approve` | `financeReasonSchema` | Rejette le paiement avec motif |
| POST | `/finance/paiements/:id/annuler` | `payments.cancel` | `financeReasonSchema` | Annule le paiement avec motif (jamais de suppression) |

**Créances clients** — `receivables.controller.ts` (5 routes)

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/finance/creances` | `receivables.view` | `listReceivablesSchema` | Encours par client |
| GET | `/finance/creances/totaux` | `receivables.view` | `listReceivablesSchema` | Totaux des créances sur le même filtre |
| GET | `/finance/creances/balance-agee` | `receivables.view` | `agingSchema` | Balance âgée par tranches d'ancienneté |
| GET | `/finance/creances/retards` | `receivables.view` | `overdueInvoicesSchema` | Factures en retard, par client |
| GET | `/finance/creances/:customerId/releve` | `receivables.print` | `statementSchema` | Relevé de compte client imprimable |

**Dettes fournisseurs et factures fournisseurs** — `payables.controller.ts` (11 routes)

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/finance/dettes` | `payables.view` | `listPayablesSchema` | Encours par fournisseur |
| GET | `/finance/dettes/totaux` | `payables.view` | `listPayablesSchema` | Totaux des dettes sur le même filtre |
| GET | `/finance/dettes/balance-agee` | `payables.view` | `agingSchema` | Balance âgée fournisseurs |
| GET | `/finance/dettes/echeances` | `payables.view` | `dueScheduleSchema` | Échéancier des règlements à venir |
| GET | `/finance/dettes/factures` | `payables.view` | `listSupplierInvoicesSchema` | Liste paginée des factures fournisseurs |
| POST | `/finance/dettes/factures` | `payables.create` | `createSupplierInvoiceSchema` | Crée une facture fournisseur (numéro `MED-FRF-…`) |
| GET | `/finance/dettes/factures/:id` | `payables.view` | `idParamSchema` | Fiche facture fournisseur |
| PATCH | `/finance/dettes/factures/:id` | `payables.create` | `updateSupplierInvoiceSchema` | Modifie une facture fournisseur en brouillon |
| POST | `/finance/dettes/factures/:id/emettre` | `payables.create` | `idParamSchema` | Émet la facture fournisseur |
| POST | `/finance/dettes/factures/:id/annuler` | `payables.cancel` | `financeReasonSchema` | Annule la facture fournisseur avec motif |
| POST | `/finance/dettes/marquer-echues` | `payables.approve` | — | Passe en échu les factures fournisseurs dépassées |

**Dépenses** — `expenses.controller.ts` (12 routes)

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/finance/depenses/categories` | `expenses.view` | — | Catégories de dépense |
| POST | `/finance/depenses/categories` | `expenses.create` | `createExpenseCategorySchema` | Crée une catégorie rattachée à un compte |
| PATCH | `/finance/depenses/categories/:id` | `expenses.update` | `updateExpenseCategorySchema` | Modifie une catégorie |
| GET | `/finance/depenses` | `expenses.view` | `listExpensesSchema` | Liste paginée : catégorie, statut, période |
| POST | `/finance/depenses` | `expenses.create` | `multipartExpenseSchema` (contrôleur) | Crée une dépense avec justificatif (numéro `MED-DEP-…`) |
| GET | `/finance/depenses/:id` | `expenses.view` | `idParamSchema` | Fiche dépense |
| PATCH | `/finance/depenses/:id` | `expenses.update` | `updateExpenseSchema` | Modifie une dépense en brouillon |
| POST | `/finance/depenses/:id/soumettre` | `expenses.create` | `idParamSchema` | Soumet la dépense à l'approbation |
| POST | `/finance/depenses/:id/approuver` | `expenses.approve` | `idParamSchema` | Approuve la dépense |
| POST | `/finance/depenses/:id/rejeter` | `expenses.reject` | `financeReasonSchema` | Rejette la dépense avec motif |
| POST | `/finance/depenses/:id/payer` | `expenses.approve` + `payments.create` | `payExpenseSchema` | Règle la dépense depuis une caisse ou une banque |
| POST | `/finance/depenses/:id/annuler` | `expenses.cancel` | `financeReasonSchema` | Annule la dépense avec motif |

### 2.21 accounting — plan comptable, journaux, écritures, états

`apps/api/src/modules/accounting/accounting.controller.ts` — 18 routes.

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/comptabilite/comptes` | `accounting.view` | `listAccountsSchema` | Plan comptable, liste paginée |
| GET | `/comptabilite/comptes/arborescence` | `accounting.view` | — | Plan comptable en arborescence |
| POST | `/comptabilite/comptes/initialiser` | `accounting.create` | — | Installe le plan comptable par défaut |
| POST | `/comptabilite/comptes` | `accounting.create` | `createAccountSchema` | Crée un compte |
| PATCH | `/comptabilite/comptes/:id` | `accounting.update` | `updateAccountSchema` | Modifie un compte |
| GET | `/comptabilite/journaux` | `accounting.view` | — | Journaux comptables |
| POST | `/comptabilite/journaux` | `accounting.create` | `createJournalSchema` | Crée un journal |
| PATCH | `/comptabilite/journaux/:id` | `accounting.update` | `updateJournalSchema` | Modifie un journal |
| GET | `/comptabilite/grand-livre` | `accounting.view` | `ledgerSchema` | Grand livre d'un compte sur une période |
| GET | `/comptabilite/balance` | `accounting.view` | `trialBalanceSchema` | Balance générale |
| GET | `/comptabilite/resultat` | `accounting.view` | `incomeStatementSchema` | Compte de résultat |
| GET | `/comptabilite/export` | `accounting.export` | `exportAccountingSchema` | Export comptable (`xlsx` par défaut, `csv` ou `pdf`) |
| GET | `/comptabilite/ecritures` | `accounting.view` | `listJournalEntriesSchema` | Liste paginée des écritures |
| GET | `/comptabilite/ecritures/:id` | `accounting.view` | `idParamSchema` | Fiche écriture et ses lignes |
| POST | `/comptabilite/ecritures` | `accounting.create` | `createJournalEntrySchema` | Crée une écriture en brouillon (numéro `MED-ECR-…`) |
| PATCH | `/comptabilite/ecritures/:id` | `accounting.update` | `updateJournalEntrySchema` | Modifie une écriture en brouillon |
| POST | `/comptabilite/ecritures/:id/comptabiliser` | `accounting.post` | `idParamSchema` | Comptabilise : équilibre vérifié, écriture immuable |
| POST | `/comptabilite/ecritures/:id/extourner` | `accounting.post` | `accountingReasonSchema` | Extourne une écriture comptabilisée |

### 2.22 regulatory — documents réglementaires et rappels

Deux contrôleurs, 16 routes.

**Documents réglementaires** — `regulatory.controller.ts` (9 routes)

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/reglementation/tableau-de-bord` | `regulatory.view` | `regulatoryDashboardSchema` | Documents valides, expirants, expirés |
| GET | `/reglementation/conformite` | `regulatory.view` | `complianceSchema` | État de conformité par entité (produits, fournisseurs…) |
| GET | `/reglementation/documents` | `regulatory.view` | `listRegulatoryDocumentsSchema` | Liste paginée : type, entité, statut, échéance |
| GET | `/reglementation/documents/entite/:entityType/:entityId` | `regulatory.view` | `regulatoryEntityParamsSchema` | Documents d'une entité donnée |
| GET | `/reglementation/documents/:id` | `regulatory.view` | `idParamSchema` | Fiche document |
| POST | `/reglementation/documents/rafraichir` | `regulatory.update` | — | Recalcule les statuts de validité selon les échéances |
| POST | `/reglementation/documents` | `regulatory.create` | `createDocumentMultipart` (contrôleur) | Dépose un document (multipart) |
| PATCH | `/reglementation/documents/:id` | `regulatory.update` | `updateDocumentMultipart` (contrôleur) | Modifie un document ou remplace son fichier |
| DELETE | `/reglementation/documents/:id` | `regulatory.delete` | `idParamSchema` | Supprime un document |

**Rappels de lots** — `recalls.controller.ts` (7 routes)

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/reglementation/rappels` | `regulatory.view` | `listRecallsSchema` | Liste paginée des rappels |
| POST | `/reglementation/rappels` | `regulatory.create` | `createRecallSchema` | Ouvre un rappel motivé (numéro `MED-RAP-…`) |
| GET | `/reglementation/rappels/:id` | `regulatory.view` | `idParamSchema` | Fiche rappel et lots concernés |
| GET | `/reglementation/rappels/:id/clients-concernes` | `regulatory.view` | `idParamSchema` | Clients ayant reçu les lots rappelés |
| GET | `/reglementation/rappels/:id/rapport` | `regulatory.print` | `idParamSchema` | Rapport de rappel imprimable |
| POST | `/reglementation/rappels/:id/enregistrer-recuperation` | `regulatory.update` | `recordRecoverySchema` | Enregistre les quantités récupérées |
| POST | `/reglementation/rappels/:id/cloturer` | `regulatory.approve` | `closeRecallSchema` | Clôture le rappel |

### 2.23 approvals — demandes d'approbation et circuits

Deux contrôleurs, 12 routes.

**Demandes** — `approvals.controller.ts` (7 routes)

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/approbations` | `approvals.view` | `listApprovalRequestsSchema` | Liste paginée : type d'entité, statut, étape |
| GET | `/approbations/en-attente` | `approvals.view` | — | Demandes en attente de l'acteur courant |
| GET | `/approbations/historique` | `approvals.view` | `approvalHistorySchema` | Historique des décisions (journal en ajout seul) |
| GET | `/approbations/:id` | `approvals.view` | `idParamSchema` | Fiche demande, étapes et décisions |
| POST | `/approbations/:id/approuver` | `approvals.approve` | `approveRequestSchema` | Approuve l'étape courante |
| POST | `/approbations/:id/rejeter` | `approvals.reject` | `rejectRequestSchema` | Rejette la demande |
| POST | `/approbations/:id/annuler` | `approvals.view` | `cancelRequestSchema` | Annule sa propre demande |

**Circuits** — `workflows.controller.ts` (5 routes)

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/approbations/workflows` | `approvals.manage` | `listApprovalWorkflowsSchema` | Circuits configurés, par type de document |
| GET | `/approbations/workflows/:id` | `approvals.manage` | `idParamSchema` | Fiche circuit et ses étapes |
| POST | `/approbations/workflows` | `approvals.manage` | `createApprovalWorkflowSchema` | Crée un circuit (seuil de montant, étapes ordonnées) |
| PATCH | `/approbations/workflows/:id` | `approvals.manage` | `updateApprovalWorkflowSchema` | Modifie un circuit |
| DELETE | `/approbations/workflows/:id` | `approvals.manage` | `idParamSchema` | Supprime un circuit inutilisé |

### 2.24 reports — les 27 rapports

`apps/api/src/modules/reports/reports.controller.ts` — 2 routes seulement : le
catalogue et un point d'entrée générique.

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/rapports/catalogue` | `reports.view` | — | Catalogue : pour chaque rapport, son identifiant, son titre, ses filtres utiles et son graphique |
| GET | `/rapports/:group/:name` | `reports.view` | `reportSlugParamsSchema` + `reportQuerySchema` | Exécute un rapport et le rend en JSON, CSV ou classeur |

**Paramètres communs** (`reportQuerySchema`, `packages/shared/src/schemas/reports.ts`)

| Paramètre | Type | Défaut | Rôle |
|---|---|---|---|
| `from`, `to` | `AAAA-MM-JJ` | mois courant | Période ; `from` doit précéder `to` |
| `warehouseId`, `customerId`, `supplierId`, `productId`, `categoryId`, `salesRepId` | uuid | — | Dimensions ; le catalogue dit lesquelles ont un sens |
| `groupBy` | `day` \| `week` \| `month` | `day` | Granularité des séries temporelles |
| `days` | entier 1 à 3650 | `180` | Horizon du rapport « stock dormant » |
| `format` | `json` \| `csv` \| `xlsx` \| `pdf` | `json` | Rendu ; `csv`, `xlsx` et `pdf` déclenchent un téléchargement |
| `limit` | entier 1 à 20 000 | `1000` | Plafond de lignes rendues |

**Catalogue** — 27 rapports, quatre groupes. L'identifiant complet est
`<groupe>/<nom>`, à mettre tel quel dans `GET /rapports/:group/:name`.

| Identifiant | Titre | Filtres utiles | Graphique |
|---|---|---|---|
| `ventes/journalieres` | Ventes journalières | période, `groupBy`, entrepôt, client, commercial | courbe |
| `ventes/mensuelles` | Ventes mensuelles | période, entrepôt, client, commercial | courbe |
| `ventes/par-produit` | Ventes par produit | période, entrepôt, client, catégorie, produit, commercial | barres |
| `ventes/par-client` | Ventes par client | période, entrepôt, client, commercial | barres |
| `ventes/par-commercial` | Ventes par commercial | période, commercial | barres |
| `ventes/par-categorie` | Ventes par catégorie | période, entrepôt, client, catégorie | anneau |
| `ventes/par-entrepot` | Ventes par entrepôt | période, entrepôt, client | anneau |
| `stocks/etat` | État du stock | entrepôt, catégorie, produit | aucun |
| `stocks/valorisation` | Valorisation du stock | entrepôt, catégorie | anneau |
| `stocks/mouvements` | Mouvements de stock | période, entrepôt, produit, catégorie | aucun |
| `stocks/lots` | Lots en stock | entrepôt, produit, catégorie, fournisseur | aucun |
| `stocks/expiration` | Expiration des lots | entrepôt, catégorie, produit | barres |
| `stocks/faible` | Stock faible et ruptures | entrepôt, catégorie | barres |
| `stocks/rotation-lente` | Rotation lente | entrepôt, catégorie | aucun |
| `stocks/dormant` | Stock dormant | entrepôt, catégorie, `days` | aucun |
| `stocks/rotation` | Taux de rotation | période, entrepôt, catégorie, produit | barres |
| `finance/creances` | Créances clients | client, commercial | barres |
| `finance/dettes` | Dettes fournisseurs | fournisseur | barres |
| `finance/encaissements` | Encaissements | période, `groupBy`, client, commercial | courbe |
| `finance/depenses` | Dépenses | période, fournisseur | barres |
| `finance/resultat` | Compte de résultat | période | courbe |
| `finance/tresorerie` | Trésorerie | période | courbe |
| `finance/marge` | Marge brute | période, entrepôt, client, catégorie, commercial | barres |
| `achats/commandes` | Commandes fournisseurs | période, fournisseur, entrepôt | aucun |
| `achats/par-fournisseur` | Achats par fournisseur | période, fournisseur | barres |
| `achats/produits-achetes` | Produits achetés | période, fournisseur, catégorie, produit | barres |
| `achats/performance-fournisseurs` | Performance des fournisseurs | période, fournisseur | barres |

En `json`, la réponse porte le contrat `ReportPayload` : identifiant, titre
français, période, filtres appliqués résolus en libellés, colonnes typées
(`text`, `number`, `quantity`, `money`, `percent`, `date`, `status`), lignes,
ligne de totaux, définition du graphique, devise et horodatage de génération.

### 2.25 data-import — importation de données

`apps/api/src/modules/data-import/data-import.controller.ts` — 4 routes.
Types acceptés (`:type`) : `products`, `customers`, `suppliers`, `prices`,
`opening-stock`. Limites : 5 Mo et 5 000 lignes de données par fichier.

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/importation/historique` | `data_import.view` | `listImportHistorySchema` | Historique des importations |
| GET | `/importation/modeles/:type` | `data_import.view` | `importTypeParamSchema` | Télécharge le modèle de fichier du type demandé |
| POST | `/importation/:type/analyser` | `data_import.create` | `importTypeParamSchema` + fichier (multipart) | Analyse le fichier et renvoie l'aperçu ligne à ligne |
| POST | `/importation/:type/confirmer` | `data_import.create` | `confirmImportSchema` | Confirme l'analyse et écrit les données |

L'analyse marque chaque ligne `ok`, `error`, `duplicate` ou `update` ; la
confirmation s'exécute en mode `create-only` ou `upsert`. Le module n'a pas de
table propre : il écrit dans les tables métier et laisse sa trace dans
`audit_logs`.

### 2.26 portal — portail client

`apps/api/src/modules/portal/portal.controller.ts` — 11 routes. Toutes
s'appuient sur le `customerId` du compte connecté : un utilisateur de portail ne
voit jamais que son propre client.

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/portail/moi` | `sales_orders.view` | — | Fiche du client rattaché au compte : solde, encours, limite |
| GET | `/portail/catalogue` | `products.view` | `portalCatalogueSchema` | Catalogue des produits commandables, au prix du client |
| GET | `/portail/commandes` | `sales_orders.view` | `portalListSchema` | Commandes du client |
| POST | `/portail/commandes` | `sales_orders.create` | `createPortalOrderSchema` | Passe une commande depuis le portail |
| GET | `/portail/commandes/:id` | `sales_orders.view` | `idParamSchema` | Détail d'une commande |
| GET | `/portail/livraisons` | `deliveries.view` | `portalListSchema` | Livraisons du client |
| GET | `/portail/livraisons/:id` | `deliveries.view` | `idParamSchema` | Détail d'une livraison |
| GET | `/portail/factures` | `receivables.view` | `portalListSchema` | Factures du client |
| GET | `/portail/factures/:id/document` | `receivables.print` | `idParamSchema` | Facture imprimable |
| GET | `/portail/releve` | `receivables.view` | `portalStatementSchema` | Relevé de compte |
| GET | `/portail/documents` | `documents.view` | `portalDocumentsSchema` | Documents mis à disposition du client |

### 2.27 codes — codes QR

`apps/api/src/modules/codes/codes.controller.ts` — 2 routes.

| Méthode | Chemin | Permission(s) | Schéma | Description |
|---|---|---|---|---|
| GET | `/codes/produits/:id/qr.svg` | `products.view` | `idParamSchema` | QR d'un produit, en SVG |
| GET | `/codes/produits/:id/enregistrement-qr.svg` | `products.view` | `idParamSchema` | QR d'enregistrement d'un produit (adresse publique de vérification), en SVG |
| GET | `/codes/lots/:id/qr.svg` | `batches.view` | `idParamSchema` | QR d'un lot, en SVG |

Le QR de vérification d'un bon de livraison est servi par le module deliveries :
`GET /livraisons/:id/qr.svg` (§2.19).

---

## 3. Récapitulatif du nombre de routes

| Module | Routes |
|---|---|
| auth | 14 |
| users | 8 |
| roles | 6 |
| company | 6 |
| settings | 2 |
| audit | 3 |
| backups | 4 |
| notifications | 4 |
| dashboard | 1 |
| system | 3 |
| catalogue | 32 |
| suppliers | 15 |
| customers | 19 |
| warehouses | 18 |
| stock | 30 |
| procurement | 58 |
| sales | 57 |
| sales-reps | 30 |
| deliveries | 26 |
| finance | 61 |
| accounting | 18 |
| regulatory | 16 |
| approvals | 12 |
| reports | 2 |
| data-import | 4 |
| portal | 11 |
| codes | 2 |
| **Total** | **462** |

---

## 4. Exemples

### 4.1 Connexion

```bash
curl -i -X POST http://localhost:4200/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -c cookies.txt \
  -d '{"email":"admin@medpharma.local","password":"Admin@12345"}'
```

Réponse (200) :

```json
{
  "success": true,
  "data": {
    "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9…",
    "expiresIn": 900,
    "user": {
      "id": "0193a1c2-…",
      "email": "admin@medpharma.local",
      "fullName": "Administrateur",
      "language": "fr",
      "companyName": "Afrique Pharma",
      "companyCurrency": "XAF",
      "mfaEnabled": false,
      "roles": [{ "id": "…", "code": "SUPER_ADMIN", "name": "Super administrateur" }],
      "permissions": ["products.view", "products.create", "…"],
      "isSuperAdmin": true
    }
  }
}
```

Le témoin `medpharma_rt` est déposé dans `cookies.txt` ; il sert ensuite à
`POST /api/v1/auth/refresh`.

Si le compte a le second facteur activé, la même requête répond :

```json
{ "success": true, "data": { "mfaRequired": true, "challengeToken": "c8f2…" } }
```

qu'il faut compléter par :

```bash
curl -X POST http://localhost:4200/api/v1/auth/mfa/verify \
  -H "Content-Type: application/json" \
  -c cookies.txt \
  -d '{"challengeToken":"c8f2…","code":"492817"}'
```

### 4.2 Liste paginée

```bash
JETON="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9…"

curl -G http://localhost:4200/api/v1/produits \
  -H "Authorization: Bearer $JETON" \
  --data-urlencode "page=2" \
  --data-urlencode "pageSize=25" \
  --data-urlencode "q=paracetamol" \
  --data-urlencode "sort=name" \
  --data-urlencode "order=asc"
```

Réponse (200) :

```json
{
  "success": true,
  "data": [
    {
      "id": "0193a1c2-…",
      "code": "MED-PRD-2026-000042",
      "name": "Paracétamol 500 mg comprimé",
      "unitPrice": "1250.00",
      "status": "ACTIVE"
    }
  ],
  "meta": { "page": 2, "pageSize": 25, "total": 137, "totalPages": 6 }
}
```

### 4.3 Création avec erreur de validation

```bash
curl -i -X POST http://localhost:4200/api/v1/produits \
  -H "Authorization: Bearer $JETON" \
  -H "Content-Type: application/json" \
  -d '{"name":"","unitPrice":"-10","packSize":0}'
```

Réponse (400) :

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Les données soumises sont invalides",
    "messageKey": "errors.validation",
    "details": [
      { "path": "name", "message": "Le nom est obligatoire" },
      { "path": "unitPrice", "message": "Le montant ne peut pas être négatif" },
      { "path": "packSize", "message": "Le conditionnement doit être positif" }
    ]
  },
  "requestId": "4f1b8e2a-…"
}
```

Une règle métier, elle, répond 409 avec sa clé traduisible :

```json
{
  "success": false,
  "error": {
    "code": "INSUFFICIENT_STOCK",
    "message": "Quantité disponible insuffisante pour ce produit",
    "messageKey": "rules.insufficientStock"
  },
  "requestId": "4f1b8e2a-…"
}
```

Et une permission manquante, 403 :

```json
{
  "success": false,
  "error": {
    "code": "FORBIDDEN",
    "message": "Vous n'avez pas la permission d'effectuer cette action",
    "messageKey": "errors.forbidden"
  },
  "requestId": "4f1b8e2a-…"
}
```

## Exports PDF

Chaque export accepte `format=pdf` : un document A4 paysage, en-tête AFRIQUE PHARMA (raison sociale, date d'édition, utilisateur), en-tête de colonnes répété à chaque page, montants au format français, statuts et types écrits en toutes lettres, pied de page « Page n / N ». Les listes à nombreuses colonnes (produits, clients, fournisseurs) n'y gardent que les colonnes de lecture ; le tableur reste le format complet. Même permission et même ligne d'audit `EXPORT` que les autres formats. Le contenu est en français, comme les exports CSV et XLSX : un nom saisi en arabe n'y est pas mis en forme.
