-- Rollback of 20261107100000_cash_counts (MVP §12 rule 47). Safe only before the first cash count exists: afterwards the table holds the counts and the reviews of shortages.
-- (one statement per line: the migration tests split a rollback file into statements at a semicolon that ends a line)
DROP TABLE IF EXISTS "cash_counts";
DROP TYPE IF EXISTS "CashCountResolution";
DELETE FROM "role_permissions" WHERE "permission_id" IN (SELECT "id" FROM "permissions" WHERE "resource" = 'cash_counts');
DELETE FROM "permissions" WHERE "resource" = 'cash_counts';
