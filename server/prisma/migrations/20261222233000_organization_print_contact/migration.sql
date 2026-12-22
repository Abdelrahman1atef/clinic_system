-- The clinic's own details at the foot of an invoice: its postal address and the payment instruction it prints under it.
-- Additive and nullable, with no default and no backfill: every existing row keeps printing exactly what it printed before, and nothing here can fail on a row.
ALTER TABLE "organizations" ADD COLUMN "address" VARCHAR(255);
ALTER TABLE "organizations" ADD COLUMN "payment_instructions" VARCHAR(255);
