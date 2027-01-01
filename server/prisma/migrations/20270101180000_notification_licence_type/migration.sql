-- 079 (licence): the Owner's warning that the paid period is ending.
--
-- A value added to an existing enum, which PostgreSQL allows inside a transaction from version 12 on; the value cannot be used in the same
-- transaction it is added in, and nothing here uses it - the code that writes a `licence` row is deployed after this migration commits.
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'licence';
