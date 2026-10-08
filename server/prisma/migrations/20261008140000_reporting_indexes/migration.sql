-- 025 (MVP v1.20 §15 *Reporting Amendment*, §19): indexes for the period scans of the reports — payments by payment
-- day, invoices by issue time, credit notes by creation time, registrations per branch and day, and reschedule moves.
-- Index-only: no table, enum, column or data step (reports:read exists since 003 with the §20 defaults).

-- CreateIndex
CREATE INDEX "appointments_rescheduled_from_idx" ON "appointments"("rescheduled_from");

-- CreateIndex
CREATE INDEX "credit_notes_organization_id_created_at_idx" ON "credit_notes"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "invoices_organization_id_issued_at_idx" ON "invoices"("organization_id", "issued_at");

-- CreateIndex
CREATE INDEX "patients_branch_id_registration_date_idx" ON "patients"("branch_id", "registration_date");

-- CreateIndex
CREATE INDEX "payments_organization_id_payment_date_idx" ON "payments"("organization_id", "payment_date");
