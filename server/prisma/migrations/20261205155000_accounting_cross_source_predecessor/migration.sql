-- A workflow dependency may cross source documents (e.g. receipt -> supplier bill).
-- Keep same-source revision ordering, and only allow a predecessor that already exists
-- in the same tenant/book, which also makes dependency cycles impossible.
CREATE OR REPLACE FUNCTION accounting_check_event_predecessor() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE predecessor accounting_source_events%ROWTYPE;
BEGIN
  IF NEW.source_version < 1 THEN
    RAISE EXCEPTION 'Invalid accounting source revision' USING ERRCODE = '23514';
  END IF;
  IF NEW.predecessor_id IS NOT NULL THEN
    SELECT * INTO predecessor FROM accounting_source_events AS p
      WHERE p.organization_id = NEW.organization_id AND p.book_id = NEW.book_id AND p.id = NEW.predecessor_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Invalid accounting event predecessor' USING ERRCODE = '23514'; END IF;
    IF predecessor.source_kind = NEW.source_kind AND predecessor.source_id = NEW.source_id
      AND predecessor.event_kind = NEW.event_kind AND predecessor.source_version >= NEW.source_version THEN
      RAISE EXCEPTION 'Invalid accounting source revision' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
