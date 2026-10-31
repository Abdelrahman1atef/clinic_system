-- MVP v1.54 §5, §8 rule 18, §9 rule 23 (feature 054, owner decisions 2026-10-30): the visit category is fixed at the arrival.
-- Additive columns + two data steps. Rollback: prisma/rollback/20261030200000_follow_up_policy.sql.
ALTER TABLE "appointments" ADD COLUMN "visit_category" "VisitCategory";
ALTER TABLE "appointments" ADD COLUMN "follow_up_window_days_snapshot" SMALLINT;
ALTER TABLE "appointments" ADD COLUMN "free_follow_ups_snapshot" SMALLINT;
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

-- Data step 1c: the policy of the clinic as it is now, on every counted new consultation (FR-004a).
UPDATE "appointments" a
SET "follow_up_window_days_snapshot" = o."follow_up_window_days", "free_follow_ups_snapshot" = o."free_follow_ups"
FROM "organizations" o
WHERE o."id" = a."organization_id" AND a."visit_category" = 'new_consultation';

-- Data step 2: 052's Finish setup item was done where the allowance was chosen.
UPDATE "organizations" SET "follow_up_policy_confirmed_at" = now() WHERE "free_follow_ups" IS NOT NULL AND "follow_up_policy_confirmed_at" IS NULL;

CREATE INDEX "appointments_patient_provider_category_idx" ON "appointments" ("patient_id", "provider_id", "visit_category", "date");
