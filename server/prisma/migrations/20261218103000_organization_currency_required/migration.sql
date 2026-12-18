-- rollback-safe: drops two column defaults and rewrites the currency of rows still carrying the old default. No column is dropped or narrowed; the previous state
-- is one ALTER ... SET DEFAULT away.
--
-- #250: a clinic's currency is never defaulted silently. The default was 'SAR', so a clinic that never opened its billing settings printed riyals on its first
-- invoice. From here the currency is a value the clinic chose, and the default is gone so a creation path that forgets it fails at the database rather than in
-- front of a patient.
--
-- **The stop is safe because Prisma runs each migration inside a transaction**, not because of the order of the statements below: the RAISE aborts the migration
-- and the UPDATEs above it roll back with it. A reader who runs this file with `psql -f` gets no such protection and can be left with a half-converted table -
-- run it through `prisma migrate deploy`, or wrap it yourself.
--
-- Existing rows: the only organisations that exist are demo and seed rows. Their currency is derived from the country they already carry, and a row whose country
-- this migration cannot map stops the migration rather than being given a currency nobody chose. There is deliberately no 'SAR' fallback here.
ALTER TABLE "organizations" ALTER COLUMN "currency" DROP DEFAULT;
ALTER TABLE "organizations" ALTER COLUMN "country" DROP DEFAULT;

DO $$
DECLARE
  by_country CONSTANT jsonb := jsonb_build_object(
    'SA', 'SAR', 'AE', 'AED', 'EG', 'EGP', 'KW', 'KWD', 'QA', 'QAR', 'BH', 'BHD', 'OM', 'OMR',
    'JO', 'JOD', 'LB', 'LBP', 'IQ', 'IQD', 'MA', 'MAD', 'TN', 'TND', 'DZ', 'DZD', 'LY', 'LYD',
    'SD', 'SDG', 'YE', 'YER', 'TR', 'TRY', 'GB', 'GBP', 'US', 'USD', 'DE', 'EUR', 'FR', 'EUR'
  );
  row_record RECORD;
  derived TEXT;
BEGIN
  FOR row_record IN SELECT id, country, currency FROM "organizations" LOOP
    IF row_record.country IS NULL OR btrim(row_record.country) = '' THEN
      RAISE EXCEPTION 'organization % has no country, so its currency cannot be derived (#250)', row_record.id;
    END IF;
    derived := by_country ->> upper(btrim(row_record.country));
    IF derived IS NULL THEN
      RAISE EXCEPTION 'organization % is in country %, which this migration cannot map to a currency; set it by hand before migrating (#250)', row_record.id, row_record.country;
    END IF;
    IF row_record.currency IS DISTINCT FROM derived THEN
      UPDATE "organizations" SET currency = derived WHERE id = row_record.id;
    END IF;
  END LOOP;
END $$;
