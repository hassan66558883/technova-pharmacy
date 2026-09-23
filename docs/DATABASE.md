# Base de données

PostgreSQL 16 (12+ accepté), une base, un rôle applicatif propriétaire.
Schéma géré par Prisma (`apps/api/prisma/schema.prisma`) ; les contraintes
CHECK, déclencheurs et index partiels sont écrits à la main dans chaque
migration (`apps/api/prisma/migrations/*/migration.sql`), Prisma ne les
générant pas.

## Conventions

- Clés primaires `uuid` v7 (ordonnées dans le temps).
- Colonnes `snake_case`, `created_at` / `updated_at` `timestamptz`.
- `company_id` sur tout ce qui est transactionnel ; une seule société par
  installation, mais le modèle en tolère plusieurs.
- Statuts en `text` + contrainte CHECK nommée `<table>_status_check` (jamais
  d'enum natif : un nouveau statut n'exige pas de `ALTER TYPE`).
- Argent `numeric(16,2)`, quantités `numeric(16,3)`, taux de change
  `numeric(18,6)`, pourcentages `numeric(5,2)`.
- `deleted_at` (archivage) uniquement sur les référentiels (produits, tiers,
  entrepôts, catégories) ; jamais sur le stock, le financier ou l'audit.
- Recherche : index trigram (`pg_trgm`) sur les noms ; `btree_gist` réservé
  aux contraintes d'exclusion.

## Tables

### Société et sécurité (phase 1)

| Table | Rôle | Règles notables |
|---|---|---|
| `companies` | la société (code de numérotation, devise, identité) | code `^[A-Z0-9]{2,6}$`, devise dans XAF/USD/EUR/CNY |
| `branches` | agences | une principale |
| `settings` | surcharges du registre de paramètres | clé unique par société |
| `document_sequences` | compteurs `MED-XXX-AAAA-000001` | verrou de ligne, jamais en arrière |
| `users` | comptes (langue, agence, entrepôt, client du portail) | statut, langue fr/ar |
| `roles`, `permissions`, `role_permissions`, `user_roles` | RBAC | rôles système protégés |
| `refresh_tokens` | sessions (hachés, familles, rotation) | |
| `password_reset_tokens`, `login_attempts` | réinitialisation, protection | |
| `mfa_credentials` | secret TOTP chiffré, codes de secours hachés, dernier pas utilisé | |
| `audit_logs` | journal en ajout seul, chaîné (`sequence`, `previous_hash`, `entry_hash`) | déclencheur `audit_logs_append_only`, une entrée par position |
| `backups` | sauvegardes | `VERIFIED` exige empreinte + taille + date ; terminé = immuable |
| `notifications` | alertes internes et copies courriel/SMS | dédoublonnage `dedup_key` |

### Catalogue et tiers (phase 2)

| Table | Rôle | Règles notables |
|---|---|---|
| `units`, `tax_rates` | unités, taux de taxe | taux 0–100, un taux par défaut |
| `product_categories` | catégories arborescentes (`parent_id`) | pas sa propre parente |
| `manufacturers`, `brands` | fabricants, marques (→ fabricant) | |
| `products` | produit complet (§9) | code unique, code-barres et SKU uniques (partiels), prix ≥ 0, seuils ≥ 0, `pack_size` > 0, températures ordonnées, type / statut réglementaire / conservation contrôlés |
| `suppliers`, `supplier_contacts`, `supplier_documents` | fournisseurs (§13) | devise, échéance 0–365, note 1–5, dates de contrat ordonnées, type de document contrôlé |
| `customers`, `customer_contacts`, `customer_addresses` | clients (§18) | type contrôlé, limite de crédit ≥ 0, remise 0–100 |
| `warehouses`, `warehouse_zones`, `warehouse_locations` | entrepôts, zones typées (froid, quarantaine, endommagés, expirés…), emplacements | codes uniques par entrepôt, températures ordonnées, `allow_negative_stock` |
| `exchange_rates` | taux par devise et date de validité | taux > 0 ; le taux appliqué est copié sur chaque transaction |

### Stock (phase 3)

| Table | Rôle | Règles notables |
|---|---|---|
| `inventory_batches` | lots (§10) | unique (produit, numéro), fabrication ≤ expiration, statut contrôlé, `RELEASED` signé (`released_at`), `BLOCKED/RECALLED/DESTROYED` motivé |
| `stock_levels` | quantité en main et réservée par entrepôt × emplacement × produit × lot | une ligne par créneau (index unique avec COALESCE), réservé ≤ en main, **déclencheur `stock_levels_no_negative`** sauf entrepôt tolérant |
| `inventory_serials` | numéros de série | unique par produit, statut contrôlé |
| `inventory_transactions` | journal des mouvements (§17), quantité signée, `balance_after`, coût, référence | **append-only** (déclencheur), type contrôlé, signe cohérent avec le type (`inventory_transactions_sign_matches_type`) |
| `stock_transfers`, `stock_transfer_items` | transferts A → B | entrepôts distincts, reçu ≤ envoyé |
| `stock_adjustments`, `stock_adjustment_items` | ajustements motivés | motif obligatoire (≥ 3 caractères), approbation signée, différence = après − avant, **final immuable** (déclencheur) |
| `inventory_counts`, `inventory_count_items` | inventaires physiques | quantités ≥ 0, ajustement lié |

### Approvisionnement et importation (phase 4)

| Table | Rôle | Règles notables |
|---|---|---|
| `purchase_requests`, `purchase_request_items` | demandes d'achat internes (§14) | statut et priorité contrôlés (`purchase_requests_status_check`, `purchase_requests_priority_check`), approbation signée (`purchase_requests_approval_signed`), quantité > 0 |
| `supplier_quotations`, `supplier_quotation_items` | consultations et offres fournisseurs (§15) | statut et devise contrôlés, taux de change > 0 (`supplier_quotations_rate_positive`), quantité > 0 et prix ≥ 0 |
| `purchase_orders`, `purchase_order_items` | bons de commande fournisseurs | statut, devise, taux > 0 ; montants ≥ 0 (`purchase_orders_amounts_not_negative`) ; hors brouillon et attente, `approved_by` obligatoire (`purchase_orders_approval_signed`) ; reçu ≥ 0, remise et taxe entre 0 et 100 |
| `goods_receipts`, `goods_receipt_items` | réceptions et contrôle qualité (§16) | statut et statut de contrôle contrôlés ; accepté + rejeté ≤ reçu (`goods_receipt_items_quantities`) ; tout rejet exige un motif (`goods_receipt_items_rejection_reasoned`) |
| `import_shipments`, `import_shipment_items` | dossiers d'importation (§22) | statut, mode de transport (SEA/AIR/ROAD), méthode de répartition (VALUE/QUANTITY/WEIGHT) et devise contrôlés ; tous les frais ≥ 0 |
| `landed_costs` | frais du dossier (fret, assurance, douane, dédouanement, transport, autre) | type contrôlé, montants ≥ 0 |
| `import_documents` | pièces du dossier (proforma, facture commerciale, connaissement…) | type contrôlé |
| `purchase_returns`, `purchase_return_items` | retours fournisseurs | statut contrôlé, motif obligatoire ≥ 3 caractères (`purchase_returns_reason_required`), quantité > 0 |

### Ventes (phase 5)

| Table | Rôle | Règles notables |
|---|---|---|
| `price_lists`, `price_list_items` | listes de prix et paliers de quantité (§19) | statut contrôlé, prix et quantité minimale ≥ 0 |
| `promotions` | remises en pourcentage ou en montant, datées | type contrôlé, valeur ≥ 0 et ≤ 100 si pourcentage (`promotions_value_range`), `starts_at` ≤ `ends_at` |
| `sales_quotations`, `sales_quotation_items` | devis clients | statut contrôlé, montants ≥ 0, quantité > 0, remise entre 0 et 100 |
| `sales_orders`, `sales_order_items` | commandes clients (§20) | statut, mode de paiement (CASH/CREDIT) et contrôle de crédit contrôlés ; **une commande à crédit ne dépasse pas le brouillon sans crédit approuvé** (`sales_orders_credit_before_confirm`) ; livré ≤ commandé (`sales_order_items_progress`) |
| `sales_order_allocations` | lots réservés par le FEFO pour une ligne | statut contrôlé, livré ≤ alloué |
| `invoices`, `invoice_items` | factures clients (§23) | payé + avoir imputé ≤ total (`invoices_paid_within_total`) ; `balance` = total − payé − avoir (`invoices_balance_consistent`) ; échéance ≥ émission ; émission signée ; **déclencheur d'immuabilité** |
| `credit_notes`, `credit_note_items` | avoirs clients | statut contrôlé, imputé ≤ total, motif obligatoire ≥ 3 caractères |
| `sales_returns`, `sales_return_items` | retours clients, quarantaine puis contrôle qualité | statut contrôlé (REQUESTED → … → RELEASED/BLOCKED), motif obligatoire, état du produit (GOOD/DAMAGED/EXPIRED) et résultat de contrôle contrôlés |

### Force de vente (phase 5)

| Table | Rôle | Règles notables |
|---|---|---|
| `sales_targets` | objectifs par commercial et par période | `period_start` ≤ `period_end`, montant et nombre de visites ≥ 0 |
| `customer_visits` | visites planifiées et réalisées | statut et objet contrôlés ; une visite vise un client **ou** un prospect (`customer_visits_has_target`) |
| `prospects` | prospects suivis jusqu'à la conversion | statut contrôlé (NEW → … → CONVERTED/LOST) |
| `commission_rules` | règles de commission | taux entre 0 et 100, base INVOICED ou COLLECTED |
| `commissions` | commissions calculées, approuvées, payées | statut contrôlé, montants ≥ 0 |

### Livraisons et flotte (phase 6)

| Table | Rôle | Règles notables |
|---|---|---|
| `drivers` | chauffeurs, éventuellement liés à un compte | statut contrôlé |
| `vehicles` | véhicules (capacité, réfrigération, échéances) | statut contrôlé (ACTIVE/INACTIVE/MAINTENANCE) |
| `deliveries` | bons de livraison (§21), jeton QR, preuve de livraison | statut contrôlé ; **livrée ou partiellement livrée exige la preuve** — destinataire et horodatage (`deliveries_pod_required`) ; un échec exige son motif (`deliveries_failure_reasoned`) |
| `delivery_items` | lignes préparées et livrées | quantité > 0, livré ≤ quantité |

### Finance et trésorerie (phase 7)

| Table | Rôle | Règles notables |
|---|---|---|
| `cash_accounts`, `bank_accounts` | caisses et comptes bancaires (§24) | devise et statut contrôlés |
| `payment_methods` | modes de paiement configurables | nature contrôlée (CASH, BANK_TRANSFER, CHEQUE, MOBILE_MONEY, CARD, OTHER), frais entre 0 et 100 |
| `supplier_invoices` | factures fournisseurs (dettes) | payé ≤ total, `balance` = total − payé (`supplier_invoices_balance_consistent`), échéance ≥ émission |
| `payments` | encaissements et décaissements (§23) | sens, type de tiers, statut et devise contrôlés ; montants et taux > 0 ; part non imputée entre 0 et le montant ; **une seule cible de trésorerie** (`payments_one_treasury_account`) ; tiers cohérent avec la référence (`payments_party_consistent`) ; **immuable une fois confirmé, jamais supprimé** (déclencheurs) |
| `payment_allocations` | imputations d'un paiement | montant > 0 ; **exactement une cible**, facture client ou facture fournisseur (`payment_allocations_one_target`) |
| `expense_categories`, `expenses` | dépenses et leurs catégories | statuts contrôlés, montants > 0, approbation signée (`expenses_approval_signed`) |
| `treasury_movements` | mouvements de caisse et de banque ; le solde est leur somme | sens, type et montant contrôlés ; **un seul compte** (`treasury_movements_one_account`) ; **append-only** (déclencheur) — seul le rapprochement peut être posé après coup |

### Comptabilité (phase 7)

| Table | Rôle | Règles notables |
|---|---|---|
| `accounts` | plan comptable hiérarchique (§25) | type contrôlé (ASSET, LIABILITY, EQUITY, REVENUE, EXPENSE), statut contrôlé |
| `journals` | journaux (ventes, achats, caisse, banque, stock, général) | type contrôlé |
| `journal_entries` | écritures en partie double | statut contrôlé ; hors brouillon, comptabilisation signée (`journal_entries_posted_signed`) et **débit = crédit > 0** (`journal_entries_posted_balanced`) ; **immuable une fois comptabilisée, indestructible** (déclencheurs) |
| `journal_entry_lines` | lignes d'écriture | débit **ou** crédit, jamais les deux, jamais ni l'un ni l'autre (`journal_entry_lines_one_side`) ; **gelées dès que l'écriture quitte le brouillon** (déclencheur) |

### Réglementation et rappels (phase 8)

| Table | Rôle | Règles notables |
|---|---|---|
| `regulatory_documents` | autorisations, enregistrements, licences, certificats (§26) | type, entité rattachée et statut de validité contrôlés ; `issued_at` ≤ `expires_at` |
| `product_recalls`, `product_recall_items` | rappels de lots | statut, gravité et initiateur contrôlés ; motif obligatoire ≥ 3 caractères ; quantités en stock, vendues et récupérées ≥ 0 |

### Approbations (phase 8)

| Table | Rôle | Règles notables |
|---|---|---|
| `approval_workflows`, `approval_steps` | circuits configurables par type de document (§29) | type d'entité contrôlé ; chaque étape désigne un rôle **ou** une permission (`approval_steps_has_approver`) ; ordre ≥ 1 |
| `approval_requests` | demandes en cours, avec leur étape courante | statut contrôlé (PENDING, APPROVED, REJECTED, CANCELLED) |
| `approval_actions` | décisions prises | action contrôlée ; **append-only** (déclencheur `approval_actions_append_only`) |

Le module d'importation de données (`data-import`) n'a **aucune table propre** :
il écrit dans les tables métier existantes et laisse sa trace dans `audit_logs`.

### Déclencheurs des phases 4 à 8

Neuf déclencheurs, tous dans
`20260916204520_procurement_sales_logistics_finance_compliance` :

| Déclencheur | Table | Événement | Ce qu'il refuse |
|---|---|---|---|
| `invoices_immutable` | `invoices` | BEFORE UPDATE | Modifier le total, le sous-total, la taxe, la remise, le client, la date ou le numéro d'une facture émise ; ressusciter une facture annulée |
| `invoice_items_frozen` | `invoice_items` | BEFORE INSERT/UPDATE/DELETE | Toucher une ligne dès que sa facture quitte le brouillon |
| `payments_immutable` | `payments` | BEFORE UPDATE | Changer le montant, le sens, la date ou le numéro d'un paiement confirmé ; faire revivre un paiement annulé |
| `payments_no_delete` | `payments` | BEFORE DELETE | Supprimer un paiement, quel que soit son état — on annule, on n'efface pas |
| `treasury_movements_append_only` | `treasury_movements` | BEFORE UPDATE/DELETE | Toute suppression ; toute modification du montant, du sens, du type, de la date ou du compte |
| `journal_entries_immutable` | `journal_entries` | BEFORE UPDATE | Modifier une écriture comptabilisée autrement qu'en l'extournant ; toucher une écriture extournée |
| `journal_entries_no_delete` | `journal_entries` | BEFORE DELETE | Supprimer une écriture comptabilisée ou extournée (le brouillon reste effaçable) |
| `journal_entry_lines_frozen` | `journal_entry_lines` | BEFORE INSERT/UPDATE/DELETE | Toucher une ligne dès que son écriture quitte le brouillon |
| `approval_actions_append_only` | `approval_actions` | BEFORE UPDATE/DELETE | Réécrire ou effacer l'historique des décisions d'approbation |

Chacun lève une erreur `restrict_violation`. Huit d'entre eux nomment leur
règle — `invoices_issued_immutable`, `payments_confirmed_immutable`,
`treasury_movements_append_only`, `journal_entries_posted_immutable` — et ce
nom sert de clé de traduction `rules.<nom>` côté client.
`approval_actions_append_only` est le seul à lever son exception sans clause
`CONSTRAINT` : il ne remonte donc pas de nom de règle traduisible.

### Index partiels

Les 101 index des phases 4 à 8 sont tous complets : **aucun index partiel** n'y
est défini. Les trois seuls index partiels du dépôt appartiennent aux phases
précédentes.

| Index | Table | Colonnes | Condition |
|---|---|---|---|
| `audit_logs_one_entry_per_position` (unique) | `audit_logs` | `company_id`, `sequence` | `sequence IS NOT NULL` |
| `products_barcode_unique` (unique) | `products` | `company_id`, `barcode` | `barcode IS NOT NULL AND deleted_at IS NULL` |
| `products_sku_unique` (unique) | `products` | `company_id`, `sku` | `sku IS NOT NULL AND deleted_at IS NULL` |


## Migrations

```bash
npm run db:migrate -- nom_de_la_migration   # crée + applique (dev)
npm run db:deploy                            # applique (prod)
cd apps/api && node scripts/deploy-test-db.mjs
```

Après `prisma migrate dev --create-only`, ajouter à la main les contraintes et
déclencheurs dans le `migration.sql` généré, puis `npx prisma migrate deploy`.
Les noms de contraintes sont des clés de traduction : `rules.<nom>` dans
`apps/web/src/locales/*/core.json` donne le message montré à l'utilisateur.

Trois migrations, dans l'ordre :

| Migration | Contenu |
|---|---|
| `20260916163212_init` | Société, agences, paramètres, séquences, comptes, RBAC, sessions, MFA, audit chaîné, sauvegardes, notifications (phase 1) |
| `20260916170651_master_data_and_stock` | Catalogue, tiers, entrepôts, taux de change, lots, niveaux, journal des mouvements, transferts, ajustements, inventaires (phases 2 et 3) |
| `20260916204520_procurement_sales_logistics_finance_compliance` | 57 tables des phases 4 à 8 : approvisionnement, importation, ventes, force de vente, livraisons, finance, comptabilité, réglementation, approbations — avec 130 contraintes CHECK nommées et 9 déclencheurs |
