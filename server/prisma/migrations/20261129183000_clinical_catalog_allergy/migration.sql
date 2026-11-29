-- rollback-safe: adding the value preserves existing data. Once allergy entries exist, rollback must retain an allergy-aware API.
-- Allergy entries supply patient pickers and never become visit findings.
ALTER TYPE "ClinicalFindingKind" ADD VALUE 'allergy';
