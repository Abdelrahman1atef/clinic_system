CREATE TABLE accounting_period_publications (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL, book_id uuid NOT NULL, period_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision>0), cutoff_at timestamptz NOT NULL, published_at timestamptz NOT NULL DEFAULT now(),
 published_by uuid NOT NULL, journal_count integer NOT NULL CHECK(journal_count>=0), source_event_count integer NOT NULL CHECK(source_event_count>=0),
 snapshot_hash varchar(64) NOT NULL, snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object'),
 UNIQUE(organization_id,book_id,period_id,revision),
 FOREIGN KEY(organization_id,book_id,period_id) REFERENCES accounting_periods(organization_id,book_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(published_by) REFERENCES users(id) ON DELETE RESTRICT
);
CREATE TABLE accounting_period_reopens (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL, book_id uuid NOT NULL, period_id uuid NOT NULL,
 publication_revision integer NOT NULL, reopened_by uuid NOT NULL, reason varchar(500) NOT NULL CHECK(length(trim(reason))>=3), created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(organization_id,book_id,period_id) REFERENCES accounting_periods(organization_id,book_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,book_id,period_id,publication_revision) REFERENCES accounting_period_publications(organization_id,book_id,period_id,revision) ON DELETE RESTRICT,
 FOREIGN KEY(reopened_by) REFERENCES users(id) ON DELETE RESTRICT
);
CREATE INDEX accounting_period_publications_latest_idx ON accounting_period_publications(organization_id,book_id,period_id,revision DESC);
ALTER TABLE accounting_period_publications ENABLE ROW LEVEL SECURITY; ALTER TABLE accounting_period_publications FORCE ROW LEVEL SECURITY;
ALTER TABLE accounting_period_reopens ENABLE ROW LEVEL SECURITY; ALTER TABLE accounting_period_reopens FORCE ROW LEVEL SECURITY;
CREATE POLICY accounting_period_publication_tenant ON accounting_period_publications USING(organization_id=NULLIF(current_setting('app.organization_id',true),'')::uuid) WITH CHECK(organization_id=NULLIF(current_setting('app.organization_id',true),'')::uuid);
CREATE POLICY accounting_period_reopen_tenant ON accounting_period_reopens USING(organization_id=NULLIF(current_setting('app.organization_id',true),'')::uuid) WITH CHECK(organization_id=NULLIF(current_setting('app.organization_id',true),'')::uuid);
CREATE POLICY rls_bypass ON accounting_period_publications AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING(true) WITH CHECK(true);
CREATE POLICY rls_bypass ON accounting_period_reopens AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING(true) WITH CHECK(true);

CREATE FUNCTION accounting_period_publication_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Published accounting versions are immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER accounting_period_publication_immutable_guard BEFORE UPDATE OR DELETE ON accounting_period_publications
 FOR EACH ROW EXECUTE FUNCTION accounting_period_publication_immutable();
CREATE TRIGGER accounting_period_reopen_immutable_guard BEFORE UPDATE OR DELETE ON accounting_period_reopens
 FOR EACH ROW EXECUTE FUNCTION accounting_period_publication_immutable();

CREATE OR REPLACE FUNCTION accounting_period_transition_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE authorization_id uuid;
BEGIN
 IF TG_OP<>'UPDATE' THEN RETURN NEW; END IF;
 IF OLD.status='published' AND NEW.status='open' THEN
   authorization_id := NULLIF(current_setting('app.accounting_reopen_id',true),'')::uuid;
   IF authorization_id IS NULL OR NOT EXISTS (
     SELECT 1 FROM accounting_period_reopens r JOIN user_roles ur ON ur.user_id=r.reopened_by
       JOIN roles ro ON ro.id=ur.role_id AND ro.organization_id=r.organization_id
     WHERE r.id=authorization_id AND r.organization_id=OLD.organization_id AND r.book_id=OLD.book_id AND r.period_id=OLD.id
       AND ro.slug='owner'
   ) THEN RAISE EXCEPTION 'Only an authorized Owner may reopen a published accounting period' USING ERRCODE='23514'; END IF;
 ELSIF OLD.status='published' AND NEW.status='in_review' THEN
   authorization_id := NULLIF(current_setting('app.accounting_reopen_id',true),'')::uuid;
   IF authorization_id IS NULL OR NOT EXISTS (
     SELECT 1 FROM accounting_period_reopens r JOIN user_roles ur ON ur.user_id=r.reopened_by
       JOIN roles ro ON ro.id=ur.role_id AND ro.organization_id=r.organization_id
     WHERE r.id=authorization_id AND r.organization_id=OLD.organization_id AND r.book_id=OLD.book_id AND ro.slug='owner'
   ) THEN RAISE EXCEPTION 'Only an authorized Owner reopen may require dependent reapproval' USING ERRCODE='23514'; END IF;
 ELSIF OLD.status='published' AND NEW.status<>'published' THEN
   RAISE EXCEPTION 'Published accounting period transition is not allowed' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER accounting_period_transition_guard BEFORE UPDATE ON accounting_periods FOR EACH ROW EXECUTE FUNCTION accounting_period_transition_guard();
