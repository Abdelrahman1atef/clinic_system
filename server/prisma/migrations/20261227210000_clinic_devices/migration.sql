-- 079 WP-04 T132-01 (multi-device): the machines a clinic admitted to its own network, and the single-use codes it admits them with.

CREATE TABLE "device_pairing_codes" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "code_hash" VARCHAR(64) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "redeemed_at" TIMESTAMPTZ(6),
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "device_pairing_codes_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "clinic_devices" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "root_fingerprint" VARCHAR(95) NOT NULL,
    "enrolled_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ(6),
    "revoked_at" TIMESTAMPTZ(6),
    "pairing_code_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "clinic_devices_pkey" PRIMARY KEY ("id")
);

-- A code is one row: the hash is what the exchange looks up, and two rows with one hash would be two doors from one key.
CREATE UNIQUE INDEX "device_pairing_codes_code_hash_key" ON "device_pairing_codes"("code_hash");
CREATE INDEX "device_pairing_codes_organization_id_expires_at_idx" ON "device_pairing_codes"("organization_id", "expires_at");
-- One device per code: a redeemed code cannot be redeemed again even if a second exchange is racing the first.
CREATE UNIQUE INDEX "clinic_devices_organization_id_pairing_code_id_key" ON "clinic_devices"("organization_id", "pairing_code_id");

-- The pairing code is identified inside its clinic, and the device's key carries the tenant: a device cannot point at another clinic's code.
CREATE UNIQUE INDEX "device_pairing_codes_organization_id_id_key" ON "device_pairing_codes"("organization_id", "id");
CREATE INDEX "clinic_devices_organization_id_revoked_at_idx" ON "clinic_devices"("organization_id", "revoked_at");

-- No cascade on either: a device is a record of an admission, and the pairing code is what the admission was made with. Both are KEEP - the clinic's
-- answer to "which machines joined this clinic, and when" outlives the machine, and deleting the clinic is the export's job, not a cascade's.
ALTER TABLE "device_pairing_codes" ADD CONSTRAINT "device_pairing_codes_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON UPDATE CASCADE;
ALTER TABLE "clinic_devices" ADD CONSTRAINT "clinic_devices_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON UPDATE CASCADE;
ALTER TABLE "clinic_devices" ADD CONSTRAINT "clinic_devices_organization_id_pairing_code_id_fkey"
    FOREIGN KEY ("organization_id", "pairing_code_id") REFERENCES "device_pairing_codes"("organization_id", "id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 028 (R1): the tenant policy, like every clinic table.
ALTER TABLE "device_pairing_codes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "device_pairing_codes" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "device_pairing_codes" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY rls_bypass ON "device_pairing_codes" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

ALTER TABLE "clinic_devices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "clinic_devices" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "clinic_devices" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY rls_bypass ON "clinic_devices" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

-- The device's key to its pairing code is composite, so it carries the tenant itself and ensure_parent_tenant_guards() has nothing to add for it
-- (the function guards single-column keys with a trigger; a composite key refuses the crossing key in the database). Called anyway, because every
-- migration that adds a foreign key calls it: it is idempotent, and it keeps the catalogue honest about the keys that remain single-column.
SELECT public.ensure_parent_tenant_guards();
