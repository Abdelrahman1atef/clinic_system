-- 039 (MVP v1.35 §8 rule 22): the patient arrived and waits at the desk to pay before the waiting room.
-- Its own migration: ALTER TYPE ... ADD VALUE cannot be used in the same transaction that adds it.
ALTER TYPE "AppointmentStatus" ADD VALUE IF NOT EXISTS 'awaiting_payment' BEFORE 'checked_in';
