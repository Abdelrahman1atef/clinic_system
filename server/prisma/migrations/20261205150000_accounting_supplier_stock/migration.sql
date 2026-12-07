CREATE TABLE "accounting_suppliers" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "book_id" UUID NOT NULL,
  "code" VARCHAR(64) NOT NULL CHECK (btrim("code") <> ''),
  "name" VARCHAR(255) NOT NULL CHECK (btrim("name") <> ''),
  "tax_reference" VARCHAR(100),
  "active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "accounting_suppliers_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "accounting_suppliers_book_fkey" FOREIGN KEY ("organization_id", "book_id") REFERENCES "accounting_books"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "accounting_suppliers_org_book_id_key" ON "accounting_suppliers"("organization_id", "book_id", "id");
CREATE UNIQUE INDEX "accounting_suppliers_org_book_code_key" ON "accounting_suppliers"("organization_id", "book_id", "code");

CREATE TABLE "accounting_stock_items" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "book_id" UUID NOT NULL,
  "sku" VARCHAR(100) NOT NULL CHECK (btrim("sku") <> ''),
  "name" VARCHAR(255) NOT NULL CHECK (btrim("name") <> ''),
  "unit" VARCHAR(32) NOT NULL CHECK (btrim("unit") <> ''),
  "active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "accounting_stock_items_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "accounting_stock_items_book_fkey" FOREIGN KEY ("organization_id", "book_id") REFERENCES "accounting_books"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "accounting_stock_items_org_book_id_key" ON "accounting_stock_items"("organization_id", "book_id", "id");
CREATE UNIQUE INDEX "accounting_stock_items_org_book_sku_key" ON "accounting_stock_items"("organization_id", "book_id", "sku");

CREATE TABLE "accounting_stock_balances" (
  "organization_id" UUID NOT NULL,
  "book_id" UUID NOT NULL,
  "item_id" UUID NOT NULL,
  "branch_id" UUID NOT NULL,
  "quantity_milli" BIGINT NOT NULL DEFAULT 0 CHECK ("quantity_milli" >= 0),
  "value_minor" BIGINT NOT NULL DEFAULT 0 CHECK ("value_minor" >= 0),
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "accounting_stock_balances_pkey" PRIMARY KEY ("organization_id", "book_id", "item_id", "branch_id"),
  CONSTRAINT "accounting_stock_balances_book_fkey" FOREIGN KEY ("organization_id", "book_id") REFERENCES "accounting_books"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "accounting_stock_balances_item_fkey" FOREIGN KEY ("organization_id", "book_id", "item_id") REFERENCES "accounting_stock_items"("organization_id", "book_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "accounting_stock_balances_branch_fkey" FOREIGN KEY ("organization_id", "branch_id") REFERENCES "branches"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE "accounting_stock_receipts" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "book_id" UUID NOT NULL,
  "supplier_id" UUID NOT NULL,
  "branch_id" UUID NOT NULL,
  "receipt_number" VARCHAR(100) NOT NULL CHECK (btrim("receipt_number") <> ''),
  "received_on" DATE NOT NULL,
  "actor_id" UUID NOT NULL,
  "idempotency_key" VARCHAR(128) NOT NULL,
  "request_hash" VARCHAR(64) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "accounting_stock_receipts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "accounting_stock_receipts_book_fkey" FOREIGN KEY ("organization_id", "book_id") REFERENCES "accounting_books"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "accounting_stock_receipts_supplier_fkey" FOREIGN KEY ("organization_id", "book_id", "supplier_id") REFERENCES "accounting_suppliers"("organization_id", "book_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "accounting_stock_receipts_branch_fkey" FOREIGN KEY ("organization_id", "branch_id") REFERENCES "branches"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "accounting_stock_receipts_org_book_id_key" ON "accounting_stock_receipts"("organization_id", "book_id", "id");
CREATE UNIQUE INDEX "accounting_stock_receipts_org_book_idem_key" ON "accounting_stock_receipts"("organization_id", "book_id", "idempotency_key");
CREATE UNIQUE INDEX "accounting_stock_receipts_number_key" ON "accounting_stock_receipts"("organization_id", "book_id", "supplier_id", "receipt_number");

CREATE TABLE "accounting_stock_receipt_lines" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "book_id" UUID NOT NULL,
  "receipt_id" UUID NOT NULL,
  "item_id" UUID NOT NULL,
  "line_number" INTEGER NOT NULL CHECK ("line_number" > 0),
  "quantity_milli" BIGINT NOT NULL CHECK ("quantity_milli" > 0),
  "unit_cost_minor" BIGINT NOT NULL CHECK ("unit_cost_minor" >= 0),
  "value_minor" BIGINT NOT NULL CHECK ("value_minor" >= 0),
  "lot_number" VARCHAR(100),
  "expires_on" DATE,
  CONSTRAINT "accounting_stock_receipt_lines_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "accounting_stock_receipt_lines_book_fkey" FOREIGN KEY ("organization_id", "book_id") REFERENCES "accounting_books"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "accounting_stock_receipt_lines_receipt_fkey" FOREIGN KEY ("organization_id", "book_id", "receipt_id") REFERENCES "accounting_stock_receipts"("organization_id", "book_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "accounting_stock_receipt_lines_item_fkey" FOREIGN KEY ("organization_id", "book_id", "item_id") REFERENCES "accounting_stock_items"("organization_id", "book_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "accounting_stock_receipt_lines_value_check" CHECK ("value_minor" = (("quantity_milli" * "unit_cost_minor" + 500) / 1000))
);
CREATE UNIQUE INDEX "accounting_stock_receipt_lines_org_book_id_key" ON "accounting_stock_receipt_lines"("organization_id", "book_id", "id");
CREATE UNIQUE INDEX "accounting_stock_receipt_lines_number_key" ON "accounting_stock_receipt_lines"("organization_id", "book_id", "receipt_id", "line_number");

CREATE TABLE "accounting_supplier_bills" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "book_id" UUID NOT NULL,
  "supplier_id" UUID NOT NULL,
  "receipt_id" UUID NOT NULL,
  "branch_id" UUID NOT NULL,
  "supplier_number" VARCHAR(100) NOT NULL CHECK (btrim("supplier_number") <> ''),
  "invoice_day" DATE NOT NULL,
  "due_day" DATE NOT NULL,
  "net_minor" BIGINT NOT NULL CHECK ("net_minor" >= 0),
  "tax_minor" BIGINT NOT NULL CHECK ("tax_minor" >= 0),
  "total_minor" BIGINT NOT NULL CHECK ("total_minor" > 0),
  "actor_id" UUID NOT NULL,
  "idempotency_key" VARCHAR(128) NOT NULL,
  "request_hash" VARCHAR(64) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "accounting_supplier_bills_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "accounting_supplier_bills_book_fkey" FOREIGN KEY ("organization_id", "book_id") REFERENCES "accounting_books"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "accounting_supplier_bills_supplier_fkey" FOREIGN KEY ("organization_id", "book_id", "supplier_id") REFERENCES "accounting_suppliers"("organization_id", "book_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "accounting_supplier_bills_receipt_fkey" FOREIGN KEY ("organization_id", "book_id", "receipt_id") REFERENCES "accounting_stock_receipts"("organization_id", "book_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "accounting_supplier_bills_branch_fkey" FOREIGN KEY ("organization_id", "branch_id") REFERENCES "branches"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "accounting_supplier_bills_total_check" CHECK ("total_minor" = "net_minor" + "tax_minor")
);
CREATE UNIQUE INDEX "accounting_supplier_bills_org_book_id_key" ON "accounting_supplier_bills"("organization_id", "book_id", "id");
CREATE UNIQUE INDEX "accounting_supplier_bills_org_book_idem_key" ON "accounting_supplier_bills"("organization_id", "book_id", "idempotency_key");
CREATE UNIQUE INDEX "accounting_supplier_bills_number_key" ON "accounting_supplier_bills"("organization_id", "book_id", "supplier_id", "supplier_number");
CREATE UNIQUE INDEX "accounting_supplier_bills_receipt_key" ON "accounting_supplier_bills"("organization_id", "book_id", "receipt_id");

CREATE TABLE "accounting_supplier_bill_lines" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "book_id" UUID NOT NULL,
  "bill_id" UUID NOT NULL,
  "receipt_line_id" UUID NOT NULL,
  "line_number" INTEGER NOT NULL CHECK ("line_number" > 0),
  "quantity_milli" BIGINT NOT NULL CHECK ("quantity_milli" > 0),
  "net_minor" BIGINT NOT NULL CHECK ("net_minor" >= 0),
  "tax_minor" BIGINT NOT NULL CHECK ("tax_minor" >= 0),
  CONSTRAINT "accounting_supplier_bill_lines_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "accounting_supplier_bill_lines_book_fkey" FOREIGN KEY ("organization_id", "book_id") REFERENCES "accounting_books"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "accounting_supplier_bill_lines_bill_fkey" FOREIGN KEY ("organization_id", "book_id", "bill_id") REFERENCES "accounting_supplier_bills"("organization_id", "book_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "accounting_supplier_bill_lines_receipt_line_fkey" FOREIGN KEY ("organization_id", "book_id", "receipt_line_id") REFERENCES "accounting_stock_receipt_lines"("organization_id", "book_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "accounting_supplier_bill_lines_org_book_id_key" ON "accounting_supplier_bill_lines"("organization_id", "book_id", "id");
CREATE UNIQUE INDEX "accounting_supplier_bill_lines_number_key" ON "accounting_supplier_bill_lines"("organization_id", "book_id", "bill_id", "line_number");
CREATE UNIQUE INDEX "accounting_supplier_bill_lines_receipt_line_key" ON "accounting_supplier_bill_lines"("organization_id", "book_id", "receipt_line_id");

CREATE TABLE "accounting_supplier_payments" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "book_id" UUID NOT NULL,
  "bill_id" UUID NOT NULL,
  "branch_id" UUID NOT NULL,
  "amount_minor" BIGINT NOT NULL CHECK ("amount_minor" > 0),
  "payment_method" "PaymentMethod" NOT NULL,
  "paid_on" DATE NOT NULL,
  "actor_id" UUID NOT NULL,
  "idempotency_key" VARCHAR(128) NOT NULL,
  "request_hash" VARCHAR(64) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "accounting_supplier_payments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "accounting_supplier_payments_book_fkey" FOREIGN KEY ("organization_id", "book_id") REFERENCES "accounting_books"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "accounting_supplier_payments_bill_fkey" FOREIGN KEY ("organization_id", "book_id", "bill_id") REFERENCES "accounting_supplier_bills"("organization_id", "book_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "accounting_supplier_payments_branch_fkey" FOREIGN KEY ("organization_id", "branch_id") REFERENCES "branches"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "accounting_supplier_payments_org_book_id_key" ON "accounting_supplier_payments"("organization_id", "book_id", "id");
CREATE UNIQUE INDEX "accounting_supplier_payments_org_book_idem_key" ON "accounting_supplier_payments"("organization_id", "book_id", "idempotency_key");

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['accounting_suppliers','accounting_stock_items','accounting_stock_balances','accounting_stock_receipts','accounting_stock_receipt_lines','accounting_supplier_bills','accounting_supplier_bill_lines','accounting_supplier_payments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY accounting_cost_tenant ON %I USING (organization_id = NULLIF(current_setting(''app.organization_id'', true), '''')::uuid) WITH CHECK (organization_id = NULLIF(current_setting(''app.organization_id'', true), '''')::uuid)', t);
  END LOOP;
END $$;

CREATE FUNCTION accounting_cost_document_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Accounting cost source records are immutable' USING ERRCODE = '23514';
END $$;
CREATE TRIGGER accounting_supplier_receipt_immutable BEFORE UPDATE OR DELETE ON "accounting_stock_receipts" FOR EACH ROW EXECUTE FUNCTION accounting_cost_document_immutable();
CREATE TRIGGER accounting_supplier_receipt_line_immutable BEFORE UPDATE OR DELETE ON "accounting_stock_receipt_lines" FOR EACH ROW EXECUTE FUNCTION accounting_cost_document_immutable();
CREATE TRIGGER accounting_supplier_bill_immutable BEFORE UPDATE OR DELETE ON "accounting_supplier_bills" FOR EACH ROW EXECUTE FUNCTION accounting_cost_document_immutable();
CREATE TRIGGER accounting_supplier_bill_line_immutable BEFORE UPDATE OR DELETE ON "accounting_supplier_bill_lines" FOR EACH ROW EXECUTE FUNCTION accounting_cost_document_immutable();
CREATE TRIGGER accounting_supplier_payment_immutable BEFORE UPDATE OR DELETE ON "accounting_supplier_payments" FOR EACH ROW EXECUTE FUNCTION accounting_cost_document_immutable();
