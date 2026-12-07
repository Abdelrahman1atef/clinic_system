CREATE TYPE "AccountingAccountSourceKey" AS ENUM (
    'bank', 'cash_drawer', 'processor_clearing', 'patient_receivable', 'insurer_receivable',
    'inventory', 'prepaid_expense', 'patient_advance', 'deferred_service', 'tax_payable',
    'credit_payable', 'supplier_payable', 'goods_received', 'payroll_payable', 'owner_equity',
    'opening_equity', 'service_revenue', 'operating_expense', 'payroll_expense',
    'depreciation_expense', 'accumulated_depreciation', 'stock_loss', 'processing_fee_expense'
);

ALTER TABLE "accounting_accounts"
    ADD COLUMN "source_mapping" "AccountingAccountSourceKey";

CREATE UNIQUE INDEX "accounting_account_source_mapping_key"
    ON "accounting_accounts" ("organization_id", "book_id", "source_mapping");

ALTER TABLE "accounting_accounts" ADD CONSTRAINT "accounting_source_mapping_type_check" CHECK (
    "source_mapping" IS NULL OR
    ("source_mapping" IN ('bank', 'cash_drawer', 'processor_clearing', 'patient_receivable', 'insurer_receivable', 'inventory', 'prepaid_expense', 'accumulated_depreciation') AND "type" = 'asset') OR
    ("source_mapping" IN ('patient_advance', 'deferred_service', 'tax_payable', 'credit_payable', 'supplier_payable', 'goods_received', 'payroll_payable') AND "type" = 'liability') OR
    ("source_mapping" IN ('owner_equity', 'opening_equity') AND "type" = 'equity') OR
    ("source_mapping" = 'service_revenue' AND "type" = 'revenue') OR
    ("source_mapping" IN ('operating_expense', 'payroll_expense', 'depreciation_expense', 'stock_loss', 'processing_fee_expense') AND "type" = 'expense')
);
