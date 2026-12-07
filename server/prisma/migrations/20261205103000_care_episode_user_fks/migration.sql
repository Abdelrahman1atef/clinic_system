-- Protect responsibility and attribution identities from dangling user references.
ALTER TABLE "care_episodes"
  ADD CONSTRAINT "care_episodes_responsible_receptionist_id_fkey"
    FOREIGN KEY ("responsible_receptionist_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "care_episodes_responsible_provider_id_fkey"
    FOREIGN KEY ("responsible_provider_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "care_episodes_booked_provider_id_fkey"
    FOREIGN KEY ("booked_provider_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "care_episodes_financial_provider_id_fkey"
    FOREIGN KEY ("financial_provider_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
