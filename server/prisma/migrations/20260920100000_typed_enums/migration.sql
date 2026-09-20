-- Feature 001-foundation-hardening (FR-005a): convert the seven free-text
-- status/type columns owned by the existing modules to typed enums.
--
-- Hand-edited from `prisma migrate diff` output: Prisma's generated SQL drops
-- and re-adds each column (destroying data). This version
--   1. guards every column and aborts listing offending rows if any value is
--      outside the allowed set (edge case "unexpected status values"),
--   2. converts in place with USING (col::text::enum) so rows are preserved,
--   3. restores each column default.
-- Room / Service / Appointment columns are intentionally untouched (Q1).

-- CreateEnum
CREATE TYPE "OrganizationStatus" AS ENUM ('active', 'suspended');

-- CreateEnum
CREATE TYPE "BranchStatus" AS ENUM ('active', 'inactive');

-- CreateEnum
CREATE TYPE "UserStatus" AS ENUM ('active', 'inactive', 'suspended');

-- CreateEnum
CREATE TYPE "PatientStatus" AS ENUM ('active', 'inactive', 'deceased');

-- CreateEnum
CREATE TYPE "Gender" AS ENUM ('male', 'female', 'other');

-- CreateEnum
CREATE TYPE "BloodType" AS ENUM ('A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-');

-- CreateEnum
CREATE TYPE "ReferralSource" AS ENUM ('walk_in', 'social_media', 'referral', 'insurance', 'advertising', 'other');

-- Guard: Organization.status
DO $$
DECLARE bad TEXT;
BEGIN
  SELECT string_agg(format('%s=%L', id, status), ', ') INTO bad
  FROM (SELECT id, status FROM "Organization" WHERE status IS NOT NULL AND status NOT IN ('active', 'suspended') LIMIT 20) t;
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'Invalid Organization.status values (allowed: active, suspended): %', bad;
  END IF;
END $$;

-- Guard: Branch.status
DO $$
DECLARE bad TEXT;
BEGIN
  SELECT string_agg(format('%s=%L', id, status), ', ') INTO bad
  FROM (SELECT id, status FROM "Branch" WHERE status IS NOT NULL AND status NOT IN ('active', 'inactive') LIMIT 20) t;
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'Invalid Branch.status values (allowed: active, inactive): %', bad;
  END IF;
END $$;

-- Guard: User.status
DO $$
DECLARE bad TEXT;
BEGIN
  SELECT string_agg(format('%s=%L', id, status), ', ') INTO bad
  FROM (SELECT id, status FROM "User" WHERE status IS NOT NULL AND status NOT IN ('active', 'inactive', 'suspended') LIMIT 20) t;
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'Invalid User.status values (allowed: active, inactive, suspended): %', bad;
  END IF;
END $$;

-- Guard: Patient.status
DO $$
DECLARE bad TEXT;
BEGIN
  SELECT string_agg(format('%s=%L', id, status), ', ') INTO bad
  FROM (SELECT id, status FROM "Patient" WHERE status IS NOT NULL AND status NOT IN ('active', 'inactive', 'deceased') LIMIT 20) t;
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'Invalid Patient.status values (allowed: active, inactive, deceased): %', bad;
  END IF;
END $$;

-- Guard: Patient.gender
DO $$
DECLARE bad TEXT;
BEGIN
  SELECT string_agg(format('%s=%L', id, gender), ', ') INTO bad
  FROM (SELECT id, gender FROM "Patient" WHERE gender IS NOT NULL AND gender NOT IN ('male', 'female', 'other') LIMIT 20) t;
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'Invalid Patient.gender values (allowed: male, female, other): %', bad;
  END IF;
END $$;

-- Guard: Patient.blood_type
DO $$
DECLARE bad TEXT;
BEGIN
  SELECT string_agg(format('%s=%L', id, blood_type), ', ') INTO bad
  FROM (SELECT id, blood_type FROM "Patient" WHERE blood_type IS NOT NULL AND blood_type NOT IN ('A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-') LIMIT 20) t;
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'Invalid Patient.blood_type values (allowed: A+, A-, B+, B-, AB+, AB-, O+, O-): %', bad;
  END IF;
END $$;

-- Guard: Patient.referral_source
DO $$
DECLARE bad TEXT;
BEGIN
  SELECT string_agg(format('%s=%L', id, referral_source), ', ') INTO bad
  FROM (SELECT id, referral_source FROM "Patient" WHERE referral_source IS NOT NULL AND referral_source NOT IN ('walk_in', 'social_media', 'referral', 'insurance', 'advertising', 'other') LIMIT 20) t;
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'Invalid Patient.referral_source values (allowed: walk_in, social_media, referral, insurance, advertising, other): %', bad;
  END IF;
END $$;

-- Convert in place (rows preserved)
ALTER TABLE "Organization"
  ALTER COLUMN "status" DROP DEFAULT,
  ALTER COLUMN "status" TYPE "OrganizationStatus" USING ("status"::text::"OrganizationStatus"),
  ALTER COLUMN "status" SET DEFAULT 'active';

ALTER TABLE "Branch"
  ALTER COLUMN "status" DROP DEFAULT,
  ALTER COLUMN "status" TYPE "BranchStatus" USING ("status"::text::"BranchStatus"),
  ALTER COLUMN "status" SET DEFAULT 'active';

ALTER TABLE "User"
  ALTER COLUMN "status" DROP DEFAULT,
  ALTER COLUMN "status" TYPE "UserStatus" USING ("status"::text::"UserStatus"),
  ALTER COLUMN "status" SET DEFAULT 'active';

ALTER TABLE "Patient"
  ALTER COLUMN "status" DROP DEFAULT,
  ALTER COLUMN "status" TYPE "PatientStatus" USING ("status"::text::"PatientStatus"),
  ALTER COLUMN "status" SET DEFAULT 'active',
  ALTER COLUMN "gender" TYPE "Gender" USING ("gender"::text::"Gender"),
  ALTER COLUMN "blood_type" TYPE "BloodType" USING ("blood_type"::text::"BloodType"),
  ALTER COLUMN "referral_source" TYPE "ReferralSource" USING ("referral_source"::text::"ReferralSource");
