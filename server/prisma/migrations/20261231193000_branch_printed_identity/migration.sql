-- #1196 slice 1: a branch carries its own printed identity. Every column is nullable with no default and nothing is backfilled, so a
-- branch that has not filled them prints the organisation's values exactly as it does today. The types mirror the organisation's own
-- columns of the same name, so the resolver in `branch-identity.ts` reads two rows of the same shape.
ALTER TABLE "branches"
  ADD COLUMN "license_number" TEXT,
  ADD COLUMN "tax_id" TEXT,
  ADD COLUMN "payment_instructions" VARCHAR(255),
  ADD COLUMN "payment_instructions_ar" VARCHAR(255),
  ADD COLUMN "address_ar" TEXT;
