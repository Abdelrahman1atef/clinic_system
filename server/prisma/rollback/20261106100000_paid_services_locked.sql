-- Rollback of 20261106100000_paid_services_locked (spec v1.63.8, paid services locked). Safe only before the first return request or part credit note exists:
-- afterwards the table holds approvals tied to credit notes, and dropping `credit_notes.invoice_item_id` forgets which line a part note was made for (a line's remainder
-- would then read only whole-line notes).
-- C1-08: a foreign-key column carries its parent-tenant guard (a trigger that depends on the column), which goes before the column does.
-- (one line: the migration tests split a rollback file into statements at a semicolon that ends a line)
DO $guards$ BEGIN IF to_regprocedure('public.drop_parent_tenant_guards(text,text)') IS NOT NULL THEN PERFORM public.drop_parent_tenant_guards('credit_notes', 'invoice_item_id'); END IF; END $guards$;
DROP TABLE IF EXISTS "procedure_return_requests";
ALTER TABLE "credit_notes" DROP COLUMN IF EXISTS "invoice_item_id";
DROP TYPE IF EXISTS "ProcedureReturnStatus";
DROP TYPE IF EXISTS "ProcedureReturnKind";
DELETE FROM "role_permissions" WHERE "permission_id" IN (SELECT "id" FROM "permissions" WHERE "resource" = 'invoices' AND "action" = 'request_return');
DELETE FROM "permissions" WHERE "resource" = 'invoices' AND "action" = 'request_return';
