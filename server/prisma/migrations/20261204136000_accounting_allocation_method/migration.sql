ALTER TABLE treatment_plan_allocations
  ADD COLUMN allocation_method VARCHAR(24) NOT NULL DEFAULT 'manual'
    CHECK (allocation_method IN ('manual', 'relative_standalone', 'equal'));
