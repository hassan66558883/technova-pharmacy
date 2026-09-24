-- ---------------------------------------------------------------------------
-- TECHNOVA PHARMACY — schéma initial.
--
-- Prélude : extensions et fonctions de contexte, créées AVANT les tables parce
-- que chaque colonne tenant_id a pour valeur par défaut current_tenant_id().
-- ---------------------------------------------------------------------------

CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- Le locataire de la transaction en cours, posé par l'API avec
-- set_config('app.tenant_id', …, true). NULL hors contexte : une écriture sans
-- locataire échoue (tenant_id NOT NULL), une lecture ne voit rien (RLS).
-- NULLIF : une fois le paramètre posé dans une session, PostgreSQL le remet à ''
-- (et non à NULL) en fin de transaction.
CREATE OR REPLACE FUNCTION current_tenant_id() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid $$;

-- Contexte plateforme / système (administration TECHNOVA, tâches planifiées,
-- authentification) : posé explicitement par le code, jamais par défaut.
CREATE OR REPLACE FUNCTION rls_bypassed() RETURNS boolean
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT COALESCE(current_setting('app.bypass_rls', true), '') = 'on' $$;
-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "platform_users" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "full_name" TEXT NOT NULL,
    "phone" TEXT,
    "password_hash" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'PLATFORM_ADMIN',
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "language" TEXT NOT NULL DEFAULT 'fr',
    "mfa_secret_encrypted" TEXT,
    "mfa_backup_codes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "mfa_enabled_at" TIMESTAMPTZ(6),
    "mfa_last_used_step" BIGINT,
    "must_change_password" BOOLEAN NOT NULL DEFAULT false,
    "failed_login_count" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMPTZ(6),
    "last_login_at" TIMESTAMPTZ(6),
    "password_changed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "platform_users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_sessions" (
    "id" UUID NOT NULL,
    "platform_user_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "family_id" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "revoked_at" TIMESTAMPTZ(6),
    "revoked_reason" TEXT,
    "replaced_by" UUID,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "features" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "category" TEXT NOT NULL DEFAULT 'CORE',
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "features_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plans" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'XAF',
    "price_monthly" DECIMAL(16,2),
    "price_quarterly" DECIMAL(16,2),
    "price_annual" DECIMAL(16,2),
    "trial_days" INTEGER NOT NULL DEFAULT 14,
    "max_users" INTEGER,
    "max_branches" INTEGER,
    "max_warehouses" INTEGER,
    "max_products" INTEGER,
    "is_public" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plan_features" (
    "plan_id" UUID NOT NULL,
    "feature_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "plan_features_pkey" PRIMARY KEY ("plan_id","feature_id")
);

-- CreateTable
CREATE TABLE "subscriptions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "billing_cycle" TEXT NOT NULL DEFAULT 'MONTHLY',
    "status" TEXT NOT NULL DEFAULT 'TRIAL',
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "trial_ends_at" TIMESTAMPTZ(6),
    "current_period_start" TIMESTAMPTZ(6) NOT NULL,
    "current_period_end" TIMESTAMPTZ(6) NOT NULL,
    "price" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'XAF',
    "auto_renew" BOOLEAN NOT NULL DEFAULT true,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancel_reason" TEXT,
    "notes" TEXT,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_payments" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "subscription_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'XAF',
    "method" TEXT NOT NULL,
    "reference" TEXT,
    "paid_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "period_start" TIMESTAMPTZ(6) NOT NULL,
    "period_end" TIMESTAMPTZ(6) NOT NULL,
    "notes" TEXT,
    "recorded_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subscription_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "licenses" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "subscription_id" UUID,
    "number" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'TRIAL',
    "starts_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "grace_days" INTEGER NOT NULL DEFAULT 7,
    "max_users" INTEGER,
    "max_branches" INTEGER,
    "max_warehouses" INTEGER,
    "max_products" INTEGER,
    "extra_features" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "disabled_features" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "suspended_at" TIMESTAMPTZ(6),
    "suspended_reason" TEXT,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "licenses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "announcements" (
    "id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "severity" TEXT NOT NULL DEFAULT 'info',
    "audience" TEXT NOT NULL DEFAULT 'ALL',
    "target_tenant_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "starts_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ends_at" TIMESTAMPTZ(6),
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "announcements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_tickets" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "opened_by" UUID,
    "assigned_to" UUID,
    "number" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'TECHNICAL',
    "priority" TEXT NOT NULL DEFAULT 'NORMAL',
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "resolved_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "support_tickets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_messages" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "ticket_id" UUID NOT NULL,
    "author_type" TEXT NOT NULL,
    "user_id" UUID,
    "platform_user_id" UUID,
    "body" TEXT NOT NULL,
    "internal" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "support_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_settings" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updated_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "platform_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_sequences" (
    "doc_type" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "last_value" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "platform_sequences_pkey" PRIMARY KEY ("doc_type","year")
);

-- CreateTable
CREATE TABLE "backups" (
    "id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RUNNING',
    "trigger" TEXT NOT NULL DEFAULT 'MANUAL',
    "file_name" TEXT NOT NULL,
    "size_bytes" BIGINT,
    "checksum" TEXT,
    "verified_at" TIMESTAMPTZ(6),
    "error" TEXT,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(6),
    "duration_ms" INTEGER,
    "started_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "backups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenants" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "legal_name" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ONBOARDING',
    "onboarded_at" TIMESTAMPTZ(6),
    "currency" TEXT NOT NULL DEFAULT 'XAF',
    "timezone" TEXT NOT NULL DEFAULT 'Africa/Ndjamena',
    "locale" TEXT NOT NULL DEFAULT 'fr',
    "logo_url" TEXT,
    "address" TEXT,
    "city" TEXT,
    "country" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "website" TEXT,
    "tax_number" TEXT,
    "registration_number" TEXT,
    "license_number" TEXT,
    "receipt_header" TEXT,
    "receipt_footer" TEXT,
    "invoice_header" TEXT,
    "invoice_footer" TEXT,
    "platform_notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "tenants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "branches" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT,
    "city" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "business_hours" JSONB,
    "is_main" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "deleted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "branches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_branches" (
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "user_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_branches_pkey" PRIMARY KEY ("user_id","branch_id")
);

-- CreateTable
CREATE TABLE "settings" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'general',
    "updated_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_sequences" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "doc_type" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "last_value" INTEGER NOT NULL DEFAULT 0,
    "prefix" TEXT NOT NULL,
    "padding" INTEGER NOT NULL DEFAULT 6,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "document_sequences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "branch_id" UUID,
    "all_branches" BOOLEAN NOT NULL DEFAULT false,
    "warehouse_id" UUID,
    "full_name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "password_hash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "language" TEXT NOT NULL DEFAULT 'fr',
    "must_change_password" BOOLEAN NOT NULL DEFAULT false,
    "last_login_at" TIMESTAMPTZ(6),
    "password_changed_at" TIMESTAMPTZ(6),
    "failed_login_count" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMPTZ(6),
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "roles" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "name_en" TEXT,
    "description" TEXT,
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "permissions" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "permissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "role_permissions" (
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "role_id" UUID NOT NULL,
    "permission_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "role_permissions_pkey" PRIMARY KEY ("role_id","permission_id")
);

-- CreateTable
CREATE TABLE "user_roles" (
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "user_id" UUID NOT NULL,
    "role_id" UUID NOT NULL,
    "assigned_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_roles_pkey" PRIMARY KEY ("user_id","role_id")
);

-- CreateTable
CREATE TABLE "refresh_tokens" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "user_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "family_id" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "revoked_at" TIMESTAMPTZ(6),
    "revoked_reason" TEXT,
    "replaced_by" UUID,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "branch_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refresh_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "password_reset_tokens" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "user_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "used_at" TIMESTAMPTZ(6),
    "ip_address" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "password_reset_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mfa_credentials" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "user_id" UUID NOT NULL,
    "secret_encrypted" TEXT NOT NULL,
    "backup_code_hashes" TEXT[],
    "verified_at" TIMESTAMPTZ(6),
    "last_used_at" TIMESTAMPTZ(6),
    "last_used_step" BIGINT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "mfa_credentials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "login_attempts" (
    "id" UUID NOT NULL,
    "realm" TEXT NOT NULL DEFAULT 'TENANT',
    "email" TEXT NOT NULL,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "success" BOOLEAN NOT NULL,
    "reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "login_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "api_keys" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "name" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "key_hash" TEXT NOT NULL,
    "scopes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "last_used_at" TIMESTAMPTZ(6),
    "last_used_ip" TEXT,
    "expires_at" TIMESTAMPTZ(6),
    "revoked_at" TIMESTAMPTZ(6),
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "api_keys_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID,
    "branch_id" UUID,
    "user_id" UUID,
    "platform_user_id" UUID,
    "actor_label" TEXT,
    "action" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "entity_type" TEXT,
    "entity_id" TEXT,
    "summary" TEXT,
    "before" JSONB,
    "after" JSONB,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "session_id" TEXT,
    "request_id" TEXT,
    "sequence" BIGINT,
    "previous_hash" TEXT,
    "entry_hash" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "user_id" UUID,
    "type" TEXT NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'INTERNAL',
    "severity" TEXT NOT NULL DEFAULT 'info',
    "title" TEXT NOT NULL,
    "body" TEXT,
    "link" TEXT,
    "entity_type" TEXT,
    "entity_id" TEXT,
    "dedup_key" TEXT,
    "read_at" TIMESTAMPTZ(6),
    "sent_at" TIMESTAMPTZ(6),
    "delivery_error" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "units" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "symbol" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "units_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tax_rates" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "rate_percent" DECIMAL(5,2) NOT NULL,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "tax_rates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_categories" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "parent_id" UUID,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "deleted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "product_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "manufacturers" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "country" TEXT,
    "address" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "website" TEXT,
    "license_number" TEXT,
    "notes" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "deleted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "manufacturers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "brands" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "manufacturer_id" UUID,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "deleted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "brands_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "products" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "code" TEXT NOT NULL,
    "internal_code" TEXT,
    "barcode" TEXT,
    "alternate_barcodes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "name" TEXT NOT NULL,
    "generic_name" TEXT,
    "active_ingredient" TEXT,
    "brand_id" UUID,
    "category_id" UUID,
    "subcategory_id" UUID,
    "manufacturer_id" UUID,
    "unit_id" UUID,
    "tax_rate_id" UUID,
    "product_type" TEXT NOT NULL DEFAULT 'OTC_MEDICINE',
    "form" TEXT,
    "dosage" TEXT,
    "packaging" TEXT,
    "pack_size" DECIMAL(16,3) NOT NULL DEFAULT 1,
    "requires_prescription" BOOLEAN NOT NULL DEFAULT false,
    "is_controlled" BOOLEAN NOT NULL DEFAULT false,
    "registration_number" TEXT,
    "purchase_price" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "sale_price" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "max_discount_percent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "min_stock" DECIMAL(16,3) NOT NULL DEFAULT 0,
    "max_stock" DECIMAL(16,3) NOT NULL DEFAULT 0,
    "reorder_point" DECIMAL(16,3) NOT NULL DEFAULT 0,
    "storage_condition" TEXT NOT NULL DEFAULT 'AMBIENT',
    "storage_temp_min" DECIMAL(5,1),
    "storage_temp_max" DECIMAL(5,1),
    "storage_notes" TEXT,
    "requires_batch" BOOLEAN NOT NULL DEFAULT true,
    "description" TEXT,
    "image_url" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "deleted_at" TIMESTAMPTZ(6),
    "created_by" UUID,
    "updated_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "suppliers" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "legal_name" TEXT,
    "country" TEXT,
    "city" TEXT,
    "address" TEXT,
    "contact_name" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "website" TEXT,
    "tax_number" TEXT,
    "registration_number" TEXT,
    "payment_term_days" INTEGER NOT NULL DEFAULT 30,
    "currency" TEXT NOT NULL DEFAULT 'XAF',
    "bank_name" TEXT,
    "bank_account" TEXT,
    "bank_iban" TEXT,
    "bank_swift" TEXT,
    "contract_reference" TEXT,
    "contract_start" DATE,
    "contract_end" DATE,
    "rating" INTEGER,
    "notes" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "deleted_at" TIMESTAMPTZ(6),
    "created_by" UUID,
    "updated_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "suppliers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_suppliers" (
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "product_id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "supplier_ref" TEXT,
    "last_price" DECIMAL(16,2),
    "is_preferred" BOOLEAN NOT NULL DEFAULT false,
    "lead_time_days" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "product_suppliers_pkey" PRIMARY KEY ("product_id","supplier_id")
);

-- CreateTable
CREATE TABLE "supplier_contacts" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "supplier_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "role" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "supplier_contacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_documents" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "supplier_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "file_url" TEXT,
    "reference" TEXT,
    "issued_at" DATE,
    "expires_at" DATE,
    "notes" TEXT,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "supplier_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customers" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "customer_type" TEXT NOT NULL DEFAULT 'INDIVIDUAL',
    "contact_name" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "address" TEXT,
    "city" TEXT,
    "birth_date" DATE,
    "gender" TEXT,
    "tax_number" TEXT,
    "insurance_number" TEXT,
    "allergies" TEXT,
    "allow_credit" BOOLEAN NOT NULL DEFAULT false,
    "credit_limit" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "payment_term_days" INTEGER NOT NULL DEFAULT 0,
    "discount_percent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "notes" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "deleted_at" TIMESTAMPTZ(6),
    "created_by" UUID,
    "updated_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "customers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_contacts" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "customer_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "role" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "customer_contacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "warehouses" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "branch_id" UUID NOT NULL,
    "manager_id" UUID,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT,
    "city" TEXT,
    "phone" TEXT,
    "is_main" BOOLEAN NOT NULL DEFAULT false,
    "allow_negative_stock" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "deleted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "warehouses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "warehouse_zones" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "warehouse_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "zone_type" TEXT NOT NULL DEFAULT 'STANDARD',
    "temp_min" DECIMAL(5,1),
    "temp_max" DECIMAL(5,1),
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "warehouse_zones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "warehouse_locations" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "warehouse_id" UUID NOT NULL,
    "zone_id" UUID,
    "code" TEXT NOT NULL,
    "aisle" TEXT,
    "rack" TEXT,
    "shelf" TEXT,
    "bin" TEXT,
    "barcode" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "warehouse_locations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_batches" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "product_id" UUID NOT NULL,
    "manufacturer_id" UUID,
    "supplier_id" UUID,
    "batch_number" TEXT NOT NULL,
    "manufactured_at" DATE,
    "expires_at" DATE NOT NULL,
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "received_quantity" DECIMAL(16,3) NOT NULL DEFAULT 0,
    "unit_cost" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'QUARANTINE',
    "status_reason" TEXT,
    "released_at" TIMESTAMPTZ(6),
    "released_by" UUID,
    "quality_notes" TEXT,
    "source_type" TEXT,
    "source_id" UUID,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "inventory_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_levels" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "warehouse_id" UUID NOT NULL,
    "location_id" UUID,
    "product_id" UUID NOT NULL,
    "batch_id" UUID,
    "quantity_on_hand" DECIMAL(16,3) NOT NULL DEFAULT 0,
    "quantity_reserved" DECIMAL(16,3) NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "stock_levels_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_transactions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "user_id" UUID,
    "product_id" UUID NOT NULL,
    "batch_id" UUID,
    "warehouse_id" UUID NOT NULL,
    "source_location_id" UUID,
    "destination_location_id" UUID,
    "transaction_type" TEXT NOT NULL,
    "quantity" DECIMAL(16,3) NOT NULL,
    "balance_after" DECIMAL(16,3),
    "unit_cost" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "total_cost" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "reference_type" TEXT,
    "reference_id" UUID,
    "reference_number" TEXT,
    "reason" TEXT,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inventory_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_transfers" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "from_warehouse_id" UUID NOT NULL,
    "to_warehouse_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "notes" TEXT,
    "requested_by" UUID,
    "approved_by" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "shipped_by" UUID,
    "shipped_at" TIMESTAMPTZ(6),
    "received_by" UUID,
    "received_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),
    "cancel_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "stock_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_transfer_items" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "transfer_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "batch_id" UUID,
    "quantity" DECIMAL(16,3) NOT NULL,
    "received_quantity" DECIMAL(16,3) NOT NULL DEFAULT 0,
    "unit_cost" DECIMAL(16,2) NOT NULL DEFAULT 0,

    CONSTRAINT "stock_transfer_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_adjustments" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "warehouse_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "reason_code" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "notes" TEXT,
    "total_value" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "requested_by" UUID,
    "approved_by" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "rejected_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "stock_adjustments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_adjustment_items" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "adjustment_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "batch_id" UUID,
    "location_id" UUID,
    "quantity_before" DECIMAL(16,3) NOT NULL,
    "quantity_after" DECIMAL(16,3) NOT NULL,
    "difference" DECIMAL(16,3) NOT NULL,
    "unit_cost" DECIMAL(16,2) NOT NULL DEFAULT 0,

    CONSTRAINT "stock_adjustment_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_counts" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "warehouse_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "scope" TEXT NOT NULL DEFAULT 'FULL',
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "notes" TEXT,
    "started_by" UUID,
    "started_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "approved_by" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "adjustment_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "inventory_counts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_count_items" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "count_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "batch_id" UUID,
    "location_id" UUID,
    "expected_quantity" DECIMAL(16,3) NOT NULL,
    "counted_quantity" DECIMAL(16,3),
    "counted_by" UUID,
    "counted_at" TIMESTAMPTZ(6),
    "notes" TEXT,

    CONSTRAINT "inventory_count_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_orders" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "supplier_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "order_date" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expected_at" DATE,
    "supplier_reference" TEXT,
    "payment_term_days" INTEGER NOT NULL DEFAULT 30,
    "currency" TEXT NOT NULL DEFAULT 'XAF',
    "exchange_rate" DECIMAL(18,6) NOT NULL DEFAULT 1,
    "subtotal" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "discount_total" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "tax_total" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "total" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "total_base" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "notes" TEXT,
    "created_by" UUID,
    "approved_by" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "finance_approved_by" UUID,
    "finance_approved_at" TIMESTAMPTZ(6),
    "sent_at" TIMESTAMPTZ(6),
    "closed_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),
    "cancel_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "purchase_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_order_items" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "order_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "quantity" DECIMAL(16,3) NOT NULL,
    "received_quantity" DECIMAL(16,3) NOT NULL DEFAULT 0,
    "unit_price" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "discount_percent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "tax_rate_percent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "line_total" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "notes" TEXT,

    CONSTRAINT "purchase_order_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "goods_receipts" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "supplier_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "purchase_order_id" UUID,
    "number" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "received_at" TIMESTAMPTZ(6),
    "received_by" UUID,
    "delivery_note_ref" TEXT,
    "invoice_ref" TEXT,
    "qc_status" TEXT NOT NULL DEFAULT 'PENDING',
    "qc_by" UUID,
    "qc_at" TIMESTAMPTZ(6),
    "qc_notes" TEXT,
    "total_value" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "discrepancy_notes" TEXT,
    "notes" TEXT,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "goods_receipts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "goods_receipt_items" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "receipt_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "purchase_order_item_id" UUID,
    "batch_id" UUID,
    "location_id" UUID,
    "batch_number" TEXT NOT NULL,
    "expires_at" DATE NOT NULL,
    "manufactured_at" DATE,
    "quantity_expected" DECIMAL(16,3) NOT NULL DEFAULT 0,
    "quantity_received" DECIMAL(16,3) NOT NULL,
    "quantity_accepted" DECIMAL(16,3) NOT NULL DEFAULT 0,
    "quantity_rejected" DECIMAL(16,3) NOT NULL DEFAULT 0,
    "unit_cost" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "qc_result" TEXT NOT NULL DEFAULT 'PENDING',
    "reject_reason" TEXT,
    "notes" TEXT,

    CONSTRAINT "goods_receipt_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_returns" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "supplier_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "goods_receipt_id" UUID,
    "number" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'REQUESTED',
    "reason" TEXT NOT NULL,
    "notes" TEXT,
    "total_value" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "credit_note_ref" TEXT,
    "requested_by" UUID,
    "approved_by" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "shipped_at" TIMESTAMPTZ(6),
    "rejected_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "purchase_returns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_return_items" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "return_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "batch_id" UUID,
    "quantity" DECIMAL(16,3) NOT NULL,
    "unit_cost" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "reason" TEXT,

    CONSTRAINT "purchase_return_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_invoices" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "supplier_id" UUID NOT NULL,
    "purchase_order_id" UUID,
    "goods_receipt_id" UUID,
    "number" TEXT NOT NULL,
    "supplier_invoice_number" TEXT,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "issue_date" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "due_date" DATE NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'XAF',
    "exchange_rate" DECIMAL(18,6) NOT NULL DEFAULT 1,
    "subtotal" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "tax_total" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "total" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "total_base" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "amount_paid" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "balance" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "notes" TEXT,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancel_reason" TEXT,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "supplier_invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cash_registers" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "branch_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "cash_account_id" UUID,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "cash_registers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_sessions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "branch_id" UUID NOT NULL,
    "register_id" UUID NOT NULL,
    "opened_by" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "opened_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "opening_float" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "closed_at" TIMESTAMPTZ(6),
    "closed_by" UUID,
    "expected_cash" DECIMAL(16,2),
    "counted_cash" DECIMAL(16,2),
    "cash_difference" DECIMAL(16,2),
    "closing_notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "pos_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "branch_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "register_id" UUID,
    "session_id" UUID,
    "customer_id" UUID,
    "prescription_id" UUID,
    "sold_by" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "invoice_number" TEXT,
    "invoiced_at" TIMESTAMPTZ(6),
    "walk_in_name" TEXT,
    "status" TEXT NOT NULL DEFAULT 'COMPLETED',
    "payment_status" TEXT NOT NULL DEFAULT 'PAID',
    "sold_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "subtotal" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "discount_total" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "tax_total" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "total" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "cost_total" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "amount_paid" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "returned_amount" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "balance" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "amount_tendered" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "change_given" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "due_date" DATE,
    "notes" TEXT,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancelled_by" UUID,
    "cancel_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "sales_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sale_items" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "sale_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "prescription_item_id" UUID,
    "quantity" DECIMAL(16,3) NOT NULL,
    "unit_price" DECIMAL(16,2) NOT NULL,
    "discount_percent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "discount_amount" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "tax_rate_percent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "tax_amount" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "line_total" DECIMAL(16,2) NOT NULL,
    "unit_cost" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "returned_quantity" DECIMAL(16,3) NOT NULL DEFAULT 0,

    CONSTRAINT "sale_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sale_item_batches" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "sale_item_id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "quantity" DECIMAL(16,3) NOT NULL,
    "unit_cost" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "returned_quantity" DECIMAL(16,3) NOT NULL DEFAULT 0,

    CONSTRAINT "sale_item_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sale_payments" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "sale_id" UUID NOT NULL,
    "payment_method_id" UUID NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "reference" TEXT,
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sale_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prescriptions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "branch_id" UUID NOT NULL,
    "customer_id" UUID,
    "number" TEXT NOT NULL,
    "patient_name" TEXT NOT NULL,
    "patient_phone" TEXT,
    "patient_birth_date" DATE,
    "doctor_name" TEXT NOT NULL,
    "doctor_license_number" TEXT,
    "doctor_phone" TEXT,
    "facility" TEXT,
    "prescribed_at" DATE NOT NULL,
    "valid_until" DATE,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "notes" TEXT,
    "recorded_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "prescriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prescription_items" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "prescription_id" UUID NOT NULL,
    "product_id" UUID,
    "medication_name" TEXT NOT NULL,
    "dosage" TEXT,
    "frequency" TEXT,
    "duration_days" INTEGER,
    "quantity_prescribed" DECIMAL(16,3) NOT NULL,
    "quantity_dispensed" DECIMAL(16,3) NOT NULL DEFAULT 0,
    "instructions" TEXT,

    CONSTRAINT "prescription_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_returns" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "branch_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "sale_id" UUID NOT NULL,
    "customer_id" UUID,
    "refund_method_id" UUID,
    "number" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'REQUESTED',
    "reason" TEXT NOT NULL,
    "total_value" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "refund_amount" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "notes" TEXT,
    "requested_by" UUID,
    "approved_by" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "rejected_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "customer_returns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_return_items" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "return_id" UUID NOT NULL,
    "sale_item_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "quantity" DECIMAL(16,3) NOT NULL,
    "unit_price" DECIMAL(16,2) NOT NULL,
    "line_total" DECIMAL(16,2) NOT NULL,
    "condition" TEXT NOT NULL DEFAULT 'RESALABLE',
    "reason" TEXT,

    CONSTRAINT "customer_return_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cash_accounts" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "branch_id" UUID,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'XAF',
    "opening_balance" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "cash_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_accounts" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "code" TEXT NOT NULL,
    "bank_name" TEXT NOT NULL,
    "account_number" TEXT NOT NULL,
    "iban" TEXT,
    "swift" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'XAF',
    "opening_balance" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "bank_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_methods" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "cash_account_id" UUID,
    "bank_account_id" UUID,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "provider_name" TEXT,
    "provider_config" JSONB,
    "requires_reference" BOOLEAN NOT NULL DEFAULT false,
    "available_at_pos" BOOLEAN NOT NULL DEFAULT true,
    "fee_percent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "payment_methods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "customer_id" UUID,
    "supplier_id" UUID,
    "payment_method_id" UUID NOT NULL,
    "cash_account_id" UUID,
    "bank_account_id" UUID,
    "number" TEXT NOT NULL,
    "receipt_number" TEXT,
    "direction" TEXT NOT NULL,
    "party_type" TEXT NOT NULL DEFAULT 'CUSTOMER',
    "status" TEXT NOT NULL DEFAULT 'CONFIRMED',
    "paid_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "currency" TEXT NOT NULL DEFAULT 'XAF',
    "exchange_rate" DECIMAL(18,6) NOT NULL DEFAULT 1,
    "amount" DECIMAL(16,2) NOT NULL,
    "amount_base" DECIMAL(16,2) NOT NULL,
    "unallocated_amount" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "is_advance" BOOLEAN NOT NULL DEFAULT false,
    "reference" TEXT,
    "notes" TEXT,
    "created_by" UUID,
    "approved_by" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),
    "cancel_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_allocations" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "payment_id" UUID NOT NULL,
    "sale_id" UUID,
    "supplier_invoice_id" UUID,
    "amount" DECIMAL(16,2) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expense_categories" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "expense_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expenses" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "branch_id" UUID,
    "category_id" UUID,
    "supplier_id" UUID,
    "payment_method_id" UUID,
    "cash_account_id" UUID,
    "bank_account_id" UUID,
    "number" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "description" TEXT NOT NULL,
    "expense_date" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "currency" TEXT NOT NULL DEFAULT 'XAF',
    "exchange_rate" DECIMAL(18,6) NOT NULL DEFAULT 1,
    "amount" DECIMAL(16,2) NOT NULL,
    "amount_base" DECIMAL(16,2) NOT NULL,
    "receipt_url" TEXT,
    "notes" TEXT,
    "requested_by" UUID,
    "approved_by" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "rejected_reason" TEXT,
    "paid_at" TIMESTAMPTZ(6),
    "paid_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "expenses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "treasury_movements" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL DEFAULT current_tenant_id(),
    "cash_account_id" UUID,
    "bank_account_id" UUID,
    "direction" TEXT NOT NULL,
    "movement_type" TEXT NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "movement_date" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "description" TEXT,
    "reference_type" TEXT,
    "reference_id" UUID,
    "reference_number" TEXT,
    "reconciled_at" TIMESTAMPTZ(6),
    "statement_ref" TEXT,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "treasury_movements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "platform_users_email_key" ON "platform_users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "platform_sessions_token_hash_key" ON "platform_sessions"("token_hash");

-- CreateIndex
CREATE INDEX "platform_sessions_platform_user_id_revoked_at_idx" ON "platform_sessions"("platform_user_id", "revoked_at");

-- CreateIndex
CREATE INDEX "platform_sessions_family_id_idx" ON "platform_sessions"("family_id");

-- CreateIndex
CREATE UNIQUE INDEX "features_code_key" ON "features"("code");

-- CreateIndex
CREATE UNIQUE INDEX "plans_code_key" ON "plans"("code");

-- CreateIndex
CREATE INDEX "plan_features_feature_id_idx" ON "plan_features"("feature_id");

-- CreateIndex
CREATE UNIQUE INDEX "subscriptions_number_key" ON "subscriptions"("number");

-- CreateIndex
CREATE INDEX "subscriptions_tenant_id_status_idx" ON "subscriptions"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "subscriptions_current_period_end_idx" ON "subscriptions"("current_period_end");

-- CreateIndex
CREATE UNIQUE INDEX "subscription_payments_number_key" ON "subscription_payments"("number");

-- CreateIndex
CREATE INDEX "subscription_payments_tenant_id_paid_at_idx" ON "subscription_payments"("tenant_id", "paid_at");

-- CreateIndex
CREATE UNIQUE INDEX "licenses_tenant_id_key" ON "licenses"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "licenses_number_key" ON "licenses"("number");

-- CreateIndex
CREATE INDEX "licenses_status_expires_at_idx" ON "licenses"("status", "expires_at");

-- CreateIndex
CREATE INDEX "announcements_status_starts_at_idx" ON "announcements"("status", "starts_at");

-- CreateIndex
CREATE UNIQUE INDEX "support_tickets_number_key" ON "support_tickets"("number");

-- CreateIndex
CREATE INDEX "support_tickets_tenant_id_status_idx" ON "support_tickets"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "support_tickets_status_updated_at_idx" ON "support_tickets"("status", "updated_at");

-- CreateIndex
CREATE INDEX "support_messages_ticket_id_created_at_idx" ON "support_messages"("ticket_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "platform_settings_key_key" ON "platform_settings"("key");

-- CreateIndex
CREATE INDEX "backups_started_at_idx" ON "backups"("started_at");

-- CreateIndex
CREATE UNIQUE INDEX "tenants_slug_key" ON "tenants"("slug");

-- CreateIndex
CREATE INDEX "tenants_status_idx" ON "tenants"("status");

-- CreateIndex
CREATE INDEX "branches_tenant_id_status_idx" ON "branches"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "branches_tenant_id_code_key" ON "branches"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "user_branches_branch_id_idx" ON "user_branches"("branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "settings_tenant_id_key_key" ON "settings"("tenant_id", "key");

-- CreateIndex
CREATE UNIQUE INDEX "document_sequences_tenant_id_doc_type_year_key" ON "document_sequences"("tenant_id", "doc_type", "year");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "users_tenant_id_status_idx" ON "users"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "users_branch_id_idx" ON "users"("branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "roles_tenant_id_code_key" ON "roles"("tenant_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "permissions_key_key" ON "permissions"("key");

-- CreateIndex
CREATE INDEX "permissions_module_idx" ON "permissions"("module");

-- CreateIndex
CREATE INDEX "role_permissions_permission_id_idx" ON "role_permissions"("permission_id");

-- CreateIndex
CREATE INDEX "user_roles_role_id_idx" ON "user_roles"("role_id");

-- CreateIndex
CREATE UNIQUE INDEX "refresh_tokens_token_hash_key" ON "refresh_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "refresh_tokens_user_id_revoked_at_idx" ON "refresh_tokens"("user_id", "revoked_at");

-- CreateIndex
CREATE INDEX "refresh_tokens_family_id_idx" ON "refresh_tokens"("family_id");

-- CreateIndex
CREATE INDEX "refresh_tokens_expires_at_idx" ON "refresh_tokens"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "password_reset_tokens_token_hash_key" ON "password_reset_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "password_reset_tokens_user_id_idx" ON "password_reset_tokens"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "mfa_credentials_user_id_key" ON "mfa_credentials"("user_id");

-- CreateIndex
CREATE INDEX "login_attempts_email_created_at_idx" ON "login_attempts"("email", "created_at");

-- CreateIndex
CREATE INDEX "login_attempts_ip_address_created_at_idx" ON "login_attempts"("ip_address", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "api_keys_key_hash_key" ON "api_keys"("key_hash");

-- CreateIndex
CREATE INDEX "api_keys_tenant_id_idx" ON "api_keys"("tenant_id");

-- CreateIndex
CREATE INDEX "audit_logs_tenant_id_created_at_idx" ON "audit_logs"("tenant_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_tenant_id_sequence_idx" ON "audit_logs"("tenant_id", "sequence");

-- CreateIndex
CREATE INDEX "audit_logs_user_id_created_at_idx" ON "audit_logs"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_entity_type_entity_id_idx" ON "audit_logs"("entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "audit_logs_module_action_idx" ON "audit_logs"("module", "action");

-- CreateIndex
CREATE INDEX "notifications_user_id_read_at_created_at_idx" ON "notifications"("user_id", "read_at", "created_at");

-- CreateIndex
CREATE INDEX "notifications_tenant_id_type_created_at_idx" ON "notifications"("tenant_id", "type", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_tenant_id_dedup_key_key" ON "notifications"("tenant_id", "dedup_key");

-- CreateIndex
CREATE UNIQUE INDEX "units_tenant_id_code_key" ON "units"("tenant_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "tax_rates_tenant_id_code_key" ON "tax_rates"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "product_categories_tenant_id_parent_id_idx" ON "product_categories"("tenant_id", "parent_id");

-- CreateIndex
CREATE UNIQUE INDEX "product_categories_tenant_id_code_key" ON "product_categories"("tenant_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "manufacturers_tenant_id_code_key" ON "manufacturers"("tenant_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "brands_tenant_id_code_key" ON "brands"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "products_tenant_id_status_idx" ON "products"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "products_tenant_id_barcode_idx" ON "products"("tenant_id", "barcode");

-- CreateIndex
CREATE INDEX "products_tenant_id_category_id_idx" ON "products"("tenant_id", "category_id");

-- CreateIndex
CREATE UNIQUE INDEX "products_tenant_id_code_key" ON "products"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "suppliers_tenant_id_status_idx" ON "suppliers"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "suppliers_tenant_id_code_key" ON "suppliers"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "product_suppliers_supplier_id_idx" ON "product_suppliers"("supplier_id");

-- CreateIndex
CREATE INDEX "supplier_contacts_supplier_id_idx" ON "supplier_contacts"("supplier_id");

-- CreateIndex
CREATE INDEX "supplier_documents_supplier_id_expires_at_idx" ON "supplier_documents"("supplier_id", "expires_at");

-- CreateIndex
CREATE INDEX "customers_tenant_id_status_idx" ON "customers"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "customers_tenant_id_customer_type_idx" ON "customers"("tenant_id", "customer_type");

-- CreateIndex
CREATE INDEX "customers_tenant_id_phone_idx" ON "customers"("tenant_id", "phone");

-- CreateIndex
CREATE UNIQUE INDEX "customers_tenant_id_code_key" ON "customers"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "customer_contacts_customer_id_idx" ON "customer_contacts"("customer_id");

-- CreateIndex
CREATE INDEX "warehouses_tenant_id_status_idx" ON "warehouses"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "warehouses_branch_id_idx" ON "warehouses"("branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "warehouses_tenant_id_code_key" ON "warehouses"("tenant_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "warehouse_zones_warehouse_id_code_key" ON "warehouse_zones"("warehouse_id", "code");

-- CreateIndex
CREATE INDEX "warehouse_locations_zone_id_idx" ON "warehouse_locations"("zone_id");

-- CreateIndex
CREATE UNIQUE INDEX "warehouse_locations_warehouse_id_code_key" ON "warehouse_locations"("warehouse_id", "code");

-- CreateIndex
CREATE INDEX "inventory_batches_tenant_id_expires_at_idx" ON "inventory_batches"("tenant_id", "expires_at");

-- CreateIndex
CREATE INDEX "inventory_batches_tenant_id_status_idx" ON "inventory_batches"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_batches_tenant_id_product_id_batch_number_key" ON "inventory_batches"("tenant_id", "product_id", "batch_number");

-- CreateIndex
CREATE INDEX "stock_levels_tenant_id_product_id_idx" ON "stock_levels"("tenant_id", "product_id");

-- CreateIndex
CREATE INDEX "stock_levels_warehouse_id_product_id_idx" ON "stock_levels"("warehouse_id", "product_id");

-- CreateIndex
CREATE INDEX "stock_levels_batch_id_idx" ON "stock_levels"("batch_id");

-- CreateIndex
CREATE INDEX "inventory_transactions_tenant_id_created_at_idx" ON "inventory_transactions"("tenant_id", "created_at");

-- CreateIndex
CREATE INDEX "inventory_transactions_tenant_id_product_id_created_at_idx" ON "inventory_transactions"("tenant_id", "product_id", "created_at");

-- CreateIndex
CREATE INDEX "inventory_transactions_warehouse_id_created_at_idx" ON "inventory_transactions"("warehouse_id", "created_at");

-- CreateIndex
CREATE INDEX "inventory_transactions_batch_id_idx" ON "inventory_transactions"("batch_id");

-- CreateIndex
CREATE INDEX "inventory_transactions_reference_type_reference_id_idx" ON "inventory_transactions"("reference_type", "reference_id");

-- CreateIndex
CREATE INDEX "stock_transfers_tenant_id_status_idx" ON "stock_transfers"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "stock_transfers_tenant_id_number_key" ON "stock_transfers"("tenant_id", "number");

-- CreateIndex
CREATE INDEX "stock_transfer_items_transfer_id_idx" ON "stock_transfer_items"("transfer_id");

-- CreateIndex
CREATE INDEX "stock_adjustments_tenant_id_status_idx" ON "stock_adjustments"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "stock_adjustments_tenant_id_number_key" ON "stock_adjustments"("tenant_id", "number");

-- CreateIndex
CREATE INDEX "stock_adjustment_items_adjustment_id_idx" ON "stock_adjustment_items"("adjustment_id");

-- CreateIndex
CREATE INDEX "inventory_counts_tenant_id_status_idx" ON "inventory_counts"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_counts_tenant_id_number_key" ON "inventory_counts"("tenant_id", "number");

-- CreateIndex
CREATE INDEX "inventory_count_items_count_id_idx" ON "inventory_count_items"("count_id");

-- CreateIndex
CREATE INDEX "purchase_orders_tenant_id_status_idx" ON "purchase_orders"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "purchase_orders_supplier_id_idx" ON "purchase_orders"("supplier_id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_orders_tenant_id_number_key" ON "purchase_orders"("tenant_id", "number");

-- CreateIndex
CREATE INDEX "purchase_order_items_order_id_idx" ON "purchase_order_items"("order_id");

-- CreateIndex
CREATE INDEX "goods_receipts_tenant_id_status_idx" ON "goods_receipts"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "goods_receipts_tenant_id_number_key" ON "goods_receipts"("tenant_id", "number");

-- CreateIndex
CREATE INDEX "goods_receipt_items_receipt_id_idx" ON "goods_receipt_items"("receipt_id");

-- CreateIndex
CREATE INDEX "purchase_returns_tenant_id_status_idx" ON "purchase_returns"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_returns_tenant_id_number_key" ON "purchase_returns"("tenant_id", "number");

-- CreateIndex
CREATE INDEX "purchase_return_items_return_id_idx" ON "purchase_return_items"("return_id");

-- CreateIndex
CREATE INDEX "supplier_invoices_supplier_id_status_idx" ON "supplier_invoices"("supplier_id", "status");

-- CreateIndex
CREATE INDEX "supplier_invoices_due_date_idx" ON "supplier_invoices"("due_date");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_invoices_tenant_id_number_key" ON "supplier_invoices"("tenant_id", "number");

-- CreateIndex
CREATE INDEX "cash_registers_branch_id_idx" ON "cash_registers"("branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "cash_registers_tenant_id_code_key" ON "cash_registers"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "pos_sessions_register_id_status_idx" ON "pos_sessions"("register_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "pos_sessions_tenant_id_number_key" ON "pos_sessions"("tenant_id", "number");

-- CreateIndex
CREATE INDEX "sales_tenant_id_sold_at_idx" ON "sales"("tenant_id", "sold_at");

-- CreateIndex
CREATE INDEX "sales_branch_id_sold_at_idx" ON "sales"("branch_id", "sold_at");

-- CreateIndex
CREATE INDEX "sales_customer_id_idx" ON "sales"("customer_id");

-- CreateIndex
CREATE INDEX "sales_session_id_idx" ON "sales"("session_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_tenant_id_number_key" ON "sales"("tenant_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "sales_tenant_id_invoice_number_key" ON "sales"("tenant_id", "invoice_number");

-- CreateIndex
CREATE INDEX "sale_items_sale_id_idx" ON "sale_items"("sale_id");

-- CreateIndex
CREATE INDEX "sale_items_product_id_idx" ON "sale_items"("product_id");

-- CreateIndex
CREATE INDEX "sale_item_batches_sale_item_id_idx" ON "sale_item_batches"("sale_item_id");

-- CreateIndex
CREATE INDEX "sale_item_batches_batch_id_idx" ON "sale_item_batches"("batch_id");

-- CreateIndex
CREATE INDEX "sale_payments_sale_id_idx" ON "sale_payments"("sale_id");

-- CreateIndex
CREATE INDEX "prescriptions_tenant_id_status_idx" ON "prescriptions"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "prescriptions_customer_id_idx" ON "prescriptions"("customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "prescriptions_tenant_id_number_key" ON "prescriptions"("tenant_id", "number");

-- CreateIndex
CREATE INDEX "prescription_items_prescription_id_idx" ON "prescription_items"("prescription_id");

-- CreateIndex
CREATE INDEX "customer_returns_tenant_id_status_idx" ON "customer_returns"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "customer_returns_sale_id_idx" ON "customer_returns"("sale_id");

-- CreateIndex
CREATE UNIQUE INDEX "customer_returns_tenant_id_number_key" ON "customer_returns"("tenant_id", "number");

-- CreateIndex
CREATE INDEX "customer_return_items_return_id_idx" ON "customer_return_items"("return_id");

-- CreateIndex
CREATE UNIQUE INDEX "cash_accounts_tenant_id_code_key" ON "cash_accounts"("tenant_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "bank_accounts_tenant_id_code_key" ON "bank_accounts"("tenant_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "payment_methods_tenant_id_code_key" ON "payment_methods"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "payments_tenant_id_direction_paid_at_idx" ON "payments"("tenant_id", "direction", "paid_at");

-- CreateIndex
CREATE INDEX "payments_customer_id_idx" ON "payments"("customer_id");

-- CreateIndex
CREATE INDEX "payments_supplier_id_idx" ON "payments"("supplier_id");

-- CreateIndex
CREATE UNIQUE INDEX "payments_tenant_id_number_key" ON "payments"("tenant_id", "number");

-- CreateIndex
CREATE INDEX "payment_allocations_payment_id_idx" ON "payment_allocations"("payment_id");

-- CreateIndex
CREATE INDEX "payment_allocations_sale_id_idx" ON "payment_allocations"("sale_id");

-- CreateIndex
CREATE INDEX "payment_allocations_supplier_invoice_id_idx" ON "payment_allocations"("supplier_invoice_id");

-- CreateIndex
CREATE UNIQUE INDEX "expense_categories_tenant_id_code_key" ON "expense_categories"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "expenses_tenant_id_status_expense_date_idx" ON "expenses"("tenant_id", "status", "expense_date");

-- CreateIndex
CREATE UNIQUE INDEX "expenses_tenant_id_number_key" ON "expenses"("tenant_id", "number");

-- CreateIndex
CREATE INDEX "treasury_movements_cash_account_id_movement_date_idx" ON "treasury_movements"("cash_account_id", "movement_date");

-- CreateIndex
CREATE INDEX "treasury_movements_bank_account_id_movement_date_idx" ON "treasury_movements"("bank_account_id", "movement_date");

-- CreateIndex
CREATE INDEX "treasury_movements_reference_type_reference_id_idx" ON "treasury_movements"("reference_type", "reference_id");

-- AddForeignKey
ALTER TABLE "platform_sessions" ADD CONSTRAINT "platform_sessions_platform_user_id_fkey" FOREIGN KEY ("platform_user_id") REFERENCES "platform_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plan_features" ADD CONSTRAINT "plan_features_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "plans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plan_features" ADD CONSTRAINT "plan_features_feature_id_fkey" FOREIGN KEY ("feature_id") REFERENCES "features"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "subscriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "licenses" ADD CONSTRAINT "licenses_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "licenses" ADD CONSTRAINT "licenses_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "licenses" ADD CONSTRAINT "licenses_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "subscriptions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_tickets" ADD CONSTRAINT "support_tickets_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_tickets" ADD CONSTRAINT "support_tickets_opened_by_fkey" FOREIGN KEY ("opened_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_tickets" ADD CONSTRAINT "support_tickets_assigned_to_fkey" FOREIGN KEY ("assigned_to") REFERENCES "platform_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_messages" ADD CONSTRAINT "support_messages_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "support_tickets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_messages" ADD CONSTRAINT "support_messages_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_messages" ADD CONSTRAINT "support_messages_platform_user_id_fkey" FOREIGN KEY ("platform_user_id") REFERENCES "platform_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branches" ADD CONSTRAINT "branches_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_branches" ADD CONSTRAINT "user_branches_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_branches" ADD CONSTRAINT "user_branches_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "settings" ADD CONSTRAINT "settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_sequences" ADD CONSTRAINT "document_sequences_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "roles" ADD CONSTRAINT "roles_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permission_id_fkey" FOREIGN KEY ("permission_id") REFERENCES "permissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mfa_credentials" ADD CONSTRAINT "mfa_credentials_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_platform_user_id_fkey" FOREIGN KEY ("platform_user_id") REFERENCES "platform_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "units" ADD CONSTRAINT "units_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tax_rates" ADD CONSTRAINT "tax_rates_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_categories" ADD CONSTRAINT "product_categories_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_categories" ADD CONSTRAINT "product_categories_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "product_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "manufacturers" ADD CONSTRAINT "manufacturers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "brands" ADD CONSTRAINT "brands_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "brands" ADD CONSTRAINT "brands_manufacturer_id_fkey" FOREIGN KEY ("manufacturer_id") REFERENCES "manufacturers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "brands"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "product_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_subcategory_id_fkey" FOREIGN KEY ("subcategory_id") REFERENCES "product_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_manufacturer_id_fkey" FOREIGN KEY ("manufacturer_id") REFERENCES "manufacturers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "units"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_tax_rate_id_fkey" FOREIGN KEY ("tax_rate_id") REFERENCES "tax_rates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_suppliers" ADD CONSTRAINT "product_suppliers_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_suppliers" ADD CONSTRAINT "product_suppliers_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_contacts" ADD CONSTRAINT "supplier_contacts_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_documents" ADD CONSTRAINT "supplier_documents_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customers" ADD CONSTRAINT "customers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_contacts" ADD CONSTRAINT "customer_contacts_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouses" ADD CONSTRAINT "warehouses_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouses" ADD CONSTRAINT "warehouses_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouses" ADD CONSTRAINT "warehouses_manager_id_fkey" FOREIGN KEY ("manager_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouse_zones" ADD CONSTRAINT "warehouse_zones_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouse_locations" ADD CONSTRAINT "warehouse_locations_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouse_locations" ADD CONSTRAINT "warehouse_locations_zone_id_fkey" FOREIGN KEY ("zone_id") REFERENCES "warehouse_zones"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_batches" ADD CONSTRAINT "inventory_batches_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_batches" ADD CONSTRAINT "inventory_batches_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_batches" ADD CONSTRAINT "inventory_batches_manufacturer_id_fkey" FOREIGN KEY ("manufacturer_id") REFERENCES "manufacturers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_batches" ADD CONSTRAINT "inventory_batches_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_levels" ADD CONSTRAINT "stock_levels_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_levels" ADD CONSTRAINT "stock_levels_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_levels" ADD CONSTRAINT "stock_levels_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "warehouse_locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_levels" ADD CONSTRAINT "stock_levels_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_levels" ADD CONSTRAINT "stock_levels_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "inventory_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "inventory_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_source_location_id_fkey" FOREIGN KEY ("source_location_id") REFERENCES "warehouse_locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_destination_location_id_fkey" FOREIGN KEY ("destination_location_id") REFERENCES "warehouse_locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_from_warehouse_id_fkey" FOREIGN KEY ("from_warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_to_warehouse_id_fkey" FOREIGN KEY ("to_warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfer_items" ADD CONSTRAINT "stock_transfer_items_transfer_id_fkey" FOREIGN KEY ("transfer_id") REFERENCES "stock_transfers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfer_items" ADD CONSTRAINT "stock_transfer_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfer_items" ADD CONSTRAINT "stock_transfer_items_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "inventory_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_adjustments" ADD CONSTRAINT "stock_adjustments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_adjustments" ADD CONSTRAINT "stock_adjustments_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_adjustment_items" ADD CONSTRAINT "stock_adjustment_items_adjustment_id_fkey" FOREIGN KEY ("adjustment_id") REFERENCES "stock_adjustments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_adjustment_items" ADD CONSTRAINT "stock_adjustment_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_adjustment_items" ADD CONSTRAINT "stock_adjustment_items_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "inventory_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_adjustment_items" ADD CONSTRAINT "stock_adjustment_items_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "warehouse_locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_counts" ADD CONSTRAINT "inventory_counts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_counts" ADD CONSTRAINT "inventory_counts_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_count_items" ADD CONSTRAINT "inventory_count_items_count_id_fkey" FOREIGN KEY ("count_id") REFERENCES "inventory_counts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_count_items" ADD CONSTRAINT "inventory_count_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_count_items" ADD CONSTRAINT "inventory_count_items_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "inventory_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_count_items" ADD CONSTRAINT "inventory_count_items_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "warehouse_locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "purchase_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "purchase_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipt_items" ADD CONSTRAINT "goods_receipt_items_receipt_id_fkey" FOREIGN KEY ("receipt_id") REFERENCES "goods_receipts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipt_items" ADD CONSTRAINT "goods_receipt_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipt_items" ADD CONSTRAINT "goods_receipt_items_purchase_order_item_id_fkey" FOREIGN KEY ("purchase_order_item_id") REFERENCES "purchase_order_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipt_items" ADD CONSTRAINT "goods_receipt_items_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "inventory_batches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipt_items" ADD CONSTRAINT "goods_receipt_items_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "warehouse_locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_returns_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_returns_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_returns_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_returns_goods_receipt_id_fkey" FOREIGN KEY ("goods_receipt_id") REFERENCES "goods_receipts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_return_items" ADD CONSTRAINT "purchase_return_items_return_id_fkey" FOREIGN KEY ("return_id") REFERENCES "purchase_returns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_return_items" ADD CONSTRAINT "purchase_return_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_return_items" ADD CONSTRAINT "purchase_return_items_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "inventory_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "purchase_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_goods_receipt_id_fkey" FOREIGN KEY ("goods_receipt_id") REFERENCES "goods_receipts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_registers" ADD CONSTRAINT "cash_registers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_registers" ADD CONSTRAINT "cash_registers_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_registers" ADD CONSTRAINT "cash_registers_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_registers" ADD CONSTRAINT "cash_registers_cash_account_id_fkey" FOREIGN KEY ("cash_account_id") REFERENCES "cash_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_sessions" ADD CONSTRAINT "pos_sessions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_sessions" ADD CONSTRAINT "pos_sessions_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_sessions" ADD CONSTRAINT "pos_sessions_register_id_fkey" FOREIGN KEY ("register_id") REFERENCES "cash_registers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_sessions" ADD CONSTRAINT "pos_sessions_opened_by_fkey" FOREIGN KEY ("opened_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales" ADD CONSTRAINT "sales_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales" ADD CONSTRAINT "sales_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales" ADD CONSTRAINT "sales_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales" ADD CONSTRAINT "sales_register_id_fkey" FOREIGN KEY ("register_id") REFERENCES "cash_registers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales" ADD CONSTRAINT "sales_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "pos_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales" ADD CONSTRAINT "sales_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales" ADD CONSTRAINT "sales_prescription_id_fkey" FOREIGN KEY ("prescription_id") REFERENCES "prescriptions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales" ADD CONSTRAINT "sales_sold_by_fkey" FOREIGN KEY ("sold_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_sale_id_fkey" FOREIGN KEY ("sale_id") REFERENCES "sales"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_prescription_item_id_fkey" FOREIGN KEY ("prescription_item_id") REFERENCES "prescription_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_item_batches" ADD CONSTRAINT "sale_item_batches_sale_item_id_fkey" FOREIGN KEY ("sale_item_id") REFERENCES "sale_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_item_batches" ADD CONSTRAINT "sale_item_batches_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "inventory_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_payments" ADD CONSTRAINT "sale_payments_sale_id_fkey" FOREIGN KEY ("sale_id") REFERENCES "sales"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_payments" ADD CONSTRAINT "sale_payments_payment_method_id_fkey" FOREIGN KEY ("payment_method_id") REFERENCES "payment_methods"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription_items" ADD CONSTRAINT "prescription_items_prescription_id_fkey" FOREIGN KEY ("prescription_id") REFERENCES "prescriptions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription_items" ADD CONSTRAINT "prescription_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_returns" ADD CONSTRAINT "customer_returns_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_returns" ADD CONSTRAINT "customer_returns_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_returns" ADD CONSTRAINT "customer_returns_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_returns" ADD CONSTRAINT "customer_returns_sale_id_fkey" FOREIGN KEY ("sale_id") REFERENCES "sales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_returns" ADD CONSTRAINT "customer_returns_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_returns" ADD CONSTRAINT "customer_returns_refund_method_id_fkey" FOREIGN KEY ("refund_method_id") REFERENCES "payment_methods"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_return_items" ADD CONSTRAINT "customer_return_items_return_id_fkey" FOREIGN KEY ("return_id") REFERENCES "customer_returns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_return_items" ADD CONSTRAINT "customer_return_items_sale_item_id_fkey" FOREIGN KEY ("sale_item_id") REFERENCES "sale_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_return_items" ADD CONSTRAINT "customer_return_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_return_items" ADD CONSTRAINT "customer_return_items_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "inventory_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_accounts" ADD CONSTRAINT "cash_accounts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_accounts" ADD CONSTRAINT "cash_accounts_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_methods" ADD CONSTRAINT "payment_methods_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_methods" ADD CONSTRAINT "payment_methods_cash_account_id_fkey" FOREIGN KEY ("cash_account_id") REFERENCES "cash_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_methods" ADD CONSTRAINT "payment_methods_bank_account_id_fkey" FOREIGN KEY ("bank_account_id") REFERENCES "bank_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_payment_method_id_fkey" FOREIGN KEY ("payment_method_id") REFERENCES "payment_methods"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_cash_account_id_fkey" FOREIGN KEY ("cash_account_id") REFERENCES "cash_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_bank_account_id_fkey" FOREIGN KEY ("bank_account_id") REFERENCES "bank_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_sale_id_fkey" FOREIGN KEY ("sale_id") REFERENCES "sales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_supplier_invoice_id_fkey" FOREIGN KEY ("supplier_invoice_id") REFERENCES "supplier_invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_categories" ADD CONSTRAINT "expense_categories_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "expense_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_payment_method_id_fkey" FOREIGN KEY ("payment_method_id") REFERENCES "payment_methods"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_cash_account_id_fkey" FOREIGN KEY ("cash_account_id") REFERENCES "cash_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_bank_account_id_fkey" FOREIGN KEY ("bank_account_id") REFERENCES "bank_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treasury_movements" ADD CONSTRAINT "treasury_movements_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treasury_movements" ADD CONSTRAINT "treasury_movements_cash_account_id_fkey" FOREIGN KEY ("cash_account_id") REFERENCES "cash_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treasury_movements" ADD CONSTRAINT "treasury_movements_bank_account_id_fkey" FOREIGN KEY ("bank_account_id") REFERENCES "bank_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Garde-fous (ajoutés à la main : Prisma ne génère ni CHECK, ni déclencheur,
-- ni RLS). Les règles vivent dans la base : le code les applique avec des
-- messages traduits, la base les garantit même à un code qui les oublierait.
-- ---------------------------------------------------------------------------

-- === Plateforme ============================================================

ALTER TABLE "platform_users" ADD CONSTRAINT "platform_users_role_check" CHECK (role IN ('PLATFORM_OWNER', 'PLATFORM_ADMIN', 'SUPPORT', 'BILLING'));
ALTER TABLE "platform_users" ADD CONSTRAINT "platform_users_status_check" CHECK (status IN ('ACTIVE', 'INACTIVE'));
ALTER TABLE "platform_users" ADD CONSTRAINT "platform_users_language_check" CHECK (language IN ('fr', 'en'));

ALTER TABLE "features" ADD CONSTRAINT "features_code_check" CHECK (code ~ '^[A-Z][A-Z0-9_]{1,39}$');
ALTER TABLE "features" ADD CONSTRAINT "features_status_check" CHECK (status IN ('ACTIVE', 'INACTIVE'));
ALTER TABLE "features" ADD CONSTRAINT "features_category_check" CHECK (category IN ('CORE', 'SALES', 'STOCK', 'PURCHASING', 'FINANCE', 'REPORTING', 'ADVANCED'));

ALTER TABLE "plans" ADD CONSTRAINT "plans_code_check" CHECK (code ~ '^[A-Z][A-Z0-9_]{1,29}$');
ALTER TABLE "plans" ADD CONSTRAINT "plans_status_check" CHECK (status IN ('ACTIVE', 'INACTIVE'));
ALTER TABLE "plans" ADD CONSTRAINT "plans_currency_check" CHECK (currency ~ '^[A-Z]{3}$');
ALTER TABLE "plans" ADD CONSTRAINT "plans_prices_not_negative" CHECK (
  COALESCE(price_monthly, 0) >= 0 AND COALESCE(price_quarterly, 0) >= 0 AND COALESCE(price_annual, 0) >= 0
);
ALTER TABLE "plans" ADD CONSTRAINT "plans_limits_positive" CHECK (
  trial_days BETWEEN 0 AND 365
  AND COALESCE(max_users, 1) >= 1 AND COALESCE(max_branches, 1) >= 1
  AND COALESCE(max_warehouses, 1) >= 1 AND COALESCE(max_products, 1) >= 1
);

ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_status_check" CHECK (status IN ('TRIAL', 'ACTIVE', 'PAST_DUE', 'SUSPENDED', 'EXPIRED', 'CANCELLED'));
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_cycle_check" CHECK (billing_cycle IN ('MONTHLY', 'QUARTERLY', 'ANNUAL'));
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_period_order" CHECK (current_period_start <= current_period_end);
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_price_not_negative" CHECK (price >= 0);
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_cancel_reasoned" CHECK (status <> 'CANCELLED' OR cancelled_at IS NOT NULL);
-- Une seule souscription vivante par pharmacie ; l'historique reste.
CREATE UNIQUE INDEX "subscriptions_one_live_per_tenant" ON "subscriptions" ("tenant_id") WHERE status IN ('TRIAL', 'ACTIVE', 'PAST_DUE', 'SUSPENDED');

ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_amount_positive" CHECK (amount > 0);
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_period_order" CHECK (period_start < period_end);
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_method_check" CHECK (method IN ('CASH', 'BANK_TRANSFER', 'MOBILE_MONEY', 'CARD', 'CHEQUE', 'OTHER'));

ALTER TABLE "licenses" ADD CONSTRAINT "licenses_status_check" CHECK (status IN ('TRIAL', 'ACTIVE', 'SUSPENDED', 'EXPIRED', 'CANCELLED'));
ALTER TABLE "licenses" ADD CONSTRAINT "licenses_period_order" CHECK (starts_at <= expires_at);
ALTER TABLE "licenses" ADD CONSTRAINT "licenses_grace_range" CHECK (grace_days BETWEEN 0 AND 90);
ALTER TABLE "licenses" ADD CONSTRAINT "licenses_limits_positive" CHECK (
  COALESCE(max_users, 1) >= 1 AND COALESCE(max_branches, 1) >= 1 AND COALESCE(max_warehouses, 1) >= 1 AND COALESCE(max_products, 1) >= 1
);
ALTER TABLE "licenses" ADD CONSTRAINT "licenses_suspension_reasoned" CHECK (status <> 'SUSPENDED' OR (suspended_at IS NOT NULL AND suspended_reason IS NOT NULL));

ALTER TABLE "announcements" ADD CONSTRAINT "announcements_severity_check" CHECK (severity IN ('info', 'warning', 'critical'));
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_audience_check" CHECK (audience IN ('ALL', 'SELECTED'));
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_status_check" CHECK (status IN ('DRAFT', 'PUBLISHED', 'ARCHIVED'));
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_period_order" CHECK (ends_at IS NULL OR starts_at <= ends_at);
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_selected_has_targets" CHECK (audience <> 'SELECTED' OR cardinality(target_tenant_ids) > 0);

ALTER TABLE "support_tickets" ADD CONSTRAINT "support_tickets_status_check" CHECK (status IN ('OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER', 'RESOLVED', 'CLOSED'));
ALTER TABLE "support_tickets" ADD CONSTRAINT "support_tickets_priority_check" CHECK (priority IN ('LOW', 'NORMAL', 'HIGH', 'URGENT'));
ALTER TABLE "support_tickets" ADD CONSTRAINT "support_tickets_category_check" CHECK (category IN ('TECHNICAL', 'BILLING', 'TRAINING', 'FEATURE_REQUEST', 'OTHER'));
ALTER TABLE "support_messages" ADD CONSTRAINT "support_messages_author_check" CHECK (
  (author_type = 'TENANT' AND platform_user_id IS NULL AND internal = false) OR (author_type = 'PLATFORM' AND user_id IS NULL)
);

ALTER TABLE "backups" ADD CONSTRAINT "backups_status_known" CHECK (status IN ('RUNNING', 'VERIFIED', 'FAILED'));
ALTER TABLE "backups" ADD CONSTRAINT "backups_trigger_known" CHECK (trigger IN ('MANUAL', 'SCHEDULED'));
-- Une sauvegarde n'est VERIFIED qu'avec une empreinte, une taille et une date de vérification.
ALTER TABLE "backups" ADD CONSTRAINT "backups_verified_is_proven" CHECK (
  status <> 'VERIFIED' OR (checksum IS NOT NULL AND size_bytes IS NOT NULL AND size_bytes > 0 AND verified_at IS NOT NULL)
);
ALTER TABLE "backups" ADD CONSTRAINT "backups_failure_is_explained" CHECK (status <> 'FAILED' OR error IS NOT NULL);
CREATE OR REPLACE FUNCTION finished_backups_are_history() RETURNS trigger AS $$
BEGIN
  IF OLD.status = 'RUNNING' THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'backup % has finished and cannot be changed', OLD.file_name USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER backups_are_history BEFORE UPDATE ON "backups" FOR EACH ROW EXECUTE FUNCTION finished_backups_are_history();

-- === Locataire ============================================================

ALTER TABLE "tenants" ADD CONSTRAINT "tenants_slug_check" CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$');
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_status_check" CHECK (status IN ('ONBOARDING', 'ACTIVE', 'SUSPENDED', 'CANCELLED'));
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_currency_check" CHECK (currency ~ '^[A-Z]{3}$');
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_locale_check" CHECK (locale IN ('fr', 'en'));

-- Une pharmacie modifie sa fiche (nom, adresse, en-têtes…), jamais ce qui relève
-- de TECHNOTCHAD : son statut, son identifiant, la note interne. Seule exception :
-- la fin de l'assistant d'ouverture, qui fait passer ONBOARDING → ACTIVE une fois.
CREATE OR REPLACE FUNCTION tenants_protect_platform_fields() RETURNS trigger AS $$
DECLARE finishing_onboarding boolean;
BEGIN
  IF rls_bypassed() THEN RETURN NEW; END IF;
  finishing_onboarding := OLD.status = 'ONBOARDING' AND NEW.status = 'ACTIVE' AND OLD.onboarded_at IS NULL AND NEW.onboarded_at IS NOT NULL;
  IF (NEW.status IS DISTINCT FROM OLD.status AND NOT finishing_onboarding)
     OR (NEW.onboarded_at IS DISTINCT FROM OLD.onboarded_at AND NOT finishing_onboarding)
     OR NEW.slug IS DISTINCT FROM OLD.slug OR NEW.platform_notes IS DISTINCT FROM OLD.platform_notes THEN
    RAISE EXCEPTION 'tenant platform fields are managed by the platform' USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'tenants_platform_fields';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER tenants_platform_fields BEFORE UPDATE ON "tenants" FOR EACH ROW EXECUTE FUNCTION tenants_protect_platform_fields();

ALTER TABLE "branches" ADD CONSTRAINT "branches_status_check" CHECK (status IN ('ACTIVE', 'INACTIVE'));
ALTER TABLE "branches" ADD CONSTRAINT "branches_code_check" CHECK (code ~ '^[A-Z0-9][A-Z0-9_-]{0,19}$');
-- Une seule agence principale par pharmacie.
CREATE UNIQUE INDEX "branches_one_main_per_tenant" ON "branches" ("tenant_id") WHERE is_main AND deleted_at IS NULL;

ALTER TABLE "document_sequences" ADD CONSTRAINT "document_sequences_last_value_check" CHECK (last_value >= 0);
ALTER TABLE "platform_sequences" ADD CONSTRAINT "platform_sequences_last_value_check" CHECK (last_value >= 0);

ALTER TABLE "users" ADD CONSTRAINT "users_status_check" CHECK (status IN ('ACTIVE', 'INACTIVE', 'LOCKED'));
ALTER TABLE "users" ADD CONSTRAINT "users_language_check" CHECK (language IN ('fr', 'en'));
CREATE INDEX "users_full_name_trgm" ON "users" USING gin (full_name gin_trgm_ops);

ALTER TABLE "login_attempts" ADD CONSTRAINT "login_attempts_realm_check" CHECK (realm IN ('TENANT', 'PLATFORM'));

ALTER TABLE "notifications" ADD CONSTRAINT "notifications_channel_check" CHECK (channel IN ('INTERNAL', 'EMAIL', 'SMS'));
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_severity_check" CHECK (severity IN ('info', 'warning', 'critical'));

-- Le journal d'audit est en ajout seul : aucune modification, aucune suppression,
-- quel que soit le rôle applicatif.
CREATE OR REPLACE FUNCTION audit_logs_are_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only' USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER audit_logs_append_only BEFORE UPDATE OR DELETE ON "audit_logs" FOR EACH ROW EXECUTE FUNCTION audit_logs_are_append_only();
-- Une entrée par position et par chaîne (une pharmacie, ou la plateforme) : une
-- ligne forgée ne peut pas se glisser à côté d'une vraie au même rang.
CREATE UNIQUE INDEX "audit_logs_one_entry_per_position" ON "audit_logs" (COALESCE("tenant_id", '00000000-0000-0000-0000-000000000000'::uuid), "sequence") WHERE sequence IS NOT NULL;

-- Catalogue
ALTER TABLE "units" ADD CONSTRAINT "units_code_check" CHECK (length(code) BETWEEN 1 AND 40);
ALTER TABLE "tax_rates" ADD CONSTRAINT "tax_rates_rate_check" CHECK (rate_percent >= 0 AND rate_percent <= 100);
ALTER TABLE "tax_rates" ADD CONSTRAINT "tax_rates_status_check" CHECK (status IN ('ACTIVE', 'INACTIVE'));
ALTER TABLE "product_categories" ADD CONSTRAINT "product_categories_status_check" CHECK (status IN ('ACTIVE', 'INACTIVE'));
ALTER TABLE "product_categories" ADD CONSTRAINT "product_categories_not_own_parent" CHECK (parent_id IS NULL OR parent_id <> id);
ALTER TABLE "manufacturers" ADD CONSTRAINT "manufacturers_status_check" CHECK (status IN ('ACTIVE', 'INACTIVE'));
ALTER TABLE "brands" ADD CONSTRAINT "brands_status_check" CHECK (status IN ('ACTIVE', 'INACTIVE'));

ALTER TABLE "products" ADD CONSTRAINT "products_status_check" CHECK (status IN ('ACTIVE', 'INACTIVE'));
ALTER TABLE "products" ADD CONSTRAINT "products_type_check" CHECK (product_type IN ('RX_MEDICINE', 'OTC_MEDICINE', 'MEDICAL_SUPPLY', 'COSMETIC', 'BABY', 'OTHER'));
ALTER TABLE "products" ADD CONSTRAINT "products_storage_condition_check" CHECK (storage_condition IN ('AMBIENT', 'COOL', 'REFRIGERATED', 'FROZEN', 'CONTROLLED'));
ALTER TABLE "products" ADD CONSTRAINT "products_prices_not_negative" CHECK (purchase_price >= 0 AND sale_price >= 0);
ALTER TABLE "products" ADD CONSTRAINT "products_discount_range" CHECK (max_discount_percent >= 0 AND max_discount_percent <= 100);
ALTER TABLE "products" ADD CONSTRAINT "products_stock_thresholds" CHECK (min_stock >= 0 AND max_stock >= 0 AND reorder_point >= 0);
ALTER TABLE "products" ADD CONSTRAINT "products_pack_size_positive" CHECK (pack_size > 0);
ALTER TABLE "products" ADD CONSTRAINT "products_storage_temp_order" CHECK (storage_temp_min IS NULL OR storage_temp_max IS NULL OR storage_temp_min <= storage_temp_max);
-- Un médicament sur ordonnance exige l'ordonnance : le type et l'indicateur ne se contredisent pas.
ALTER TABLE "products" ADD CONSTRAINT "products_rx_requires_prescription" CHECK (product_type <> 'RX_MEDICINE' OR requires_prescription);
-- Un code-barres n'identifie qu'un produit par pharmacie.
CREATE UNIQUE INDEX "products_barcode_unique" ON "products" ("tenant_id", "barcode") WHERE barcode IS NOT NULL AND deleted_at IS NULL;
CREATE UNIQUE INDEX "products_internal_code_unique" ON "products" ("tenant_id", "internal_code") WHERE internal_code IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX "products_name_trgm" ON "products" USING gin (name gin_trgm_ops);
CREATE INDEX "products_generic_name_trgm" ON "products" USING gin (generic_name gin_trgm_ops);
CREATE INDEX "products_alternate_barcodes" ON "products" USING gin (alternate_barcodes);

-- Tiers
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_status_check" CHECK (status IN ('ACTIVE', 'INACTIVE', 'BLOCKED'));
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_currency_check" CHECK (currency ~ '^[A-Z]{3}$');
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_payment_term_check" CHECK (payment_term_days >= 0 AND payment_term_days <= 365);
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_rating_check" CHECK (rating IS NULL OR (rating >= 1 AND rating <= 5));
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_contract_dates" CHECK (contract_start IS NULL OR contract_end IS NULL OR contract_start <= contract_end);
ALTER TABLE "supplier_documents" ADD CONSTRAINT "supplier_documents_type_check" CHECK (type IN ('CONTRACT', 'LICENSE', 'CERTIFICATE', 'TAX', 'OTHER'));
ALTER TABLE "product_suppliers" ADD CONSTRAINT "product_suppliers_price_not_negative" CHECK (last_price IS NULL OR last_price >= 0);
CREATE INDEX "suppliers_name_trgm" ON "suppliers" USING gin (name gin_trgm_ops);

ALTER TABLE "customers" ADD CONSTRAINT "customers_status_check" CHECK (status IN ('ACTIVE', 'INACTIVE', 'BLOCKED'));
ALTER TABLE "customers" ADD CONSTRAINT "customers_type_check" CHECK (customer_type IN ('INDIVIDUAL', 'CORPORATE', 'INSTITUTION'));
ALTER TABLE "customers" ADD CONSTRAINT "customers_gender_check" CHECK (gender IS NULL OR gender IN ('M', 'F'));
ALTER TABLE "customers" ADD CONSTRAINT "customers_credit_limit_check" CHECK (credit_limit >= 0);
ALTER TABLE "customers" ADD CONSTRAINT "customers_payment_term_check" CHECK (payment_term_days >= 0 AND payment_term_days <= 365);
ALTER TABLE "customers" ADD CONSTRAINT "customers_discount_range" CHECK (discount_percent >= 0 AND discount_percent <= 100);
CREATE INDEX "customers_name_trgm" ON "customers" USING gin (name gin_trgm_ops);

-- Entrepôts
ALTER TABLE "warehouses" ADD CONSTRAINT "warehouses_status_check" CHECK (status IN ('ACTIVE', 'INACTIVE'));
-- Un seul entrepôt principal par agence.
CREATE UNIQUE INDEX "warehouses_one_main_per_branch" ON "warehouses" ("branch_id") WHERE is_main AND deleted_at IS NULL;
ALTER TABLE "warehouse_zones" ADD CONSTRAINT "warehouse_zones_type_check" CHECK (zone_type IN ('STANDARD', 'COLD', 'QUARANTINE', 'DAMAGED', 'EXPIRED', 'RECEIVING', 'SHIPPING'));
ALTER TABLE "warehouse_zones" ADD CONSTRAINT "warehouse_zones_status_check" CHECK (status IN ('ACTIVE', 'INACTIVE'));
ALTER TABLE "warehouse_zones" ADD CONSTRAINT "warehouse_zones_temp_order" CHECK (temp_min IS NULL OR temp_max IS NULL OR temp_min <= temp_max);
ALTER TABLE "warehouse_locations" ADD CONSTRAINT "warehouse_locations_status_check" CHECK (status IN ('ACTIVE', 'INACTIVE'));

-- Lots
ALTER TABLE "inventory_batches" ADD CONSTRAINT "inventory_batches_status_check" CHECK (status IN ('RECEIVED', 'QUARANTINE', 'QUALITY_CONTROL', 'RELEASED', 'BLOCKED', 'EXPIRED', 'RECALLED', 'DESTROYED'));
ALTER TABLE "inventory_batches" ADD CONSTRAINT "inventory_batches_quantity_check" CHECK (received_quantity >= 0);
ALTER TABLE "inventory_batches" ADD CONSTRAINT "inventory_batches_cost_check" CHECK (unit_cost >= 0);
ALTER TABLE "inventory_batches" ADD CONSTRAINT "inventory_batches_dates_order" CHECK (manufactured_at IS NULL OR manufactured_at <= expires_at);
-- Un lot libéré porte la trace de qui l'a libéré et quand.
ALTER TABLE "inventory_batches" ADD CONSTRAINT "inventory_batches_release_is_signed" CHECK (status <> 'RELEASED' OR released_at IS NOT NULL);
-- Un lot bloqué, rappelé ou détruit porte un motif.
ALTER TABLE "inventory_batches" ADD CONSTRAINT "inventory_batches_block_has_reason" CHECK (status NOT IN ('BLOCKED', 'RECALLED', 'DESTROYED') OR status_reason IS NOT NULL);

-- Niveaux de stock : une ligne par (entrepôt, emplacement, produit, lot), NULL compris.
CREATE UNIQUE INDEX "stock_levels_one_line_per_slot" ON "stock_levels" (
  "warehouse_id", "product_id",
  COALESCE("batch_id", '00000000-0000-0000-0000-000000000000'::uuid),
  COALESCE("location_id", '00000000-0000-0000-0000-000000000000'::uuid)
);
ALTER TABLE "stock_levels" ADD CONSTRAINT "stock_levels_reserved_not_negative" CHECK (quantity_reserved >= 0);
ALTER TABLE "stock_levels" ADD CONSTRAINT "stock_levels_reserved_within_on_hand" CHECK (quantity_reserved <= GREATEST(quantity_on_hand, 0));

-- Le stock ne devient pas négatif, sauf pour un entrepôt explicitement configuré.
CREATE OR REPLACE FUNCTION stock_levels_refuse_negative() RETURNS trigger AS $$
DECLARE allowed boolean;
BEGIN
  IF NEW.quantity_on_hand < 0 THEN
    SELECT allow_negative_stock INTO allowed FROM warehouses WHERE id = NEW.warehouse_id;
    IF NOT COALESCE(allowed, false) THEN
      RAISE EXCEPTION 'stock_levels_negative_refused' USING ERRCODE = 'check_violation', CONSTRAINT = 'stock_levels_negative_refused';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER stock_levels_no_negative BEFORE INSERT OR UPDATE ON "stock_levels" FOR EACH ROW EXECUTE FUNCTION stock_levels_refuse_negative();

-- Le journal des mouvements : append-only, typé, jamais nul.
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_type_check" CHECK (transaction_type IN (
  'PURCHASE_RECEIPT', 'SALE', 'SALE_CANCELLATION', 'CUSTOMER_RETURN', 'SUPPLIER_RETURN', 'TRANSFER_OUT', 'TRANSFER_IN', 'ADJUSTMENT',
  'DAMAGE', 'EXPIRY', 'RECALL', 'INVENTORY_COUNT', 'OPENING_STOCK', 'RESERVATION', 'RESERVATION_RELEASE', 'DESTRUCTION'
));
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_quantity_not_zero" CHECK (quantity <> 0);
-- Les entrées sont positives, les sorties négatives : le type et le signe ne se contredisent pas.
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_sign_matches_type" CHECK (
  (transaction_type IN ('PURCHASE_RECEIPT', 'SALE_CANCELLATION', 'CUSTOMER_RETURN', 'TRANSFER_IN', 'OPENING_STOCK', 'RESERVATION_RELEASE') AND quantity > 0)
  OR (transaction_type IN ('SALE', 'SUPPLIER_RETURN', 'TRANSFER_OUT', 'DAMAGE', 'EXPIRY', 'RECALL', 'DESTRUCTION', 'RESERVATION') AND quantity < 0)
  OR transaction_type IN ('ADJUSTMENT', 'INVENTORY_COUNT')
);
CREATE OR REPLACE FUNCTION inventory_transactions_are_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'inventory_transactions is append-only' USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER inventory_transactions_append_only BEFORE UPDATE OR DELETE ON "inventory_transactions" FOR EACH ROW EXECUTE FUNCTION inventory_transactions_are_append_only();

-- Transferts, ajustements, inventaires
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_status_check" CHECK (status IN ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'IN_TRANSIT', 'RECEIVED', 'CANCELLED'));
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_distinct_warehouses" CHECK (from_warehouse_id <> to_warehouse_id);
ALTER TABLE "stock_transfer_items" ADD CONSTRAINT "stock_transfer_items_quantity_positive" CHECK (quantity > 0);
ALTER TABLE "stock_transfer_items" ADD CONSTRAINT "stock_transfer_items_received_within_sent" CHECK (received_quantity >= 0 AND received_quantity <= quantity);

ALTER TABLE "stock_adjustments" ADD CONSTRAINT "stock_adjustments_status_check" CHECK (status IN ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'CANCELLED'));
ALTER TABLE "stock_adjustments" ADD CONSTRAINT "stock_adjustments_reason_code_check" CHECK (reason_code IN ('COUNT_DIFFERENCE', 'DAMAGE', 'EXPIRY', 'THEFT', 'DATA_ERROR', 'SAMPLE', 'OTHER'));
-- Tout ajustement nécessite un motif.
ALTER TABLE "stock_adjustments" ADD CONSTRAINT "stock_adjustments_reason_required" CHECK (length(trim(reason)) >= 3);
ALTER TABLE "stock_adjustments" ADD CONSTRAINT "stock_adjustments_approval_is_signed" CHECK (status <> 'APPROVED' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL));
ALTER TABLE "stock_adjustment_items" ADD CONSTRAINT "stock_adjustment_items_difference_consistent" CHECK (difference = quantity_after - quantity_before);
ALTER TABLE "stock_adjustment_items" ADD CONSTRAINT "stock_adjustment_items_quantities_not_negative" CHECK (quantity_before >= 0 AND quantity_after >= 0);

ALTER TABLE "inventory_counts" ADD CONSTRAINT "inventory_counts_status_check" CHECK (status IN ('DRAFT', 'IN_PROGRESS', 'PENDING_APPROVAL', 'APPROVED', 'CANCELLED'));
ALTER TABLE "inventory_counts" ADD CONSTRAINT "inventory_counts_scope_check" CHECK (scope IN ('FULL', 'PARTIAL'));
ALTER TABLE "inventory_count_items" ADD CONSTRAINT "inventory_count_items_quantities_not_negative" CHECK (expected_quantity >= 0 AND (counted_quantity IS NULL OR counted_quantity >= 0));

-- Achats
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_status_check" CHECK (status IN ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED', 'CANCELLED'));
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_currency_check" CHECK (currency ~ '^[A-Z]{3}$');
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_rate_positive" CHECK (exchange_rate > 0);
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_amounts_not_negative" CHECK (subtotal >= 0 AND discount_total >= 0 AND tax_total >= 0 AND total >= 0 AND total_base >= 0);
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_approval_signed" CHECK (status NOT IN ('APPROVED', 'SENT', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED') OR approved_by IS NOT NULL);
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_quantity_positive" CHECK (quantity > 0 AND unit_price >= 0);
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_received_not_negative" CHECK (received_quantity >= 0);
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_percent_ranges" CHECK (discount_percent BETWEEN 0 AND 100 AND tax_rate_percent BETWEEN 0 AND 100);

ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_status_check" CHECK (status IN ('DRAFT', 'RECEIVED', 'IN_QUALITY_CONTROL', 'COMPLETED', 'CANCELLED'));
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_qc_status_check" CHECK (qc_status IN ('PENDING', 'PASSED', 'PARTIAL', 'FAILED'));
ALTER TABLE "goods_receipt_items" ADD CONSTRAINT "goods_receipt_items_quantities" CHECK (quantity_received > 0 AND quantity_accepted >= 0 AND quantity_rejected >= 0 AND quantity_accepted + quantity_rejected <= quantity_received);
ALTER TABLE "goods_receipt_items" ADD CONSTRAINT "goods_receipt_items_qc_result_check" CHECK (qc_result IN ('PENDING', 'ACCEPTED', 'REJECTED', 'PARTIAL'));
ALTER TABLE "goods_receipt_items" ADD CONSTRAINT "goods_receipt_items_rejection_reasoned" CHECK (quantity_rejected = 0 OR reject_reason IS NOT NULL);

ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_returns_status_check" CHECK (status IN ('REQUESTED', 'APPROVED', 'REJECTED', 'RECEIVED', 'CLOSED', 'CANCELLED'));
ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_returns_reason_required" CHECK (length(trim(reason)) >= 3);
ALTER TABLE "purchase_return_items" ADD CONSTRAINT "purchase_return_items_quantity_positive" CHECK (quantity > 0);

ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_status_check" CHECK (status IN ('DRAFT', 'ISSUED', 'PARTIALLY_PAID', 'PAID', 'OVERDUE', 'CANCELLED'));
ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_amounts" CHECK (total >= 0 AND amount_paid >= 0 AND amount_paid <= total);
ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_balance_consistent" CHECK (balance = total - amount_paid);
ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_due_after_issue" CHECK (due_date >= issue_date);

-- === Comptoir ==============================================================

ALTER TABLE "cash_registers" ADD CONSTRAINT "cash_registers_status_check" CHECK (status IN ('ACTIVE', 'INACTIVE'));

ALTER TABLE "pos_sessions" ADD CONSTRAINT "pos_sessions_status_check" CHECK (status IN ('OPEN', 'CLOSED'));
ALTER TABLE "pos_sessions" ADD CONSTRAINT "pos_sessions_float_not_negative" CHECK (opening_float >= 0);
-- Une session close porte son comptage, son écart et qui l'a close.
ALTER TABLE "pos_sessions" ADD CONSTRAINT "pos_sessions_close_is_counted" CHECK (
  status <> 'CLOSED' OR (closed_at IS NOT NULL AND closed_by IS NOT NULL AND counted_cash IS NOT NULL AND expected_cash IS NOT NULL
    AND cash_difference = counted_cash - expected_cash)
);
-- Une caisse n'a qu'une session ouverte à la fois.
CREATE UNIQUE INDEX "pos_sessions_one_open_per_register" ON "pos_sessions" ("register_id") WHERE status = 'OPEN';
CREATE OR REPLACE FUNCTION pos_sessions_closed_are_history() RETURNS trigger AS $$
BEGIN
  IF OLD.status = 'CLOSED' THEN
    RAISE EXCEPTION 'pos session % is closed', OLD.number USING ERRCODE = 'restrict_violation', CONSTRAINT = 'pos_sessions_closed_immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER pos_sessions_closed_immutable BEFORE UPDATE ON "pos_sessions" FOR EACH ROW EXECUTE FUNCTION pos_sessions_closed_are_history();

ALTER TABLE "sales" ADD CONSTRAINT "sales_status_check" CHECK (status IN ('COMPLETED', 'CANCELLED'));
ALTER TABLE "sales" ADD CONSTRAINT "sales_payment_status_check" CHECK (payment_status IN ('PAID', 'PARTIALLY_PAID', 'UNPAID'));
ALTER TABLE "sales" ADD CONSTRAINT "sales_amounts_not_negative" CHECK (
  subtotal >= 0 AND discount_total >= 0 AND tax_total >= 0 AND total >= 0 AND cost_total >= 0
  AND amount_paid >= 0 AND returned_amount >= 0 AND amount_tendered >= 0 AND change_given >= 0
);
ALTER TABLE "sales" ADD CONSTRAINT "sales_returned_within_total" CHECK (returned_amount <= total);
-- Ce que le client doit se déduit, il ne se saisit pas : jamais négatif, jamais incohérent.
ALTER TABLE "sales" ADD CONSTRAINT "sales_balance_consistent" CHECK (balance = total - returned_amount - amount_paid AND balance >= 0);
ALTER TABLE "sales" ADD CONSTRAINT "sales_cancel_is_signed" CHECK (
  status <> 'CANCELLED' OR (cancelled_at IS NOT NULL AND cancelled_by IS NOT NULL AND length(trim(COALESCE(cancel_reason, ''))) >= 3)
);
-- Une vente à crédit ne se fait qu'à un client enregistré.
ALTER TABLE "sales" ADD CONSTRAINT "sales_credit_needs_customer" CHECK (balance = 0 OR customer_id IS NOT NULL);

-- Une vente validée ne change plus ses montants ni son contenu ; seuls bougent
-- le règlement, les retours, la facture attribuée et l'annulation.
CREATE OR REPLACE FUNCTION sales_are_immutable() RETURNS trigger AS $$
BEGIN
  IF NEW.subtotal <> OLD.subtotal OR NEW.discount_total <> OLD.discount_total OR NEW.tax_total <> OLD.tax_total
     OR NEW.total <> OLD.total OR NEW.cost_total <> OLD.cost_total OR NEW.number <> OLD.number
     OR NEW.sold_at <> OLD.sold_at OR NEW.branch_id <> OLD.branch_id OR NEW.warehouse_id <> OLD.warehouse_id
     OR NEW.customer_id IS DISTINCT FROM OLD.customer_id OR NEW.sold_by <> OLD.sold_by
     OR (OLD.invoice_number IS NOT NULL AND NEW.invoice_number IS DISTINCT FROM OLD.invoice_number) THEN
    RAISE EXCEPTION 'sale % is final', OLD.number USING ERRCODE = 'restrict_violation', CONSTRAINT = 'sales_immutable';
  END IF;
  IF OLD.status = 'CANCELLED' THEN
    RAISE EXCEPTION 'sale % is cancelled', OLD.number USING ERRCODE = 'restrict_violation', CONSTRAINT = 'sales_immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER sales_immutable BEFORE UPDATE ON "sales" FOR EACH ROW EXECUTE FUNCTION sales_are_immutable();
CREATE OR REPLACE FUNCTION sales_never_deleted() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'sales are never deleted; cancel instead' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'sales_immutable';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER sales_no_delete BEFORE DELETE ON "sales" FOR EACH ROW EXECUTE FUNCTION sales_never_deleted();

ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_amounts" CHECK (
  quantity > 0 AND unit_price >= 0 AND discount_amount >= 0 AND tax_amount >= 0 AND line_total >= 0 AND unit_cost >= 0
  AND discount_percent BETWEEN 0 AND 100 AND tax_rate_percent BETWEEN 0 AND 100
);
ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_returned_within_sold" CHECK (returned_quantity >= 0 AND returned_quantity <= quantity);
-- Les lignes d'une vente sont figées : seule la quantité retournée évolue.
CREATE OR REPLACE FUNCTION sale_items_are_frozen() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'sale lines are never deleted' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'sales_immutable';
  END IF;
  IF NEW.quantity <> OLD.quantity OR NEW.unit_price <> OLD.unit_price OR NEW.line_total <> OLD.line_total
     OR NEW.product_id <> OLD.product_id OR NEW.discount_amount <> OLD.discount_amount OR NEW.tax_amount <> OLD.tax_amount THEN
    RAISE EXCEPTION 'sale lines are frozen' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'sales_immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER sale_items_frozen BEFORE UPDATE OR DELETE ON "sale_items" FOR EACH ROW EXECUTE FUNCTION sale_items_are_frozen();

ALTER TABLE "sale_item_batches" ADD CONSTRAINT "sale_item_batches_quantities" CHECK (quantity > 0 AND returned_quantity >= 0 AND returned_quantity <= quantity);
ALTER TABLE "sale_payments" ADD CONSTRAINT "sale_payments_amount_positive" CHECK (amount > 0);

ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_status_check" CHECK (status IN ('OPEN', 'PARTIALLY_DISPENSED', 'DISPENSED', 'CANCELLED'));
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_validity_order" CHECK (valid_until IS NULL OR valid_until >= prescribed_at);
ALTER TABLE "prescription_items" ADD CONSTRAINT "prescription_items_quantities" CHECK (quantity_prescribed > 0 AND quantity_dispensed >= 0);
-- On ne délivre jamais plus que la quantité prescrite.
ALTER TABLE "prescription_items" ADD CONSTRAINT "prescription_items_dispensed_within_prescribed" CHECK (quantity_dispensed <= quantity_prescribed);
ALTER TABLE "prescription_items" ADD CONSTRAINT "prescription_items_duration_positive" CHECK (duration_days IS NULL OR duration_days > 0);

ALTER TABLE "customer_returns" ADD CONSTRAINT "customer_returns_status_check" CHECK (status IN ('REQUESTED', 'APPROVED', 'REJECTED', 'CANCELLED'));
ALTER TABLE "customer_returns" ADD CONSTRAINT "customer_returns_reason_required" CHECK (length(trim(reason)) >= 3);
ALTER TABLE "customer_returns" ADD CONSTRAINT "customer_returns_amounts" CHECK (total_value >= 0 AND refund_amount >= 0 AND refund_amount <= total_value);
ALTER TABLE "customer_returns" ADD CONSTRAINT "customer_returns_approval_signed" CHECK (status <> 'APPROVED' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL));
ALTER TABLE "customer_returns" ADD CONSTRAINT "customer_returns_refund_has_method" CHECK (refund_amount = 0 OR refund_method_id IS NOT NULL);
ALTER TABLE "customer_return_items" ADD CONSTRAINT "customer_return_items_amounts" CHECK (quantity > 0 AND unit_price >= 0 AND line_total >= 0);
ALTER TABLE "customer_return_items" ADD CONSTRAINT "customer_return_items_condition_check" CHECK (condition IN ('RESALABLE', 'DAMAGED', 'EXPIRED'));

-- === Finance ===============================================================

ALTER TABLE "cash_accounts" ADD CONSTRAINT "cash_accounts_currency_check" CHECK (currency ~ '^[A-Z]{3}$');
ALTER TABLE "cash_accounts" ADD CONSTRAINT "cash_accounts_status_check" CHECK (status IN ('ACTIVE', 'INACTIVE'));
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_currency_check" CHECK (currency ~ '^[A-Z]{3}$');
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_status_check" CHECK (status IN ('ACTIVE', 'INACTIVE'));
ALTER TABLE "payment_methods" ADD CONSTRAINT "payment_methods_kind_check" CHECK (kind IN ('CASH', 'CARD', 'MOBILE_MONEY', 'BANK_TRANSFER', 'CHEQUE', 'INSURANCE', 'OTHER'));
ALTER TABLE "payment_methods" ADD CONSTRAINT "payment_methods_status_check" CHECK (status IN ('ACTIVE', 'INACTIVE'));
ALTER TABLE "payment_methods" ADD CONSTRAINT "payment_methods_fee_range" CHECK (fee_percent BETWEEN 0 AND 100);

ALTER TABLE "payments" ADD CONSTRAINT "payments_direction_check" CHECK (direction IN ('IN', 'OUT'));
ALTER TABLE "payments" ADD CONSTRAINT "payments_party_type_check" CHECK (party_type IN ('CUSTOMER', 'SUPPLIER', 'OTHER'));
ALTER TABLE "payments" ADD CONSTRAINT "payments_status_check" CHECK (status IN ('DRAFT', 'PENDING_APPROVAL', 'CONFIRMED', 'CANCELLED'));
ALTER TABLE "payments" ADD CONSTRAINT "payments_currency_check" CHECK (currency ~ '^[A-Z]{3}$');
ALTER TABLE "payments" ADD CONSTRAINT "payments_amount_positive" CHECK (amount > 0 AND amount_base > 0 AND exchange_rate > 0);
ALTER TABLE "payments" ADD CONSTRAINT "payments_unallocated_range" CHECK (unallocated_amount >= 0 AND unallocated_amount <= amount);
-- Un paiement va soit en caisse soit en banque, jamais les deux.
ALTER TABLE "payments" ADD CONSTRAINT "payments_one_treasury_account" CHECK (NOT (cash_account_id IS NOT NULL AND bank_account_id IS NOT NULL));
ALTER TABLE "payments" ADD CONSTRAINT "payments_party_consistent" CHECK (
  (party_type = 'CUSTOMER' AND customer_id IS NOT NULL) OR (party_type = 'SUPPLIER' AND supplier_id IS NOT NULL) OR party_type = 'OTHER'
);
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_amount_positive" CHECK (amount > 0);
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_one_target" CHECK ((sale_id IS NOT NULL)::int + (supplier_invoice_id IS NOT NULL)::int = 1);

-- Un paiement confirmé ne change plus de montant ; une annulation garde l'historique.
CREATE OR REPLACE FUNCTION payments_confirmed_are_immutable() RETURNS trigger AS $$
BEGIN
  IF OLD.status = 'CONFIRMED' AND (NEW.amount <> OLD.amount OR NEW.amount_base <> OLD.amount_base OR NEW.direction <> OLD.direction OR NEW.paid_at <> OLD.paid_at OR NEW.number <> OLD.number) THEN
    RAISE EXCEPTION 'payment % is confirmed and cannot be changed', OLD.number USING ERRCODE = 'restrict_violation', CONSTRAINT = 'payments_confirmed_immutable';
  END IF;
  IF OLD.status = 'CANCELLED' AND NEW.status <> 'CANCELLED' THEN
    RAISE EXCEPTION 'payment % is cancelled', OLD.number USING ERRCODE = 'restrict_violation', CONSTRAINT = 'payments_confirmed_immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER payments_immutable BEFORE UPDATE ON "payments" FOR EACH ROW EXECUTE FUNCTION payments_confirmed_are_immutable();
CREATE OR REPLACE FUNCTION payments_never_deleted() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'payments are never deleted; cancel instead' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'payments_confirmed_immutable';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER payments_no_delete BEFORE DELETE ON "payments" FOR EACH ROW EXECUTE FUNCTION payments_never_deleted();

ALTER TABLE "expense_categories" ADD CONSTRAINT "expense_categories_status_check" CHECK (status IN ('ACTIVE', 'INACTIVE'));
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_status_check" CHECK (status IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'PAID', 'CANCELLED'));
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_amount_positive" CHECK (amount > 0 AND amount_base > 0);
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_approval_signed" CHECK (status NOT IN ('APPROVED', 'PAID') OR approved_by IS NOT NULL);

ALTER TABLE "treasury_movements" ADD CONSTRAINT "treasury_movements_direction_check" CHECK (direction IN ('IN', 'OUT'));
ALTER TABLE "treasury_movements" ADD CONSTRAINT "treasury_movements_type_check" CHECK (movement_type IN ('SALE', 'REFUND', 'PAYMENT', 'EXPENSE', 'TRANSFER', 'DEPOSIT', 'WITHDRAWAL', 'OPENING', 'ADJUSTMENT'));
ALTER TABLE "treasury_movements" ADD CONSTRAINT "treasury_movements_amount_positive" CHECK (amount > 0);
ALTER TABLE "treasury_movements" ADD CONSTRAINT "treasury_movements_one_account" CHECK ((cash_account_id IS NOT NULL)::int + (bank_account_id IS NOT NULL)::int = 1);
CREATE OR REPLACE FUNCTION treasury_movements_are_append_only() RETURNS trigger AS $$
BEGIN
  -- Seul le rapprochement peut être posé après coup.
  IF TG_OP = 'UPDATE' AND NEW.amount = OLD.amount AND NEW.direction = OLD.direction AND NEW.movement_type = OLD.movement_type
     AND NEW.movement_date = OLD.movement_date AND COALESCE(NEW.cash_account_id::text, '') = COALESCE(OLD.cash_account_id::text, '')
     AND COALESCE(NEW.bank_account_id::text, '') = COALESCE(OLD.bank_account_id::text, '') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'treasury_movements is append-only' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'treasury_movements_append_only';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER treasury_movements_append_only BEFORE UPDATE OR DELETE ON "treasury_movements" FOR EACH ROW EXECUTE FUNCTION treasury_movements_are_append_only();

ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_prefix_check" CHECK (prefix ~ '^tvp_[a-z0-9]{6,12}$');

-- Un document approuvé ou clos est de l'histoire : ses lignes ne bougent plus.
CREATE OR REPLACE FUNCTION stock_adjustments_are_final() RETURNS trigger AS $$
BEGIN
  IF OLD.status IN ('APPROVED', 'REJECTED', 'CANCELLED') AND NEW.status = OLD.status THEN
    RAISE EXCEPTION 'stock adjustment % is final', OLD.number USING ERRCODE = 'restrict_violation', CONSTRAINT = 'stock_adjustments_final';
  END IF;
  IF OLD.status IN ('APPROVED', 'REJECTED', 'CANCELLED') AND NEW.status <> OLD.status THEN
    RAISE EXCEPTION 'stock adjustment % cannot leave a final status', OLD.number USING ERRCODE = 'restrict_violation', CONSTRAINT = 'stock_adjustments_final';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER stock_adjustments_final BEFORE UPDATE ON "stock_adjustments" FOR EACH ROW EXECUTE FUNCTION stock_adjustments_are_final();
-- ---------------------------------------------------------------------------
-- Isolation des pharmacies, garantie par la base.
--
-- 1. Chaque table portant tenant_id reçoit un index unique (tenant_id, id).
-- 2. Chaque clé étrangère d'une table de pharmacie vers une autre table de
--    pharmacie est doublée d'une clé composite (tenant_id, x_id) →
--    parent(tenant_id, id) : une vente ne peut pas désigner le produit d'une
--    autre pharmacie, même si le code se trompait d'identifiant.
-- 3. La sécurité au niveau des lignes (RLS) est activée et FORCÉE sur toutes ces
--    tables : une requête ne voit que les lignes du locataire posé dans
--    app.tenant_id, sauf contexte plateforme explicite (app.bypass_rls = on).
-- 4. Les tables de la plateforme ne sont lisibles qu'en contexte plateforme.
-- 5. Le rôle applicatif technova_app n'est ni superutilisateur ni BYPASSRLS :
--    l'API s'y place (SET ROLE) à chaque connexion.
--
-- Les boucles lisent le catalogue : une table ajoutée plus tard et portant
-- tenant_id est couverte en relançant ce bloc (idempotent).
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION technova_apply_tenant_isolation() RETURNS void AS $$
DECLARE
  t record;
  fk record;
  on_delete text;
  cname text;
BEGIN
  -- 1. (tenant_id, id) unique sur chaque table de pharmacie qui a un id.
  FOR t IN
    SELECT c.relname AS name
    FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relname <> 'tenants'
      AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped)
      AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'id' AND NOT a.attisdropped)
  LOOP
    EXECUTE format('CREATE UNIQUE INDEX IF NOT EXISTS %I ON %I (tenant_id, id)', left(t.name, 50) || '_tenant_id_key', t.name);
  END LOOP;

  -- 2. Clés étrangères composites.
  FOR fk IN
    SELECT con.conname, child.relname AS child, col.attname AS col, parent.relname AS parent, con.confdeltype
    FROM pg_constraint con
    JOIN pg_class child ON child.oid = con.conrelid
    JOIN pg_class parent ON parent.oid = con.confrelid
    JOIN pg_attribute col ON col.attrelid = con.conrelid AND col.attnum = con.conkey[1]
    WHERE con.contype = 'f'
      AND array_length(con.conkey, 1) = 1
      AND child.relnamespace = 'public'::regnamespace
      AND parent.relname <> 'tenants'
      AND col.attname <> 'tenant_id'
      AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = child.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped)
      AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = parent.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped)
  LOOP
    cname := 'fk_same_tenant_' || substr(md5(fk.child || '.' || fk.col), 1, 20);
    CONTINUE WHEN EXISTS (SELECT 1 FROM pg_constraint WHERE conname = cname);
    on_delete := CASE fk.confdeltype
      WHEN 'c' THEN 'CASCADE'
      WHEN 'n' THEN format('SET NULL (%I)', fk.col)
      WHEN 'r' THEN 'RESTRICT'
      ELSE 'NO ACTION'
    END;
    EXECUTE format(
      'ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (tenant_id, %I) REFERENCES %I (tenant_id, id) ON DELETE %s ON UPDATE CASCADE',
      fk.child, cname, fk.col, fk.parent, on_delete
    );
  END LOOP;

  -- 3. RLS sur les tables de pharmacie.
  FOR t IN
    SELECT c.relname AS name
    FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
      AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped)
      AND c.relname NOT IN ('subscriptions', 'subscription_payments', 'licenses')
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t.name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t.name);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t.name);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (rls_bypassed() OR tenant_id = current_tenant_id()) WITH CHECK (rls_bypassed() OR tenant_id = current_tenant_id())',
      t.name
    );
  END LOOP;
END;
$$ LANGUAGE plpgsql;

SELECT technova_apply_tenant_isolation();

-- La pharmacie lit sa propre fiche et la modifie (le déclencheur
-- tenants_platform_fields protège les champs de la plateforme) ; elle ne crée
-- ni ne supprime de locataire.
ALTER TABLE "tenants" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tenants" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_self_read ON "tenants" FOR SELECT USING (rls_bypassed() OR id = current_tenant_id());
CREATE POLICY tenant_self_update ON "tenants" FOR UPDATE USING (rls_bypassed() OR id = current_tenant_id()) WITH CHECK (rls_bypassed() OR id = current_tenant_id());
CREATE POLICY tenant_platform_insert ON "tenants" FOR INSERT WITH CHECK (rls_bypassed());
CREATE POLICY tenant_platform_delete ON "tenants" FOR DELETE USING (rls_bypassed());

-- Abonnement et licence : la pharmacie lit les siens, seule la plateforme écrit.
DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['subscriptions', 'subscription_payments', 'licenses'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', name);
    EXECUTE format('CREATE POLICY tenant_reads_own ON %I FOR SELECT USING (rls_bypassed() OR tenant_id = current_tenant_id())', name);
    EXECUTE format('CREATE POLICY platform_writes ON %I FOR ALL USING (rls_bypassed()) WITH CHECK (rls_bypassed())', name);
  END LOOP;
END $$;

-- Tables de la plateforme : invisibles depuis une pharmacie.
DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY[
    'platform_users', 'platform_sessions', 'features', 'plans', 'plan_features', 'announcements',
    'platform_settings', 'platform_sequences', 'backups', 'login_attempts'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', name);
    EXECUTE format('CREATE POLICY platform_only ON %I USING (rls_bypassed()) WITH CHECK (rls_bypassed())', name);
  END LOOP;
END $$;

-- Le rôle applicatif. NOLOGIN : l'API se connecte avec le compte propriétaire du
-- schéma puis fait SET ROLE technova_app ; en production on peut aussi créer un
-- compte de connexion membre de ce rôle (voir docs/DEPLOYMENT.md).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'technova_app') THEN
    CREATE ROLE technova_app NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
END $$;
GRANT USAGE ON SCHEMA public TO technova_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO technova_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO technova_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO technova_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO technova_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO technova_app;
-- Le journal de migrations de Prisma reste hors de portée de l'application.
REVOKE ALL ON TABLE "_prisma_migrations" FROM technova_app;
-- La sonde de disponibilité n'en a besoin que d'un compte : une fonction dédiée le lui donne.
CREATE OR REPLACE FUNCTION unfinished_migrations() RETURNS bigint
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $fn$ SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL $fn$;
REVOKE ALL ON FUNCTION unfinished_migrations() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION unfinished_migrations() TO technova_app;
DO $$
BEGIN
  EXECUTE format('GRANT technova_app TO %I', current_user);
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'GRANT technova_app TO % impossible (%): accordez-le à la main', current_user, SQLERRM;
END $$;
