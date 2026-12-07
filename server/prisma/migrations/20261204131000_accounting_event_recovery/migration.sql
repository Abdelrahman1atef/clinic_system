ALTER TABLE accounting_source_events
    ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN next_attempt_at TIMESTAMPTZ,
    ADD COLUMN last_attempt_at TIMESTAMPTZ,
    ADD COLUMN last_error_code VARCHAR(80),
    ADD COLUMN processed_at TIMESTAMPTZ;

ALTER TABLE accounting_source_events
    ADD CONSTRAINT accounting_event_attempt_count_nonnegative CHECK (attempt_count >= 0);

CREATE INDEX accounting_event_retry_idx
    ON accounting_source_events (organization_id, book_id, next_attempt_at, effective_day, captured_at);

CREATE OR REPLACE FUNCTION accounting_guard_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF accounting_tenant_is_being_deleted(OLD.organization_id) THEN RETURN OLD; END IF;
        RAISE EXCEPTION 'Accounting source event is immutable' USING ERRCODE = '23514';
    END IF;
    -- Tenant erasure clears self-references before deleting the rows.
    IF OLD.predecessor_id IS NOT NULL AND NEW.predecessor_id IS NULL
       AND (to_jsonb(OLD) - 'predecessor_id') = (to_jsonb(NEW) - 'predecessor_id')
       AND accounting_tenant_is_being_deleted(OLD.organization_id) THEN RETURN NEW; END IF;
    IF OLD.status = 'posted' THEN
        RAISE EXCEPTION 'Posted accounting source event is immutable' USING ERRCODE = '23514';
    END IF;
    -- Processing metadata and state are mutable; source evidence and its identity remain immutable.
    IF (to_jsonb(OLD) - ARRAY['status','attempt_count','next_attempt_at','last_attempt_at','last_error_code','processed_at'])
       IS DISTINCT FROM
       (to_jsonb(NEW) - ARRAY['status','attempt_count','next_attempt_at','last_attempt_at','last_error_code','processed_at']) THEN
        RAISE EXCEPTION 'Accounting source evidence is immutable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $$;
