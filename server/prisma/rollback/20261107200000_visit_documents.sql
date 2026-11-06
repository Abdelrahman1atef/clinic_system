-- Rollback of 20261107200000_visit_documents (MVP §29). Safe only before the first visit document exists: afterwards the table holds issued, signed medical reports.
-- (one statement per line: the migration tests split a rollback file into statements at a semicolon that ends a line)
DROP TABLE IF EXISTS "visit_documents";
DROP TABLE IF EXISTS "visit_document_templates";
DROP TYPE IF EXISTS "VisitDocumentKind";
DROP TYPE IF EXISTS "VisitDocumentStatus";
DROP TYPE IF EXISTS "VisitDocumentTemplateKind";
DELETE FROM "role_permissions" WHERE "permission_id" IN (SELECT "id" FROM "permissions" WHERE "resource" = 'visit_documents');
DELETE FROM "permissions" WHERE "resource" = 'visit_documents';
