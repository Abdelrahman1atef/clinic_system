-- rollback-safe: the new status is only written after the strict-mode application that reads it is deployed; legacy mode does not write it.
ALTER TYPE "AdditionalCostStatus" ADD VALUE IF NOT EXISTS 'invalidated';
