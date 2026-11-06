-- MVP v1.63.10 §5, §9 rule 31 (feature 064, owner decision 2026-11-05, the clinic tester's notes): additive.
-- `organizations.services_need_record`: with it on, a new service is refused until the visit has a chief complaint, a sign or symptom and a diagnosis. Off for every clinic that exists
-- and for new ones (it is a sibling of `services_need_diagnosis`, which is on in every clinic). No data step: nothing is switched on.
-- Rollback: prisma/rollback/20261106200000_services_need_record.sql (safe at any time: the column only gates new services).
ALTER TABLE "organizations" ADD COLUMN "services_need_record" BOOLEAN NOT NULL DEFAULT false;
