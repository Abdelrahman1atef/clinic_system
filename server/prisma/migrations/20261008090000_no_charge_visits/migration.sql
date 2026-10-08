-- MVP v1.17 §12 rule 27 (revised 2026-10-08, owner decision): no empty drafts; no-charge visits; visits to invoice.

-- CreateEnum
CREATE TYPE "NoChargeReason" AS ENUM ('free_follow_up', 'covered_by_plan', 'waived');

-- AlterTable
ALTER TABLE "encounters" ADD COLUMN     "no_charge_at" TIMESTAMP(3),
ADD COLUMN     "no_charge_by" UUID,
ADD COLUMN     "no_charge_note" VARCHAR(500),
ADD COLUMN     "no_charge_reason" "NoChargeReason";

-- A waiver is a person's decision and always carries its note (hand-written; Prisma does not model CHECK constraints).
ALTER TABLE "encounters" ADD CONSTRAINT "encounters_no_charge_waiver_note_check"
  CHECK ("no_charge_reason" IS DISTINCT FROM 'waived' OR "no_charge_note" IS NOT NULL);

-- CreateIndex
CREATE INDEX "encounters_status_end_time_idx" ON "encounters"("status", "end_time");

-- AddForeignKey
ALTER TABLE "encounters" ADD CONSTRAINT "encounters_no_charge_by_fkey" FOREIGN KEY ("no_charge_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
