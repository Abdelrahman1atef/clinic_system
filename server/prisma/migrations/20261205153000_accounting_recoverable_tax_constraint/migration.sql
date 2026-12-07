ALTER TABLE "accounting_accounts" DROP CONSTRAINT "accounting_source_mapping_type_check";
ALTER TABLE "accounting_accounts" ADD CONSTRAINT "accounting_source_mapping_type_check" CHECK (
  "source_mapping" IS NULL OR
  ("source_mapping" IN ('bank', 'cash_drawer', 'processor_clearing', 'patient_receivable', 'insurer_receivable', 'inventory', 'recoverable_tax', 'prepaid_expense', 'accumulated_depreciation', 'unbilled_service') AND "type" = 'asset') OR
  ("source_mapping" IN ('patient_advance', 'deferred_service', 'tax_payable', 'credit_payable', 'supplier_payable', 'goods_received', 'payroll_payable', 'unapplied_insurer') AND "type" = 'liability') OR
  ("source_mapping" IN ('owner_equity', 'opening_equity') AND "type" = 'equity') OR
  ("source_mapping" = 'service_revenue' AND "type" = 'revenue') OR
  ("source_mapping" IN ('operating_expense', 'payroll_expense', 'depreciation_expense', 'stock_loss', 'processing_fee_expense') AND "type" = 'expense')
);
