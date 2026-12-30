-- T139: a specialty the clinic switches off, and who switched it. The row stays: switching a specialty off stops new work in it, and the records it
-- already holds stay readable, so the assignment is a fact about the clinic that outlives the decision to stop running it.
ALTER TABLE "organization_specialties" ADD COLUMN "enabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "organization_specialties" ADD COLUMN "disabled_by" UUID;
