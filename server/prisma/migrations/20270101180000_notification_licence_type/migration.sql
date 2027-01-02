-- 079 (licence): the Owner's warning that the paid period is ending.
--
-- A value added to an existing enum, which PostgreSQL allows inside a transaction from version 12 on; the value cannot be used in the same
-- transaction it is added in, and nothing here uses it - the code that writes a `licence` row is deployed after this migration commits.
-- rollback-safe: nothing in this release writes a `licence` notification, so the previous release's client never reads a row holding the value; a
-- rollback leaves the value unused in the type, and a warning that was never written cannot be unreadable.
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'licence';
