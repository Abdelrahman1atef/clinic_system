-- Rolls back 20261102200000_audit_logs_no_truncate: TRUNCATE of audit_logs is possible again (the row triggers stay).
DROP TRIGGER IF EXISTS audit_logs_no_truncate ON "audit_logs";
DROP FUNCTION IF EXISTS audit_logs_no_truncate();
