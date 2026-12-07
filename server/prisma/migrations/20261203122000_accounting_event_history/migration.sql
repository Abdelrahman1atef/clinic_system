ALTER TABLE accounting_source_events ADD COLUMN predecessor_id UUID;
ALTER TABLE accounting_source_events ADD CONSTRAINT accounting_event_predecessor_fkey
    FOREIGN KEY (organization_id, book_id, predecessor_id)
    REFERENCES accounting_source_events (organization_id, book_id, id) ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION accounting_check_event_predecessor() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.source_version < 1 OR (NEW.predecessor_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM accounting_source_events p
        WHERE (p.organization_id, p.book_id, p.id) = (NEW.organization_id, NEW.book_id, NEW.predecessor_id)
          AND (p.source_kind, p.source_id, p.event_kind) = (NEW.source_kind, NEW.source_id, NEW.event_kind)
          AND p.source_version < NEW.source_version
    )) THEN
        RAISE EXCEPTION 'Invalid accounting source revision' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER accounting_event_predecessor_guard BEFORE INSERT ON accounting_source_events
    FOR EACH ROW EXECUTE FUNCTION accounting_check_event_predecessor();
