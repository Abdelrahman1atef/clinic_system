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
       AND book_id = NEW.book_id AND source_kind = 'cash_disbursement' AND source_id = NEW.id::text AND event_kind = 'disbursement') THEN
    RAISE EXCEPTION 'Cash disbursement approval must be independent and linked to its source event' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;