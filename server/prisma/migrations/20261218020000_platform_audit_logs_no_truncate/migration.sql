-- Spec §17 rule 8 (#232): the operator audit trail is immutable like the clinic's, but the two were protected differently. The row trigger added
-- with the table refuses UPDATE and DELETE; TRUNCATE skips row triggers entirely, so a TRUNCATE of `platform_audit_logs` succeeded with nothing
-- refusing it, while the same statement on `audit_logs` is refused by the statement-level guard added in 20261102200000_audit_logs_no_truncate.
-- This is that guard, on the other trail. Additive; the test reset disables it for its own transaction (tests/setup/truncate.ts).
CREATE OR REPLACE FUNCTION platform_audit_logs_no_truncate() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'platform audit logs are immutable' USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS platform_audit_logs_no_truncate ON "platform_audit_logs";
CREATE TRIGGER platform_audit_logs_no_truncate
  BEFORE TRUNCATE ON "platform_audit_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION platform_audit_logs_no_truncate();
