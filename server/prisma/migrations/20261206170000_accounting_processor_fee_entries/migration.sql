CREATE TYPE "AccountingManualEntryKind" AS ENUM ('manual', 'processor_fee');
ALTER TABLE accounting_manual_entries ADD COLUMN entry_kind "AccountingManualEntryKind" NOT NULL DEFAULT 'manual';

CREATE OR REPLACE FUNCTION accounting_manual_entry_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND accounting_tenant_is_being_deleted(OLD.organization_id) THEN RETURN OLD; END IF;
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Manual accounting evidence is immutable' USING ERRCODE = '23514'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.prepared_by AND organization_id = NEW.organization_id) THEN
      RAISE EXCEPTION 'Manual entry preparer belongs to another organization' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status <> 'draft' OR NEW.status <> 'approved' OR
    (to_jsonb(OLD) - ARRAY['status','approved_by','approved_at','event_id']) IS DISTINCT FROM
    (to_jsonb(NEW) - ARRAY['status','approved_by','approved_at','event_id']) OR
    NEW.approved_by IS NULL OR NEW.approved_by = OLD.prepared_by OR NEW.approved_at IS NULL OR NEW.event_id IS NULL OR
    NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.approved_by AND organization_id = NEW.organization_id) THEN
    RAISE EXCEPTION 'Manual entry approval must be independent and one-time' USING ERRCODE = '23514';
  END IF;
  IF NEW.entry_kind = 'processor_fee' AND (
    (SELECT count(*) FROM accounting_manual_entry_lines WHERE entry_id=NEW.id AND organization_id=NEW.organization_id) <> 2 OR
    (SELECT COALESCE(sum(debit_minor),0) FROM accounting_manual_entry_lines WHERE entry_id=NEW.id AND organization_id=NEW.organization_id) <>
    (SELECT COALESCE(sum(credit_minor),0) FROM accounting_manual_entry_lines WHERE entry_id=NEW.id AND organization_id=NEW.organization_id) OR
    NOT EXISTS (SELECT 1 FROM accounting_manual_entry_lines l JOIN accounting_accounts a ON a.id=l.account_id AND a.organization_id=l.organization_id AND a.book_id=l.book_id
      WHERE l.entry_id=NEW.id AND l.organization_id=NEW.organization_id AND a.source_mapping='processing_fee_expense' AND l.debit_minor>0 AND l.credit_minor=0) OR
    NOT EXISTS (SELECT 1 FROM accounting_manual_entry_lines l JOIN accounting_accounts a ON a.id=l.account_id AND a.organization_id=l.organization_id AND a.book_id=l.book_id
      WHERE l.entry_id=NEW.id AND l.organization_id=NEW.organization_id AND a.source_mapping='processor_clearing' AND l.credit_minor>0 AND l.debit_minor=0)
  ) THEN
    RAISE EXCEPTION 'Processor fee entry requires balanced configured fee and clearing lines' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION accounting_manual_entry_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE entry_kind text;
BEGIN
  IF TG_OP = 'DELETE' AND accounting_tenant_is_being_deleted(OLD.organization_id) THEN RETURN OLD; END IF;
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Manual entry lines are immutable after preparation' USING ERRCODE = '23514';
  END IF;
  SELECT e.entry_kind::text INTO entry_kind FROM accounting_manual_entries e
    WHERE e.id=NEW.entry_id AND e.organization_id=NEW.organization_id AND e.book_id=NEW.book_id AND e.status='draft';
  IF entry_kind IS NULL THEN RAISE EXCEPTION 'Manual entry parent is not an open draft' USING ERRCODE = '23514'; END IF;
  IF entry_kind='manual' AND NOT EXISTS (SELECT 1 FROM accounting_accounts WHERE id=NEW.account_id AND organization_id=NEW.organization_id AND book_id=NEW.book_id
    AND allows_posting AND retired_at IS NULL AND NOT is_control AND source_mapping IS NULL) THEN
    RAISE EXCEPTION 'Manual entry must use active non-control detail accounts' USING ERRCODE = '23514';
  END IF;
  IF entry_kind='processor_fee' AND NOT EXISTS (SELECT 1 FROM accounting_accounts a WHERE a.id=NEW.account_id AND a.organization_id=NEW.organization_id AND a.book_id=NEW.book_id
    AND a.allows_posting AND a.retired_at IS NULL AND ((a.source_mapping='processing_fee_expense' AND NEW.debit_minor>0 AND NEW.credit_minor=0)
      OR (a.source_mapping='processor_clearing' AND NEW.credit_minor>0 AND NEW.debit_minor=0))) THEN
    RAISE EXCEPTION 'Processor fee line must use configured fee and clearing accounts' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
