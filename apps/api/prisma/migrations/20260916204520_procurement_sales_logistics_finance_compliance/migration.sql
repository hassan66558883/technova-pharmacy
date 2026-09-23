-- DropIndex
DROP INDEX "customers_name_trgm";

-- DropIndex
DROP INDEX "products_generic_name_trgm";

-- DropIndex
DROP INDEX "products_name_trgm";

-- DropIndex
DROP INDEX "suppliers_name_trgm";

-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "price_list_id" UUID;

-- CreateTable
CREATE TABLE "purchase_requests" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "warehouse_id" UUID,
    "number" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "priority" TEXT NOT NULL DEFAULT 'NORMAL',
    "needed_by" DATE,
    "justification" TEXT,
    "notes" TEXT,
    "requested_by" UUID,
    "submitted_at" TIMESTAMPTZ(6),
    "approved_by" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "rejected_reason" TEXT,
    "cancelled_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "purchase_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_request_items" (
    "id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "quantity" DECIMAL(16,3) NOT NULL,
    "estimated_unit_price" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "notes" TEXT,

    CONSTRAINT "purchase_request_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_quotations" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "purchase_request_id" UUID,
    "number" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "currency" TEXT NOT NULL DEFAULT 'XAF',
    "exchange_rate" DECIMAL(18,6) NOT NULL DEFAULT 1,
    "sent_at" TIMESTAMPTZ(6),
    "received_at" TIMESTAMPTZ(6),
    "valid_until" DATE,
    "total_amount" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "lead_time_days" INTEGER,
    "document_url" TEXT,
    "notes" TEXT,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "supplier_quotations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_quotation_items" (
    "id" UUID NOT NULL,
    "quotation_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "quantity" DECIMAL(16,3) NOT NULL,
    "unit_price" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "line_total" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "notes" TEXT,

    CONSTRAINT "supplier_quotation_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_orders" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "purchase_request_id" UUID,
    "supplier_quotation_id" UUID,
    "number" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "order_date" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expected_at" DATE,
    "supplier_reference" TEXT,
    "is_import" BOOLEAN NOT NULL DEFAULT false,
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
    "company_id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "purchase_order_id" UUID,
    "import_shipment_id" UUID,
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
    "notes" TEXT,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "goods_receipts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "goods_receipt_items" (
    "id" UUID NOT NULL,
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
CREATE TABLE "import_shipments" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "purchase_order_id" UUID,
    "number" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "proforma_invoice_ref" TEXT,
    "commercial_invoice_ref" TEXT,
    "packing_list_ref" TEXT,
    "bill_of_lading_ref" TEXT,
    "container_number" TEXT,
    "transport_mode" TEXT NOT NULL DEFAULT 'SEA',
    "departure_port" TEXT,
    "arrival_port" TEXT,
    "shipped_at" DATE,
    "arrived_at" DATE,
    "cleared_at" DATE,
    "received_at" DATE,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "exchange_rate" DECIMAL(18,6) NOT NULL DEFAULT 1,
    "goods_value" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "goods_value_base" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "freight_cost" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "insurance_cost" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "customs_duty" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "clearance_cost" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "transport_cost" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "other_costs" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "total_landed_cost" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "allocation_method" TEXT NOT NULL DEFAULT 'VALUE',
    "costs_allocated" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "import_shipments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "import_shipment_items" (
    "id" UUID NOT NULL,
    "shipment_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "purchase_order_item_id" UUID,
    "quantity" DECIMAL(16,3) NOT NULL,
    "unit_price" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "weight_kg" DECIMAL(12,3),
    "allocated_cost" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "landed_unit_cost" DECIMAL(16,2) NOT NULL DEFAULT 0,

    CONSTRAINT "import_shipment_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "landed_costs" (
    "id" UUID NOT NULL,
    "shipment_id" UUID NOT NULL,
    "cost_type" TEXT NOT NULL,
    "description" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'XAF',
    "exchange_rate" DECIMAL(18,6) NOT NULL DEFAULT 1,
    "amount_original" DECIMAL(16,2) NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "invoice_ref" TEXT,
    "supplier_name" TEXT,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "landed_costs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "import_documents" (
    "id" UUID NOT NULL,
    "shipment_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "reference" TEXT,
    "file_url" TEXT,
    "notes" TEXT,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "import_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_returns" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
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
    "return_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "batch_id" UUID,
    "quantity" DECIMAL(16,3) NOT NULL,
    "unit_cost" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "reason" TEXT,

    CONSTRAINT "purchase_return_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "price_lists" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'XAF',
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "price_lists_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "price_list_items" (
    "id" UUID NOT NULL,
    "price_list_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "unit_price" DECIMAL(16,2) NOT NULL,
    "min_quantity" DECIMAL(16,3) NOT NULL DEFAULT 0,

    CONSTRAINT "price_list_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "promotions" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "product_id" UUID,
    "category_id" UUID,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "discount_type" TEXT NOT NULL DEFAULT 'PERCENT',
    "value" DECIMAL(16,2) NOT NULL,
    "customer_type" TEXT,
    "min_quantity" DECIMAL(16,3) NOT NULL DEFAULT 0,
    "starts_at" DATE NOT NULL,
    "ends_at" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "promotions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_quotations" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "sales_rep_id" UUID,
    "number" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "quote_date" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "valid_until" DATE,
    "currency" TEXT NOT NULL DEFAULT 'XAF',
    "exchange_rate" DECIMAL(18,6) NOT NULL DEFAULT 1,
    "subtotal" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "discount_total" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "tax_total" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "total" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "notes" TEXT,
    "terms" TEXT,
    "converted_order_id" UUID,
    "sent_at" TIMESTAMPTZ(6),
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "sales_quotations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_quotation_items" (
    "id" UUID NOT NULL,
    "quotation_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "quantity" DECIMAL(16,3) NOT NULL,
    "unit_price" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "discount_percent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "tax_rate_percent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "line_total" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "notes" TEXT,

    CONSTRAINT "sales_quotation_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_orders" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "quotation_id" UUID,
    "sales_rep_id" UUID,
    "delivery_address_id" UUID,
    "number" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "order_date" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "requested_delivery_at" DATE,
    "payment_mode" TEXT NOT NULL DEFAULT 'CASH',
    "customer_reference" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'XAF',
    "exchange_rate" DECIMAL(18,6) NOT NULL DEFAULT 1,
    "subtotal" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "discount_total" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "tax_total" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "total" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "notes" TEXT,
    "credit_check_status" TEXT NOT NULL DEFAULT 'NOT_REQUIRED',
    "credit_approved_by" UUID,
    "credit_approved_at" TIMESTAMPTZ(6),
    "credit_note" TEXT,
    "confirmed_by" UUID,
    "confirmed_at" TIMESTAMPTZ(6),
    "reserved_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),
    "cancel_reason" TEXT,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "sales_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_order_items" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "quantity" DECIMAL(16,3) NOT NULL,
    "reserved_quantity" DECIMAL(16,3) NOT NULL DEFAULT 0,
    "delivered_quantity" DECIMAL(16,3) NOT NULL DEFAULT 0,
    "invoiced_quantity" DECIMAL(16,3) NOT NULL DEFAULT 0,
    "unit_price" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "discount_percent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "tax_rate_percent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "line_total" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "promotion_code" TEXT,
    "notes" TEXT,

    CONSTRAINT "sales_order_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_order_allocations" (
    "id" UUID NOT NULL,
    "order_item_id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "location_id" UUID,
    "quantity" DECIMAL(16,3) NOT NULL,
    "delivered_quantity" DECIMAL(16,3) NOT NULL DEFAULT 0,
    "unit_cost" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'RESERVED',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_order_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoices" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "sales_order_id" UUID,
    "delivery_id" UUID,
    "sales_rep_id" UUID,
    "number" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "issue_date" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "due_date" DATE NOT NULL,
    "payment_mode" TEXT NOT NULL DEFAULT 'CASH',
    "currency" TEXT NOT NULL DEFAULT 'XAF',
    "exchange_rate" DECIMAL(18,6) NOT NULL DEFAULT 1,
    "subtotal" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "discount_total" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "tax_total" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "total" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "amount_paid" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "credit_applied" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "balance" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "cost_of_goods" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "notes" TEXT,
    "issued_by" UUID,
    "issued_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),
    "cancel_reason" TEXT,
    "journal_entry_id" UUID,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_items" (
    "id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "product_id" UUID,
    "batch_id" UUID,
    "description" TEXT NOT NULL,
    "quantity" DECIMAL(16,3) NOT NULL,
    "unit_price" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "discount_percent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "tax_rate_percent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "line_total" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "unit_cost" DECIMAL(16,2) NOT NULL DEFAULT 0,

    CONSTRAINT "invoice_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "credit_notes" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "invoice_id" UUID,
    "sales_return_id" UUID,
    "number" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "issue_date" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "currency" TEXT NOT NULL DEFAULT 'XAF',
    "total" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "amount_applied" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "reason" TEXT NOT NULL,
    "notes" TEXT,
    "issued_by" UUID,
    "issued_at" TIMESTAMPTZ(6),
    "journal_entry_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "credit_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "credit_note_items" (
    "id" UUID NOT NULL,
    "credit_note_id" UUID NOT NULL,
    "product_id" UUID,
    "description" TEXT NOT NULL,
    "quantity" DECIMAL(16,3) NOT NULL DEFAULT 1,
    "unit_price" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "line_total" DECIMAL(16,2) NOT NULL DEFAULT 0,

    CONSTRAINT "credit_note_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_returns" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "invoice_id" UUID,
    "sales_order_id" UUID,
    "delivery_id" UUID,
    "number" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'REQUESTED',
    "reason" TEXT NOT NULL,
    "notes" TEXT,
    "total_value" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "requested_by" UUID,
    "approved_by" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "rejected_reason" TEXT,
    "received_by" UUID,
    "received_at" TIMESTAMPTZ(6),
    "qc_by" UUID,
    "qc_at" TIMESTAMPTZ(6),
    "qc_notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "sales_returns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_return_items" (
    "id" UUID NOT NULL,
    "return_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "batch_id" UUID,
    "return_batch_id" UUID,
    "quantity" DECIMAL(16,3) NOT NULL,
    "unit_price" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "condition" TEXT NOT NULL DEFAULT 'GOOD',
    "qc_result" TEXT NOT NULL DEFAULT 'PENDING',
    "notes" TEXT,

    CONSTRAINT "sales_return_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_targets" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "sales_rep_id" UUID NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "target_amount" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "target_visits" INTEGER NOT NULL DEFAULT 0,
    "target_new_customers" INTEGER NOT NULL DEFAULT 0,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "sales_targets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_visits" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "sales_rep_id" UUID NOT NULL,
    "customer_id" UUID,
    "prospect_id" UUID,
    "number" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PLANNED',
    "planned_at" TIMESTAMPTZ(6) NOT NULL,
    "visited_at" TIMESTAMPTZ(6),
    "purpose" TEXT NOT NULL DEFAULT 'FOLLOW_UP',
    "outcome" TEXT,
    "notes" TEXT,
    "latitude" DECIMAL(9,6),
    "longitude" DECIMAL(9,6),
    "next_visit_at" DATE,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "customer_visits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prospects" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "sales_rep_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "customer_type" TEXT NOT NULL DEFAULT 'PHARMACY',
    "contact_name" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "address" TEXT,
    "city" TEXT,
    "status" TEXT NOT NULL DEFAULT 'NEW',
    "notes" TEXT,
    "converted_customer_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "prospects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commission_rules" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "sales_rep_id" UUID,
    "name" TEXT NOT NULL,
    "rate_percent" DECIMAL(5,2) NOT NULL,
    "basis" TEXT NOT NULL DEFAULT 'COLLECTED',
    "starts_at" DATE NOT NULL,
    "ends_at" DATE,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "commission_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commissions" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "sales_rep_id" UUID NOT NULL,
    "invoice_id" UUID,
    "payment_id" UUID,
    "period_month" TEXT NOT NULL,
    "base_amount" DECIMAL(16,2) NOT NULL,
    "rate_percent" DECIMAL(5,2) NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "approved_by" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "paid_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "commissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "drivers" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "user_id" UUID,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "license_number" TEXT,
    "license_expires_at" DATE,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "drivers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicles" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "plate_number" TEXT NOT NULL,
    "model" TEXT,
    "capacity_kg" DECIMAL(12,2),
    "refrigerated" BOOLEAN NOT NULL DEFAULT false,
    "insurance_expires_at" DATE,
    "inspection_expires_at" DATE,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "vehicles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "deliveries" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "sales_order_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "delivery_address_id" UUID,
    "driver_id" UUID,
    "vehicle_id" UUID,
    "number" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PREPARING',
    "address_snapshot" TEXT,
    "route_name" TEXT,
    "route_order" INTEGER,
    "planned_at" DATE,
    "notes" TEXT,
    "prepared_by" UUID,
    "prepared_at" TIMESTAMPTZ(6),
    "packed_at" TIMESTAMPTZ(6),
    "packages" INTEGER,
    "shipped_at" TIMESTAMPTZ(6),
    "delivered_at" TIMESTAMPTZ(6),
    "failed_reason" TEXT,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancel_reason" TEXT,
    "qr_token" UUID NOT NULL,
    "pod_recipient_name" TEXT,
    "pod_signature_url" TEXT,
    "pod_photo_url" TEXT,
    "pod_at" TIMESTAMPTZ(6),
    "pod_comment" TEXT,
    "pod_latitude" DECIMAL(9,6),
    "pod_longitude" DECIMAL(9,6),
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "delivery_items" (
    "id" UUID NOT NULL,
    "delivery_id" UUID NOT NULL,
    "sales_order_item_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "location_id" UUID,
    "quantity" DECIMAL(16,3) NOT NULL,
    "picked_quantity" DECIMAL(16,3) NOT NULL DEFAULT 0,
    "delivered_quantity" DECIMAL(16,3) NOT NULL DEFAULT 0,
    "unit_cost" DECIMAL(16,2) NOT NULL DEFAULT 0,

    CONSTRAINT "delivery_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cash_accounts" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "branch_id" UUID,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'XAF',
    "opening_balance" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "account_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "cash_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_accounts" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "bank_name" TEXT NOT NULL,
    "account_number" TEXT NOT NULL,
    "iban" TEXT,
    "swift" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'XAF',
    "opening_balance" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "account_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "bank_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_methods" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "cash_account_id" UUID,
    "bank_account_id" UUID,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "name_ar" TEXT,
    "kind" TEXT NOT NULL,
    "provider_name" TEXT,
    "provider_config" JSONB,
    "requires_reference" BOOLEAN NOT NULL DEFAULT false,
    "fee_percent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "payment_methods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_invoices" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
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
    "journal_entry_id" UUID,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancel_reason" TEXT,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "supplier_invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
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
    "journal_entry_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_allocations" (
    "id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "invoice_id" UUID,
    "supplier_invoice_id" UUID,
    "amount" DECIMAL(16,2) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expense_categories" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "name_ar" TEXT,
    "account_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "expense_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expenses" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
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
    "journal_entry_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "expenses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "treasury_movements" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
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

-- CreateTable
CREATE TABLE "accounts" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "parent_id" UUID,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "name_ar" TEXT,
    "type" TEXT NOT NULL,
    "is_header" BOOLEAN NOT NULL DEFAULT false,
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journals" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "journals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journal_entries" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "journal_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "entry_date" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "description" TEXT NOT NULL,
    "reference_type" TEXT,
    "reference_id" UUID,
    "reference_number" TEXT,
    "total_debit" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "total_credit" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "posted_by" UUID,
    "posted_at" TIMESTAMPTZ(6),
    "reversal_of_id" UUID,
    "reversed_by" UUID,
    "reversed_at" TIMESTAMPTZ(6),
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "journal_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journal_entry_lines" (
    "id" UUID NOT NULL,
    "entry_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "line_order" INTEGER NOT NULL DEFAULT 0,
    "description" TEXT,
    "debit" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "credit" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "party_type" TEXT,
    "party_id" UUID,

    CONSTRAINT "journal_entry_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "regulatory_documents" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "doc_type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "reference" TEXT,
    "entity_type" TEXT NOT NULL,
    "entity_id" UUID,
    "entity_label" TEXT,
    "issued_by" TEXT,
    "issued_at" DATE,
    "expires_at" DATE,
    "status" TEXT NOT NULL DEFAULT 'VALID',
    "file_url" TEXT,
    "notes" TEXT,
    "owner_id" UUID,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "regulatory_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_recalls" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "severity" TEXT NOT NULL DEFAULT 'HIGH',
    "initiated_by" TEXT NOT NULL DEFAULT 'INTERNAL',
    "reason" TEXT NOT NULL,
    "reference" TEXT,
    "actions" TEXT,
    "notes" TEXT,
    "opened_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMPTZ(6),
    "closed_by" UUID,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "product_recalls_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_recall_items" (
    "id" UUID NOT NULL,
    "recall_id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "quantity_in_stock" DECIMAL(16,3) NOT NULL DEFAULT 0,
    "quantity_sold" DECIMAL(16,3) NOT NULL DEFAULT 0,
    "quantity_recovered" DECIMAL(16,3) NOT NULL DEFAULT 0,
    "customers_notified" INTEGER NOT NULL DEFAULT 0,
    "notes" TEXT,

    CONSTRAINT "product_recall_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_workflows" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "threshold_amount" DECIMAL(16,2),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "description" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "approval_workflows_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_steps" (
    "id" UUID NOT NULL,
    "workflow_id" UUID NOT NULL,
    "step_order" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "role_code" TEXT,
    "permission_key" TEXT,
    "min_amount" DECIMAL(16,2),

    CONSTRAINT "approval_steps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_requests" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "workflow_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" UUID NOT NULL,
    "entity_number" TEXT,
    "amount" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "current_step" INTEGER NOT NULL DEFAULT 1,
    "summary" TEXT,
    "requested_by" UUID,
    "requested_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(6),

    CONSTRAINT "approval_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_actions" (
    "id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "step_order" INTEGER NOT NULL,
    "actor_id" UUID NOT NULL,
    "actor_label" TEXT,
    "action" TEXT NOT NULL,
    "comment" TEXT,
    "acted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "approval_actions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "purchase_requests_company_id_status_idx" ON "purchase_requests"("company_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_requests_company_id_number_key" ON "purchase_requests"("company_id", "number");

-- CreateIndex
CREATE INDEX "purchase_request_items_request_id_idx" ON "purchase_request_items"("request_id");

-- CreateIndex
CREATE INDEX "supplier_quotations_company_id_status_idx" ON "supplier_quotations"("company_id", "status");

-- CreateIndex
CREATE INDEX "supplier_quotations_supplier_id_idx" ON "supplier_quotations"("supplier_id");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_quotations_company_id_number_key" ON "supplier_quotations"("company_id", "number");

-- CreateIndex
CREATE INDEX "supplier_quotation_items_quotation_id_idx" ON "supplier_quotation_items"("quotation_id");

-- CreateIndex
CREATE INDEX "purchase_orders_company_id_status_idx" ON "purchase_orders"("company_id", "status");

-- CreateIndex
CREATE INDEX "purchase_orders_supplier_id_idx" ON "purchase_orders"("supplier_id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_orders_company_id_number_key" ON "purchase_orders"("company_id", "number");

-- CreateIndex
CREATE INDEX "purchase_order_items_order_id_idx" ON "purchase_order_items"("order_id");

-- CreateIndex
CREATE INDEX "goods_receipts_company_id_status_idx" ON "goods_receipts"("company_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "goods_receipts_company_id_number_key" ON "goods_receipts"("company_id", "number");

-- CreateIndex
CREATE INDEX "goods_receipt_items_receipt_id_idx" ON "goods_receipt_items"("receipt_id");

-- CreateIndex
CREATE INDEX "import_shipments_company_id_status_idx" ON "import_shipments"("company_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "import_shipments_company_id_number_key" ON "import_shipments"("company_id", "number");

-- CreateIndex
CREATE INDEX "import_shipment_items_shipment_id_idx" ON "import_shipment_items"("shipment_id");

-- CreateIndex
CREATE INDEX "landed_costs_shipment_id_idx" ON "landed_costs"("shipment_id");

-- CreateIndex
CREATE INDEX "import_documents_shipment_id_idx" ON "import_documents"("shipment_id");

-- CreateIndex
CREATE INDEX "purchase_returns_company_id_status_idx" ON "purchase_returns"("company_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_returns_company_id_number_key" ON "purchase_returns"("company_id", "number");

-- CreateIndex
CREATE INDEX "purchase_return_items_return_id_idx" ON "purchase_return_items"("return_id");

-- CreateIndex
CREATE UNIQUE INDEX "price_lists_company_id_code_key" ON "price_lists"("company_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "price_list_items_price_list_id_product_id_min_quantity_key" ON "price_list_items"("price_list_id", "product_id", "min_quantity");

-- CreateIndex
CREATE INDEX "promotions_company_id_starts_at_ends_at_idx" ON "promotions"("company_id", "starts_at", "ends_at");

-- CreateIndex
CREATE UNIQUE INDEX "promotions_company_id_code_key" ON "promotions"("company_id", "code");

-- CreateIndex
CREATE INDEX "sales_quotations_company_id_status_idx" ON "sales_quotations"("company_id", "status");

-- CreateIndex
CREATE INDEX "sales_quotations_customer_id_idx" ON "sales_quotations"("customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_quotations_company_id_number_key" ON "sales_quotations"("company_id", "number");

-- CreateIndex
CREATE INDEX "sales_quotation_items_quotation_id_idx" ON "sales_quotation_items"("quotation_id");

-- CreateIndex
CREATE INDEX "sales_orders_company_id_status_idx" ON "sales_orders"("company_id", "status");

-- CreateIndex
CREATE INDEX "sales_orders_customer_id_idx" ON "sales_orders"("customer_id");

-- CreateIndex
CREATE INDEX "sales_orders_sales_rep_id_idx" ON "sales_orders"("sales_rep_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_orders_company_id_number_key" ON "sales_orders"("company_id", "number");

-- CreateIndex
CREATE INDEX "sales_order_items_order_id_idx" ON "sales_order_items"("order_id");

-- CreateIndex
CREATE INDEX "sales_order_allocations_order_item_id_idx" ON "sales_order_allocations"("order_item_id");

-- CreateIndex
CREATE INDEX "sales_order_allocations_batch_id_idx" ON "sales_order_allocations"("batch_id");

-- CreateIndex
CREATE INDEX "invoices_company_id_status_idx" ON "invoices"("company_id", "status");

-- CreateIndex
CREATE INDEX "invoices_customer_id_status_idx" ON "invoices"("customer_id", "status");

-- CreateIndex
CREATE INDEX "invoices_due_date_idx" ON "invoices"("due_date");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_company_id_number_key" ON "invoices"("company_id", "number");

-- CreateIndex
CREATE INDEX "invoice_items_invoice_id_idx" ON "invoice_items"("invoice_id");

-- CreateIndex
CREATE INDEX "credit_notes_customer_id_status_idx" ON "credit_notes"("customer_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "credit_notes_company_id_number_key" ON "credit_notes"("company_id", "number");

-- CreateIndex
CREATE INDEX "credit_note_items_credit_note_id_idx" ON "credit_note_items"("credit_note_id");

-- CreateIndex
CREATE INDEX "sales_returns_company_id_status_idx" ON "sales_returns"("company_id", "status");

-- CreateIndex
CREATE INDEX "sales_returns_customer_id_idx" ON "sales_returns"("customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_returns_company_id_number_key" ON "sales_returns"("company_id", "number");

-- CreateIndex
CREATE INDEX "sales_return_items_return_id_idx" ON "sales_return_items"("return_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_targets_sales_rep_id_period_start_period_end_key" ON "sales_targets"("sales_rep_id", "period_start", "period_end");

-- CreateIndex
CREATE INDEX "customer_visits_sales_rep_id_planned_at_idx" ON "customer_visits"("sales_rep_id", "planned_at");

-- CreateIndex
CREATE INDEX "customer_visits_customer_id_idx" ON "customer_visits"("customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "customer_visits_company_id_number_key" ON "customer_visits"("company_id", "number");

-- CreateIndex
CREATE INDEX "prospects_sales_rep_id_status_idx" ON "prospects"("sales_rep_id", "status");

-- CreateIndex
CREATE INDEX "commissions_sales_rep_id_period_month_idx" ON "commissions"("sales_rep_id", "period_month");

-- CreateIndex
CREATE UNIQUE INDEX "drivers_user_id_key" ON "drivers"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "vehicles_company_id_plate_number_key" ON "vehicles"("company_id", "plate_number");

-- CreateIndex
CREATE UNIQUE INDEX "deliveries_qr_token_key" ON "deliveries"("qr_token");

-- CreateIndex
CREATE INDEX "deliveries_company_id_status_idx" ON "deliveries"("company_id", "status");

-- CreateIndex
CREATE INDEX "deliveries_driver_id_status_idx" ON "deliveries"("driver_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "deliveries_company_id_number_key" ON "deliveries"("company_id", "number");

-- CreateIndex
CREATE INDEX "delivery_items_delivery_id_idx" ON "delivery_items"("delivery_id");

-- CreateIndex
CREATE UNIQUE INDEX "cash_accounts_company_id_code_key" ON "cash_accounts"("company_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "bank_accounts_company_id_code_key" ON "bank_accounts"("company_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "payment_methods_company_id_code_key" ON "payment_methods"("company_id", "code");

-- CreateIndex
CREATE INDEX "supplier_invoices_supplier_id_status_idx" ON "supplier_invoices"("supplier_id", "status");

-- CreateIndex
CREATE INDEX "supplier_invoices_due_date_idx" ON "supplier_invoices"("due_date");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_invoices_company_id_number_key" ON "supplier_invoices"("company_id", "number");

-- CreateIndex
CREATE INDEX "payments_company_id_direction_paid_at_idx" ON "payments"("company_id", "direction", "paid_at");

-- CreateIndex
CREATE INDEX "payments_customer_id_idx" ON "payments"("customer_id");

-- CreateIndex
CREATE INDEX "payments_supplier_id_idx" ON "payments"("supplier_id");

-- CreateIndex
CREATE UNIQUE INDEX "payments_company_id_number_key" ON "payments"("company_id", "number");

-- CreateIndex
CREATE INDEX "payment_allocations_payment_id_idx" ON "payment_allocations"("payment_id");

-- CreateIndex
CREATE INDEX "payment_allocations_invoice_id_idx" ON "payment_allocations"("invoice_id");

-- CreateIndex
CREATE INDEX "payment_allocations_supplier_invoice_id_idx" ON "payment_allocations"("supplier_invoice_id");

-- CreateIndex
CREATE UNIQUE INDEX "expense_categories_company_id_code_key" ON "expense_categories"("company_id", "code");

-- CreateIndex
CREATE INDEX "expenses_company_id_status_expense_date_idx" ON "expenses"("company_id", "status", "expense_date");

-- CreateIndex
CREATE UNIQUE INDEX "expenses_company_id_number_key" ON "expenses"("company_id", "number");

-- CreateIndex
CREATE INDEX "treasury_movements_cash_account_id_movement_date_idx" ON "treasury_movements"("cash_account_id", "movement_date");

-- CreateIndex
CREATE INDEX "treasury_movements_bank_account_id_movement_date_idx" ON "treasury_movements"("bank_account_id", "movement_date");

-- CreateIndex
CREATE INDEX "treasury_movements_reference_type_reference_id_idx" ON "treasury_movements"("reference_type", "reference_id");

-- CreateIndex
CREATE INDEX "accounts_company_id_type_idx" ON "accounts"("company_id", "type");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_company_id_code_key" ON "accounts"("company_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "journals_company_id_code_key" ON "journals"("company_id", "code");

-- CreateIndex
CREATE INDEX "journal_entries_company_id_entry_date_idx" ON "journal_entries"("company_id", "entry_date");

-- CreateIndex
CREATE INDEX "journal_entries_reference_type_reference_id_idx" ON "journal_entries"("reference_type", "reference_id");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entries_company_id_number_key" ON "journal_entries"("company_id", "number");

-- CreateIndex
CREATE INDEX "journal_entry_lines_entry_id_idx" ON "journal_entry_lines"("entry_id");

-- CreateIndex
CREATE INDEX "journal_entry_lines_account_id_idx" ON "journal_entry_lines"("account_id");

-- CreateIndex
CREATE INDEX "regulatory_documents_company_id_status_expires_at_idx" ON "regulatory_documents"("company_id", "status", "expires_at");

-- CreateIndex
CREATE INDEX "regulatory_documents_entity_type_entity_id_idx" ON "regulatory_documents"("entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "product_recalls_company_id_status_idx" ON "product_recalls"("company_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "product_recalls_company_id_number_key" ON "product_recalls"("company_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "product_recall_items_recall_id_batch_id_key" ON "product_recall_items"("recall_id", "batch_id");

-- CreateIndex
CREATE INDEX "approval_workflows_company_id_entity_type_is_active_idx" ON "approval_workflows"("company_id", "entity_type", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "approval_workflows_company_id_code_key" ON "approval_workflows"("company_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "approval_steps_workflow_id_step_order_key" ON "approval_steps"("workflow_id", "step_order");

-- CreateIndex
CREATE INDEX "approval_requests_company_id_status_idx" ON "approval_requests"("company_id", "status");

-- CreateIndex
CREATE INDEX "approval_requests_entity_type_entity_id_idx" ON "approval_requests"("entity_type", "entity_id");

-- CreateIndex
CREATE UNIQUE INDEX "approval_requests_company_id_number_key" ON "approval_requests"("company_id", "number");

-- CreateIndex
CREATE INDEX "approval_actions_request_id_idx" ON "approval_actions"("request_id");

-- AddForeignKey
ALTER TABLE "customers" ADD CONSTRAINT "customers_price_list_id_fkey" FOREIGN KEY ("price_list_id") REFERENCES "price_lists"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_requests" ADD CONSTRAINT "purchase_requests_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_requests" ADD CONSTRAINT "purchase_requests_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_request_items" ADD CONSTRAINT "purchase_request_items_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "purchase_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_request_items" ADD CONSTRAINT "purchase_request_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_quotations" ADD CONSTRAINT "supplier_quotations_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_quotations" ADD CONSTRAINT "supplier_quotations_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_quotations" ADD CONSTRAINT "supplier_quotations_purchase_request_id_fkey" FOREIGN KEY ("purchase_request_id") REFERENCES "purchase_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_quotation_items" ADD CONSTRAINT "supplier_quotation_items_quotation_id_fkey" FOREIGN KEY ("quotation_id") REFERENCES "supplier_quotations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_quotation_items" ADD CONSTRAINT "supplier_quotation_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_purchase_request_id_fkey" FOREIGN KEY ("purchase_request_id") REFERENCES "purchase_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_supplier_quotation_id_fkey" FOREIGN KEY ("supplier_quotation_id") REFERENCES "supplier_quotations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "purchase_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "purchase_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_import_shipment_id_fkey" FOREIGN KEY ("import_shipment_id") REFERENCES "import_shipments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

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
ALTER TABLE "import_shipments" ADD CONSTRAINT "import_shipments_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_shipments" ADD CONSTRAINT "import_shipments_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_shipments" ADD CONSTRAINT "import_shipments_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "purchase_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_shipment_items" ADD CONSTRAINT "import_shipment_items_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "import_shipments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_shipment_items" ADD CONSTRAINT "import_shipment_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_shipment_items" ADD CONSTRAINT "import_shipment_items_purchase_order_item_id_fkey" FOREIGN KEY ("purchase_order_item_id") REFERENCES "purchase_order_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "landed_costs" ADD CONSTRAINT "landed_costs_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "import_shipments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_documents" ADD CONSTRAINT "import_documents_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "import_shipments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_returns_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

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
ALTER TABLE "price_lists" ADD CONSTRAINT "price_lists_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_list_items" ADD CONSTRAINT "price_list_items_price_list_id_fkey" FOREIGN KEY ("price_list_id") REFERENCES "price_lists"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_list_items" ADD CONSTRAINT "price_list_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "product_categories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_quotations" ADD CONSTRAINT "sales_quotations_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_quotations" ADD CONSTRAINT "sales_quotations_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_quotations" ADD CONSTRAINT "sales_quotations_sales_rep_id_fkey" FOREIGN KEY ("sales_rep_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_quotation_items" ADD CONSTRAINT "sales_quotation_items_quotation_id_fkey" FOREIGN KEY ("quotation_id") REFERENCES "sales_quotations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_quotation_items" ADD CONSTRAINT "sales_quotation_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_quotation_id_fkey" FOREIGN KEY ("quotation_id") REFERENCES "sales_quotations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_sales_rep_id_fkey" FOREIGN KEY ("sales_rep_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_delivery_address_id_fkey" FOREIGN KEY ("delivery_address_id") REFERENCES "customer_addresses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order_items" ADD CONSTRAINT "sales_order_items_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "sales_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order_items" ADD CONSTRAINT "sales_order_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order_allocations" ADD CONSTRAINT "sales_order_allocations_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "sales_order_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order_allocations" ADD CONSTRAINT "sales_order_allocations_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "inventory_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order_allocations" ADD CONSTRAINT "sales_order_allocations_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "warehouse_locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_sales_order_id_fkey" FOREIGN KEY ("sales_order_id") REFERENCES "sales_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_delivery_id_fkey" FOREIGN KEY ("delivery_id") REFERENCES "deliveries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "inventory_batches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_sales_return_id_fkey" FOREIGN KEY ("sales_return_id") REFERENCES "sales_returns"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_note_items" ADD CONSTRAINT "credit_note_items_credit_note_id_fkey" FOREIGN KEY ("credit_note_id") REFERENCES "credit_notes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_note_items" ADD CONSTRAINT "credit_note_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_returns_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_returns_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_returns_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_returns_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_returns_sales_order_id_fkey" FOREIGN KEY ("sales_order_id") REFERENCES "sales_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_returns_delivery_id_fkey" FOREIGN KEY ("delivery_id") REFERENCES "deliveries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_return_items" ADD CONSTRAINT "sales_return_items_return_id_fkey" FOREIGN KEY ("return_id") REFERENCES "sales_returns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_return_items" ADD CONSTRAINT "sales_return_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_return_items" ADD CONSTRAINT "sales_return_items_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "inventory_batches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_return_items" ADD CONSTRAINT "sales_return_items_return_batch_id_fkey" FOREIGN KEY ("return_batch_id") REFERENCES "inventory_batches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_targets" ADD CONSTRAINT "sales_targets_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_targets" ADD CONSTRAINT "sales_targets_sales_rep_id_fkey" FOREIGN KEY ("sales_rep_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_visits" ADD CONSTRAINT "customer_visits_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_visits" ADD CONSTRAINT "customer_visits_sales_rep_id_fkey" FOREIGN KEY ("sales_rep_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_visits" ADD CONSTRAINT "customer_visits_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_visits" ADD CONSTRAINT "customer_visits_prospect_id_fkey" FOREIGN KEY ("prospect_id") REFERENCES "prospects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prospects" ADD CONSTRAINT "prospects_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prospects" ADD CONSTRAINT "prospects_sales_rep_id_fkey" FOREIGN KEY ("sales_rep_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commission_rules" ADD CONSTRAINT "commission_rules_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commission_rules" ADD CONSTRAINT "commission_rules_sales_rep_id_fkey" FOREIGN KEY ("sales_rep_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commissions" ADD CONSTRAINT "commissions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commissions" ADD CONSTRAINT "commissions_sales_rep_id_fkey" FOREIGN KEY ("sales_rep_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commissions" ADD CONSTRAINT "commissions_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commissions" ADD CONSTRAINT "commissions_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "drivers" ADD CONSTRAINT "drivers_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "drivers" ADD CONSTRAINT "drivers_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_sales_order_id_fkey" FOREIGN KEY ("sales_order_id") REFERENCES "sales_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_delivery_address_id_fkey" FOREIGN KEY ("delivery_address_id") REFERENCES "customer_addresses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_driver_id_fkey" FOREIGN KEY ("driver_id") REFERENCES "drivers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_items" ADD CONSTRAINT "delivery_items_delivery_id_fkey" FOREIGN KEY ("delivery_id") REFERENCES "deliveries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_items" ADD CONSTRAINT "delivery_items_sales_order_item_id_fkey" FOREIGN KEY ("sales_order_item_id") REFERENCES "sales_order_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_items" ADD CONSTRAINT "delivery_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_items" ADD CONSTRAINT "delivery_items_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "inventory_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_items" ADD CONSTRAINT "delivery_items_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "warehouse_locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_accounts" ADD CONSTRAINT "cash_accounts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_methods" ADD CONSTRAINT "payment_methods_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_methods" ADD CONSTRAINT "payment_methods_cash_account_id_fkey" FOREIGN KEY ("cash_account_id") REFERENCES "cash_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_methods" ADD CONSTRAINT "payment_methods_bank_account_id_fkey" FOREIGN KEY ("bank_account_id") REFERENCES "bank_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "purchase_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_goods_receipt_id_fkey" FOREIGN KEY ("goods_receipt_id") REFERENCES "goods_receipts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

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
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_supplier_invoice_id_fkey" FOREIGN KEY ("supplier_invoice_id") REFERENCES "supplier_invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_categories" ADD CONSTRAINT "expense_categories_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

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
ALTER TABLE "treasury_movements" ADD CONSTRAINT "treasury_movements_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treasury_movements" ADD CONSTRAINT "treasury_movements_cash_account_id_fkey" FOREIGN KEY ("cash_account_id") REFERENCES "cash_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treasury_movements" ADD CONSTRAINT "treasury_movements_bank_account_id_fkey" FOREIGN KEY ("bank_account_id") REFERENCES "bank_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journals" ADD CONSTRAINT "journals_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_journal_id_fkey" FOREIGN KEY ("journal_id") REFERENCES "journals"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_entry_lines" ADD CONSTRAINT "journal_entry_lines_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "journal_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_entry_lines" ADD CONSTRAINT "journal_entry_lines_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "regulatory_documents" ADD CONSTRAINT "regulatory_documents_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_recalls" ADD CONSTRAINT "product_recalls_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_recalls" ADD CONSTRAINT "product_recalls_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_recall_items" ADD CONSTRAINT "product_recall_items_recall_id_fkey" FOREIGN KEY ("recall_id") REFERENCES "product_recalls"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_recall_items" ADD CONSTRAINT "product_recall_items_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "inventory_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_workflows" ADD CONSTRAINT "approval_workflows_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_steps" ADD CONSTRAINT "approval_steps_workflow_id_fkey" FOREIGN KEY ("workflow_id") REFERENCES "approval_workflows"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_workflow_id_fkey" FOREIGN KEY ("workflow_id") REFERENCES "approval_workflows"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_actions" ADD CONSTRAINT "approval_actions_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "approval_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Garde-fous des phases 4 à 8 (ajoutés à la main).
-- ---------------------------------------------------------------------------

-- Approvisionnement
ALTER TABLE "purchase_requests" ADD CONSTRAINT "purchase_requests_status_check" CHECK (status IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'QUOTED', 'ORDERED', 'CANCELLED'));
ALTER TABLE "purchase_requests" ADD CONSTRAINT "purchase_requests_priority_check" CHECK (priority IN ('LOW', 'NORMAL', 'HIGH', 'URGENT'));
ALTER TABLE "purchase_requests" ADD CONSTRAINT "purchase_requests_approval_signed" CHECK (status <> 'APPROVED' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL));
ALTER TABLE "purchase_request_items" ADD CONSTRAINT "purchase_request_items_quantity_positive" CHECK (quantity > 0);

ALTER TABLE "supplier_quotations" ADD CONSTRAINT "supplier_quotations_status_check" CHECK (status IN ('DRAFT', 'SENT', 'RECEIVED', 'SELECTED', 'REJECTED', 'EXPIRED', 'CANCELLED'));
ALTER TABLE "supplier_quotations" ADD CONSTRAINT "supplier_quotations_currency_check" CHECK (currency IN ('XAF', 'USD', 'EUR', 'CNY'));
ALTER TABLE "supplier_quotations" ADD CONSTRAINT "supplier_quotations_rate_positive" CHECK (exchange_rate > 0);
ALTER TABLE "supplier_quotation_items" ADD CONSTRAINT "supplier_quotation_items_quantity_positive" CHECK (quantity > 0 AND unit_price >= 0);

ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_status_check" CHECK (status IN ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED', 'CANCELLED'));
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_currency_check" CHECK (currency IN ('XAF', 'USD', 'EUR', 'CNY'));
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

ALTER TABLE "import_shipments" ADD CONSTRAINT "import_shipments_status_check" CHECK (status IN ('DRAFT', 'ORDERED', 'SHIPPED', 'AT_PORT', 'CUSTOMS', 'CLEARED', 'RECEIVED', 'CLOSED', 'CANCELLED'));
ALTER TABLE "import_shipments" ADD CONSTRAINT "import_shipments_mode_check" CHECK (transport_mode IN ('SEA', 'AIR', 'ROAD'));
ALTER TABLE "import_shipments" ADD CONSTRAINT "import_shipments_method_check" CHECK (allocation_method IN ('VALUE', 'QUANTITY', 'WEIGHT'));
ALTER TABLE "import_shipments" ADD CONSTRAINT "import_shipments_currency_check" CHECK (currency IN ('XAF', 'USD', 'EUR', 'CNY'));
ALTER TABLE "import_shipments" ADD CONSTRAINT "import_shipments_costs_not_negative" CHECK (freight_cost >= 0 AND insurance_cost >= 0 AND customs_duty >= 0 AND clearance_cost >= 0 AND transport_cost >= 0 AND other_costs >= 0);
ALTER TABLE "import_shipment_items" ADD CONSTRAINT "import_shipment_items_quantity_positive" CHECK (quantity > 0 AND unit_price >= 0 AND allocated_cost >= 0);
ALTER TABLE "landed_costs" ADD CONSTRAINT "landed_costs_type_check" CHECK (cost_type IN ('FREIGHT', 'INSURANCE', 'CUSTOMS', 'CLEARANCE', 'TRANSPORT', 'OTHER'));
ALTER TABLE "landed_costs" ADD CONSTRAINT "landed_costs_amount_not_negative" CHECK (amount >= 0 AND amount_original >= 0);
ALTER TABLE "import_documents" ADD CONSTRAINT "import_documents_type_check" CHECK (type IN ('PROFORMA', 'COMMERCIAL_INVOICE', 'PACKING_LIST', 'BILL_OF_LADING', 'CERTIFICATE', 'CUSTOMS', 'OTHER'));

ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_returns_status_check" CHECK (status IN ('REQUESTED', 'APPROVED', 'REJECTED', 'RECEIVED', 'CLOSED', 'CANCELLED'));
ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_returns_reason_required" CHECK (length(trim(reason)) >= 3);
ALTER TABLE "purchase_return_items" ADD CONSTRAINT "purchase_return_items_quantity_positive" CHECK (quantity > 0);

-- Ventes
ALTER TABLE "price_lists" ADD CONSTRAINT "price_lists_status_check" CHECK (status IN ('ACTIVE', 'INACTIVE'));
ALTER TABLE "price_list_items" ADD CONSTRAINT "price_list_items_price_not_negative" CHECK (unit_price >= 0 AND min_quantity >= 0);
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_type_check" CHECK (discount_type IN ('PERCENT', 'AMOUNT'));
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_value_range" CHECK (value >= 0 AND (discount_type <> 'PERCENT' OR value <= 100));
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_dates_order" CHECK (starts_at <= ends_at);
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_status_check" CHECK (status IN ('ACTIVE', 'INACTIVE'));

ALTER TABLE "sales_quotations" ADD CONSTRAINT "sales_quotations_status_check" CHECK (status IN ('DRAFT', 'SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'CONVERTED', 'CANCELLED'));
ALTER TABLE "sales_quotations" ADD CONSTRAINT "sales_quotations_amounts_not_negative" CHECK (subtotal >= 0 AND discount_total >= 0 AND tax_total >= 0 AND total >= 0);
ALTER TABLE "sales_quotation_items" ADD CONSTRAINT "sales_quotation_items_quantity_positive" CHECK (quantity > 0 AND unit_price >= 0 AND discount_percent BETWEEN 0 AND 100);

ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_status_check" CHECK (status IN ('DRAFT', 'PENDING_CREDIT', 'CONFIRMED', 'RESERVED', 'PICKING', 'PARTIALLY_DELIVERED', 'DELIVERED', 'INVOICED', 'CLOSED', 'CANCELLED'));
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_payment_mode_check" CHECK (payment_mode IN ('CASH', 'CREDIT'));
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_credit_check_status" CHECK (credit_check_status IN ('NOT_REQUIRED', 'PENDING', 'APPROVED', 'REJECTED'));
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_amounts_not_negative" CHECK (subtotal >= 0 AND discount_total >= 0 AND tax_total >= 0 AND total >= 0);
-- Une commande à crédit ne se confirme pas sans contrôle de crédit passé ou non requis.
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_credit_before_confirm" CHECK (
  status IN ('DRAFT', 'PENDING_CREDIT', 'CANCELLED') OR payment_mode = 'CASH' OR credit_check_status IN ('APPROVED', 'NOT_REQUIRED')
);
ALTER TABLE "sales_order_items" ADD CONSTRAINT "sales_order_items_quantity_positive" CHECK (quantity > 0 AND unit_price >= 0);
ALTER TABLE "sales_order_items" ADD CONSTRAINT "sales_order_items_progress" CHECK (reserved_quantity >= 0 AND delivered_quantity >= 0 AND invoiced_quantity >= 0 AND delivered_quantity <= quantity);
ALTER TABLE "sales_order_allocations" ADD CONSTRAINT "sales_order_allocations_quantity_positive" CHECK (quantity > 0 AND delivered_quantity >= 0 AND delivered_quantity <= quantity);
ALTER TABLE "sales_order_allocations" ADD CONSTRAINT "sales_order_allocations_status_check" CHECK (status IN ('RESERVED', 'DELIVERED', 'RELEASED'));

ALTER TABLE "invoices" ADD CONSTRAINT "invoices_status_check" CHECK (status IN ('DRAFT', 'ISSUED', 'PARTIALLY_PAID', 'PAID', 'OVERDUE', 'CANCELLED'));
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_payment_mode_check" CHECK (payment_mode IN ('CASH', 'CREDIT'));
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_amounts_not_negative" CHECK (subtotal >= 0 AND discount_total >= 0 AND tax_total >= 0 AND total >= 0 AND amount_paid >= 0 AND credit_applied >= 0);
-- Un paiement ne dépasse jamais ce qui est dû (§36) ; le solde est déduit.
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_paid_within_total" CHECK (amount_paid + credit_applied <= total);
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_balance_consistent" CHECK (balance = total - amount_paid - credit_applied);
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_due_after_issue" CHECK (due_date >= issue_date);
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_issued_signed" CHECK (status IN ('DRAFT', 'CANCELLED') OR (issued_by IS NOT NULL AND issued_at IS NOT NULL));
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_quantity_positive" CHECK (quantity > 0 AND unit_price >= 0);

-- Une facture émise ne change plus ses montants ni ses lignes ; seuls les champs de règlement bougent.
CREATE OR REPLACE FUNCTION invoices_issued_are_immutable() RETURNS trigger AS $$
BEGIN
  IF OLD.status IN ('ISSUED', 'PARTIALLY_PAID', 'PAID', 'OVERDUE') THEN
    IF NEW.total <> OLD.total OR NEW.subtotal <> OLD.subtotal OR NEW.tax_total <> OLD.tax_total OR NEW.discount_total <> OLD.discount_total
       OR NEW.customer_id <> OLD.customer_id OR NEW.issue_date <> OLD.issue_date OR NEW.number <> OLD.number THEN
      RAISE EXCEPTION 'invoice % is issued and cannot be changed', OLD.number USING ERRCODE = 'restrict_violation', CONSTRAINT = 'invoices_issued_immutable';
    END IF;
  END IF;
  IF OLD.status = 'CANCELLED' AND NEW.status <> 'CANCELLED' THEN
    RAISE EXCEPTION 'invoice % is cancelled', OLD.number USING ERRCODE = 'restrict_violation', CONSTRAINT = 'invoices_issued_immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER invoices_immutable BEFORE UPDATE ON "invoices" FOR EACH ROW EXECUTE FUNCTION invoices_issued_are_immutable();

CREATE OR REPLACE FUNCTION invoice_items_frozen_once_issued() RETURNS trigger AS $$
DECLARE st text;
BEGIN
  SELECT status INTO st FROM invoices WHERE id = COALESCE(NEW.invoice_id, OLD.invoice_id);
  IF st IS NOT NULL AND st <> 'DRAFT' THEN
    RAISE EXCEPTION 'invoice lines are frozen once issued' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'invoices_issued_immutable';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER invoice_items_frozen BEFORE INSERT OR UPDATE OR DELETE ON "invoice_items" FOR EACH ROW EXECUTE FUNCTION invoice_items_frozen_once_issued();

ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_status_check" CHECK (status IN ('DRAFT', 'ISSUED', 'APPLIED', 'CANCELLED'));
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_amounts" CHECK (total >= 0 AND amount_applied >= 0 AND amount_applied <= total);
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_reason_required" CHECK (length(trim(reason)) >= 3);
ALTER TABLE "credit_note_items" ADD CONSTRAINT "credit_note_items_amounts" CHECK (quantity > 0 AND unit_price >= 0);

ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_returns_status_check" CHECK (status IN ('REQUESTED', 'APPROVED', 'REJECTED', 'RECEIVED', 'QUARANTINE', 'QUALITY_CONTROL', 'RELEASED', 'BLOCKED', 'CLOSED', 'CANCELLED'));
ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_returns_reason_required" CHECK (length(trim(reason)) >= 3);
ALTER TABLE "sales_return_items" ADD CONSTRAINT "sales_return_items_quantity_positive" CHECK (quantity > 0);
ALTER TABLE "sales_return_items" ADD CONSTRAINT "sales_return_items_condition_check" CHECK (condition IN ('GOOD', 'DAMAGED', 'EXPIRED'));
ALTER TABLE "sales_return_items" ADD CONSTRAINT "sales_return_items_qc_check" CHECK (qc_result IN ('PENDING', 'RELEASED', 'BLOCKED'));

ALTER TABLE "sales_targets" ADD CONSTRAINT "sales_targets_period_order" CHECK (period_start <= period_end);
ALTER TABLE "sales_targets" ADD CONSTRAINT "sales_targets_not_negative" CHECK (target_amount >= 0 AND target_visits >= 0);
ALTER TABLE "customer_visits" ADD CONSTRAINT "customer_visits_status_check" CHECK (status IN ('PLANNED', 'DONE', 'CANCELLED'));
ALTER TABLE "customer_visits" ADD CONSTRAINT "customer_visits_purpose_check" CHECK (purpose IN ('PROSPECTING', 'ORDER', 'COLLECTION', 'FOLLOW_UP', 'COMPLAINT', 'OTHER'));
ALTER TABLE "customer_visits" ADD CONSTRAINT "customer_visits_has_target" CHECK (customer_id IS NOT NULL OR prospect_id IS NOT NULL);
ALTER TABLE "prospects" ADD CONSTRAINT "prospects_status_check" CHECK (status IN ('NEW', 'CONTACTED', 'QUALIFIED', 'CONVERTED', 'LOST'));
ALTER TABLE "commission_rules" ADD CONSTRAINT "commission_rules_rate_range" CHECK (rate_percent BETWEEN 0 AND 100);
ALTER TABLE "commission_rules" ADD CONSTRAINT "commission_rules_basis_check" CHECK (basis IN ('INVOICED', 'COLLECTED'));
ALTER TABLE "commissions" ADD CONSTRAINT "commissions_status_check" CHECK (status IN ('PENDING', 'APPROVED', 'PAID', 'CANCELLED'));
ALTER TABLE "commissions" ADD CONSTRAINT "commissions_amounts" CHECK (base_amount >= 0 AND amount >= 0);

-- Logistique
ALTER TABLE "drivers" ADD CONSTRAINT "drivers_status_check" CHECK (status IN ('ACTIVE', 'INACTIVE'));
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_status_check" CHECK (status IN ('ACTIVE', 'INACTIVE', 'MAINTENANCE'));
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_status_check" CHECK (status IN ('PREPARING', 'READY', 'SHIPPED', 'IN_TRANSIT', 'DELIVERED', 'PARTIALLY_DELIVERED', 'FAILED', 'RETURNED', 'CANCELLED'));
-- Une livraison marquée livrée porte sa preuve : nom du réceptionnaire et horodatage (§21).
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_pod_required" CHECK (status NOT IN ('DELIVERED', 'PARTIALLY_DELIVERED') OR (pod_recipient_name IS NOT NULL AND pod_at IS NOT NULL));
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_failure_reasoned" CHECK (status <> 'FAILED' OR failed_reason IS NOT NULL);
ALTER TABLE "delivery_items" ADD CONSTRAINT "delivery_items_quantities" CHECK (quantity > 0 AND picked_quantity >= 0 AND delivered_quantity >= 0 AND delivered_quantity <= quantity);

-- Finance
ALTER TABLE "cash_accounts" ADD CONSTRAINT "cash_accounts_currency_check" CHECK (currency IN ('XAF', 'USD', 'EUR', 'CNY'));
ALTER TABLE "cash_accounts" ADD CONSTRAINT "cash_accounts_status_check" CHECK (status IN ('ACTIVE', 'INACTIVE'));
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_currency_check" CHECK (currency IN ('XAF', 'USD', 'EUR', 'CNY'));
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_status_check" CHECK (status IN ('ACTIVE', 'INACTIVE'));
ALTER TABLE "payment_methods" ADD CONSTRAINT "payment_methods_kind_check" CHECK (kind IN ('CASH', 'BANK_TRANSFER', 'CHEQUE', 'MOBILE_MONEY', 'CARD', 'OTHER'));
ALTER TABLE "payment_methods" ADD CONSTRAINT "payment_methods_status_check" CHECK (status IN ('ACTIVE', 'INACTIVE'));
ALTER TABLE "payment_methods" ADD CONSTRAINT "payment_methods_fee_range" CHECK (fee_percent BETWEEN 0 AND 100);

ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_status_check" CHECK (status IN ('DRAFT', 'ISSUED', 'PARTIALLY_PAID', 'PAID', 'OVERDUE', 'CANCELLED'));
ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_amounts" CHECK (total >= 0 AND amount_paid >= 0 AND amount_paid <= total);
ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_balance_consistent" CHECK (balance = total - amount_paid);
ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_due_after_issue" CHECK (due_date >= issue_date);

ALTER TABLE "payments" ADD CONSTRAINT "payments_direction_check" CHECK (direction IN ('IN', 'OUT'));
ALTER TABLE "payments" ADD CONSTRAINT "payments_party_type_check" CHECK (party_type IN ('CUSTOMER', 'SUPPLIER', 'OTHER'));
ALTER TABLE "payments" ADD CONSTRAINT "payments_status_check" CHECK (status IN ('DRAFT', 'PENDING_APPROVAL', 'CONFIRMED', 'CANCELLED'));
ALTER TABLE "payments" ADD CONSTRAINT "payments_currency_check" CHECK (currency IN ('XAF', 'USD', 'EUR', 'CNY'));
ALTER TABLE "payments" ADD CONSTRAINT "payments_amount_positive" CHECK (amount > 0 AND amount_base > 0 AND exchange_rate > 0);
ALTER TABLE "payments" ADD CONSTRAINT "payments_unallocated_range" CHECK (unallocated_amount >= 0 AND unallocated_amount <= amount);
-- Un paiement va soit en caisse soit en banque, jamais les deux, jamais nulle part une fois confirmé.
ALTER TABLE "payments" ADD CONSTRAINT "payments_one_treasury_account" CHECK (NOT (cash_account_id IS NOT NULL AND bank_account_id IS NOT NULL));
ALTER TABLE "payments" ADD CONSTRAINT "payments_party_consistent" CHECK (
  (party_type = 'CUSTOMER' AND customer_id IS NOT NULL) OR (party_type = 'SUPPLIER' AND supplier_id IS NOT NULL) OR party_type = 'OTHER'
);
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_amount_positive" CHECK (amount > 0);
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_one_target" CHECK ((invoice_id IS NOT NULL)::int + (supplier_invoice_id IS NOT NULL)::int = 1);

-- Un paiement confirmé ne change plus de montant ; une annulation garde l'historique (§36).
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
ALTER TABLE "treasury_movements" ADD CONSTRAINT "treasury_movements_type_check" CHECK (movement_type IN ('PAYMENT', 'EXPENSE', 'TRANSFER', 'DEPOSIT', 'WITHDRAWAL', 'OPENING', 'ADJUSTMENT'));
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

-- Comptabilité : partie double, écriture comptabilisée immuable.
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_type_check" CHECK (type IN ('ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE'));
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_status_check" CHECK (status IN ('ACTIVE', 'INACTIVE'));
ALTER TABLE "journals" ADD CONSTRAINT "journals_type_check" CHECK (type IN ('SALES', 'PURCHASES', 'CASH', 'BANK', 'INVENTORY', 'GENERAL'));
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_status_check" CHECK (status IN ('DRAFT', 'POSTED', 'REVERSED'));
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_posted_signed" CHECK (status = 'DRAFT' OR (posted_by IS NOT NULL AND posted_at IS NOT NULL));
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_posted_balanced" CHECK (status = 'DRAFT' OR (total_debit = total_credit AND total_debit > 0));
ALTER TABLE "journal_entry_lines" ADD CONSTRAINT "journal_entry_lines_one_side" CHECK (debit >= 0 AND credit >= 0 AND (debit = 0 OR credit = 0) AND (debit > 0 OR credit > 0));

CREATE OR REPLACE FUNCTION journal_entries_posted_are_immutable() RETURNS trigger AS $$
BEGIN
  IF OLD.status = 'POSTED' AND NOT (NEW.status = 'REVERSED' AND NEW.total_debit = OLD.total_debit AND NEW.total_credit = OLD.total_credit AND NEW.entry_date = OLD.entry_date) THEN
    RAISE EXCEPTION 'journal entry % is posted', OLD.number USING ERRCODE = 'restrict_violation', CONSTRAINT = 'journal_entries_posted_immutable';
  END IF;
  IF OLD.status = 'REVERSED' THEN
    RAISE EXCEPTION 'journal entry % is reversed', OLD.number USING ERRCODE = 'restrict_violation', CONSTRAINT = 'journal_entries_posted_immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER journal_entries_immutable BEFORE UPDATE ON "journal_entries" FOR EACH ROW EXECUTE FUNCTION journal_entries_posted_are_immutable();
CREATE OR REPLACE FUNCTION journal_entries_never_deleted() RETURNS trigger AS $$
BEGIN
  IF OLD.status <> 'DRAFT' THEN
    RAISE EXCEPTION 'journal entry % cannot be deleted', OLD.number USING ERRCODE = 'restrict_violation', CONSTRAINT = 'journal_entries_posted_immutable';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER journal_entries_no_delete BEFORE DELETE ON "journal_entries" FOR EACH ROW EXECUTE FUNCTION journal_entries_never_deleted();
CREATE OR REPLACE FUNCTION journal_entry_lines_frozen_once_posted() RETURNS trigger AS $$
DECLARE st text;
BEGIN
  SELECT status INTO st FROM journal_entries WHERE id = COALESCE(NEW.entry_id, OLD.entry_id);
  IF st IS NOT NULL AND st <> 'DRAFT' THEN
    RAISE EXCEPTION 'journal entry lines are frozen once posted' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'journal_entries_posted_immutable';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER journal_entry_lines_frozen BEFORE INSERT OR UPDATE OR DELETE ON "journal_entry_lines" FOR EACH ROW EXECUTE FUNCTION journal_entry_lines_frozen_once_posted();

-- Réglementation et approbations
ALTER TABLE "regulatory_documents" ADD CONSTRAINT "regulatory_documents_type_check" CHECK (doc_type IN ('AUTHORIZATION', 'PRODUCT_REGISTRATION', 'LICENSE', 'CERTIFICATE', 'MANUFACTURER_DOC', 'QUALITY_CERT', 'IMPORT_DOC', 'OTHER'));
ALTER TABLE "regulatory_documents" ADD CONSTRAINT "regulatory_documents_entity_check" CHECK (entity_type IN ('COMPANY', 'PRODUCT', 'SUPPLIER', 'MANUFACTURER', 'CUSTOMER', 'IMPORT', 'BATCH'));
ALTER TABLE "regulatory_documents" ADD CONSTRAINT "regulatory_documents_status_check" CHECK (status IN ('VALID', 'EXPIRING', 'EXPIRED', 'PENDING', 'SUSPENDED', 'REVOKED'));
ALTER TABLE "regulatory_documents" ADD CONSTRAINT "regulatory_documents_dates_order" CHECK (issued_at IS NULL OR expires_at IS NULL OR issued_at <= expires_at);
ALTER TABLE "product_recalls" ADD CONSTRAINT "product_recalls_status_check" CHECK (status IN ('OPEN', 'IN_PROGRESS', 'CLOSED'));
ALTER TABLE "product_recalls" ADD CONSTRAINT "product_recalls_severity_check" CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL'));
ALTER TABLE "product_recalls" ADD CONSTRAINT "product_recalls_initiator_check" CHECK (initiated_by IN ('AUTHORITY', 'MANUFACTURER', 'INTERNAL'));
ALTER TABLE "product_recalls" ADD CONSTRAINT "product_recalls_reason_required" CHECK (length(trim(reason)) >= 3);
ALTER TABLE "product_recall_items" ADD CONSTRAINT "product_recall_items_quantities" CHECK (quantity_in_stock >= 0 AND quantity_sold >= 0 AND quantity_recovered >= 0);

ALTER TABLE "approval_workflows" ADD CONSTRAINT "approval_workflows_entity_check" CHECK (entity_type IN ('PURCHASE_REQUEST', 'PURCHASE_ORDER', 'SALES_ORDER_CREDIT', 'STOCK_ADJUSTMENT', 'PAYMENT', 'EXPENSE', 'SUPPLIER_QUOTATION', 'SALES_RETURN', 'PURCHASE_RETURN'));
ALTER TABLE "approval_steps" ADD CONSTRAINT "approval_steps_has_approver" CHECK (role_code IS NOT NULL OR permission_key IS NOT NULL);
ALTER TABLE "approval_steps" ADD CONSTRAINT "approval_steps_order_positive" CHECK (step_order >= 1);
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_status_check" CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'));
ALTER TABLE "approval_actions" ADD CONSTRAINT "approval_actions_action_check" CHECK (action IN ('APPROVED', 'REJECTED', 'CANCELLED'));
CREATE OR REPLACE FUNCTION approval_actions_are_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'approval_actions is append-only' USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER approval_actions_append_only BEFORE UPDATE OR DELETE ON "approval_actions" FOR EACH ROW EXECUTE FUNCTION approval_actions_are_append_only();
