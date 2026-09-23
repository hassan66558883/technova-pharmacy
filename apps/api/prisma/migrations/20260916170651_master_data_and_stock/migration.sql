-- DropIndex
DROP INDEX "users_full_name_trgm";

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "customer_id" UUID;

-- CreateTable
CREATE TABLE "units" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "name_ar" TEXT,
    "symbol" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "units_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tax_rates" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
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
    "company_id" UUID NOT NULL,
    "parent_id" UUID,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "name_ar" TEXT,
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
    "company_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "name_ar" TEXT,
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
    "company_id" UUID NOT NULL,
    "manufacturer_id" UUID,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "name_ar" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "deleted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "brands_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "products" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "sku" TEXT,
    "internal_code" TEXT,
    "barcode" TEXT,
    "alternate_barcodes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "qr_code" TEXT,
    "name" TEXT NOT NULL,
    "name_ar" TEXT,
    "generic_name" TEXT,
    "brand_id" UUID,
    "category_id" UUID,
    "manufacturer_id" UUID,
    "unit_id" UUID,
    "tax_rate_id" UUID,
    "country_of_origin" TEXT,
    "product_type" TEXT NOT NULL DEFAULT 'MEDICINE',
    "form" TEXT,
    "dosage" TEXT,
    "packaging" TEXT,
    "pack_size" DECIMAL(16,3) NOT NULL DEFAULT 1,
    "purchase_price" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "sale_price" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "discount_percent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "min_stock" DECIMAL(16,3) NOT NULL DEFAULT 0,
    "max_stock" DECIMAL(16,3) NOT NULL DEFAULT 0,
    "reorder_point" DECIMAL(16,3) NOT NULL DEFAULT 0,
    "registration_number" TEXT,
    "regulatory_status" TEXT NOT NULL DEFAULT 'NOT_REQUIRED',
    "storage_condition" TEXT NOT NULL DEFAULT 'AMBIENT',
    "storage_temp_min" DECIMAL(5,1),
    "storage_temp_max" DECIMAL(5,1),
    "requires_batch" BOOLEAN NOT NULL DEFAULT true,
    "requires_serial" BOOLEAN NOT NULL DEFAULT false,
    "is_controlled" BOOLEAN NOT NULL DEFAULT false,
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
    "company_id" UUID NOT NULL,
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
CREATE TABLE "supplier_contacts" (
    "id" UUID NOT NULL,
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
    "company_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "legal_name" TEXT,
    "customer_type" TEXT NOT NULL DEFAULT 'PHARMACY',
    "contact_name" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "address" TEXT,
    "city" TEXT,
    "country" TEXT,
    "tax_number" TEXT,
    "registration_number" TEXT,
    "license_number" TEXT,
    "license_expires_at" DATE,
    "credit_limit" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "payment_term_days" INTEGER NOT NULL DEFAULT 0,
    "discount_percent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'XAF',
    "allow_credit" BOOLEAN NOT NULL DEFAULT false,
    "sales_rep_id" UUID,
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
CREATE TABLE "customer_addresses" (
    "id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "city" TEXT,
    "country" TEXT,
    "phone" TEXT,
    "contact_name" TEXT,
    "latitude" DECIMAL(9,6),
    "longitude" DECIMAL(9,6),
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "customer_addresses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "warehouses" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "branch_id" UUID,
    "manager_id" UUID,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "name_ar" TEXT,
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
    "warehouse_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "name_ar" TEXT,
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
CREATE TABLE "exchange_rates" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "valid_from" DATE NOT NULL,
    "source" TEXT,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exchange_rates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_batches" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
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
    "company_id" UUID NOT NULL,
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
CREATE TABLE "inventory_serials" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "batch_id" UUID,
    "warehouse_id" UUID,
    "location_id" UUID,
    "serial_number" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'IN_STOCK',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "inventory_serials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_transactions" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "user_id" UUID,
    "product_id" UUID NOT NULL,
    "batch_id" UUID,
    "serial_id" UUID,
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
    "company_id" UUID NOT NULL,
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
    "company_id" UUID NOT NULL,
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
    "company_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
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

-- CreateIndex
CREATE UNIQUE INDEX "units_company_id_code_key" ON "units"("company_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "tax_rates_company_id_code_key" ON "tax_rates"("company_id", "code");

-- CreateIndex
CREATE INDEX "product_categories_company_id_parent_id_idx" ON "product_categories"("company_id", "parent_id");

-- CreateIndex
CREATE UNIQUE INDEX "product_categories_company_id_code_key" ON "product_categories"("company_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "manufacturers_company_id_code_key" ON "manufacturers"("company_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "brands_company_id_code_key" ON "brands"("company_id", "code");

-- CreateIndex
CREATE INDEX "products_company_id_status_idx" ON "products"("company_id", "status");

-- CreateIndex
CREATE INDEX "products_company_id_barcode_idx" ON "products"("company_id", "barcode");

-- CreateIndex
CREATE INDEX "products_company_id_category_id_idx" ON "products"("company_id", "category_id");

-- CreateIndex
CREATE INDEX "products_company_id_brand_id_idx" ON "products"("company_id", "brand_id");

-- CreateIndex
CREATE UNIQUE INDEX "products_company_id_code_key" ON "products"("company_id", "code");

-- CreateIndex
CREATE INDEX "suppliers_company_id_status_idx" ON "suppliers"("company_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "suppliers_company_id_code_key" ON "suppliers"("company_id", "code");

-- CreateIndex
CREATE INDEX "supplier_contacts_supplier_id_idx" ON "supplier_contacts"("supplier_id");

-- CreateIndex
CREATE INDEX "supplier_documents_supplier_id_expires_at_idx" ON "supplier_documents"("supplier_id", "expires_at");

-- CreateIndex
CREATE INDEX "customers_company_id_status_idx" ON "customers"("company_id", "status");

-- CreateIndex
CREATE INDEX "customers_company_id_customer_type_idx" ON "customers"("company_id", "customer_type");

-- CreateIndex
CREATE INDEX "customers_sales_rep_id_idx" ON "customers"("sales_rep_id");

-- CreateIndex
CREATE UNIQUE INDEX "customers_company_id_code_key" ON "customers"("company_id", "code");

-- CreateIndex
CREATE INDEX "customer_contacts_customer_id_idx" ON "customer_contacts"("customer_id");

-- CreateIndex
CREATE INDEX "customer_addresses_customer_id_idx" ON "customer_addresses"("customer_id");

-- CreateIndex
CREATE INDEX "warehouses_company_id_status_idx" ON "warehouses"("company_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "warehouses_company_id_code_key" ON "warehouses"("company_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "warehouse_zones_warehouse_id_code_key" ON "warehouse_zones"("warehouse_id", "code");

-- CreateIndex
CREATE INDEX "warehouse_locations_zone_id_idx" ON "warehouse_locations"("zone_id");

-- CreateIndex
CREATE UNIQUE INDEX "warehouse_locations_warehouse_id_code_key" ON "warehouse_locations"("warehouse_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "exchange_rates_company_id_currency_valid_from_key" ON "exchange_rates"("company_id", "currency", "valid_from");

-- CreateIndex
CREATE INDEX "inventory_batches_company_id_expires_at_idx" ON "inventory_batches"("company_id", "expires_at");

-- CreateIndex
CREATE INDEX "inventory_batches_company_id_status_idx" ON "inventory_batches"("company_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_batches_company_id_product_id_batch_number_key" ON "inventory_batches"("company_id", "product_id", "batch_number");

-- CreateIndex
CREATE INDEX "stock_levels_company_id_product_id_idx" ON "stock_levels"("company_id", "product_id");

-- CreateIndex
CREATE INDEX "stock_levels_warehouse_id_product_id_idx" ON "stock_levels"("warehouse_id", "product_id");

-- CreateIndex
CREATE INDEX "stock_levels_batch_id_idx" ON "stock_levels"("batch_id");

-- CreateIndex
CREATE INDEX "inventory_serials_warehouse_id_status_idx" ON "inventory_serials"("warehouse_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_serials_company_id_product_id_serial_number_key" ON "inventory_serials"("company_id", "product_id", "serial_number");

-- CreateIndex
CREATE INDEX "inventory_transactions_company_id_created_at_idx" ON "inventory_transactions"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "inventory_transactions_company_id_product_id_created_at_idx" ON "inventory_transactions"("company_id", "product_id", "created_at");

-- CreateIndex
CREATE INDEX "inventory_transactions_warehouse_id_created_at_idx" ON "inventory_transactions"("warehouse_id", "created_at");

-- CreateIndex
CREATE INDEX "inventory_transactions_batch_id_idx" ON "inventory_transactions"("batch_id");

-- CreateIndex
CREATE INDEX "inventory_transactions_reference_type_reference_id_idx" ON "inventory_transactions"("reference_type", "reference_id");

-- CreateIndex
CREATE INDEX "stock_transfers_company_id_status_idx" ON "stock_transfers"("company_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "stock_transfers_company_id_number_key" ON "stock_transfers"("company_id", "number");

-- CreateIndex
CREATE INDEX "stock_transfer_items_transfer_id_idx" ON "stock_transfer_items"("transfer_id");

-- CreateIndex
CREATE INDEX "stock_adjustments_company_id_status_idx" ON "stock_adjustments"("company_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "stock_adjustments_company_id_number_key" ON "stock_adjustments"("company_id", "number");

-- CreateIndex
CREATE INDEX "stock_adjustment_items_adjustment_id_idx" ON "stock_adjustment_items"("adjustment_id");

-- CreateIndex
CREATE INDEX "inventory_counts_company_id_status_idx" ON "inventory_counts"("company_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_counts_company_id_number_key" ON "inventory_counts"("company_id", "number");

-- CreateIndex
CREATE INDEX "inventory_count_items_count_id_idx" ON "inventory_count_items"("count_id");

-- CreateIndex
CREATE INDEX "users_customer_id_idx" ON "users"("customer_id");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "units" ADD CONSTRAINT "units_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tax_rates" ADD CONSTRAINT "tax_rates_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_categories" ADD CONSTRAINT "product_categories_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_categories" ADD CONSTRAINT "product_categories_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "product_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "manufacturers" ADD CONSTRAINT "manufacturers_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "brands" ADD CONSTRAINT "brands_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "brands" ADD CONSTRAINT "brands_manufacturer_id_fkey" FOREIGN KEY ("manufacturer_id") REFERENCES "manufacturers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "brands"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "product_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_manufacturer_id_fkey" FOREIGN KEY ("manufacturer_id") REFERENCES "manufacturers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "units"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_tax_rate_id_fkey" FOREIGN KEY ("tax_rate_id") REFERENCES "tax_rates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_contacts" ADD CONSTRAINT "supplier_contacts_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_documents" ADD CONSTRAINT "supplier_documents_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customers" ADD CONSTRAINT "customers_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customers" ADD CONSTRAINT "customers_sales_rep_id_fkey" FOREIGN KEY ("sales_rep_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_contacts" ADD CONSTRAINT "customer_contacts_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_addresses" ADD CONSTRAINT "customer_addresses_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouses" ADD CONSTRAINT "warehouses_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouses" ADD CONSTRAINT "warehouses_manager_id_fkey" FOREIGN KEY ("manager_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouse_zones" ADD CONSTRAINT "warehouse_zones_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouse_locations" ADD CONSTRAINT "warehouse_locations_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouse_locations" ADD CONSTRAINT "warehouse_locations_zone_id_fkey" FOREIGN KEY ("zone_id") REFERENCES "warehouse_zones"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exchange_rates" ADD CONSTRAINT "exchange_rates_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_batches" ADD CONSTRAINT "inventory_batches_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_batches" ADD CONSTRAINT "inventory_batches_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_batches" ADD CONSTRAINT "inventory_batches_manufacturer_id_fkey" FOREIGN KEY ("manufacturer_id") REFERENCES "manufacturers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_batches" ADD CONSTRAINT "inventory_batches_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_levels" ADD CONSTRAINT "stock_levels_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_levels" ADD CONSTRAINT "stock_levels_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_levels" ADD CONSTRAINT "stock_levels_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "warehouse_locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_levels" ADD CONSTRAINT "stock_levels_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_levels" ADD CONSTRAINT "stock_levels_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "inventory_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_serials" ADD CONSTRAINT "inventory_serials_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_serials" ADD CONSTRAINT "inventory_serials_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_serials" ADD CONSTRAINT "inventory_serials_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "inventory_batches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_serials" ADD CONSTRAINT "inventory_serials_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_serials" ADD CONSTRAINT "inventory_serials_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "warehouse_locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "inventory_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_serial_id_fkey" FOREIGN KEY ("serial_id") REFERENCES "inventory_serials"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_source_location_id_fkey" FOREIGN KEY ("source_location_id") REFERENCES "warehouse_locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_destination_location_id_fkey" FOREIGN KEY ("destination_location_id") REFERENCES "warehouse_locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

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
ALTER TABLE "stock_adjustments" ADD CONSTRAINT "stock_adjustments_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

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
ALTER TABLE "inventory_counts" ADD CONSTRAINT "inventory_counts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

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

-- ---------------------------------------------------------------------------
-- Garde-fous des phases 2 et 3 (ajoutés à la main).
-- ---------------------------------------------------------------------------

-- Statuts et vocabulaires
ALTER TABLE "units" ADD CONSTRAINT "units_code_check" CHECK (length(code) BETWEEN 1 AND 40);
ALTER TABLE "tax_rates" ADD CONSTRAINT "tax_rates_rate_check" CHECK (rate_percent >= 0 AND rate_percent <= 100);
ALTER TABLE "tax_rates" ADD CONSTRAINT "tax_rates_status_check" CHECK (status IN ('ACTIVE', 'INACTIVE'));
ALTER TABLE "product_categories" ADD CONSTRAINT "product_categories_status_check" CHECK (status IN ('ACTIVE', 'INACTIVE'));
ALTER TABLE "product_categories" ADD CONSTRAINT "product_categories_not_own_parent" CHECK (parent_id IS NULL OR parent_id <> id);
ALTER TABLE "manufacturers" ADD CONSTRAINT "manufacturers_status_check" CHECK (status IN ('ACTIVE', 'INACTIVE'));
ALTER TABLE "brands" ADD CONSTRAINT "brands_status_check" CHECK (status IN ('ACTIVE', 'INACTIVE'));

ALTER TABLE "products" ADD CONSTRAINT "products_status_check" CHECK (status IN ('ACTIVE', 'INACTIVE'));
ALTER TABLE "products" ADD CONSTRAINT "products_type_check" CHECK (product_type IN ('MEDICINE', 'CONSUMABLE', 'DEVICE', 'EQUIPMENT', 'REAGENT', 'COSMETIC', 'OTHER'));
ALTER TABLE "products" ADD CONSTRAINT "products_regulatory_status_check" CHECK (regulatory_status IN ('REGISTERED', 'PENDING', 'NOT_REQUIRED', 'SUSPENDED', 'EXPIRED'));
ALTER TABLE "products" ADD CONSTRAINT "products_storage_condition_check" CHECK (storage_condition IN ('AMBIENT', 'COOL', 'REFRIGERATED', 'FROZEN', 'CONTROLLED'));
ALTER TABLE "products" ADD CONSTRAINT "products_prices_not_negative" CHECK (purchase_price >= 0 AND sale_price >= 0);
ALTER TABLE "products" ADD CONSTRAINT "products_discount_range" CHECK (discount_percent >= 0 AND discount_percent <= 100);
ALTER TABLE "products" ADD CONSTRAINT "products_stock_thresholds" CHECK (min_stock >= 0 AND max_stock >= 0 AND reorder_point >= 0);
ALTER TABLE "products" ADD CONSTRAINT "products_pack_size_positive" CHECK (pack_size > 0);
ALTER TABLE "products" ADD CONSTRAINT "products_storage_temp_order" CHECK (storage_temp_min IS NULL OR storage_temp_max IS NULL OR storage_temp_min <= storage_temp_max);
-- Un code-barres n'identifie qu'un produit par société.
CREATE UNIQUE INDEX "products_barcode_unique" ON "products" ("company_id", "barcode") WHERE barcode IS NOT NULL AND deleted_at IS NULL;
CREATE UNIQUE INDEX "products_sku_unique" ON "products" ("company_id", "sku") WHERE sku IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX "products_name_trgm" ON "products" USING gin (name gin_trgm_ops);
CREATE INDEX "products_generic_name_trgm" ON "products" USING gin (generic_name gin_trgm_ops);

ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_status_check" CHECK (status IN ('ACTIVE', 'INACTIVE', 'BLOCKED'));
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_currency_check" CHECK (currency IN ('XAF', 'USD', 'EUR', 'CNY'));
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_payment_term_check" CHECK (payment_term_days >= 0 AND payment_term_days <= 365);
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_rating_check" CHECK (rating IS NULL OR (rating >= 1 AND rating <= 5));
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_contract_dates" CHECK (contract_start IS NULL OR contract_end IS NULL OR contract_start <= contract_end);
CREATE INDEX "suppliers_name_trgm" ON "suppliers" USING gin (name gin_trgm_ops);
ALTER TABLE "supplier_documents" ADD CONSTRAINT "supplier_documents_type_check" CHECK (type IN ('CONTRACT', 'LICENSE', 'CERTIFICATE', 'TAX', 'OTHER'));

ALTER TABLE "customers" ADD CONSTRAINT "customers_status_check" CHECK (status IN ('ACTIVE', 'INACTIVE', 'BLOCKED'));
ALTER TABLE "customers" ADD CONSTRAINT "customers_type_check" CHECK (customer_type IN ('PHARMACY', 'HOSPITAL', 'CLINIC', 'MEDICAL_CENTER', 'NGO', 'GOVERNMENT', 'WHOLESALER', 'DISTRIBUTOR', 'INSTITUTION', 'OTHER'));
ALTER TABLE "customers" ADD CONSTRAINT "customers_currency_check" CHECK (currency IN ('XAF', 'USD', 'EUR', 'CNY'));
ALTER TABLE "customers" ADD CONSTRAINT "customers_credit_limit_check" CHECK (credit_limit >= 0);
ALTER TABLE "customers" ADD CONSTRAINT "customers_payment_term_check" CHECK (payment_term_days >= 0 AND payment_term_days <= 365);
ALTER TABLE "customers" ADD CONSTRAINT "customers_discount_range" CHECK (discount_percent >= 0 AND discount_percent <= 100);
CREATE INDEX "customers_name_trgm" ON "customers" USING gin (name gin_trgm_ops);

ALTER TABLE "warehouses" ADD CONSTRAINT "warehouses_status_check" CHECK (status IN ('ACTIVE', 'INACTIVE'));
ALTER TABLE "warehouse_zones" ADD CONSTRAINT "warehouse_zones_type_check" CHECK (zone_type IN ('STANDARD', 'COLD', 'QUARANTINE', 'DAMAGED', 'EXPIRED', 'RECEIVING', 'SHIPPING'));
ALTER TABLE "warehouse_zones" ADD CONSTRAINT "warehouse_zones_status_check" CHECK (status IN ('ACTIVE', 'INACTIVE'));
ALTER TABLE "warehouse_zones" ADD CONSTRAINT "warehouse_zones_temp_order" CHECK (temp_min IS NULL OR temp_max IS NULL OR temp_min <= temp_max);
ALTER TABLE "warehouse_locations" ADD CONSTRAINT "warehouse_locations_status_check" CHECK (status IN ('ACTIVE', 'INACTIVE'));

ALTER TABLE "exchange_rates" ADD CONSTRAINT "exchange_rates_currency_check" CHECK (currency IN ('XAF', 'USD', 'EUR', 'CNY'));
ALTER TABLE "exchange_rates" ADD CONSTRAINT "exchange_rates_rate_positive" CHECK (rate > 0);

-- Lots (§10)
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

-- Le stock ne devient pas négatif, sauf pour un entrepôt explicitement configuré (§36).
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

-- Séries
ALTER TABLE "inventory_serials" ADD CONSTRAINT "inventory_serials_status_check" CHECK (status IN ('IN_STOCK', 'RESERVED', 'SOLD', 'RETURNED', 'DAMAGED', 'DESTROYED'));

-- Le journal des mouvements (§17) : append-only, typé, jamais nul.
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_type_check" CHECK (transaction_type IN (
  'PURCHASE_RECEIPT', 'SALE', 'CUSTOMER_RETURN', 'SUPPLIER_RETURN', 'TRANSFER_OUT', 'TRANSFER_IN', 'ADJUSTMENT', 'DAMAGE',
  'EXPIRY', 'RECALL', 'INVENTORY_COUNT', 'OPENING_STOCK', 'RESERVATION', 'RESERVATION_RELEASE', 'DESTRUCTION'
));
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_quantity_not_zero" CHECK (quantity <> 0);
-- Les entrées sont positives, les sorties négatives : le type et le signe ne se contredisent pas.
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_sign_matches_type" CHECK (
  (transaction_type IN ('PURCHASE_RECEIPT', 'CUSTOMER_RETURN', 'TRANSFER_IN', 'OPENING_STOCK', 'RESERVATION_RELEASE') AND quantity > 0)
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
-- Tout ajustement nécessite un motif (§36).
ALTER TABLE "stock_adjustments" ADD CONSTRAINT "stock_adjustments_reason_required" CHECK (length(trim(reason)) >= 3);
ALTER TABLE "stock_adjustments" ADD CONSTRAINT "stock_adjustments_approval_is_signed" CHECK (status <> 'APPROVED' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL));
ALTER TABLE "stock_adjustment_items" ADD CONSTRAINT "stock_adjustment_items_difference_consistent" CHECK (difference = quantity_after - quantity_before);
ALTER TABLE "stock_adjustment_items" ADD CONSTRAINT "stock_adjustment_items_quantities_not_negative" CHECK (quantity_before >= 0 AND quantity_after >= 0);

ALTER TABLE "inventory_counts" ADD CONSTRAINT "inventory_counts_status_check" CHECK (status IN ('DRAFT', 'IN_PROGRESS', 'PENDING_APPROVAL', 'APPROVED', 'CANCELLED'));
ALTER TABLE "inventory_count_items" ADD CONSTRAINT "inventory_count_items_quantities_not_negative" CHECK (expected_quantity >= 0 AND (counted_quantity IS NULL OR counted_quantity >= 0));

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
