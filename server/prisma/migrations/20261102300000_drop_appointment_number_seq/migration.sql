-- Finish plan D2: the database-wide appointment counter was replaced by the per-organisation numbering in 20261008120000_tenant_numbering
-- and has been left in place since (nothing reads or writes it). Dropped so a restore or a reader does not wonder what it is for.
-- rollback-safe: no release since 20261008120000 uses appointment_number_seq; the previous release numbers appointments per organisation.
DROP SEQUENCE IF EXISTS "appointment_number_seq";
