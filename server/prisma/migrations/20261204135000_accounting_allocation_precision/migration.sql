ALTER TABLE treatment_plan_allocations
  ALTER COLUMN progress_percent TYPE DECIMAL(5,2) USING progress_percent::DECIMAL(5,2);
