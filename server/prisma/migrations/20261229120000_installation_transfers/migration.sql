-- T132 (079 WP-04): the record of a clinic moving to a new host, and which certificate is current.
--
-- Two tables, no tenant column: both are facts about the installation rather than about an organization, so neither carries an RLS policy - the
-- same shape `installation_states` uses for the same reason.
--
-- **What this is not.** It does not prove an unreachable old host is fenced. It proves the record is coherent: one certificate is current for
-- an installation, a promotion needs an approved record, and the record cannot be written by the host it demotes. A machine that comes back
-- with its own workstations and no trusted evidence independent of them is a case the operator's procedure covers (docs/operations/transfer.md),
-- not this table. §19.5, master-plan-r3.md:1866: "Where the previous host cannot be contacted, avoid claiming immediate remote fencing."
--
-- **Why the certificate rather than a number.** §19.6 (master-plan-r3.md:1873) requires "a trusted revision floor independent of restored
-- snapshots". A certificate is machine state, so restoring an older backup cannot roll it back, and the thumbprint a workstation already pins
-- through the pairing exchange is that floor. A counter in a dump would be a floor a restore can rewind.

CREATE TABLE "installation_transfers" (
    "id" VARCHAR(36) NOT NULL,
    "from_installation" VARCHAR(120) NOT NULL,
    "to_installation" VARCHAR(120) NOT NULL,
    -- The thumbprint that becomes current. Not nullable: a transfer whose certificate is unknown is not a transfer.
    "certificate_thumbprint" VARCHAR(64) NOT NULL,
    -- History only. Nothing authorises on this column; it is what the record can say about the machine it demoted.
    "previous_thumbprint" VARCHAR(64),
    "recovery_point" VARCHAR(400),
    "backup_age_seconds" INTEGER,
    "state" VARCHAR(20) NOT NULL DEFAULT 'requested',
    -- The owner's commercial conditions. Null means none have been agreed, which is not the same as "no fee".
    "terms" JSONB,
    "requested_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "requested_by" VARCHAR(120),
    "approved_at" TIMESTAMP(3),
    "approved_by" VARCHAR(120),
    "approved_reason" VARCHAR(400),
    "completed_at" TIMESTAMP(3),
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "installation_transfers_pkey" PRIMARY KEY ("id")
);

-- A state is one of four, and a fifth is refused by the database rather than by a reader's assumption.
ALTER TABLE "installation_transfers" ADD CONSTRAINT "installation_transfers_state"
    CHECK ("state" IN ('requested', 'approved', 'completed', 'abandoned'));

-- An approval has a person behind it, and the record says so rather than being approved by nobody.
ALTER TABLE "installation_transfers" ADD CONSTRAINT "installation_transfers_approved_by_person"
    CHECK ("state" <> 'approved' OR ("approved_at" IS NOT NULL AND "approved_by" IS NOT NULL));

CREATE INDEX "installation_transfers_state_idx" ON "installation_transfers" ("state");

-- One certificate per installation is current at a time, and the database is what says so: two current rows cannot exist even under a bad write,
-- which is stronger than a rule asking the writer to be careful. Prior fingerprints stay in this table for history and are never an authorisation.
CREATE TABLE "installation_certificates" (
    "id" VARCHAR(36) NOT NULL,
    "installation" VARCHAR(120) NOT NULL,
    "thumbprint" VARCHAR(64) NOT NULL,
    "is_current" BOOLEAN NOT NULL DEFAULT false,
    "recorded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "retired_at" TIMESTAMP(3),
    "transfer_id" VARCHAR(36),

    CONSTRAINT "installation_certificates_pkey" PRIMARY KEY ("id")
);

-- The partial unique index: at most one current row per installation, enforced by the engine rather than by the writer.
CREATE UNIQUE INDEX "installation_certificates_current" ON "installation_certificates" ("installation") WHERE "is_current";

-- The same thumbprint cannot be recorded twice for one installation, current or not: a repeat is a bug, not a history.
CREATE UNIQUE INDEX "installation_certificates_thumbprint" ON "installation_certificates" ("installation", "thumbprint");

CREATE INDEX "installation_certificates_installation_idx" ON "installation_certificates" ("installation");
