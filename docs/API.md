# API REST

Une API, deux publics : les **pharmacies** (client `apps/web`) et
**TECHNOTCHAD** (console `apps/admin`, routes `/platform/*`). Base :
`/api/v1`. Tout est en JSON, dates ISO 8601, montants en chaînes décimales
(`"12500.00"`), quantités à trois décimales (`"2.000"`).

## Authentification

| Public | Connexion | Rafraîchissement | Cookie |
|---|---|---|---|
| Pharmacie | `POST /auth/login` (puis `/auth/mfa/verify` si 2FA) | `POST /auth/refresh` | `technova_rt`, chemin `/api/v1/auth` |
| TECHNOTCHAD | `POST /platform/auth/login` (puis `/platform/auth/mfa/verify`) | `POST /platform/auth/refresh` | `technova_prt`, chemin `/api/v1/platform/auth` |

La connexion renvoie `{ accessToken, expiresIn, user }` ou, si la 2FA est
active, `{ mfaRequired: true, challengeToken }`. Le jeton d'accès (15 min) se
présente en `Authorization: Bearer <jeton>` ; le jeton de rafraîchissement ne
voyage que dans le cookie `httpOnly`. Un jeton de pharmacie n'ouvre aucune
route `/platform`, et inversement.

Clés d'API (fonctionnalité `API`) : créées par l'administrateur de la
pharmacie (**Administration → Clés d'API**, `POST /cles-api`), montrées une
seule fois, conservées hachées. En-tête `X-API-Key: tvp_…`. Une clé est **en
lecture seule** : ses portées ne sont que des permissions `view`, `export` ou
`print`, jamais la gestion des accès, jamais au-delà des droits de son
créateur ; toute requête autre que GET est refusée (403). Révocation :
`DELETE /cles-api/:id`.

## Enveloppe

```json
{ "success": true, "data": { … }, "message": "Vente TCK-2026-000042 enregistrée" }
{ "success": true, "data": [ … ], "meta": { "page": 1, "pageSize": 25, "total": 130, "totalPages": 6 } }
{ "success": false, "error": { "code": "INSUFFICIENT_STOCK", "message": "…", "messageKey": "errors.insufficientStock", "messageParams": { … }, "details": [ … ] }, "requestId": "…" }
```

Listes : `page`, `pageSize` (≤ 200), `q` (recherche), `order`, plus les filtres
propres à chaque route. `messageKey` + `messageParams` permettent au client
d'afficher l'erreur dans sa langue ; `details` porte les erreurs de champs.

## Codes d'erreur

| HTTP | Codes |
|---|---|
| 400 | `VALIDATION_ERROR` |
| 401 | `UNAUTHENTICATED`, `INVALID_CREDENTIALS`, `ACCOUNT_LOCKED`, `ACCOUNT_INACTIVE`, `MFA_REQUIRED`, `MFA_INVALID`, `TOKEN_EXPIRED`, `TOKEN_INVALID` |
| 402 | `LICENSE_READ_ONLY` (écriture pendant la grâce), `LICENSE_INACTIVE` (licence bloquée, pharmacie suspendue) |
| 403 | `FORBIDDEN`, `FEATURE_NOT_IN_PLAN` (route réservée à un plan) |
| 404 | `NOT_FOUND` |
| 409 | `CONFLICT`, `DUPLICATE`, `BUSINESS_RULE`, `INSUFFICIENT_STOCK`, `EXPIRED_STOCK`, `BLOCKED_STOCK`, `CREDIT_LIMIT_EXCEEDED`, `PRESCRIPTION_REQUIRED`, `IMMUTABLE_RECORD`, `PAYMENT_EXCEEDS_BALANCE`, `APPROVAL_REQUIRED`, `PLAN_LIMIT_REACHED` |
| 429 | `RATE_LIMITED` |
| 500 | `INTERNAL_ERROR` |

## Exemple : une vente au comptoir

```bash
curl -X POST https://app.technova.td/api/v1/ventes \
  -H "Authorization: Bearer $TOKEN" -H "content-type: application/json" \
  -d '{
    "registerId": "…",
    "customerId": null,
    "items": [{ "productId": "…", "quantity": "2" }],
    "payments": [{ "paymentMethodId": "…", "amount": "5000.00" }],
    "amountTendered": "10000.00"
  }'
```

Le serveur fixe prix, remise, taxe, lots (FEFO) et coût ; la réponse porte la
vente complète (lignes, lots servis, encaissements, monnaie rendue). Un reste
à payer n'est accepté que pour un client autorisé au crédit, dans sa limite.

## Routes

Accès : la permission exigée (`module.action`) ; « session » = toute session
valide ; « publique » = sans session. La colonne Fonctionnalité indique le
code de plan exigé en plus. Table générée depuis les contrôleurs.

| Module | Méthode | Chemin (`/api/v1`…) | Accès | Fonctionnalité |
|---|---|---|---|---|
| api-keys | GET | `/cles-api` | api_keys.view | API |
| api-keys | POST | `/cles-api` | api_keys.create | API |
| api-keys | DELETE | `/cles-api/:id` | api_keys.delete | API |
| audit | GET | `/audit-logs` | audit.view |  |
| audit | GET | `/audit-logs/verify` | audit.view |  |
| audit | GET | `/audit-logs/modules` | audit.view |  |
| auth | POST | `/auth/login` | publique |  |
| auth | POST | `/auth/mfa/verify` | publique |  |
| auth | POST | `/auth/refresh` | publique |  |
| auth | POST | `/auth/logout` | publique |  |
| auth | GET | `/auth/me` | session |  |
| auth | POST | `/auth/change-password` | session |  |
| auth | POST | `/auth/preferences` | session |  |
| auth | POST | `/auth/branch` | session |  |
| auth | POST | `/auth/forgot-password` | publique |  |
| auth | POST | `/auth/reset-password` | publique |  |
| auth | POST | `/auth/mfa/enrol` | session |  |
| auth | POST | `/auth/mfa/enable` | session |  |
| auth | POST | `/auth/mfa/disable` | session |  |
| auth | GET | `/auth/sessions` | session |  |
| auth | DELETE | `/auth/sessions/:id` | session |  |
| backups | GET | `/platform/backups` | backups.view |  |
| backups | GET | `/platform/backups/status` | backups.view |  |
| backups | POST | `/platform/backups` | backups.manage |  |
| backups | GET | `/platform/backups/:id/download` | backups.manage |  |
| catalogue | GET | `/marques` | brands.view |  |
| catalogue | GET | `/marques/:id` | brands.view |  |
| catalogue | POST | `/marques` | brands.create |  |
| catalogue | PATCH | `/marques/:id` | brands.update |  |
| catalogue | DELETE | `/marques/:id` | brands.delete |  |
| catalogue | GET | `/produits` | products.view |  |
| catalogue | GET | `/produits/export` | products.export |  |
| catalogue | GET | `/produits/code-barres/:code` | products.view |  |
| catalogue | GET | `/produits/:id` | products.view |  |
| catalogue | POST | `/produits` | products.create |  |
| catalogue | PATCH | `/produits/:id` | products.update |  |
| catalogue | POST | `/produits/:id/statut` | products.update |  |
| catalogue | POST | `/produits/:id/image` | products.update |  |
| catalogue | DELETE | `/produits/:id` | products.delete |  |
| catalogue | GET | `/categories` | categories.view |  |
| catalogue | GET | `/categories/:id` | categories.view |  |
| catalogue | POST | `/categories` | categories.create |  |
| catalogue | PATCH | `/categories/:id` | categories.update |  |
| catalogue | DELETE | `/categories/:id` | categories.delete |  |
| catalogue | GET | `/fabricants` | manufacturers.view |  |
| catalogue | GET | `/fabricants/:id` | manufacturers.view |  |
| catalogue | POST | `/fabricants` | manufacturers.create |  |
| catalogue | PATCH | `/fabricants/:id` | manufacturers.update |  |
| catalogue | DELETE | `/fabricants/:id` | manufacturers.delete |  |
| catalogue | GET | `/taxes` | settings.view |  |
| catalogue | POST | `/taxes` | settings.update |  |
| catalogue | PATCH | `/taxes/:id` | settings.update |  |
| catalogue | DELETE | `/taxes/:id` | settings.update |  |
| catalogue | GET | `/unites` | settings.view |  |
| catalogue | POST | `/unites` | settings.update |  |
| catalogue | PATCH | `/unites/:id` | settings.update |  |
| catalogue | DELETE | `/unites/:id` | settings.update |  |
| codes | GET | `/codes/produits/:id/qr.svg` | products.view |  |
| codes | GET | `/codes/lots/:id/qr.svg` | batches.view |  |
| company | GET | `/company` | company.view |  |
| company | PATCH | `/company` | company.update |  |
| company | POST | `/company/logo` | company.update |  |
| company | GET | `/branches` | une de : branches.view \| company.view |  |
| company | GET | `/branches/:id` | une de : branches.view \| company.view |  |
| company | POST | `/branches` | branches.create |  |
| company | PATCH | `/branches/:id` | branches.update |  |
| customers | GET | `/clients` | customers.view | CUSTOMERS |
| customers | GET | `/clients/export` | customers.export | CUSTOMERS |
| customers | POST | `/clients` | customers.create | CUSTOMERS |
| customers | GET | `/clients/:id` | customers.view | CUSTOMERS |
| customers | PATCH | `/clients/:id` | customers.update | CUSTOMERS |
| customers | POST | `/clients/:id/statut` | customers.update | CUSTOMERS |
| customers | DELETE | `/clients/:id` | customers.delete | CUSTOMERS |
| customers | GET | `/clients/:id/solde` | customers.view | CUSTOMERS |
| customers | GET | `/clients/:id/historique` | customers.view | CUSTOMERS |
| customers | GET | `/clients/:id/contacts` | customers.view | CUSTOMERS |
| customers | POST | `/clients/:id/contacts` | customers.update | CUSTOMERS |
| customers | PATCH | `/clients/:id/contacts/:contactId` | customers.update | CUSTOMERS |
| customers | DELETE | `/clients/:id/contacts/:contactId` | customers.update | CUSTOMERS |
| dashboard | GET | `/dashboard` | dashboard.view |  |
| data-import | GET | `/importation/historique` | data_import.view |  |
| data-import | GET | `/importation/modeles/:type` | data_import.view |  |
| data-import | POST | `/importation/:type/analyser` | data_import.create |  |
| data-import | POST | `/importation/:type/confirmer` | data_import.create |  |
| finance | GET | `/finance/depenses/categories` | expenses.view |  |
| finance | POST | `/finance/depenses/categories` | expenses.create |  |
| finance | PATCH | `/finance/depenses/categories/:id` | expenses.update |  |
| finance | GET | `/finance/depenses` | expenses.view |  |
| finance | GET | `/finance/depenses/:id/justificatif` | expenses.view |  |
| finance | POST | `/finance/depenses` | expenses.create |  |
| finance | GET | `/finance/depenses/:id` | expenses.view |  |
| finance | PATCH | `/finance/depenses/:id` | expenses.update |  |
| finance | POST | `/finance/depenses/:id/soumettre` | expenses.create |  |
| finance | POST | `/finance/depenses/:id/approuver` | expenses.approve |  |
| finance | POST | `/finance/depenses/:id/rejeter` | expenses.reject |  |
| finance | POST | `/finance/depenses/:id/payer` | expenses.approve \| payments.create |  |
| finance | POST | `/finance/depenses/:id/annuler` | expenses.cancel |  |
| finance | GET | `/finance/dettes` | payables.view |  |
| finance | GET | `/finance/dettes/totaux` | payables.view |  |
| finance | GET | `/finance/dettes/balance-agee` | payables.view |  |
| finance | GET | `/finance/dettes/echeances` | payables.view |  |
| finance | GET | `/finance/dettes/factures` | payables.view |  |
| finance | POST | `/finance/dettes/factures` | payables.create |  |
| finance | GET | `/finance/dettes/factures/:id` | payables.view |  |
| finance | PATCH | `/finance/dettes/factures/:id` | payables.create |  |
| finance | POST | `/finance/dettes/factures/:id/emettre` | payables.create |  |
| finance | POST | `/finance/dettes/factures/:id/annuler` | payables.cancel |  |
| finance | POST | `/finance/dettes/marquer-echues` | payables.approve |  |
| finance | GET | `/finance/modes-paiement` | une de : settings.view \| payments.view \| expenses.view \| pos.sell |  |
| finance | GET | `/finance/modes-paiement/:id` | une de : settings.view \| payments.view |  |
| finance | POST | `/finance/modes-paiement` | settings.update |  |
| finance | PATCH | `/finance/modes-paiement/:id` | settings.update |  |
| finance | DELETE | `/finance/modes-paiement/:id` | settings.update |  |
| finance | GET | `/finance/paiements` | payments.view |  |
| finance | GET | `/finance/paiements/totaux` | payments.view |  |
| finance | GET | `/finance/paiements/documents-ouverts` | payments.view |  |
| finance | GET | `/finance/paiements/export` | payments.export |  |
| finance | POST | `/finance/paiements/encaissement` | payments.create |  |
| finance | POST | `/finance/paiements/decaissement` | payments.create \| payables.create |  |
| finance | GET | `/finance/paiements/:id` | payments.view |  |
| finance | GET | `/finance/paiements/:id/recu` | payments.print |  |
| finance | POST | `/finance/paiements/:id/imputer` | payments.update |  |
| finance | POST | `/finance/paiements/:id/approuver` | payments.approve |  |
| finance | POST | `/finance/paiements/:id/rejeter` | payments.approve |  |
| finance | POST | `/finance/paiements/:id/annuler` | payments.cancel |  |
| finance | GET | `/finance/caisses` | cash.view |  |
| finance | POST | `/finance/caisses` | cash.create |  |
| finance | GET | `/finance/caisses/:id` | cash.view |  |
| finance | PATCH | `/finance/caisses/:id` | cash.update |  |
| finance | GET | `/finance/caisses/:id/mouvements` | cash.view |  |
| finance | POST | `/finance/caisses/:id/depot` | cash.create |  |
| finance | POST | `/finance/caisses/:id/retrait` | cash.create |  |
| finance | GET | `/finance/banques` | bank.view |  |
| finance | POST | `/finance/banques` | bank.create |  |
| finance | GET | `/finance/banques/:id` | bank.view |  |
| finance | PATCH | `/finance/banques/:id` | bank.update |  |
| finance | GET | `/finance/banques/:id/mouvements` | bank.view |  |
| finance | POST | `/finance/banques/:id/depot` | bank.create |  |
| finance | POST | `/finance/banques/:id/retrait` | bank.create |  |
| finance | POST | `/finance/banques/:id/rapprochement` | bank.approve |  |
| finance | POST | `/finance/tresorerie/transfert` | une de : cash.approve \| bank.approve |  |
| notifications | GET | `/notifications` | session |  |
| notifications | GET | `/notifications/unread-count` | session |  |
| notifications | POST | `/notifications/read-all` | session |  |
| notifications | POST | `/notifications/:id/read` | session |  |
| onboarding | GET | `/onboarding` | session |  |
| onboarding | POST | `/onboarding/complete` | session |  |
| onboarding | GET | `/onboarding/signup` | publique |  |
| onboarding | POST | `/onboarding/signup` | publique |  |
| platform | GET | `/account/subscription` | session |  |
| platform | GET | `/account/announcements` | session |  |
| platform | GET | `/account/support/contact` | session |  |
| platform | GET | `/account/support/tickets` | support.view |  |
| platform | GET | `/account/support/tickets/:id` | support.view |  |
| platform | POST | `/account/support/tickets` | support.create |  |
| platform | POST | `/account/support/tickets/:id/messages` | support.create |  |
| platform | POST | `/platform/auth/login` | publique |  |
| platform | POST | `/platform/auth/mfa/verify` | publique |  |
| platform | POST | `/platform/auth/refresh` | publique |  |
| platform | POST | `/platform/auth/logout` | publique |  |
| platform | GET | `/platform/auth/me` | session |  |
| platform | POST | `/platform/auth/change-password` | session |  |
| platform | POST | `/platform/auth/mfa/enrol` | session |  |
| platform | POST | `/platform/auth/mfa/enable` | session |  |
| platform | POST | `/platform/auth/mfa/disable` | session |  |
| platform | GET | `/platform/tenants` | tenants.view |  |
| platform | POST | `/platform/tenants` | tenants.manage |  |
| platform | GET | `/platform/tenants/:id` | tenants.view |  |
| platform | PATCH | `/platform/tenants/:id` | tenants.manage |  |
| platform | POST | `/platform/tenants/:id/status` | tenants.manage |  |
| platform | POST | `/platform/tenants/:id/subscription` | subscriptions.manage |  |
| platform | POST | `/platform/tenants/:id/subscription/payments` | subscriptions.manage |  |
| platform | POST | `/platform/tenants/:id/subscription/cancel` | subscriptions.manage |  |
| platform | GET | `/platform/tenants/:id/license` | licenses.view |  |
| platform | PATCH | `/platform/tenants/:id/license` | licenses.manage |  |
| platform | POST | `/platform/tenants/:id/license/suspend` | licenses.manage |  |
| platform | POST | `/platform/tenants/:id/license/reactivate` | licenses.manage |  |
| platform | GET | `/platform/subscriptions` | subscriptions.view |  |
| platform | GET | `/platform/features` | tenants.view |  |
| platform | PATCH | `/platform/features/:id` | features.manage |  |
| platform | GET | `/platform/plans` | tenants.view |  |
| platform | GET | `/platform/plans/:id` | tenants.view |  |
| platform | POST | `/platform/plans` | plans.manage |  |
| platform | PATCH | `/platform/plans/:id` | plans.manage |  |
| platform | GET | `/platform/announcements` | announcements.manage |  |
| platform | POST | `/platform/announcements` | announcements.manage |  |
| platform | PATCH | `/platform/announcements/:id` | announcements.manage |  |
| platform | GET | `/platform/support/tickets` | support.view |  |
| platform | GET | `/platform/support/tickets/:id` | support.view |  |
| platform | POST | `/platform/support/tickets/:id/messages` | support.manage |  |
| platform | PATCH | `/platform/support/tickets/:id` | support.manage |  |
| platform | GET | `/platform/users` | platform_users.manage |  |
| platform | POST | `/platform/users` | platform_users.manage |  |
| platform | PATCH | `/platform/users/:id` | platform_users.manage |  |
| platform | POST | `/platform/users/:id/reset-password` | platform_users.manage |  |
| platform | GET | `/platform/settings` | tenants.view |  |
| platform | PATCH | `/platform/settings` | settings.manage |  |
| platform | GET | `/platform/monitoring` | monitoring.view |  |
| platform | GET | `/platform/audit` | audit.view |  |
| procurement | GET | `/achats/receptions` | goods_receipts.view |  |
| procurement | GET | `/achats/receptions/:id` | goods_receipts.view |  |
| procurement | POST | `/achats/receptions` | goods_receipts.create |  |
| procurement | POST | `/achats/receptions/:id/receptionner` | goods_receipts.receive |  |
| procurement | POST | `/achats/receptions/:id/controle-qualite` | une de : batches.release \| batches.block |  |
| procurement | POST | `/achats/receptions/:id/annuler` | goods_receipts.cancel |  |
| procurement | GET | `/achats/commandes` | purchase_orders.view |  |
| procurement | GET | `/achats/commandes/:id` | purchase_orders.view |  |
| procurement | GET | `/achats/commandes/:id/document` | purchase_orders.print |  |
| procurement | POST | `/achats/commandes` | purchase_orders.create |  |
| procurement | PATCH | `/achats/commandes/:id` | purchase_orders.update |  |
| procurement | POST | `/achats/commandes/:id/soumettre` | purchase_orders.update |  |
| procurement | POST | `/achats/commandes/:id/approuver` | purchase_orders.approve |  |
| procurement | POST | `/achats/commandes/:id/rejeter` | purchase_orders.reject |  |
| procurement | POST | `/achats/commandes/:id/envoyer` | purchase_orders.update |  |
| procurement | POST | `/achats/commandes/:id/annuler` | purchase_orders.cancel |  |
| procurement | POST | `/achats/commandes/:id/cloturer` | purchase_orders.update |  |
| procurement | GET | `/achats/retours` | purchase_returns.view |  |
| procurement | GET | `/achats/retours/:id` | purchase_returns.view |  |
| procurement | POST | `/achats/retours` | purchase_returns.create |  |
| procurement | POST | `/achats/retours/:id/approuver` | purchase_returns.approve |  |
| procurement | POST | `/achats/retours/:id/rejeter` | purchase_returns.reject |  |
| procurement | POST | `/achats/retours/:id/expedier` | purchase_returns.update |  |
| procurement | POST | `/achats/retours/:id/cloturer` | purchase_returns.update |  |
| procurement | POST | `/achats/retours/:id/annuler` | purchase_returns.cancel |  |
| procurement | GET | `/fournisseurs/:id/performance` | suppliers.view | PURCHASES |
| reports | GET | `/rapports/catalogue` | reports.view |  |
| reports | GET | `/rapports/:group/:name` | reports.view |  |
| roles | GET | `/roles` | roles.view |  |
| roles | GET | `/permissions` | roles.view |  |
| roles | GET | `/roles/:id` | roles.view |  |
| roles | POST | `/roles` | roles.create | ADVANCED_PERMISSIONS |
| roles | PATCH | `/roles/:id` | roles.update | ADVANCED_PERMISSIONS |
| roles | DELETE | `/roles/:id` | roles.delete | ADVANCED_PERMISSIONS |
| sales | GET | `/caisse/postes` | pos.view | POS |
| sales | GET | `/caisse/postes/:id` | pos.view | POS |
| sales | POST | `/caisse/postes` | pos.manage | POS |
| sales | PATCH | `/caisse/postes/:id` | pos.manage | POS |
| sales | GET | `/caisse/postes/:id/session` | pos.view | POS |
| sales | GET | `/caisse/sessions` | pos.view | POS |
| sales | GET | `/caisse/sessions/:id` | pos.view | POS |
| sales | POST | `/caisse/sessions` | pos.open | POS |
| sales | POST | `/caisse/sessions/:id/cloturer` | pos.close | POS |
| sales | GET | `/caisse/produits` | pos.view | POS |
| sales | GET | `/ventes` | sales.view | POS |
| sales | GET | `/ventes/:id` | sales.view | POS |
| sales | GET | `/ventes/:id/document` | sales.view | POS |
| sales | POST | `/ventes` | pos.sell | POS |
| sales | POST | `/ventes/:id/facture` | sales.print | POS |
| sales | POST | `/ventes/:id/annuler` | sales.cancel | POS |
| sales | GET | `/ordonnances` | une de : prescriptions.view \| pos.sell | PRESCRIPTIONS |
| sales | GET | `/ordonnances/:id` | une de : prescriptions.view \| pos.sell | PRESCRIPTIONS |
| sales | POST | `/ordonnances` | prescriptions.create | PRESCRIPTIONS |
| sales | PATCH | `/ordonnances/:id` | prescriptions.update | PRESCRIPTIONS |
| sales | POST | `/ordonnances/:id/annuler` | prescriptions.cancel | PRESCRIPTIONS |
| sales | GET | `/retours` | customer_returns.view | RETURNS |
| sales | GET | `/retours/vente/:id` | customer_returns.create | RETURNS |
| sales | GET | `/retours/:id` | customer_returns.view | RETURNS |
| sales | POST | `/retours` | customer_returns.create | RETURNS |
| sales | POST | `/retours/:id/approuver` | customer_returns.approve | RETURNS |
| sales | POST | `/retours/:id/rejeter` | customer_returns.reject | RETURNS |
| sales | POST | `/retours/:id/annuler` | customer_returns.cancel | RETURNS |
| settings | GET | `/settings` | settings.view |  |
| settings | PATCH | `/settings` | settings.update |  |
| stock | GET | `/stocks/ajustements` | stock.view |  |
| stock | GET | `/stocks/ajustements/:id` | stock.view |  |
| stock | POST | `/stocks/ajustements` | stock.adjust |  |
| stock | POST | `/stocks/ajustements/:id/approuver` | stock.approve |  |
| stock | POST | `/stocks/ajustements/:id/rejeter` | stock.approve |  |
| stock | GET | `/stocks/inventaires` | stock.view |  |
| stock | GET | `/stocks/inventaires/:id` | stock.view |  |
| stock | POST | `/stocks/inventaires` | stock.adjust |  |
| stock | POST | `/stocks/inventaires/:id/comptages` | stock.adjust |  |
| stock | POST | `/stocks/inventaires/:id/cloturer` | stock.adjust |  |
| stock | POST | `/stocks/inventaires/:id/approuver` | stock.approve |  |
| stock | POST | `/stocks/inventaires/:id/annuler` | stock.adjust |  |
| stock | GET | `/stocks` | stock.view |  |
| stock | GET | `/stocks/produits/:id/resume` | stock.view |  |
| stock | GET | `/stocks/mouvements/export` | stock.export |  |
| stock | GET | `/stocks/mouvements` | stock.view |  |
| stock | GET | `/stocks/lots` | batches.view |  |
| stock | GET | `/stocks/lots/:id` | batches.view |  |
| stock | POST | `/stocks/lots/:id/statut` | une de : batches.update \| batches.release \| batches.block \| stock.adjust \| expiry.update |  |
| stock | POST | `/stocks/stock-initial` | stock.adjust |  |
| stock | GET | `/stocks/expiration` | expiry.view |  |
| stock | POST | `/stocks/expiration/rafraichir` | expiry.update |  |
| stock | POST | `/stocks/fefo/simuler` | stock.view |  |
| stock | GET | `/stocks/transferts` | stock.view |  |
| stock | GET | `/stocks/transferts/:id` | stock.view |  |
| stock | POST | `/stocks/transferts` | stock.transfer |  |
| stock | POST | `/stocks/transferts/:id/approuver` | stock.approve |  |
| stock | POST | `/stocks/transferts/:id/expedier` | stock.transfer |  |
| stock | POST | `/stocks/transferts/:id/recevoir` | stock.transfer |  |
| stock | POST | `/stocks/transferts/:id/annuler` | stock.transfer |  |
| suppliers | GET | `/fournisseurs` | suppliers.view |  |
| suppliers | GET | `/fournisseurs/export` | suppliers.export |  |
| suppliers | GET | `/fournisseurs/:id` | suppliers.view |  |
| suppliers | POST | `/fournisseurs` | suppliers.create |  |
| suppliers | PATCH | `/fournisseurs/:id` | suppliers.update |  |
| suppliers | POST | `/fournisseurs/:id/statut` | suppliers.update |  |
| suppliers | DELETE | `/fournisseurs/:id` | suppliers.delete |  |
| suppliers | GET | `/fournisseurs/:id/historique` | suppliers.view |  |
| suppliers | GET | `/fournisseurs/:id/contacts` | suppliers.view |  |
| suppliers | POST | `/fournisseurs/:id/contacts` | suppliers.update |  |
| suppliers | PATCH | `/fournisseurs/:id/contacts/:contactId` | suppliers.update |  |
| suppliers | DELETE | `/fournisseurs/:id/contacts/:contactId` | suppliers.update |  |
| suppliers | GET | `/fournisseurs/:id/documents` | suppliers.view |  |
| suppliers | GET | `/fournisseurs/:id/documents/:documentId/fichier` | suppliers.view |  |
| suppliers | POST | `/fournisseurs/:id/documents` | suppliers.update |  |
| suppliers | DELETE | `/fournisseurs/:id/documents/:documentId` | suppliers.update |  |
| system | GET | `/health` | publique |  |
| system | GET | `/ready` | publique |  |
| system | GET | `/files/:folder/:name` | publique (logos et photos de produits uniquement) |  |
| users | GET | `/users` | users.view |  |
| users | GET | `/users/:id` | users.view |  |
| users | POST | `/users` | users.create |  |
| users | PATCH | `/users/:id` | users.update |  |
| users | POST | `/users/:id/status` | users.manage |  |
| users | POST | `/users/:id/reset-password` | users.manage |  |
| users | POST | `/users/:id/reset-mfa` | users.manage |  |
| users | DELETE | `/users/:id` | users.delete |  |
| warehouses | GET | `/entrepots` | warehouses.view |  |
| warehouses | GET | `/entrepots/responsables` | warehouses.update |  |
| warehouses | POST | `/entrepots` | warehouses.create |  |
| warehouses | GET | `/entrepots/:id` | warehouses.view |  |
| warehouses | GET | `/entrepots/:id/resume` | warehouses.view |  |
| warehouses | PATCH | `/entrepots/:id` | warehouses.update |  |
| warehouses | POST | `/entrepots/:id/statut` | warehouses.update |  |
| warehouses | DELETE | `/entrepots/:id` | warehouses.delete |  |
| warehouses | GET | `/entrepots/:id/zones` | warehouses.view |  |
| warehouses | POST | `/entrepots/:id/zones` | warehouses.update |  |
| warehouses | PATCH | `/entrepots/:id/zones/:zoneId` | warehouses.update |  |
| warehouses | DELETE | `/entrepots/:id/zones/:zoneId` | warehouses.update |  |
| warehouses | GET | `/entrepots/:id/emplacements` | locations.view |  |
| warehouses | GET | `/entrepots/:id/emplacements/etiquettes` | locations.view |  |
| warehouses | POST | `/entrepots/:id/emplacements` | locations.create |  |
| warehouses | POST | `/entrepots/:id/emplacements/generer` | locations.create |  |
| warehouses | PATCH | `/entrepots/:id/emplacements/:locationId` | locations.update |  |
| warehouses | DELETE | `/entrepots/:id/emplacements/:locationId` | locations.delete |  |
