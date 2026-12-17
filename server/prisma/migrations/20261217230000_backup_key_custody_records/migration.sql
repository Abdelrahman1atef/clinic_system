-- T038-02 (079 WP-05): custody of the backup key, on the record.
--
-- NAMING, at the top because this is the line that keeps being missed: a table name must match /^[a-z][a-z0-9_]*s$/ (snake_case plural,
-- `tests/architecture/naming.test.ts`), and a name the domain cannot pluralise goes in that test's exception list with a reason. This table was
-- first created as `backup_key_custody`, which ends in `y` and failed the rule - so it is `backup_key_custody_records`.
--
-- The decision this encodes (OD-13/OD-34, 17 Dec, recorded as the product's with the owner informed): the clinic holds the age private key in a
-- form the product never stores, keeps a second copy in a separate physical place, has performed the recovery once at installation, and any
-- change of custody needs two named people from the clinic.
--
-- The product cannot verify a drawer, a safe, or a second building. So the row keeps the two kinds of fact apart, column by column, and never
-- merges them into one status: `proven_*` is what this installation checked itself, `attested_*` is what the clinic says. A screen that showed
-- "second copy: yes" as if we had checked it would be the defect this split exists to prevent.
--
-- Append-only: the newest row is the current state, and an earlier row is never edited. No organisation column - a backup key belongs to the
-- installation - so this table joins the reviewed RLS exempt list, and `db-roles.ts` leaves `clinic_app` able to read it and not write it.
CREATE TABLE "backup_key_custody_records" (
    "id" UUID NOT NULL,
    -- Insertion order, strictly monotonic. `recorded_at` is a wall clock and two rows recorded in the same millisecond ordered arbitrarily by a
    -- random UUID; the newest row is the current state, so "newest" has to be a fact rather than a tie-break.
    "recorded_seq" BIGSERIAL NOT NULL,
    "recorded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "recorded_by" VARCHAR(120) NOT NULL,
    "kind" VARCHAR(20) NOT NULL,
    -- The age recipient this record is about, and the one it replaced on a change.
    "recipient" VARCHAR(200) NOT NULL,
    "previous_recipient" VARCHAR(200),
    -- Dual authorization: two named people from the clinic, and they must be two people.
    "approver_one" VARCHAR(120),
    "approver_two" VARCHAR(120),
    "reason" VARCHAR(400),
    -- Proven by the installation.
    "proven_recipient_matches_env" BOOLEAN,
    "proven_drill_at" TIMESTAMP(3),
    -- Attested by the clinic.
    "attested_second_copy" BOOLEAN,
    "attested_second_copy_place" VARCHAR(200),
    "attested_holder_primary" VARCHAR(120),
    "attested_holder_second" VARCHAR(120),
    "attested_checked_at" TIMESTAMP(3),

    CONSTRAINT "backup_key_custody_records_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "backup_key_custody_records_kind_check" CHECK ("kind" IN ('established', 'change', 'drill', 'lost')),
    -- A change of custody is the thing the owner asked to be authorized by two people. The database refuses it otherwise: a single approver, the
    -- same person twice, or a change that does not say what it replaced is not a record of dual authorization.
    CONSTRAINT "backup_key_custody_records_change_check" CHECK (
        "kind" <> 'change' OR (
            "previous_recipient" IS NOT NULL
            AND "approver_one" IS NOT NULL AND "approver_two" IS NOT NULL
            -- Compared the way `backup-key.rules.ts` compares them: case and surrounding spaces do not make two people out of one.
            AND lower(btrim("approver_one")) <> lower(btrim("approver_two"))
        )
    ),
    -- A drill row is a claim that a recovery was performed, so it carries when.
    CONSTRAINT "backup_key_custody_records_drill_check" CHECK ("kind" <> 'drill' OR "proven_drill_at" IS NOT NULL),
    -- Losing every copy is a state the clinic must be able to record and the screen must be able to say. It carries why.
    CONSTRAINT "backup_key_custody_records_lost_check" CHECK ("kind" <> 'lost' OR "reason" IS NOT NULL)
);

CREATE INDEX "backup_key_custody_records_recorded_at_idx" ON "backup_key_custody_records" ("recorded_at" DESC);
