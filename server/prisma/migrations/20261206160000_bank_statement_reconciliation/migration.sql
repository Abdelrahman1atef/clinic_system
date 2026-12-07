CREATE UNIQUE INDEX accounting_journal_lines_org_book_id_key ON accounting_journal_lines(organization_id,book_id,id);
CREATE TYPE "BankStatementLineStatus" AS ENUM ('unmatched','partial','matched','review');
CREATE TABLE bank_statements (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL DEFAULT (NULLIF(current_setting('app.organization_id',true),''))::uuid,
 book_id uuid NOT NULL, account_id uuid NOT NULL, statement_ref varchar(120) NOT NULL, content_hash varchar(64) NOT NULL,
 imported_by uuid NOT NULL, imported_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(organization_id,book_id,id), UNIQUE(organization_id,book_id,account_id,statement_ref),
 FOREIGN KEY(organization_id,book_id) REFERENCES accounting_books(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,book_id,account_id) REFERENCES accounting_accounts(organization_id,book_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(imported_by) REFERENCES users(id) ON DELETE RESTRICT
);
CREATE TABLE bank_statement_lines (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL, book_id uuid NOT NULL, statement_id uuid NOT NULL, account_id uuid NOT NULL,
 line_number integer NOT NULL CHECK(line_number>0), transaction_id varchar(200), transaction_day date NOT NULL,
 amount_minor bigint NOT NULL CHECK(amount_minor<>0), reference varchar(500), description varchar(1000),
 status "BankStatementLineStatus" NOT NULL DEFAULT 'unmatched', UNIQUE(organization_id,book_id,id),
 UNIQUE(organization_id,statement_id,line_number), UNIQUE(organization_id,account_id,transaction_id),
 FOREIGN KEY(organization_id,book_id,statement_id) REFERENCES bank_statements(organization_id,book_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,book_id,account_id) REFERENCES accounting_accounts(organization_id,book_id,id) ON DELETE RESTRICT
);
CREATE TABLE bank_reconciliation_matches (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL, book_id uuid NOT NULL,
 statement_line_id uuid NOT NULL, journal_line_id uuid NOT NULL, amount_minor bigint NOT NULL CHECK(amount_minor>0),
 recorded_by uuid NOT NULL, recorded_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(organization_id,statement_line_id,journal_line_id),
 FOREIGN KEY(organization_id,book_id,statement_line_id) REFERENCES bank_statement_lines(organization_id,book_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,book_id,journal_line_id) REFERENCES accounting_journal_lines(organization_id,book_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(recorded_by) REFERENCES users(id) ON DELETE RESTRICT
);
CREATE INDEX bank_statement_lines_match_idx ON bank_statement_lines(organization_id,book_id,status,transaction_day);
CREATE INDEX bank_reconciliation_matches_journal_idx ON bank_reconciliation_matches(organization_id,book_id,journal_line_id);
ALTER TABLE bank_statements ENABLE ROW LEVEL SECURITY; ALTER TABLE bank_statements FORCE ROW LEVEL SECURITY;
ALTER TABLE bank_statement_lines ENABLE ROW LEVEL SECURITY; ALTER TABLE bank_statement_lines FORCE ROW LEVEL SECURITY;
ALTER TABLE bank_reconciliation_matches ENABLE ROW LEVEL SECURITY; ALTER TABLE bank_reconciliation_matches FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON bank_statements FOR ALL USING(organization_id=NULLIF(current_setting('app.organization_id',true),'')::uuid) WITH CHECK(organization_id=NULLIF(current_setting('app.organization_id',true),'')::uuid);
CREATE POLICY tenant_isolation ON bank_statement_lines FOR ALL USING(organization_id=NULLIF(current_setting('app.organization_id',true),'')::uuid) WITH CHECK(organization_id=NULLIF(current_setting('app.organization_id',true),'')::uuid);
CREATE POLICY tenant_isolation ON bank_reconciliation_matches FOR ALL USING(organization_id=NULLIF(current_setting('app.organization_id',true),'')::uuid) WITH CHECK(organization_id=NULLIF(current_setting('app.organization_id',true),'')::uuid);
CREATE POLICY rls_bypass ON bank_statements AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING(true) WITH CHECK(true);
CREATE POLICY rls_bypass ON bank_statement_lines AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING(true) WITH CHECK(true);
CREATE POLICY rls_bypass ON bank_reconciliation_matches AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING(true) WITH CHECK(true);
CREATE OR REPLACE FUNCTION bank_reconciliation_match_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE line_row bank_statement_lines%ROWTYPE; journal_row accounting_journal_lines%ROWTYPE; statement_row bank_statements%ROWTYPE;
        line_total bigint; journal_total bigint; signed_journal bigint;
BEGIN
 IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Reconciliation evidence is immutable' USING ERRCODE='23514'; END IF;
 SELECT * INTO line_row FROM bank_statement_lines WHERE id=NEW.statement_line_id AND organization_id=NEW.organization_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Bank statement line not found' USING ERRCODE='23514'; END IF;
 SELECT * INTO journal_row FROM accounting_journal_lines WHERE id=NEW.journal_line_id AND organization_id=NEW.organization_id AND book_id=NEW.book_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Journal line not found' USING ERRCODE='23514'; END IF;
 SELECT * INTO statement_row FROM bank_statements WHERE id=line_row.statement_id AND organization_id=NEW.organization_id;
 IF NOT FOUND OR line_row.book_id<>NEW.book_id OR statement_row.account_id<>journal_row.account_id OR
    ((line_row.amount_minor>0) <> (journal_row.debit_minor>journal_row.credit_minor)) THEN
   RAISE EXCEPTION 'Reconciliation match account or direction mismatch' USING ERRCODE='23514';
 END IF;
 SELECT COALESCE(sum(amount_minor),0) INTO line_total FROM bank_reconciliation_matches WHERE organization_id=NEW.organization_id AND statement_line_id=NEW.statement_line_id;
 SELECT COALESCE(sum(amount_minor),0) INTO journal_total FROM bank_reconciliation_matches WHERE organization_id=NEW.organization_id AND journal_line_id=NEW.journal_line_id;
 signed_journal := abs(journal_row.debit_minor-journal_row.credit_minor);
 IF line_total+NEW.amount_minor>abs(line_row.amount_minor) OR journal_total+NEW.amount_minor>signed_journal THEN
   RAISE EXCEPTION 'Reconciliation amount exceeds source balance' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER bank_reconciliation_match_guard BEFORE INSERT OR UPDATE OR DELETE ON bank_reconciliation_matches FOR EACH ROW EXECUTE FUNCTION bank_reconciliation_match_guard();
CREATE OR REPLACE FUNCTION bank_statement_immutable_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Imported bank statement source rows are immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER bank_statement_immutable_guard BEFORE UPDATE OR DELETE ON bank_statements FOR EACH ROW EXECUTE FUNCTION bank_statement_immutable_guard();
CREATE OR REPLACE FUNCTION bank_statement_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE matched bigint;
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Imported bank statement lines are immutable' USING ERRCODE='23514'; END IF;
 IF (to_jsonb(OLD)-'status') IS DISTINCT FROM (to_jsonb(NEW)-'status') THEN RAISE EXCEPTION 'Imported bank statement fields are immutable' USING ERRCODE='23514'; END IF;
 SELECT COALESCE(sum(amount_minor),0) INTO matched FROM bank_reconciliation_matches WHERE organization_id=NEW.organization_id AND statement_line_id=NEW.id;
 IF matched>abs(NEW.amount_minor) THEN RAISE EXCEPTION 'Bank statement match status exceeds statement amount' USING ERRCODE='23514'; END IF;
 IF matched=0 AND NEW.status<>'unmatched' OR matched=abs(NEW.amount_minor) AND NEW.status<>'matched' OR matched>0 AND matched<abs(NEW.amount_minor) AND NEW.status<>'partial' THEN
   RAISE EXCEPTION 'Bank statement match status must reflect posted allocations' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER bank_statement_line_guard BEFORE UPDATE OR DELETE ON bank_statement_lines FOR EACH ROW EXECUTE FUNCTION bank_statement_line_guard();
