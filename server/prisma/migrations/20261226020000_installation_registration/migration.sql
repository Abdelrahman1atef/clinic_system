-- T031-03 (079 WP-04, G12; OD-42 option 2): an installation's identity is registered against a clinic, once.
--
-- The registration is a fact about the installation, so it lives on the identity row rather than in a table of its own: one installation, one row,
-- one clinic. A nullable organisation means "not registered yet", which is the state a fresh install is in until an operator records it. No RLS
-- policy, for the same reason the row has none - there is no tenant column to scope before the registration exists, and `tests/architecture/rls`
-- already exempts this table.
ALTER TABLE "installation_identities"
  ADD COLUMN "organization_id" UUID,
  ADD COLUMN "registered_at" TIMESTAMP(3),
  ADD COLUMN "registered_by" VARCHAR(120);

-- The clinic an installation is registered to. `ON DELETE SET NULL` rather than CASCADE: a deleted clinic does not delete the machine's identity,
-- it leaves the installation unregistered, which is the truthful state and the one an operator has to act on.
ALTER TABLE "installation_identities"
  ADD CONSTRAINT "installation_identities_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- One clinic, one installation. Two installations registered to the same clinic is a second host the product cannot represent: the licence, the
-- backups and the queue namespace all assume one. The index is what refuses it in the database, so the service's refusal is the readable one.
--
-- Plain, not partial: Postgres already treats NULLs as distinct in a unique index, so an unregistered installation does not collide with another
-- unregistered one, and the constraint stays the one `@unique` in the Prisma schema generates - a partial index would be a difference between the
-- schema and the database that `check-schema-drift` reports and a reader has to reconcile on every migration.
CREATE UNIQUE INDEX "installation_identities_organization_id_key"
  ON "installation_identities"("organization_id");
