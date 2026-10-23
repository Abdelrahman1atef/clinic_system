-- 039 (MVP v1.35 — the owner's decisions of 2026-10-23, payment before the waiting room): the clinic's rule (§12 rule 33 —
-- on by default for every clinic, existing ones too; the full patient share by default, or any payment) and the reason a
-- patient was let in without payment (§8 rule 22). Additive only.

-- ---- §12 rule 33: how much of the check-in invoice admits the patient ----------------------------------------------
CREATE TYPE "CheckinPaymentRule" AS ENUM ('full_share', 'any_amount');

ALTER TABLE "organizations" ADD COLUMN "checkin_payment_required" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "organizations" ADD COLUMN "checkin_payment_rule" "CheckinPaymentRule" NOT NULL DEFAULT 'full_share';

-- ---- §8 rule 22: *Let in without payment* keeps its reason on the appointment -----------------------------------------
ALTER TABLE "appointments" ADD COLUMN "unpaid_admission_reason" TEXT;
