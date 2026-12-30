-- T132 (079 WP-04): the two promises a transfer keeps, kept apart.
--
-- §6 of the design, and `master-plan-r3.md` §19.4: **downtime** is measured from the moment the old host was fenced to the moment the
-- replacement serves, and **backup age** is how old the recovery point was when the transfer started. They are two numbers because they are
-- two promises - a single "recovery took X" merges an outage with a data-loss window, and it is the number a person would quote to a clinic.
--
-- `backup_age_seconds` already exists: it is written when the transfer is recorded, from the recovery point the transfer starts at. These two
-- columns are what the promotion and the activation add.
--
-- `fence_closed_at` is written by the promotion - the moment the replacement took the clinic over and the old host stopped being the
-- authority - and `downtime_seconds` is written by the activation, as the difference between that instant and the activation. Null on a
-- transfer that has not been promoted, which is why neither column is `NOT NULL`: a record that has not happened yet has no duration.

ALTER TABLE "installation_transfers" ADD COLUMN "fence_closed_at" TIMESTAMP(3);
ALTER TABLE "installation_transfers" ADD COLUMN "downtime_seconds" INTEGER;

-- A downtime is a duration: it cannot be negative, and a row that says otherwise is a clock that moved rather than a clinic that was down.
ALTER TABLE "installation_transfers" ADD CONSTRAINT "installation_transfers_downtime_not_negative"
    CHECK ("downtime_seconds" IS NULL OR "downtime_seconds" >= 0);

-- T132 slice 3: isolation is evidence, and an attestation is recorded as an attestation.
--
-- Completion is not isolation: a `completed` row says the clinic changed hands in the database, not that the old machine stopped writing.
-- `fence_closed_at` above is an observed moment, written by the promotion. These three columns are what an operator supplies when no such
-- moment was observed: who said the old host was isolated, when they said it, and what they did. `downtime_seconds` stays null for such a
-- record, because nobody observed the moment it stopped.
--
-- Who may attest is OD-33's question and remains open; this records an attester without inventing an authority. No row is touched by this
-- migration: a transfer completed before these columns existed carries null in all three, and that is the correct state - there is no trusted
-- evidence to backfill from, and inferring one from `completed_at` would put an unobserved fact where a measured one belongs.

ALTER TABLE "installation_transfers" ADD COLUMN "isolation_attested_by" VARCHAR(120);
ALTER TABLE "installation_transfers" ADD COLUMN "isolation_attested_at" TIMESTAMP(3);
ALTER TABLE "installation_transfers" ADD COLUMN "isolation_attestation" VARCHAR(400);

-- An attestation has a person and a moment behind it, or it is not one - and a blank string is not a person: the database refuses what the
-- command refuses, rather than relying on the command to have done it.
ALTER TABLE "installation_transfers" ADD CONSTRAINT "installation_transfers_attestation_complete"
    CHECK ("isolation_attested_by" IS NULL OR (
        "isolation_attested_at" IS NOT NULL
        AND "isolation_attestation" IS NOT NULL
        AND length(btrim("isolation_attested_by")) > 0
        AND length(btrim("isolation_attestation")) > 0
    ));
