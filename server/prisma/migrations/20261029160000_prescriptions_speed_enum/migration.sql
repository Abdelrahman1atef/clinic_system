-- 053 phase 1b (MVP v1.51 §13, §28 RX17): an issued prescription is sent to the patient as text through the clinic's
-- channels — a message template type `prescription` (with its seeded bilingual templates, inserted by the application) and a
-- message related to a `prescription`. Its own migration: ALTER TYPE ... ADD VALUE cannot be used in the transaction that adds
-- it (039 20261023130000 pattern); the prescriptions_speed migration and the application use them after.
-- rollback-safe: enum values added (the previous release never writes or reads them; PostgreSQL cannot drop an enum value,
-- so a rollback leaves them in place unused).

ALTER TYPE "MessageTemplateType" ADD VALUE IF NOT EXISTS 'prescription';
ALTER TYPE "MessageRelatedType" ADD VALUE IF NOT EXISTS 'prescription';
