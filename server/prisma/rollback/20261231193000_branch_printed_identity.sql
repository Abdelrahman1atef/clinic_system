-- Rollback for #1196 slice 1: the four printed-identity columns on `branches`. Nothing else references them yet.
ALTER TABLE "branches"
  DROP COLUMN IF EXISTS "license_number",
  DROP COLUMN IF EXISTS "tax_id",
  DROP COLUMN IF EXISTS "payment_instructions",
  DROP COLUMN IF EXISTS "payment_instructions_ar",
  DROP COLUMN IF EXISTS "address_ar";
