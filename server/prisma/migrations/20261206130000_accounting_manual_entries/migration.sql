CREATE TYPE "AccountingManualEntryStatus" AS ENUM ('draft', 'approved');

CREATE TABLE accounting_manual_entries (
  id uuid PRIMARY KEY, organization_id uuid NOT NULL, book_id uuid NOT NULL, branch_id uuid NOT NULL,
  effective_day date NOT NULL, description varchar(500) NOT NULL CHECK (btrim(description) <> ''),
  reason varchar(500) NOT NULL CHECK (btrim(reason) <> ''), status "AccountingManualEntryStatus" NOT NULL DEFAULT 'draft',
  prepared_by uuid NOT NULL, approved_by uuid, approved_at timestamptz, event_id uuid, idempotency_key varchar(128) NOT NULL,
  request_hash varchar(64) NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, book_id, id), UNIQUE (organization_id, book_id, idempotency_key), UNIQUE (organization_id, book_id, event_id),
  CHECK ((status = 'draft' AND approved_by IS NULL AND approved_at IS NULL AND event_id IS NULL)
    OR (status = 'approved' AND approved_by IS NOT NULL AND approved_at IS NOT NULL AND event_id IS NOT NULL)),
  FOREIGN KEY (organization_id, book_id) REFERENCES accounting_books(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (prepared_by) REFERENCES users(id) ON DELETE RESTRICT,
  FOREIGN KEY (approved_by) REFERENCES users(id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, book_id, event_id) REFERENCES accounting_source_events(organization_id, book_id, id) ON DELETE RESTRICT
);
CREATE TABLE accounting_manual_entry_lines (
  id uuid PRIMARY KEY, organization_id uuid NOT NULL, book_id uuid NOT NULL, entry_id uuid NOT NULL, account_id uuid NOT NULL,
  line_number integer NOT NULL CHECK (line_number > 0), debit_minor bigint NOT NULL CHECK (debit_minor >= 0),
  credit_minor bigint NOT NULL CHECK (credit_minor >= 0), CHECK (num_nonnulls(NULLIF(debit_minor,0), NULLIF(credit_minor,0)) = 1),
  UNIQUE (organization_id, book_id, id), UNIQUE (organization_id, book_id, entry_id, line_number),
  FOREIGN KEY (organization_id, book_id, entry_id) REFERENCES accounting_manual_entries(organization_id, book_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, book_id, account_id) REFERENCES accounting_accounts(organization_id, book_id, id) ON DELETE RESTRICT
);
CREATE INDEX accounting_manual_entries_branch_day_idx ON accounting_manual_entries(organization_id, book_id, branch_id, effective_day DESC);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['accounting_manual_entries','accounting_manual_entry_lines'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY accounting_manual_entry_tenant ON %I USING (organization_id = NULLIF(current_setting(''app.organization_id'', true), '''')::uuid) WITH CHECK (organization_id = NULLIF(current_setting(''app.organization_id'', true), '''')::uuid)', t);
  END LOOP;
END $$;

CREATE FUNCTION accounting_manual_entry_guard() RETURNS trigger LANGUAGE plpgsql AS $$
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
  RETURN NEW;
END $$;
CREATE TRIGGER accounting_manual_entry_guard BEFORE INSERT OR UPDATE OR DELETE ON accounting_manual_entries
  FOR EACH ROW EXECUTE FUNCTION accounting_manual_entry_guard();
CREATE FUNCTION accounting_manual_entry_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND accounting_tenant_is_being_deleted(OLD.organization_id) THEN RETURN OLD; END IF;
  IF TG_OP <> 'INSERT' OR EXISTS (SELECT 1 FROM accounting_manual_entries WHERE id = NEW.entry_id AND organization_id = NEW.organization_id AND status <> 'draft') THEN
    RAISE EXCEPTION 'Manual entry lines are immutable after preparation' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM accounting_accounts WHERE id = NEW.account_id AND organization_id = NEW.organization_id AND book_id = NEW.book_id
    AND allows_posting AND retired_at IS NULL AND NOT is_control AND source_mapping IS NULL) THEN
    RAISE EXCEPTION 'Manual entry must use active non-control detail accounts' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER accounting_manual_entry_line_guard BEFORE INSERT OR UPDATE OR DELETE ON accounting_manual_entry_lines
  FOR EACH ROW EXECUTE FUNCTION accounting_manual_entry_line_guard();
