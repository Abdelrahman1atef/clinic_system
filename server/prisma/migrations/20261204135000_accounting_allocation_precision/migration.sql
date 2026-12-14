-- rollback-safe: The prior application already reads this as Prisma Decimal; increasing stored scale preserves its read path, and deployments must retain the expanded scale while newer writers may store hundredths.
ALTER TABLE treatment_plan_allocations
  ALTER COLUMN progress_percent TYPE DECIMAL(5,2) USING progress_percent::DECIMAL(5,2);
