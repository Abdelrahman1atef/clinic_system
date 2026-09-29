-- MVP v1.7 (015): waitlist entry -> booked appointment link; plan acceptance -> signed consent document.
ALTER TABLE "waitlist_entries" ADD COLUMN "appointment_id" UUID;
ALTER TABLE "waitlist_entries" ADD CONSTRAINT "waitlist_entries_appointment_id_fkey"
  FOREIGN KEY ("appointment_id") REFERENCES "appointments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE UNIQUE INDEX "waitlist_entries_appointment_id_key" ON "waitlist_entries"("appointment_id");

ALTER TABLE "treatment_plans" ADD COLUMN "acknowledgment_document_id" UUID;
ALTER TABLE "treatment_plans" ADD CONSTRAINT "treatment_plans_acknowledgment_document_id_fkey"
  FOREIGN KEY ("acknowledgment_document_id") REFERENCES "documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;
