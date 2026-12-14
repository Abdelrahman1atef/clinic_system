-- rollback-safe: Additive enum value leaves existing rows unchanged. Retain it on rollback and use a strict API that understands any recorded requests.
-- Store insurer denial dispositions as immutable, exact financial requests when they belong to a care episode.
ALTER TYPE "CareFinancialRequestType" ADD VALUE IF NOT EXISTS 'insurer_adjudication';
