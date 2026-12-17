-- T039-01 (079 WP-05): the state a recovered installation is in, and the watermark that invalidates the sessions minted before a restore.
--
-- One row, no tenant column: this is a fact about the installation, not about an organization, so it carries no RLS policy (there is nothing
-- to scope) and it must not live in `platform_settings`, which the application role deliberately holds no privilege on (db-roles.ts,
-- PLATFORM_ONLY_TABLES). It travels in the backup dump, so a restored copy carries the state it was taken in and a restart cannot make a
-- recovered installation writable.
--
-- Named plural like every other table (FR-012, spec App. A): the single-row constraint below, not the name, is what says there is one row.
CREATE TABLE "installation_states" (
    "id" VARCHAR(20) NOT NULL DEFAULT 'installation',
    "mode" VARCHAR(20) NOT NULL DEFAULT 'live',
    "armed_at" TIMESTAMP(3),
    "session_epoch" TIMESTAMP(3),
    "operator" VARCHAR(120),
    "reason" VARCHAR(400),
    "activated_at" TIMESTAMP(3),
    "activated_by" VARCHAR(120),
    "activation_reason" VARCHAR(400),
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "installation_states_pkey" PRIMARY KEY ("id")
);

-- One row, ever. The check keeps a second installation row from being created by a stray INSERT.
ALTER TABLE "installation_states" ADD CONSTRAINT "installation_states_single_row" CHECK ("id" = 'installation');

INSERT INTO "installation_states" ("id", "mode") VALUES ('installation', 'live') ON CONFLICT ("id") DO NOTHING;
