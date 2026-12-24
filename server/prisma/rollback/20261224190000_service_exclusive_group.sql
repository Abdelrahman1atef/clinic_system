-- Rolls back 20261224190000_service_exclusive_group: the exclusive group goes, and the two sedation levels can be billed
-- together on one visit again. Nothing else reads the column, so no other behaviour changes.
ALTER TABLE "services" DROP COLUMN IF EXISTS "exclusive_group";
