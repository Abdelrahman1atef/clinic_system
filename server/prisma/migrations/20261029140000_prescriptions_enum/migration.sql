-- 053 (MVP v1.51 §28, §3 Text Suggestions Amendment S1): the two new kinds of field a text suggestion is for — a
-- prescription line's directions and a prescription's notes. Its own migration: ALTER TYPE ... ADD VALUE cannot be used in
-- the transaction that adds it (039 20261023130000 pattern); the prescriptions migration and the application use them after.
-- rollback-safe: enum values added (the previous release never writes or reads them; PostgreSQL cannot drop an enum value,
-- so a rollback leaves them in place unused).

ALTER TYPE "TextSuggestionContext" ADD VALUE IF NOT EXISTS 'prescription_instructions';
ALTER TYPE "TextSuggestionContext" ADD VALUE IF NOT EXISTS 'prescription_notes';
