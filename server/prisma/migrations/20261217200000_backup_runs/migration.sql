-- T071-02 (079 WP-05): what a backup run did, so the clinic can read it on a screen it opens instead of in a container log nobody sees.
--
-- No organisation column: a backup covers the whole installation, not a tenant, so there is nothing for a row-level policy to scope. It is
-- written by the backup container (clinic_bypass) and read by the application, which is why `db-roles.ts` takes INSERT/UPDATE/DELETE away from
-- clinic_app and leaves SELECT - the same shape `installation_states` uses.
--
-- `id` carries no database default on purpose: the model's `@default(uuid())` generates it in the client, and a database default the schema does
-- not declare is drift (`check-schema-drift.mjs` reports it as an altered column). The backup container's INSERT asks for `gen_random_uuid()`
-- itself.
--
-- `outcome` is a string with a CHECK rather than an enum: this table is written by a shell script through psql, and a mistyped value should be
-- refused by the database rather than silently stored.
CREATE TABLE "backup_runs" (
    "id" UUID NOT NULL,
    "started_at" TIMESTAMP(3) NOT NULL,
    "finished_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "outcome" VARCHAR(16) NOT NULL,
    "reason" VARCHAR(64),
    "detail" VARCHAR(500),
    "target_kind" VARCHAR(16) NOT NULL DEFAULT 'local',
    "documents" INTEGER NOT NULL DEFAULT 0,
    "dump_bytes" BIGINT,
    "manifest_digest" VARCHAR(128),

    CONSTRAINT "backup_runs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "backup_runs_outcome_check" CHECK ("outcome" IN ('success', 'failed')),
    CONSTRAINT "backup_runs_target_check" CHECK ("target_kind" IN ('local', 'remote')),
    -- A failed run says why; a success does not carry a failure reason. Both halves matter: a failed row with no reason is the one a clinic
    -- cannot act on, and a success with a reason would make "the last failure" meaningless.
    CONSTRAINT "backup_runs_reason_check" CHECK (
        ("outcome" = 'failed' AND "reason" IS NOT NULL) OR ("outcome" = 'success' AND "reason" IS NULL)
    )
);

CREATE INDEX "backup_runs_finished_at_idx" ON "backup_runs" ("finished_at" DESC);
-- The clinic screen reads the newest success and the newest failure, so the pair is indexed together.
CREATE INDEX "backup_runs_outcome_finished_at_idx" ON "backup_runs" ("outcome", "finished_at" DESC);
