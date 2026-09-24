# Base de données

PostgreSQL 16 ou plus récent (18 en développement), une base partagée par
toutes les pharmacies, extensions `pg_trgm` (recherche) et `btree_gist`
(contraintes d'exclusion). Schéma décrit par Prisma
(`apps/api/prisma/schema.prisma`, 80 modèles) ; les garde-fous que Prisma ne
sait pas exprimer vivent dans la migration SQL.

## Migrations

Une migration initiale, `prisma/migrations/20260923190000_init/migration.sql`,
assemblée en quatre parties :

1. **Prélude** — extensions, fonctions de contexte `current_tenant_id()` (lit
   `app.tenant_id`) et `rls_bypassed()` (lit `app.bypass_rls`, posé seulement
   par le code en mode système).
2. **Tables** — générées depuis le schéma Prisma.
3. **Garde-fous** — contraintes CHECK (statuts, montants, cohérences), index
   partiels (une session ouverte par caisse…), déclencheurs d'immuabilité et
   d'ajout seul.
4. **Isolation** — RLS forcée, politiques, rôle `technova_app`, droits.

```bash
npm run db:deploy                           # applique les migrations (DATABASE_URL)
node apps/api/scripts/deploy-test-db.mjs    # applique sur TEST_DATABASE_URL
npm run db:seed                             # catalogue, plans, propriétaire, démonstration
```

Une nouvelle migration SQL se crée avec `npm run db:migrate` (dossier
horodaté) puis `npm run db:deploy`.

## Isolation (RLS)

| Tables | Politique |
|---|---|
| Tables d'une pharmacie (`tenant_id`) | `tenant_isolation` : lecture et écriture si `tenant_id = current_tenant_id()` ou contexte système |
| `tenants` | lecture et mise à jour de sa propre ligne ; création et suppression réservées à la plateforme |
| `subscriptions`, `licenses`… | la pharmacie lit les siens, seule la plateforme écrit |
| Tables de la plateforme (plans, comptes TECHNOTCHAD, support…) | `platform_only` |

Toutes sont en `FORCE ROW LEVEL SECURITY`. L'API bascule chaque connexion sur
`technova_app` (`NOLOGIN NOSUPERUSER NOBYPASSRLS`) ; le périmètre est posé par
transaction. Clés étrangères composites `(tenant_id, id)` entre tables d'une
même pharmacie. Valeur par défaut `tenant_id DEFAULT current_tenant_id()` :
une insertion sans contexte échoue.

La table `tenants` est aussi protégée par un déclencheur : une pharmacie ne
peut changer que sa fiche ; seule la transition unique `ONBOARDING → ACTIVE`
(fin de l'assistant, avec `onboarded_at`) lui est permise ; plan, statut et
licence restent à la plateforme.

## Domaines

- **Plateforme** : `tenants`, `plans`, `features`, `plan_features`,
  `subscriptions`, `subscription_payments`, `licenses`, `announcements`,
  `support_tickets`, `support_messages`, `platform_users`,
  `platform_settings`, `platform_sequences`.
- **Organisation** : `branches`, `users`, `roles`, `permissions`,
  `role_permissions`, `user_roles`, `user_branches`, `settings`,
  `document_sequences` (numérotation par pharmacie et par année).
- **Catalogue** : `products`, `product_categories`, `brands`,
  `manufacturers`, `units`, `tax_rates`.
- **Stock** : `warehouses`, `warehouse_locations`, `inventory_batches` (lots,
  statut, expiration), `stock_levels` (quantité par entrepôt, lot,
  emplacement), `inventory_transactions` (journal de chaque mouvement avec
  solde après), `stock_transfers`, `stock_adjustments`, `inventory_counts`.
- **Achats** : `suppliers`, `purchase_orders`, `goods_receipts`,
  `purchase_returns`, `supplier_invoices`.
- **Comptoir** : `cash_registers`, `pos_sessions`, `sales`, `sale_items`,
  `sale_item_batches` (lots servis), `sale_payments`, `prescriptions`,
  `prescription_items`, `customer_returns`, `customer_return_items`,
  `customers`.
- **Finance** : `cash_accounts`, `bank_accounts`, `payment_methods`,
  `payments`, `payment_allocations`, `treasury_movements` (ajout seul),
  `expense_categories`, `expenses`.
- **Transverses** : `audit_logs` (chaînés, ajout seul), `notifications`,
  `backups` ; sécurité : `refresh_tokens`, `platform_sessions`,
  `login_attempts`, `mfa_credentials`, `password_reset_tokens`, `api_keys`.

## Règles tenues en SQL (extraits)

- `stock_levels` : jamais négatif sauf entrepôt qui l'autorise.
- `sales` : jamais supprimée ; montants, lignes, client et vendeur figés après
  validation ; `balance = total − returned_amount − amount_paid ≥ 0` ; crédit
  seulement avec un client ; annulation signée et motivée.
- `sale_items` : figées, seule la quantité retournée évolue, jamais au-delà du
  vendu.
- `pos_sessions` : une ouverte par caisse ; close = comptée, écart calculé,
  immuable.
- `prescription_items` : délivré ≤ prescrit ; validité postérieure à la
  prescription.
- `customer_returns` : approbation signée ; remboursement ≤ valeur et avec un
  mode.
- `audit_logs`, `treasury_movements` : ajout seul.

## Types

Montants `DECIMAL(16,2)`, quantités `DECIMAL(16,3)`, taux `DECIMAL(5,2)`.
Identifiants UUID v7. Dates métier en `date`, horodatages en
`timestamptz`. Statuts en texte contrôlé par CHECK.
