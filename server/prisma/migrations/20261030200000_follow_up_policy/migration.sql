-- MVP v1.54 §5, §8 rule 18, §9 rule 23 (feature 054, owner decisions 2026-10-30 and the owner review of 2026-10-31): the visit category is
-- fixed at the arrival (appointments.visit_category); the follow-up right lives in its own records - follow_up_entitlements (one per
-- new-consultation arrival) and follow_up_redemptions (one per follow-up arrival that uses it). Additive + data steps.
-- Rollback: prisma/rollback/20261030200000_follow_up_policy.sql.
ALTER TABLE "appointments" ADD COLUMN "visit_category" "VisitCategory";
ALTER TABLE "organizations" ADD COLUMN "follow_up_policy_confirmed_at" TIMESTAMP(3);

-- Data step 1a: an arrived appointment takes the category fixed on its live visit.
UPDATE "appointments" a
SET "visit_category" = (
  SELECT e."visit_category" FROM "encounters" e
  WHERE e."appointment_id" = a."id" AND e."status" <> 'cancelled'
  ORDER BY e."start_time" ASC LIMIT 1
)
WHERE a."status" IN ('awaiting_payment', 'checked_in', 'in_progress', 'completed')
  AND EXISTS (SELECT 1 FROM "encounters" e WHERE e."appointment_id" = a."id" AND e."status" <> 'cancelled');

-- Data step 1b: an arrived appointment without a visit counts as a new consultation when its check-in invoice has a live
-- consultation line; otherwise it stays NULL (not counted).
UPDATE "appointments" a
SET "visit_category" = 'new_consultation'
WHERE a."visit_category" IS NULL
  AND a."status" IN ('awaiting_payment', 'checked_in', 'in_progress', 'completed')
  AND EXISTS (
    SELECT 1 FROM "invoices" i
    JOIN "invoice_items" l ON l."invoice_id" = i."id"
    WHERE i."appointment_id" = a."id" AND i."status" <> 'cancelled' AND l."line_kind" = 'consultation'
  );

CREATE TABLE "follow_up_entitlements" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid,
    "patient_id" UUID NOT NULL,
    "provider_id" UUID NOT NULL,
    "anchor_appointment_id" UUID NOT NULL,
    "window_days" SMALLINT NOT NULL,
    "allowed_count" SMALLINT,
    "fee_snapshot" DECIMAL(13,3),
    "starts_on" DATE NOT NULL,
    "ends_on" DATE NOT NULL,
    "closed_at" TIMESTAMP(3),
    "closed_reason" VARCHAR(20),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "follow_up_entitlements_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "follow_up_entitlements_anchor_appointment_id_key" ON "follow_up_entitlements"("anchor_appointment_id");
CREATE INDEX "follow_up_entitlements_organization_id_idx" ON "follow_up_entitlements"("organization_id");
CREATE INDEX "follow_up_entitlements_patient_id_provider_id_starts_on_idx" ON "follow_up_entitlements"("patient_id", "provider_id", "starts_on");
ALTER TABLE "follow_up_entitlements" ADD CONSTRAINT "follow_up_entitlements_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "follow_up_entitlements" ADD CONSTRAINT "follow_up_entitlements_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "follow_up_entitlements" ADD CONSTRAINT "follow_up_entitlements_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "follow_up_entitlements" ADD CONSTRAINT "follow_up_entitlements_anchor_appointment_id_fkey" FOREIGN KEY ("anchor_appointment_id") REFERENCES "appointments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "follow_up_entitlements" ADD CONSTRAINT "follow_up_entitlements_window_check" CHECK ("window_days" BETWEEN 1 AND 365 AND "ends_on" >= "starts_on");
ALTER TABLE "follow_up_entitlements" ADD CONSTRAINT "follow_up_entitlements_allowed_check" CHECK ("allowed_count" IS NULL OR "allowed_count" BETWEEN 1 AND 20);

CREATE TABLE "follow_up_redemptions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid,
    "entitlement_id" UUID NOT NULL,
    "appointment_id" UUID NOT NULL,
    "sequence" SMALLINT NOT NULL,
    "redeemed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "follow_up_redemptions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "follow_up_redemptions_appointment_id_key" ON "follow_up_redemptions"("appointment_id");
CREATE UNIQUE INDEX "follow_up_redemptions_entitlement_id_sequence_key" ON "follow_up_redemptions"("entitlement_id", "sequence");
CREATE INDEX "follow_up_redemptions_organization_id_idx" ON "follow_up_redemptions"("organization_id");
ALTER TABLE "follow_up_redemptions" ADD CONSTRAINT "follow_up_redemptions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "follow_up_redemptions" ADD CONSTRAINT "follow_up_redemptions_entitlement_id_fkey" FOREIGN KEY ("entitlement_id") REFERENCES "follow_up_entitlements"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "follow_up_redemptions" ADD CONSTRAINT "follow_up_redemptions_appointment_id_fkey" FOREIGN KEY ("appointment_id") REFERENCES "appointments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "follow_up_redemptions" ADD CONSTRAINT "follow_up_redemptions_sequence_check" CHECK ("sequence" >= 1);

-- Row-level security: every record belongs to one organisation.
ALTER TABLE "follow_up_entitlements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "follow_up_entitlements" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "follow_up_entitlements" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
ALTER TABLE "follow_up_redemptions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "follow_up_redemptions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "follow_up_redemptions" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);

-- Data step 1c (per organisation, row-level security applies): an entitlement for every counted new-consultation arrival, with the
-- clinic's policy as it is now (FR-004a) and no fee (not known), then a redemption for every follow-up arrival, in arrival order,
-- attached to the latest earlier new-consultation arrival of the same patient and provider.
DO $$
DECLARE org RECORD;
BEGIN
  FOR org IN SELECT "id", "follow_up_window_days", "free_follow_ups" FROM "organizations" LOOP
    PERFORM set_config('app.organization_id', org."id"::text, true);

    INSERT INTO "follow_up_entitlements" ("id", "organization_id", "patient_id", "provider_id", "anchor_appointment_id", "window_days", "allowed_count", "starts_on", "ends_on")
    SELECT gen_random_uuid(), org."id", a."patient_id", a."provider_id", a."id", org."follow_up_window_days", org."free_follow_ups", a."date",
           (a."date" + org."follow_up_window_days")
    FROM "appointments" a
    WHERE a."organization_id" = org."id" AND a."visit_category" = 'new_consultation'
    ON CONFLICT ("anchor_appointment_id") DO NOTHING;

    INSERT INTO "follow_up_redemptions" ("id", "organization_id", "entitlement_id", "appointment_id", "sequence")
    SELECT gen_random_uuid(), org."id", x."entitlement_id", x."appointment_id",
           (ROW_NUMBER() OVER (PARTITION BY x."entitlement_id" ORDER BY x."date", x."created_at", x."appointment_id"))::smallint
    FROM (
      SELECT f."id" AS appointment_id, f."date", f."created_at",
             (SELECT en."id" FROM "follow_up_entitlements" en
              JOIN "appointments" an ON an."id" = en."anchor_appointment_id"
              WHERE en."patient_id" = f."patient_id" AND en."provider_id" = f."provider_id"
                AND (an."date", an."created_at") < (f."date", f."created_at")
              ORDER BY an."date" DESC, an."created_at" DESC LIMIT 1) AS entitlement_id
      FROM "appointments" f
      WHERE f."organization_id" = org."id" AND f."visit_category" = 'follow_up'
    ) x
    WHERE x."entitlement_id" IS NOT NULL
    ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.organization_id', '', true);
END $$;

-- Data step 2: 052's Finish setup item was done where the allowance was chosen.
UPDATE "organizations" SET "follow_up_policy_confirmed_at" = now() WHERE "free_follow_ups" IS NOT NULL AND "follow_up_policy_confirmed_at" IS NULL;

CREATE INDEX "appointments_patient_provider_category_idx" ON "appointments" ("patient_id", "provider_id", "visit_category", "date");
