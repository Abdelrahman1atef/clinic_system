-- Finish plan B4 (audit C1-15, spec section 17 rule 1): the audit trail is immutable - row triggers refuse UPDATE and DELETE
-- (20260921150000_audit_logs), but TRUNCATE skips row triggers, so a TRUNCATE (a dev script, a stray statement) emptied it.
-- A statement-level trigger refuses it too. Additive; the test reset disables it for its own transaction (tests/setup/truncate.ts).
CREATE OR REPLACE FUNCTION audit_logs_no_truncate() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit logs are immutable' USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS audit_logs_no_truncate ON "audit_logs";
CREATE TRIGGER audit_logs_no_truncate
  BEFORE TRUNCATE ON "audit_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION audit_logs_no_truncate();
