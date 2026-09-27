-- 013 audit-bug-fixes, B008-1 (MVP v1.5 §7 rule 3): phone numbers are compared in one canonical international
-- form. "phone" (as typed, shown to users) is untouched; "phone_normalized" is used only for matching.
-- canonical_phone() mirrors server/src/shared/phone.ts canonicalPhone() — parity asserted by
-- tests/patients/phone.test.ts. If the dialling map changes, CREATE OR REPLACE it and re-run the UPDATE in a
-- new migration, together with the TypeScript map.

ALTER TABLE "patients" ADD COLUMN "phone_normalized" TEXT;

CREATE OR REPLACE FUNCTION canonical_phone(raw TEXT, country TEXT) RETURNS TEXT AS $$
DECLARE
  digits TEXT := regexp_replace(coalesce(raw, ''), '\D', '', 'g');
  plan RECORD;
BEGIN
  IF digits = '' THEN RETURN NULL; END IF;
  IF left(btrim(raw), 1) = '+' THEN RETURN '+' || digits; END IF;
  IF left(digits, 2) = '00' THEN RETURN '+' || substr(digits, 3); END IF;
  SELECT * INTO plan FROM (VALUES
    ('SA', '966', ARRAY[9], true),
    ('AE', '971', ARRAY[8, 9], true),
    ('KW', '965', ARRAY[8], false),
    ('QA', '974', ARRAY[8], false),
    ('BH', '973', ARRAY[8], false),
    ('OM', '968', ARRAY[8], false),
    ('EG', '20', ARRAY[8, 9, 10], true),
    ('JO', '962', ARRAY[8, 9], true)
  ) AS c(iso, code, nsn, trunk) WHERE c.iso = upper(btrim(coalesce(country, '')));
  IF NOT FOUND THEN RETURN digits; END IF;
  IF plan.trunk AND left(digits, 1) = '0' AND length(digits) - 1 = ANY(plan.nsn) THEN
    RETURN '+' || plan.code || substr(digits, 2);
  END IF;
  IF left(digits, length(plan.code)) = plan.code AND length(digits) - length(plan.code) = ANY(plan.nsn) THEN
    RETURN '+' || digits;
  END IF;
  IF length(digits) = ANY(plan.nsn) THEN RETURN '+' || plan.code || digits; END IF;
  RETURN digits;
END;
$$ LANGUAGE plpgsql IMMUTABLE;

-- Backfill: every patient has a branch and every branch a country (both NOT NULL).
UPDATE "patients" p SET "phone_normalized" = canonical_phone(p."phone", b."country")
FROM "branches" b WHERE b."id" = p."branch_id";

CREATE INDEX "patients_phone_normalized_idx" ON "patients"("phone_normalized");
