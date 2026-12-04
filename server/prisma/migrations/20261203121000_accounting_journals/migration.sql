-- CreateEnum
CREATE TYPE "AccountingEventStatus" AS ENUM ('pending', 'posted', 'review');

-- CreateTable
CREATE TABLE "accounting_source_events" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "book_id" UUID NOT NULL,
    "source_kind" TEXT NOT NULL,
    "source_id" TEXT NOT NULL,
    "event_kind" TEXT NOT NULL,
    "source_version" INTEGER NOT NULL,
    "effective_day" DATE NOT NULL,
    "payload" JSONB NOT NULL,
    "payload_hash" TEXT NOT NULL,
    "status" "AccountingEventStatus" NOT NULL DEFAULT 'pending',
    "captured_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "accounting_source_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "accounting_journals" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "book_id" UUID NOT NULL,
    "period_id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "effective_day" DATE NOT NULL,
    "recorded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actor_id" UUID,
    "approval_id" UUID,

    CONSTRAINT "accounting_journals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "accounting_journal_lines" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "book_id" UUID NOT NULL,
    "journal_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "debit_minor" BIGINT NOT NULL DEFAULT 0,
    "credit_minor" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "accounting_journal_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "accounting_event_status_day_idx" ON "accounting_source_events"("organization_id", "book_id", "status", "effective_day");

-- CreateIndex
CREATE UNIQUE INDEX "accounting_source_events_organization_id_book_id_id_key" ON "accounting_source_events"("organization_id", "book_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "accounting_event_source_revision_key" ON "accounting_source_events"("organization_id", "book_id", "source_kind", "source_id", "event_kind", "source_version");

-- CreateIndex
CREATE INDEX "accounting_journal_period_day_idx" ON "accounting_journals"("organization_id", "book_id", "period_id", "effective_day");

-- CreateIndex
CREATE UNIQUE INDEX "accounting_journals_organization_id_book_id_id_key" ON "accounting_journals"("organization_id", "book_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "accounting_journals_organization_id_book_id_event_id_key" ON "accounting_journals"("organization_id", "book_id", "event_id");

-- CreateIndex
CREATE INDEX "accounting_line_journal_idx" ON "accounting_journal_lines"("organization_id", "book_id", "journal_id");

-- CreateIndex
CREATE UNIQUE INDEX "branches_tenant_id_key" ON "branches"("organization_id", "id");

-- AddForeignKey
ALTER TABLE "accounting_source_events" ADD CONSTRAINT "accounting_source_events_organization_id_book_id_fkey" FOREIGN KEY ("organization_id", "book_id") REFERENCES "accounting_books"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounting_journals" ADD CONSTRAINT "accounting_journals_organization_id_book_id_period_id_fkey" FOREIGN KEY ("organization_id", "book_id", "period_id") REFERENCES "accounting_periods"("organization_id", "book_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounting_journals" ADD CONSTRAINT "accounting_journals_organization_id_book_id_event_id_fkey" FOREIGN KEY ("organization_id", "book_id", "event_id") REFERENCES "accounting_source_events"("organization_id", "book_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounting_journal_lines" ADD CONSTRAINT "accounting_journal_lines_organization_id_book_id_journal_i_fkey" FOREIGN KEY ("organization_id", "book_id", "journal_id") REFERENCES "accounting_journals"("organization_id", "book_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounting_journal_lines" ADD CONSTRAINT "accounting_journal_lines_organization_id_book_id_account_i_fkey" FOREIGN KEY ("organization_id", "book_id", "account_id") REFERENCES "accounting_accounts"("organization_id", "book_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounting_journal_lines" ADD CONSTRAINT "accounting_journal_lines_organization_id_branch_id_fkey" FOREIGN KEY ("organization_id", "branch_id") REFERENCES "branches"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "accounting_journal_lines" ADD CONSTRAINT "accounting_line_one_positive_side"
    CHECK (("debit_minor" > 0 AND "credit_minor" = 0) OR ("credit_minor" > 0 AND "debit_minor" = 0));

DO $$
DECLARE table_name text;
BEGIN
    FOREACH table_name IN ARRAY ARRAY['accounting_source_events', 'accounting_journals', 'accounting_journal_lines'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
        EXECUTE format('CREATE POLICY accounting_tenant ON %I USING (organization_id = NULLIF(current_setting(''app.organization_id'', true), '''')::uuid) WITH CHECK (organization_id = NULLIF(current_setting(''app.organization_id'', true), '''')::uuid)', table_name);
    END LOOP;
END $$;

CREATE FUNCTION accounting_refuse_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Accounting record is immutable' USING ERRCODE = '23514';
END $$;

CREATE TRIGGER accounting_journal_immutable BEFORE UPDATE OR DELETE ON accounting_journals
    FOR EACH ROW EXECUTE FUNCTION accounting_refuse_change();
CREATE TRIGGER accounting_line_immutable BEFORE UPDATE OR DELETE ON accounting_journal_lines
    FOR EACH ROW EXECUTE FUNCTION accounting_refuse_change();

CREATE FUNCTION accounting_guard_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Accounting source event is immutable' USING ERRCODE = '23514';
    END IF;
    IF OLD.status = 'posted' OR (to_jsonb(OLD) - 'status') IS DISTINCT FROM (to_jsonb(NEW) - 'status') THEN
        RAISE EXCEPTION 'Accounting source evidence is immutable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER accounting_event_immutable BEFORE UPDATE OR DELETE ON accounting_source_events
    FOR EACH ROW EXECUTE FUNCTION accounting_guard_event();

CREATE FUNCTION accounting_guard_line_insert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM accounting_journals j JOIN accounting_source_events e
        ON (e.organization_id, e.book_id, e.id) = (j.organization_id, j.book_id, j.event_id)
        WHERE (j.organization_id, j.book_id, j.id) = (NEW.organization_id, NEW.book_id, NEW.journal_id)
          AND e.status <> 'posted'
    ) THEN
        RAISE EXCEPTION 'Journal is sealed or inaccessible' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER accounting_line_insert_guard BEFORE INSERT ON accounting_journal_lines
    FOR EACH ROW EXECUTE FUNCTION accounting_guard_line_insert();

CREATE FUNCTION accounting_check_journal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM accounting_source_events e
        WHERE (e.organization_id, e.book_id, e.id) = (NEW.organization_id, NEW.book_id, NEW.event_id)
          AND e.status = 'posted'
    ) OR NOT EXISTS (
        SELECT 1 FROM accounting_journal_lines l
        WHERE (l.organization_id, l.book_id, l.journal_id) = (NEW.organization_id, NEW.book_id, NEW.id)
        HAVING COUNT(*) >= 2 AND SUM(l.debit_minor) = SUM(l.credit_minor)
    ) THEN
        RAISE EXCEPTION 'Journal must balance and its event must be posted' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER accounting_journal_balance AFTER INSERT ON accounting_journals
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION accounting_check_journal();
