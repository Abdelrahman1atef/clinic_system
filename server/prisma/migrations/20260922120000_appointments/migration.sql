-- 007 appointments (spec §8 Module 4, §6 ProviderSchedule, §19 indexes, App. A typed enums)

CREATE TYPE "AppointmentType" AS ENUM ('new', 'follow_up', 'emergency', 'consultation');
CREATE TYPE "AppointmentStatus" AS ENUM ('scheduled', 'confirmed', 'checked_in', 'in_progress', 'completed', 'cancelled', 'no_show');
CREATE TYPE "AppointmentPriority" AS ENUM ('normal', 'urgent');
CREATE TYPE "AppointmentSource" AS ENUM ('walk_in', 'phone', 'online', 'referral');
CREATE TYPE "WaitlistPreferredTime" AS ENUM ('morning', 'afternoon', 'evening', 'any');
CREATE TYPE "WaitlistStatus" AS ENUM ('waiting', 'contacted', 'booked', 'expired');

-- Existing appointment rows are converted IN PLACE; guards abort on values outside the spec's sets.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "appointments" WHERE "type" NOT IN ('new', 'follow_up', 'emergency', 'consultation')) THEN
    RAISE EXCEPTION 'appointments.type contains values outside the spec set';
  END IF;
  IF EXISTS (SELECT 1 FROM "appointments" WHERE "status" NOT IN ('scheduled', 'confirmed', 'checked_in', 'in_progress', 'completed', 'cancelled', 'no_show')) THEN
    RAISE EXCEPTION 'appointments.status contains values outside the spec set';
  END IF;
  IF EXISTS (SELECT 1 FROM "appointments" WHERE "priority" NOT IN ('normal', 'urgent')) THEN
    RAISE EXCEPTION 'appointments.priority contains values outside the spec set';
  END IF;
  IF EXISTS (SELECT 1 FROM "appointments" WHERE "source" NOT IN ('walk_in', 'phone', 'online', 'referral')) THEN
    RAISE EXCEPTION 'appointments.source contains values outside the spec set';
  END IF;
END $$;

ALTER TABLE "appointments" ALTER COLUMN "type" DROP DEFAULT;
ALTER TABLE "appointments" ALTER COLUMN "type" TYPE "AppointmentType" USING ("type"::text::"AppointmentType");
ALTER TABLE "appointments" ALTER COLUMN "type" SET DEFAULT 'new';
ALTER TABLE "appointments" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "appointments" ALTER COLUMN "status" TYPE "AppointmentStatus" USING ("status"::text::"AppointmentStatus");
ALTER TABLE "appointments" ALTER COLUMN "status" SET DEFAULT 'scheduled';
ALTER TABLE "appointments" ALTER COLUMN "priority" DROP DEFAULT;
ALTER TABLE "appointments" ALTER COLUMN "priority" TYPE "AppointmentPriority" USING ("priority"::text::"AppointmentPriority");
ALTER TABLE "appointments" ALTER COLUMN "priority" SET DEFAULT 'normal';
ALTER TABLE "appointments" ALTER COLUMN "source" DROP DEFAULT;
ALTER TABLE "appointments" ALTER COLUMN "source" TYPE "AppointmentSource" USING ("source"::text::"AppointmentSource");
ALTER TABLE "appointments" ALTER COLUMN "source" SET DEFAULT 'walk_in';

-- Spec §8 rule 8: reschedule link.
ALTER TABLE "appointments" ADD COLUMN "rescheduled_from" UUID;

-- Spec §8 rule 7 / §21 edge case 4.
ALTER TABLE "patients" ADD COLUMN "no_show_count" INTEGER NOT NULL DEFAULT 0;

-- Spec §8: human-readable, unique, sequence-safe appointment numbers (APT-00001).
CREATE SEQUENCE IF NOT EXISTS "appointment_number_seq" START WITH 1 INCREMENT BY 1;

CREATE TABLE "provider_schedules" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "day_of_week" INTEGER NOT NULL,
    "start_time" TEXT NOT NULL,
    "end_time" TEXT NOT NULL,
    "slot_duration" INTEGER NOT NULL DEFAULT 30,
    "is_available" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "provider_schedules_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "waitlist_entries" (
    "id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "provider_id" UUID,
    "preferred_date" DATE,
    "preferred_time" "WaitlistPreferredTime" NOT NULL DEFAULT 'any',
    "service_id" UUID,
    "notes" TEXT,
    "status" "WaitlistStatus" NOT NULL DEFAULT 'waiting',
    "priority" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "waitlist_entries_pkey" PRIMARY KEY ("id")
);

-- Spec §19 indexes
CREATE INDEX "appointments_branch_id_date_status_idx" ON "appointments"("branch_id", "date", "status");
CREATE INDEX "appointments_provider_id_date_idx" ON "appointments"("provider_id", "date");
CREATE INDEX "appointments_patient_id_idx" ON "appointments"("patient_id");
CREATE INDEX "provider_schedules_user_id_branch_id_day_of_week_idx" ON "provider_schedules"("user_id", "branch_id", "day_of_week");
CREATE INDEX "waitlist_entries_branch_id_status_idx" ON "waitlist_entries"("branch_id", "status");

ALTER TABLE "appointments" ADD CONSTRAINT "appointments_rescheduled_from_fkey" FOREIGN KEY ("rescheduled_from") REFERENCES "appointments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "provider_schedules" ADD CONSTRAINT "provider_schedules_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "provider_schedules" ADD CONSTRAINT "provider_schedules_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "waitlist_entries" ADD CONSTRAINT "waitlist_entries_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "waitlist_entries" ADD CONSTRAINT "waitlist_entries_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "waitlist_entries" ADD CONSTRAINT "waitlist_entries_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "waitlist_entries" ADD CONSTRAINT "waitlist_entries_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE SET NULL ON UPDATE CASCADE;
