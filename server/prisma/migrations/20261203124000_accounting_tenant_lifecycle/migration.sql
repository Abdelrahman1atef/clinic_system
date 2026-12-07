CREATE POLICY "rls_bypass" ON "accounting_books" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);
CREATE POLICY "rls_bypass" ON "accounting_accounts" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);
CREATE POLICY "rls_bypass" ON "accounting_periods" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);
CREATE POLICY "rls_bypass" ON "accounting_source_events" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);
CREATE POLICY "rls_bypass" ON "accounting_journals" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);
CREATE POLICY "rls_bypass" ON "accounting_journal_lines" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

CREATE FUNCTION accounting_tenant_is_being_deleted(tenant_id UUID) RETURNS BOOLEAN
LANGUAGE sql STABLE AS $$
    SELECT NULLIF(current_setting('app.organization_id', true), '')::uuid = tenant_id
      AND EXISTS (
        SELECT 1 FROM tenant_deletions d JOIN organizations o ON o.id = d.organization_id
        WHERE d.organization_id = tenant_id AND d.status = 'running'
          AND d.owner_confirmed_at IS NOT NULL AND d.started_at IS NOT NULL
          AND o.status IN ('cancelled', 'deleted')
      );
$$;

CREATE OR REPLACE FUNCTION accounting_refuse_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' AND accounting_tenant_is_being_deleted(OLD.organization_id) THEN
        RETURN OLD;
    END IF;
    RAISE EXCEPTION 'Accounting record is immutable' USING ERRCODE = '23514';
END $$;

CREATE OR REPLACE FUNCTION accounting_guard_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF accounting_tenant_is_being_deleted(OLD.organization_id) THEN
            RETURN OLD;
        END IF;
        RAISE EXCEPTION 'Accounting source event is immutable' USING ERRCODE = '23514';
    END IF;
    -- The tenant eraser clears self-references before removing the rows.
    IF OLD.predecessor_id IS NOT NULL AND NEW.predecessor_id IS NULL
       AND (to_jsonb(OLD) - 'predecessor_id') = (to_jsonb(NEW) - 'predecessor_id')
       AND accounting_tenant_is_being_deleted(OLD.organization_id) THEN
        RETURN NEW;
    END IF;
    IF OLD.status = 'posted' OR (to_jsonb(OLD) - 'status') IS DISTINCT FROM (to_jsonb(NEW) - 'status') THEN
        RAISE EXCEPTION 'Accounting source evidence is immutable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $$;
