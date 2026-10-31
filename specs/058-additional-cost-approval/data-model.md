# Data model — 058

| Table | Column | Type / notes |
|---|---|---|
| enums | `AdditionalCostKind` extra_session, extra_procedure, other · `AdditionalCostStatus` pending_patient_consent, pending_financial_approval, approved, rejected, withdrawn, expired · `ConsentOutcome` agreed, declined · `ConsentGivenBy` patient, guardian · `ConsentMethod` in_person, phone, signed_document · `FinancialDecision` approved, rejected | |
| `additional_cost_requests` | `id` uuid PK; `organization_id` (filled from the plan); `treatment_plan_id` FK RESTRICT; `encounter_id` FK SET NULL | forced RLS, tenant-tables KEEP, exported |
| | `kind`, `service_id` FK SET NULL, `tooth_number` varchar(10) NULL, `description` varchar(300) NULL, `clinical_reason` text CHECK 3–1000 chars | |
| | `proposed_amount` numeric(13,3) CHECK > 0, `currency` varchar(3), `status` NOT NULL default pending_patient_consent | |
| | `requested_by` FK users, `requested_at`, `expires_at` NULL (consent + 30 days) | |
| | `consent_outcome`, `consent_given_by`, `consent_giver_name` varchar(120), `consent_method`, `consent_document_id` FK documents SET NULL, `consent_recorded_by` FK users, `consent_recorded_at` | CHECK: outcome, given_by, method, recorded_by, recorded_at all set or all null; guardian ⇒ name |
| | `financial_decision`, `financial_note` varchar(500), `decided_by`, `decided_at` | CHECK: decision set ⇔ decided_at set |
| | `withdrawn_by`, `withdrawn_at`, `planned_procedure_id` FK SET NULL, `plan_agreement_id` FK SET NULL, `created_at`, `updated_at` | indexes (treatment_plan_id, status) and (organization_id, status, expires_at) |
| `procedures` | `additional_cost_request_id` uuid NULL FK SET NULL | index |
| `planned_procedures` | `additional_cost_request_id` uuid NULL FK SET NULL | marks an item added by an approval |

State machine and permissions: spec FR-002 / FR-003. Rollback drops the columns and the table, safe only before the first request.
