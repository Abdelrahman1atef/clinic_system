CREATE TYPE "CashDisbursementStatus" AS ENUM ('draft', 'approved');

CREATE TABLE cash_disbursements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL DEFAULT (NULLIF(current_setting('app.organization_id', true), ''))::uuid,
  book_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  cashier_id uuid NOT NULL,
  account_id uuid NOT NULL,
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  reason varchar(300) NOT NULL CHECK (char_length(reason) BETWEEN 3 AND 300),
  status "CashDisbursementStatus" NOT NULL DEFAULT 'draft',
  requested_by uuid NOT NULL,
  approved_by uuid,
  accounting_event_id uuid UNIQUE,
  idempotency_key varchar(128) NOT NULL,
  request_hash varchar(64) NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  approved_at timestamptz,
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, book_id, idempotency_key),
  UNIQUE (organization_id, book_id, accounting_event_id),
  CHECK ((status = 'draft' AND approved_by IS NULL AND accounting_event_id IS NULL AND approved_at IS NULL)
      OR (status = 'approved' AND approved_by IS NOT NULL AND approved_by <> requested_by AND accounting_event_id IS NOT NULL AND approved_at IS NOT NULL)),
  FOREIGN KEY (organization_id, book_id) REFERENCES accounting_books(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, book_id, account_id) REFERENCES accounting_accounts(organization_id, book_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, book_id, accounting_event_id) REFERENCES accounting_source_events(organization_id, book_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (cashier_id) REFERENCES users(id) ON DELETE RESTRICT,
  FOREIGN KEY (requested_by) REFERENCES users(id) ON DELETE RESTRICT,
  FOREIGN KEY (approved_by) REFERENCES users(id) ON DELETE RESTRICT
);
CREATE INDEX cash_disbursements_org_branch_status_idx ON cash_disbursements(organization_id, branch_id, status, requested_at);
ALTER TABLE cash_disbursements ENABLE ROW LEVEL SECURITY;
ALTER TABLE cash_disbursements FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON cash_disbursements FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY rls_bypass ON cash_disbursements AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

ALTER TABLE cash_custody_movements ADD COLUMN cash_disbursement_id uuid;
ALTER TABLE cash_custody_movements DROP CONSTRAINT cash_custody_link_check;
ALTER TABLE cash_custody_movements ADD CONSTRAINT cash_custody_link_check CHECK (
  (kind = 'handover_to_safe' AND cash_count_id IS NOT NULL AND cash_disbursement_id IS NULL AND reverses_id IS NULL)
  OR (kind = 'disbursement' AND cash_count_id IS NULL AND cash_disbursement_id IS NOT NULL AND reverses_id IS NULL)
  OR (kind = 'correction' AND cash_count_id IS NULL AND cash_disbursement_id IS NULL AND reverses_id IS NOT NULL)
);
ALTER TABLE cash_custody_movements ADD CONSTRAINT cash_custody_disbursement_fkey
  FOREIGN KEY (organization_id, cash_disbursement_id) REFERENCES cash_disbursements(organization_id, id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX cash_custody_movements_org_disbursement_key ON cash_custody_movements(organization_id, cash_disbursement_id) WHERE cash_disbursement_id IS NOT NULL;

CREATE OR REPLACE FUNCTION cash_disbursement_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Cash disbursement requests are immutable' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' OR NEW.approved_by IS NOT NULL OR NEW.accounting_event_id IS NOT NULL OR NEW.approved_at IS NOT NULL
      OR NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.cashier_id AND organization_id = NEW.organization_id)
      OR NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.requested_by AND organization_id = NEW.organization_id)
      OR NOT EXISTS (SELECT 1 FROM branches WHERE id = NEW.branch_id AND organization_id = NEW.organization_id)
      OR NOT EXISTS (SELECT 1 FROM accounting_accounts WHERE id = NEW.account_id AND organization_id = NEW.organization_id
        AND book_id = NEW.book_id AND allows_posting AND retired_at IS NULL
        AND ((type = 'expense' AND source_mapping IN ('operating_expense','payroll_expense'))
          OR (type = 'liability' AND source_mapping IN ('supplier_payable','payroll_payable')))) THEN
      RAISE EXCEPTION 'Invalid cash disbursement source or preparer' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status <> 'draft' OR NEW.status <> 'approved' OR
     (to_jsonb(OLD) - ARRAY['status','approved_by','accounting_event_id','approved_at']) IS DISTINCT FROM
     (to_jsonb(NEW) - ARRAY['status','approved_by','accounting_event_id','approved_at']) OR
     NEW.approved_by IS NULL OR NEW.approved_by = NEW.requested_by OR NEW.accounting_event_id IS NULL OR NEW.approved_at IS NULL OR
     NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.approved_by AND organization_id = NEW.organization_id) OR
     NOT EXISTS (SELECT 1 FROM accounting_source_events WHERE id = NEW.accounting_event_id AND organization_id = NEW.organization_id
       AND book_id = NEW.book_id AND source_kind = 'cash_disbursement' AND source_id = NEW.id AND event_kind = 'disbursement') THEN
    RAISE EXCEPTION 'Cash disbursement approval must be independent and linked to its source event' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER cash_disbursement_guard BEFORE INSERT OR UPDATE OR DELETE ON cash_disbursements
  FOR EACH ROW EXECUTE FUNCTION cash_disbursement_guard();

CREATE OR REPLACE FUNCTION cash_custody_movement_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE original_row cash_custody_movements%ROWTYPE;
DECLARE count_row cash_counts%ROWTYPE;
DECLARE disbursement_row cash_disbursements%ROWTYPE;
BEGIN
  IF NEW.kind = 'handover_to_safe' THEN
    SELECT * INTO count_row FROM cash_counts WHERE id = NEW.cash_count_id AND organization_id = NEW.organization_id;
    IF NOT FOUND OR count_row.branch_id <> NEW.branch_id OR count_row.cashier_id <> NEW.cashier_id
      OR count_row.counted_by <> NEW.recorded_by OR count_row.handed_over_amount <> NEW.amount THEN
      RAISE EXCEPTION 'Cash handover must match its count slip' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.kind = 'disbursement' THEN
    SELECT * INTO disbursement_row FROM cash_disbursements
      WHERE id = NEW.cash_disbursement_id AND organization_id = NEW.organization_id;
    IF NOT FOUND OR disbursement_row.status <> 'approved' OR disbursement_row.branch_id <> NEW.branch_id
      OR disbursement_row.cashier_id <> NEW.cashier_id OR disbursement_row.approved_by <> NEW.recorded_by
      OR disbursement_row.accounting_event_id IS NULL THEN
      RAISE EXCEPTION 'Cash disbursement movement must match an approved disbursement' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.kind = 'correction' THEN
    SELECT * INTO original_row FROM cash_custody_movements
      WHERE id = NEW.reverses_id AND organization_id = NEW.organization_id FOR UPDATE;
    IF NOT FOUND OR original_row.kind NOT IN ('handover_to_safe', 'disbursement')
      OR original_row.branch_id <> NEW.branch_id OR original_row.cashier_id <> NEW.cashier_id
      OR original_row.amount <> NEW.amount OR original_row.recorded_by = NEW.recorded_by
      OR NEW.recorded_at < original_row.recorded_at THEN
      RAISE EXCEPTION 'Cash correction must exactly reverse an independently recorded movement' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
