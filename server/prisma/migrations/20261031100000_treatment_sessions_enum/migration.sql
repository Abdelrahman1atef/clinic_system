-- MVP v1.56 §9 rule 23, §12 rule 27 (feature 056, treatment sessions): two enum values. Kept in their own migration - PostgreSQL cannot
-- use an added enum value in the transaction that adds it. An enum value cannot be dropped: the rollback of 20261031100100 leaves both unused.
ALTER TYPE "VisitCategory" ADD VALUE IF NOT EXISTS 'treatment_session';
ALTER TYPE "NoChargeReason" ADD VALUE IF NOT EXISTS 'treatment_session';
-- Owner review 2026-10-31: a patient with an open plan who arrives without choosing it stays *pending classification* until the doctor decides.
ALTER TYPE "VisitCategory" ADD VALUE IF NOT EXISTS 'pending_classification';
