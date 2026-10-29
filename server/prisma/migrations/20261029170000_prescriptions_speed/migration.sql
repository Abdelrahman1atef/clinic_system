-- 053 phase 1b (MVP v1.51 §7, §19, §20, §25, §28 RX14, RX16, RX18, RX21): prescribing speed — favourite prescription sets
-- under forced row-level security, the patient's allergy status (backfilled) and pregnancy flag, the allergy status copied onto
-- a prescription at issue, and the Receptionist's Prescriptions Print (today's issued prescriptions of her branches, RX16 —
-- narrowed by the service). Additive only: one table, new columns with defaults or nullable, data rows.
-- rollback-safe: additive column, backfill only — `patients.allergy_status` is new (NOT NULL with a default, never read by the
-- previous release) and the data step only sets it to `listed` where allergies exist; the grant is a new row the previous
-- release ignores (it has no Today chip and no print route for the Receptionist).
-- The six clinic-wide starter sets are inserted by the application (insert-only per clinic holding a dental specialty, RX18),
-- never here.

-- CreateEnum
CREATE TYPE "AllergyStatus" AS ENUM ('unknown', 'none_known', 'listed');

-- CreateEnum
CREATE TYPE "PregnancyStatus" AS ENUM ('pregnant', 'breastfeeding');

-- AlterTable (§7 v1.51, RX21)
ALTER TABLE "patients" ADD COLUMN "allergy_status" "AllergyStatus" NOT NULL DEFAULT 'unknown',
ADD COLUMN "pregnancy_status" "PregnancyStatus",
ADD COLUMN "pregnancy_status_on" DATE,
ADD COLUMN "pregnancy_due_on" DATE;

-- AlterTable (RX7: the allergy status at issue; null on prescriptions issued before 1b)
ALTER TABLE "prescriptions" ADD COLUMN "allergy_status_snapshot" "AllergyStatus";

-- CreateTable (RX18)
CREATE TABLE "prescription_sets" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid,
    "owner_user_id" UUID,
    "name" VARCHAR(80),
    "name_ar" VARCHAR(80),
    "diagnosis_codes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "items" JSONB NOT NULL,
    "seed_key" VARCHAR(80),
    "position" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by" UUID,
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "prescription_sets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex (§19 v1.51: unique seed key — PostgreSQL treats NULLs as distinct, so clinic and personal sets never collide)
CREATE UNIQUE INDEX "prescription_sets_organization_id_seed_key_key" ON "prescription_sets"("organization_id", "seed_key");

-- CreateIndex (§19 v1.51: the visit's chips — the caller's personal sets and the clinic-wide ones, active)
CREATE INDEX "prescription_sets_organization_id_owner_user_id_is_active_idx" ON "prescription_sets"("organization_id", "owner_user_id", "is_active");

-- AddForeignKey
ALTER TABLE "prescription_sets" ADD CONSTRAINT "prescription_sets_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription_sets" ADD CONSTRAINT "prescription_sets_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription_sets" ADD CONSTRAINT "prescription_sets_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ---- §28 hand-written checks (the service checks the same; these keep a bad write out whatever writes it) ---------------
-- RX18: a set has a name in at least one language, 1–10 lines and at most 20 diagnosis codes.
ALTER TABLE "prescription_sets" ADD CONSTRAINT "prescription_sets_name_check" CHECK ("name" IS NOT NULL OR "name_ar" IS NOT NULL);
ALTER TABLE "prescription_sets" ADD CONSTRAINT "prescription_sets_items_check"
  CHECK (jsonb_typeof("items") = 'array' AND jsonb_array_length("items") BETWEEN 1 AND 10);
ALTER TABLE "prescription_sets" ADD CONSTRAINT "prescription_sets_diagnosis_codes_check" CHECK (cardinality("diagnosis_codes") <= 20);
-- RX21: the pregnancy dates only with a pregnancy status.
ALTER TABLE "patients" ADD CONSTRAINT "patients_pregnancy_dates_check"
  CHECK ("pregnancy_status" IS NOT NULL OR ("pregnancy_status_on" IS NULL AND "pregnancy_due_on" IS NULL));

-- ---- §28 (§25 P57–P60): row-level security — every set belongs to one organisation ----------------------------------------
ALTER TABLE "prescription_sets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "prescription_sets" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "prescription_sets" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);

-- ---- DATA STEP 1 (§7 v1.51, RX21): existing patients with allergies are `listed`; the others stay `unknown` ---------------
-- ---- DATA STEP 2 (§20 v1.51 note (f), RX16): every organisation's Receptionist prints today's issued prescriptions --------
-- Row-level security applies to the migration's role too (FORCE): each organisation's rows are read and written as that
-- organisation (052 pattern). Idempotent: a patient already `listed` (or `none_known`) is left alone; a grant already there
-- is kept. Custom roles get nothing (the Owner grants it in Roles).
DO $$
DECLARE org RECORD;
BEGIN
  FOR org IN SELECT "id" FROM "organizations" LOOP
    PERFORM set_config('app.organization_id', org."id"::text, true);

    UPDATE "patients" SET "allergy_status" = 'listed'
    WHERE "organization_id" = org."id" AND "allergy_status" = 'unknown' AND cardinality("allergies") > 0;

    INSERT INTO "role_permissions" ("role_id", "permission_id", "scope")
    SELECT r."id", p."id", 'all'::"PermissionScope"
    FROM "roles" r
    JOIN "permissions" p ON p."resource" = 'prescriptions' AND p."action" = 'print'
    WHERE r."organization_id" = org."id" AND r."is_system" = true AND r."slug" = 'receptionist'
    ON CONFLICT ("role_id", "permission_id") DO NOTHING;
  END LOOP;
  PERFORM set_config('app.organization_id', '', true);
END $$;
