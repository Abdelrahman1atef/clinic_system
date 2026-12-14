-- Normalize all post-2026 tenant tables to the canonical RLS policy contract.
-- Tenant predicates are preserved; the reviewed bypass role is explicitly granted row access.
DROP POLICY IF EXISTS "accounting_cost_tenant" ON "accounting_asset_schedule_lines";
DROP POLICY IF EXISTS "tenant_isolation" ON "accounting_asset_schedule_lines";
DROP POLICY IF EXISTS "rls_bypass" ON "accounting_asset_schedule_lines";
CREATE POLICY "tenant_isolation" ON "accounting_asset_schedule_lines" AS PERMISSIVE FOR ALL TO PUBLIC USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "accounting_asset_schedule_lines" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "accounting_payroll_tenant" ON "accounting_compensation_versions";
DROP POLICY IF EXISTS "tenant_isolation" ON "accounting_compensation_versions";
DROP POLICY IF EXISTS "rls_bypass" ON "accounting_compensation_versions";
CREATE POLICY "tenant_isolation" ON "accounting_compensation_versions" AS PERMISSIVE FOR ALL TO PUBLIC USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "accounting_compensation_versions" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "accounting_cost_tenant" ON "accounting_contract_schedule_lines";
DROP POLICY IF EXISTS "tenant_isolation" ON "accounting_contract_schedule_lines";
DROP POLICY IF EXISTS "rls_bypass" ON "accounting_contract_schedule_lines";
CREATE POLICY "tenant_isolation" ON "accounting_contract_schedule_lines" AS PERMISSIVE FOR ALL TO PUBLIC USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "accounting_contract_schedule_lines" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "accounting_cost_tenant" ON "accounting_contract_schedules";
DROP POLICY IF EXISTS "tenant_isolation" ON "accounting_contract_schedules";
DROP POLICY IF EXISTS "rls_bypass" ON "accounting_contract_schedules";
CREATE POLICY "tenant_isolation" ON "accounting_contract_schedules" AS PERMISSIVE FOR ALL TO PUBLIC USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "accounting_contract_schedules" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "accounting_cost_tenant" ON "accounting_cost_allocation_lines";
DROP POLICY IF EXISTS "tenant_isolation" ON "accounting_cost_allocation_lines";
DROP POLICY IF EXISTS "rls_bypass" ON "accounting_cost_allocation_lines";
CREATE POLICY "tenant_isolation" ON "accounting_cost_allocation_lines" AS PERMISSIVE FOR ALL TO PUBLIC USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "accounting_cost_allocation_lines" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "accounting_cost_tenant" ON "accounting_cost_allocations";
DROP POLICY IF EXISTS "tenant_isolation" ON "accounting_cost_allocations";
DROP POLICY IF EXISTS "rls_bypass" ON "accounting_cost_allocations";
CREATE POLICY "tenant_isolation" ON "accounting_cost_allocations" AS PERMISSIVE FOR ALL TO PUBLIC USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "accounting_cost_allocations" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "accounting_cost_tenant" ON "accounting_fixed_assets";
DROP POLICY IF EXISTS "tenant_isolation" ON "accounting_fixed_assets";
DROP POLICY IF EXISTS "rls_bypass" ON "accounting_fixed_assets";
CREATE POLICY "tenant_isolation" ON "accounting_fixed_assets" AS PERMISSIVE FOR ALL TO PUBLIC USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "accounting_fixed_assets" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "accounting_manual_entry_tenant" ON "accounting_manual_entries";
DROP POLICY IF EXISTS "tenant_isolation" ON "accounting_manual_entries";
DROP POLICY IF EXISTS "rls_bypass" ON "accounting_manual_entries";
CREATE POLICY "tenant_isolation" ON "accounting_manual_entries" AS PERMISSIVE FOR ALL TO PUBLIC USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "accounting_manual_entries" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "accounting_manual_entry_tenant" ON "accounting_manual_entry_lines";
DROP POLICY IF EXISTS "tenant_isolation" ON "accounting_manual_entry_lines";
DROP POLICY IF EXISTS "rls_bypass" ON "accounting_manual_entry_lines";
CREATE POLICY "tenant_isolation" ON "accounting_manual_entry_lines" AS PERMISSIVE FOR ALL TO PUBLIC USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "accounting_manual_entry_lines" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "accounting_payroll_tenant" ON "accounting_payroll_batches";
DROP POLICY IF EXISTS "tenant_isolation" ON "accounting_payroll_batches";
DROP POLICY IF EXISTS "rls_bypass" ON "accounting_payroll_batches";
CREATE POLICY "tenant_isolation" ON "accounting_payroll_batches" AS PERMISSIVE FOR ALL TO PUBLIC USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "accounting_payroll_batches" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "accounting_payroll_tenant" ON "accounting_payroll_rows";
DROP POLICY IF EXISTS "tenant_isolation" ON "accounting_payroll_rows";
DROP POLICY IF EXISTS "rls_bypass" ON "accounting_payroll_rows";
CREATE POLICY "tenant_isolation" ON "accounting_payroll_rows" AS PERMISSIVE FOR ALL TO PUBLIC USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "accounting_payroll_rows" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "accounting_period_publication_tenant" ON "accounting_period_publications";
DROP POLICY IF EXISTS "tenant_isolation" ON "accounting_period_publications";
DROP POLICY IF EXISTS "rls_bypass" ON "accounting_period_publications";
CREATE POLICY "tenant_isolation" ON "accounting_period_publications" AS PERMISSIVE FOR ALL TO PUBLIC USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "accounting_period_publications" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "accounting_period_reopen_tenant" ON "accounting_period_reopens";
DROP POLICY IF EXISTS "tenant_isolation" ON "accounting_period_reopens";
DROP POLICY IF EXISTS "rls_bypass" ON "accounting_period_reopens";
CREATE POLICY "tenant_isolation" ON "accounting_period_reopens" AS PERMISSIVE FOR ALL TO PUBLIC USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "accounting_period_reopens" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "accounting_cost_tenant" ON "accounting_stock_balances";
DROP POLICY IF EXISTS "tenant_isolation" ON "accounting_stock_balances";
DROP POLICY IF EXISTS "rls_bypass" ON "accounting_stock_balances";
CREATE POLICY "tenant_isolation" ON "accounting_stock_balances" AS PERMISSIVE FOR ALL TO PUBLIC USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "accounting_stock_balances" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "accounting_cost_tenant" ON "accounting_stock_items";
DROP POLICY IF EXISTS "tenant_isolation" ON "accounting_stock_items";
DROP POLICY IF EXISTS "rls_bypass" ON "accounting_stock_items";
CREATE POLICY "tenant_isolation" ON "accounting_stock_items" AS PERMISSIVE FOR ALL TO PUBLIC USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "accounting_stock_items" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "accounting_cost_tenant" ON "accounting_stock_layers";
DROP POLICY IF EXISTS "tenant_isolation" ON "accounting_stock_layers";
DROP POLICY IF EXISTS "rls_bypass" ON "accounting_stock_layers";
CREATE POLICY "tenant_isolation" ON "accounting_stock_layers" AS PERMISSIVE FOR ALL TO PUBLIC USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "accounting_stock_layers" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "accounting_cost_tenant" ON "accounting_stock_movement_lines";
DROP POLICY IF EXISTS "tenant_isolation" ON "accounting_stock_movement_lines";
DROP POLICY IF EXISTS "rls_bypass" ON "accounting_stock_movement_lines";
CREATE POLICY "tenant_isolation" ON "accounting_stock_movement_lines" AS PERMISSIVE FOR ALL TO PUBLIC USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "accounting_stock_movement_lines" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "accounting_cost_tenant" ON "accounting_stock_movements";
DROP POLICY IF EXISTS "tenant_isolation" ON "accounting_stock_movements";
DROP POLICY IF EXISTS "rls_bypass" ON "accounting_stock_movements";
CREATE POLICY "tenant_isolation" ON "accounting_stock_movements" AS PERMISSIVE FOR ALL TO PUBLIC USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "accounting_stock_movements" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "accounting_cost_tenant" ON "accounting_stock_receipt_lines";
DROP POLICY IF EXISTS "tenant_isolation" ON "accounting_stock_receipt_lines";
DROP POLICY IF EXISTS "rls_bypass" ON "accounting_stock_receipt_lines";
CREATE POLICY "tenant_isolation" ON "accounting_stock_receipt_lines" AS PERMISSIVE FOR ALL TO PUBLIC USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "accounting_stock_receipt_lines" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "accounting_cost_tenant" ON "accounting_stock_receipts";
DROP POLICY IF EXISTS "tenant_isolation" ON "accounting_stock_receipts";
DROP POLICY IF EXISTS "rls_bypass" ON "accounting_stock_receipts";
CREATE POLICY "tenant_isolation" ON "accounting_stock_receipts" AS PERMISSIVE FOR ALL TO PUBLIC USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "accounting_stock_receipts" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "accounting_cost_tenant" ON "accounting_supplier_bill_lines";
DROP POLICY IF EXISTS "tenant_isolation" ON "accounting_supplier_bill_lines";
DROP POLICY IF EXISTS "rls_bypass" ON "accounting_supplier_bill_lines";
CREATE POLICY "tenant_isolation" ON "accounting_supplier_bill_lines" AS PERMISSIVE FOR ALL TO PUBLIC USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "accounting_supplier_bill_lines" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "accounting_cost_tenant" ON "accounting_supplier_bills";
DROP POLICY IF EXISTS "tenant_isolation" ON "accounting_supplier_bills";
DROP POLICY IF EXISTS "rls_bypass" ON "accounting_supplier_bills";
CREATE POLICY "tenant_isolation" ON "accounting_supplier_bills" AS PERMISSIVE FOR ALL TO PUBLIC USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "accounting_supplier_bills" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "accounting_cost_tenant" ON "accounting_supplier_payments";
DROP POLICY IF EXISTS "tenant_isolation" ON "accounting_supplier_payments";
DROP POLICY IF EXISTS "rls_bypass" ON "accounting_supplier_payments";
CREATE POLICY "tenant_isolation" ON "accounting_supplier_payments" AS PERMISSIVE FOR ALL TO PUBLIC USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "accounting_supplier_payments" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "accounting_cost_tenant" ON "accounting_suppliers";
DROP POLICY IF EXISTS "tenant_isolation" ON "accounting_suppliers";
DROP POLICY IF EXISTS "rls_bypass" ON "accounting_suppliers";
CREATE POLICY "tenant_isolation" ON "accounting_suppliers" AS PERMISSIVE FOR ALL TO PUBLIC USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "accounting_suppliers" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "insurer_adjudications_tenant" ON "insurer_adjudications";
DROP POLICY IF EXISTS "tenant_isolation" ON "insurer_adjudications";
DROP POLICY IF EXISTS "rls_bypass" ON "insurer_adjudications";
CREATE POLICY "tenant_isolation" ON "insurer_adjudications" AS PERMISSIVE FOR ALL TO PUBLIC USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "insurer_adjudications" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "patient_advance_applications_tenant" ON "patient_advance_applications";
DROP POLICY IF EXISTS "tenant_isolation" ON "patient_advance_applications";
DROP POLICY IF EXISTS "rls_bypass" ON "patient_advance_applications";
CREATE POLICY "tenant_isolation" ON "patient_advance_applications" AS PERMISSIVE FOR ALL TO PUBLIC USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "patient_advance_applications" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "patient_advance_refunds_tenant" ON "patient_advance_refunds";
DROP POLICY IF EXISTS "tenant_isolation" ON "patient_advance_refunds";
DROP POLICY IF EXISTS "rls_bypass" ON "patient_advance_refunds";
CREATE POLICY "tenant_isolation" ON "patient_advance_refunds" AS PERMISSIVE FOR ALL TO PUBLIC USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "patient_advance_refunds" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "patient_advance_reversals_tenant" ON "patient_advance_reversals";
DROP POLICY IF EXISTS "tenant_isolation" ON "patient_advance_reversals";
DROP POLICY IF EXISTS "rls_bypass" ON "patient_advance_reversals";
CREATE POLICY "tenant_isolation" ON "patient_advance_reversals" AS PERMISSIVE FOR ALL TO PUBLIC USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "patient_advance_reversals" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "patient_advances_tenant" ON "patient_advances";
DROP POLICY IF EXISTS "tenant_isolation" ON "patient_advances";
DROP POLICY IF EXISTS "rls_bypass" ON "patient_advances";
CREATE POLICY "tenant_isolation" ON "patient_advances" AS PERMISSIVE FOR ALL TO PUBLIC USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "patient_advances" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "treatment_plan_allocation_line_tenant" ON "treatment_plan_allocation_lines";
DROP POLICY IF EXISTS "tenant_isolation" ON "treatment_plan_allocation_lines";
DROP POLICY IF EXISTS "rls_bypass" ON "treatment_plan_allocation_lines";
CREATE POLICY "tenant_isolation" ON "treatment_plan_allocation_lines" AS PERMISSIVE FOR ALL TO PUBLIC USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "treatment_plan_allocation_lines" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "treatment_plan_allocation_tenant" ON "treatment_plan_allocations";
DROP POLICY IF EXISTS "tenant_isolation" ON "treatment_plan_allocations";
DROP POLICY IF EXISTS "rls_bypass" ON "treatment_plan_allocations";
CREATE POLICY "tenant_isolation" ON "treatment_plan_allocations" AS PERMISSIVE FOR ALL TO PUBLIC USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "treatment_plan_allocations" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

-- Earlier responsibility migration used dynamic SQL, which deploys correctly but is invisible to the reviewed migration inventory.
DROP POLICY IF EXISTS "rls_bypass" ON "care_episodes";
CREATE POLICY "rls_bypass" ON "care_episodes" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);
