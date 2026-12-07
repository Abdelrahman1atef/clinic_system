CREATE OR REPLACE FUNCTION accounting_guard_insurer_adjudication() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Insurer adjudications are immutable' USING ERRCODE = '23514'; END IF;
  IF NOT EXISTS (SELECT 1 FROM invoices i WHERE i.id = NEW.invoice_id AND i.organization_id = NEW.organization_id)
    THEN RAISE EXCEPTION 'Invalid insurer adjudication invoice ownership' USING ERRCODE = '23514'; END IF;
  IF NOT EXISTS (SELECT 1 FROM users u WHERE u.id = NEW.actor_id AND u.organization_id = NEW.organization_id)
    THEN RAISE EXCEPTION 'Invalid insurer adjudication actor ownership' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END $$;
